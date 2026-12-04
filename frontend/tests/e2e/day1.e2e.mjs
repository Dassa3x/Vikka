/**
 * Day 1 browser run of the acceptance checklist:
 * seller posts an item with real photos -> pending -> admin approves ->
 * a guest in a different browser session sees the item and its photos.
 *
 * Needs the local Supabase-compatible server and the dev server:
 *   cd tools/local-supabase && npm start -- --seed --demo --auto-confirm
 *   cd frontend && VITE_SUPABASE_URL=http://127.0.0.1:54321 \
 *     VITE_SUPABASE_PUBLISHABLE_KEY=local-publishable-key npm run dev
 *   cd frontend && npx playwright install chromium && npm run test:e2e
 *
 * The server prints a fresh password for each test identity on start; pass
 * them in the environment (they are never stored in the repository):
 *   E2E_SELLER_A_PASSWORD, E2E_USER_B_PASSWORD, E2E_ADMIN_PASSWORD
 *
 * Each run creates its own listings, so the script can be run again on the
 * same server. Start the server with --seed --demo for the first run.
 */
import { mkdir } from "node:fs/promises";
import { crc32, deflateSync } from "node:zlib";
import { chromium } from "playwright";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:8443";
const API = process.env.E2E_API_URL || `${BASE}/sb`;
const KEY = process.env.E2E_PUBLISHABLE_KEY || "local-publishable-key";
const SHOTS = process.env.E2E_SCREENSHOT_DIR || "docs/day1/screenshots";

const SELLER_A = "seller.a@student.cinec.edu";
const USER_B = "user.b@student.cinec.edu";
const ADMIN = "admin@local.test";

const PASSWORDS = {
  [SELLER_A]: process.env.E2E_SELLER_A_PASSWORD,
  [USER_B]: process.env.E2E_USER_B_PASSWORD,
  [ADMIN]: process.env.E2E_ADMIN_PASSWORD,
};

for (const [email, password] of Object.entries(PASSWORDS)) {
  if (!password) {
    console.error(`Missing password for ${email}. Set the E2E_*_PASSWORD variables.`);
    process.exit(2);
  }
}

// A small two-tone PNG, so the run uploads a real image without a fixture file.
function makePng(width, height, rgb) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const shade = Math.floor((x + y) / 24) % 2 === 0 ? 1 : 0.78;
      const offset = y * stride + 1 + x * 3;
      raw[offset] = Math.round(rgb[0] * shade);
      raw[offset + 1] = Math.round(rgb[1] * shade);
      raw[offset + 2] = Math.round(rgb[2] * shade);
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const png = (name, rgb, width = 480, height = 360) => ({
  name,
  mimeType: "image/png",
  buffer: makePng(width, height, rgb),
});

const results = [];
const check = (name, pass, detail = "") => {
  results.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass || !detail ? "" : `  -> ${detail}`}`);
};

const pageErrors = [];
const serverErrors = [];
/** True while the run itself makes the photo function answer 503 on purpose. */
let photoFailuresExpected = false;
const PHOTO_ENDPOINT = "**/functions/v1/listing-photo-urls";

const watch = (page) => {
  // A local run must never sit and wait: fail fast instead.
  page.setDefaultTimeout(15_000);
  page.setDefaultNavigationTimeout(20_000);
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("response", (response) => {
    const expected = photoFailuresExpected && response.url().includes("/functions/v1/listing-photo-urls");
    if (response.status() >= 500 && !expected) serverErrors.push(`${response.status()} ${response.url()}`);
  });
};

const ready = async (page, path = "/") => {
  await page.goto(`${BASE}${path}`);
  await page.waitForSelector(".vikka-loader", { state: "detached", timeout: 30_000 });
};

const shot = async (page, name) => {
  await mkdir(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });
};

/** Waits until every matching image has really loaded, so the check is not a race. */
const imagesLoaded = async (page, selector) => {
  try {
    await page.waitForFunction(
      (query) => {
        const images = Array.from(document.querySelectorAll(query));
        return images.length > 0 && images.every((image) => image.complete && image.naturalWidth > 0);
      },
      selector,
      { timeout: 10_000 },
    );
    return true;
  } catch {
    return false;
  }
};

const login = async (page, email, password = PASSWORDS[email]) => {
  await ready(page);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.locator('form button[type="submit"]').click();
  await page.waitForSelector(".portal", { timeout: 20_000 });
};

const logout = async (page) => {
  const logOut = page.getByRole("button", { name: "Log out" });
  if (!(await logOut.first().isVisible().catch(() => false))) {
    // The public header only links to the dashboard; log out from there.
    await ready(page, "/#/dashboard");
  }
  await logOut.click();
  await page.waitForSelector(".site-header", { timeout: 20_000 });
};

const apiGet = async (path) => {
  const response = await fetch(`${API}${path}`, { headers: { apikey: KEY } });
  if (!response.ok) throw new Error(`${path} -> ${response.status}`);
  return response.json();
};

/** Steps 1 and 2 of the wizard. */
const fillDetails = async (page, listing) => {
  await page.getByRole("button", { name: "Post an item" }).click();
  await page.waitForSelector(".wizard-page");
  await page.locator(".type-grid button", { hasText: listing.type }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Listing title").fill(listing.title);
  await page.getByLabel("Category").selectOption({ label: listing.category });
  await page.getByLabel("Condition").selectOption(listing.condition);
  await page.getByLabel("General location").selectOption(listing.location);
  await page.getByLabel("Description").fill(listing.description);
  await page.getByRole("button", { name: "Continue" }).click();
};

/** Steps 3 to 5 of the wizard, ending on the dashboard. */
const finishListing = async (page, listing) => {
  await page.getByTestId("photo-input").setInputFiles(listing.photos);
  await page.waitForSelector(`img[alt^="Selected photo ${listing.photos.length}"]`);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Sale price (Rs.)").fill(listing.price);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Submit for approval" }).click();
  await page.waitForSelector("text=Your listing is awaiting admin approval", { timeout: 30_000 });
  await page.getByRole("button", { name: "Return to dashboard" }).click();
  await page.waitForSelector(".manage-row");
};

const STAMP = Date.now();
const TITLE = `E2E desk lamp ${STAMP}`;
const REJECT_TITLE = `E2E phone stand ${STAMP}`;
const DRAFT_TITLE = `E2E draft ${STAMP}`;
const REJECT_REASON = "Add a photo of the stand from the side.";

/** The page the run is currently working on, used for the failure report. */
let current = null;

const browser = await chromium.launch({
  executablePath: process.env.E2E_CHROMIUM_PATH || undefined,
  args: process.env.E2E_CHROMIUM_PATH ? ["--no-sandbox", "--disable-gpu"] : [],
});

try {
  // ------------------------------------------------------------- seller A
  const sellerContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await sellerContext.newPage();
  watch(page);
  current = page;

  await login(page, SELLER_A);
  check("seller A logs in", (await page.locator(".portal-top h1").innerText()) === "Overview");
  check(
    "seller A is shown as a verified student",
    (await page.locator(".portal-profile small").innerText()) === "Verified student",
  );

  // ---- first listing, with the wizard validation checks
  await page.getByRole("button", { name: "Post an item" }).click();
  await page.waitForSelector(".wizard-page");
  await page.locator(".type-grid button", { hasText: "Sell" }).click();
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 2: details. Continue is blocked while the step is invalid.
  await page.getByRole("button", { name: "Continue" }).click();
  check(
    "wizard blocks Continue on an invalid step",
    (await page.locator(".wizard-head h1").innerText()) === "Tell us about the item" &&
      (await page.getByText("Enter a title of at least 3 characters.").isVisible()),
  );

  await page.getByLabel("Listing title").fill(TITLE);
  await page.getByLabel("Category").selectOption({ label: "Calculators" });
  await page.getByLabel("Condition").selectOption("Good");
  await page.getByLabel("General location").selectOption("Malabe");
  await page.getByLabel("Description").fill("Desk lamp with a warm LED bulb. Works perfectly.");
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 3: photos
  const input = page.getByTestId("photo-input");
  await input.setInputFiles([png("front.png", [23, 107, 91]), png("side.png", [104, 88, 166])]);
  await page.waitForSelector('img[alt^="Selected photo 2"]');
  check("photo picker shows previews", (await page.locator(".image-previews img").count()) === 2);

  await input.setInputFiles([png("extra1.png", [1, 2, 3], 64, 64), png("extra2.png", [4, 5, 6], 64, 64)]);
  check(
    "wizard refuses a fourth photo",
    (await page.getByText("A listing can have at most 3 photos.").isVisible()) &&
      (await page.locator(".image-previews img").count()) === 2,
  );
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 4: price
  await page.getByLabel("Sale price (Rs.)").fill("2500");
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 5: review shows the real values
  const review = await page.locator(".review-layout").innerText();
  check(
    "review step shows the real category, location, price and image count",
    review.includes("Calculators") && review.includes("Malabe") && review.includes("Rs. 2,500") && review.includes("2 of 3"),
    review,
  );
  await shot(page, "05-wizard-review");

  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Submit for approval" }).click();
  await page.waitForSelector("text=Your listing is awaiting admin approval", { timeout: 30_000 });
  check("pending screen appears only after the database save", true);
  await shot(page, "06-pending-success");

  await page.getByRole("button", { name: "Return to dashboard" }).click();
  await page.waitForSelector(".manage-row");
  check("seller sees the pending listing in My Listings", (await page.locator(".manage-row", { hasText: TITLE }).count()) === 1);

  await page.reload();
  await page.waitForSelector(".manage-row");
  check(
    "pending listing survives a refresh",
    (await page.locator(".manage-row", { hasText: TITLE }).count()) === 1 &&
      (await page.locator(".manage-row", { hasText: TITLE }).innerText()).includes("Pending"),
  );
  await shot(page, "07-my-listings-pending");

  // ---- second listing, which the admin will reject
  const second = {
    type: "Sell",
    title: REJECT_TITLE,
    category: "Other",
    condition: "Fair",
    location: "CINEC Campus",
    description: "Phone stand with a slightly loose hinge.",
    photos: [png("stand.png", [201, 120, 40])],
    price: "1200",
  };
  await fillDetails(page, second);
  await finishListing(page, second);
  check("seller submits a second listing", (await page.locator(".manage-row", { hasText: REJECT_TITLE }).count()) === 1);

  // ---- Save draft really saves before leaving the wizard.
  await page.getByRole("button", { name: "Post an item" }).click();
  await page.waitForSelector(".wizard-page");
  await page.locator(".type-grid button", { hasText: "Donate" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Listing title").fill(DRAFT_TITLE);
  await page.getByLabel("Category").selectOption({ label: "Other" });
  await page.getByLabel("Condition").selectOption("Fair");
  await page.getByLabel("General location").selectOption("CINEC Campus");
  await page.getByLabel("Description").fill("A draft that must not appear to anyone else.");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Save draft & exit" }).click();
  await page.waitForSelector(".manage-row");
  check(
    "Save draft & exit stores a draft",
    (await page.locator(".manage-row", { hasText: DRAFT_TITLE }).innerText()).includes("Draft"),
  );

  await logout(page);

  // ---------------------------------------------------------------- admin
  await login(page, ADMIN);
  await page.getByRole("button", { name: "Back to marketplace" }).click();
  await page.getByRole("button", { name: "Admin portal" }).click();
  await page.waitForSelector(".approval-row", { timeout: 20_000 });

  const queueText = await page.locator(".portal-main").innerText();
  check(
    "admin queue shows the two pending listings and no draft",
    queueText.includes(TITLE) && queueText.includes(REJECT_TITLE) && !queueText.includes(DRAFT_TITLE),
  );
  await shot(page, "08-admin-queue");

  await page.locator(".approval-row", { hasText: TITLE }).click();
  await page.waitForSelector(".admin-review-grid");
  check("admin review loads the submitted photos", await imagesLoaded(page, ".review-images img"));
  await shot(page, "09-admin-review");

  await page.getByRole("button", { name: "Approve listing" }).click();
  await page.waitForSelector("text=is approved and now visible", { timeout: 20_000 });
  check("admin approves the listing", true);

  await page.locator(".approval-row", { hasText: REJECT_TITLE }).click();
  const rejectButton = page.getByRole("button", { name: "Reject listing" });
  check("reject is not possible without a reason", await rejectButton.isDisabled());
  await page.getByLabel(/Reason/).fill(REJECT_REASON);
  await rejectButton.click();
  await page.waitForSelector("text=was rejected", { timeout: 20_000 });
  check("admin rejects with a reason", true);

  await page.getByRole("button", { name: "Audit Log" }).click();
  await page.waitForSelector(".admin-table");
  const auditText = await page.locator(".admin-table").innerText();
  check(
    "audit log records both decisions with the reason",
    auditText.toLowerCase().includes("approved") &&
      auditText.toLowerCase().includes("rejected") &&
      auditText.includes(REJECT_REASON),
    auditText,
  );
  await shot(page, "10-admin-audit-log");
  await logout(page);

  // -------------------------------------------- guest in another session
  const [{ id: listingId }] = await apiGet(`/rest/v1/listings?select=id&title=eq.${encodeURIComponent(TITLE)}`);
  const approved = await apiGet("/rest/v1/listings?select=title&status=eq.approved");
  const approvedTitles = new Set(approved.map((row) => row.title));
  const hidden = [
    ...(await apiGet(`/rest/v1/listings?select=title&title=eq.${encodeURIComponent(DRAFT_TITLE)}`)),
    ...(await apiGet(`/rest/v1/listings?select=title&title=eq.${encodeURIComponent(REJECT_TITLE)}`)),
  ];

  const guestContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const guestPage = await guestContext.newPage();
  watch(guestPage);
  await ready(guestPage);

  // The home page shows the four newest approved listings.
  const cards = guestPage.locator(".listing-grid .listing-card");
  const cardTitles = await cards.locator("h3").allInnerTexts();
  check(
    "guest home shows approved listings only",
    cardTitles.length === Math.min(4, approved.length) &&
      cardTitles.length > 0 &&
      cardTitles.every((title) => approvedTitles.has(title)),
    `${cardTitles.length} cards, ${approved.length} approved in the database`,
  );
  check("guest home photos load", await imagesLoaded(guestPage, ".listing-card img"));
  const homeText = await guestPage.locator("main").innerText();
  check(
    "guest never sees pending, draft or rejected items",
    hidden.length === 0 && !homeText.includes(DRAFT_TITLE) && !homeText.includes(REJECT_TITLE),
  );
  await shot(guestPage, "01-home-guest");

  await guestPage.getByRole("button", { name: "See all listings" }).click();
  await guestPage.waitForSelector(".results .listing-card");
  check("guest browse shows the approved listing", (await guestPage.locator(".results .listing-card", { hasText: TITLE }).count()) === 1);
  await shot(guestPage, "02-browse-guest");

  // A failed photo request is reported as such, never as "no photos".
  const failPhotos = (route) =>
    route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "unavailable" }) });
  photoFailuresExpected = true;
  await guestPage.route(PHOTO_ENDPOINT, failPhotos);
  await guestPage.reload();
  await guestPage.waitForSelector(".results .listing-card");
  const failedBrowse = await guestPage.locator(".results").innerText();
  check(
    "a failed photo request shows a retry, not “No photo”",
    failedBrowse.includes("Photos are temporarily unavailable") &&
      failedBrowse.includes("Photo unavailable") &&
      !failedBrowse.includes("No photo") &&
      (await guestPage.locator(".results .listing-card", { hasText: TITLE }).count()) === 1,
    failedBrowse.slice(0, 400),
  );

  await guestPage.unroute(PHOTO_ENDPOINT, failPhotos);
  photoFailuresExpected = false;
  await guestPage.locator(".photo-load-notice button", { hasText: "Try again" }).click();
  await guestPage.waitForSelector(`.results .listing-card img[alt="${TITLE}"]`, { timeout: 15_000 });
  check("Try again loads the photos", await imagesLoaded(guestPage, ".results .listing-card img"));

  await guestPage.locator(".results .listing-card", { hasText: TITLE }).getByRole("button", { name: `View ${TITLE}` }).click();
  await guestPage.waitForSelector(".detail-copy h1");
  check(
    "guest detail shows the item and its photos",
    (await guestPage.locator(".detail-copy h1").innerText()) === TITLE &&
      (await guestPage.locator(".detail-price").innerText()) === "Rs. 2,500" &&
      (await imagesLoaded(guestPage, ".main-photo img")),
  );
  check(
    "guest detail describes the seller as a confirmed student",
    (await guestPage.locator(".owner-card strong").innerText()) === "Confirmed CINEC student",
  );
  await shot(guestPage, "03-detail-guest");

  photoFailuresExpected = true;
  await guestPage.route(PHOTO_ENDPOINT, failPhotos);
  await guestPage.reload();
  await guestPage.waitForSelector(".detail-copy h1");
  const failedDetail = await guestPage.locator(".gallery").innerText();
  check(
    "a failed photo request on the detail page does not claim there are no photos",
    failedDetail.includes("Photos are temporarily unavailable") &&
      !failedDetail.includes("No photos were added") &&
      (await guestPage.locator(".detail-copy h1").innerText()) === TITLE,
    failedDetail.slice(0, 400),
  );
  await guestPage.unroute(PHOTO_ENDPOINT, failPhotos);
  photoFailuresExpected = false;
  await guestPage.locator(".gallery button", { hasText: "Try again" }).click();
  await guestPage.waitForSelector(".main-photo img", { timeout: 15_000 });
  check("detail Try again loads the photos", await imagesLoaded(guestPage, ".main-photo img"));

  await guestPage.reload();
  await guestPage.waitForSelector(".detail-copy h1");
  check("detail survives a refresh", (await guestPage.locator(".detail-copy h1").innerText()) === TITLE);

  await guestPage.getByRole("button", { name: "Request to buy" }).click();
  check("guest is asked to sign in before sending a request", await guestPage.getByText("Sign in to continue").isVisible());

  await ready(guestPage, "/#/dashboard");
  check("guest cannot open the dashboard", await guestPage.getByLabel("Email", { exact: true }).isVisible());

  // A new person registers. The server runs with --auto-confirm, so there is no
  // mail to open and sign-up lands in the dashboard; with confirmation switched
  // on the same form stops at the "Check your email" step instead.
  const signupContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const signupPage = await signupContext.newPage();
  watch(signupPage);
  const signupEmail = `e2e.person.${STAMP}@example.com`;
  const signupPassword = `E2e-${STAMP}-pass`;
  await ready(signupPage);
  await signupPage.getByRole("button", { name: "Log in", exact: true }).click();
  await signupPage.getByRole("button", { name: "Create an account" }).click();
  await signupPage.getByLabel("Full name").fill("E2E Person");
  await signupPage.getByLabel("Password", { exact: true }).fill(signupPassword);
  await signupPage.getByLabel("Confirm password").fill(signupPassword);
  await signupPage.getByRole("checkbox").check();

  // The full name is required before anything is sent.
  await signupPage.getByLabel("Full name").fill("   ");
  await signupPage.getByLabel("Email", { exact: true }).fill(signupEmail);
  await signupPage.getByRole("button", { name: "Create account" }).click();
  check(
    "a registration without a full name is refused before it is sent",
    (await signupPage.getByText("Enter your full name.").isVisible()) &&
      (await signupPage.locator(".portal").count()) === 0,
  );

  await signupPage.getByLabel("Full name").fill("E2E Person");
  await signupPage.getByLabel("Email", { exact: true }).fill(signupEmail);
  await signupPage.getByRole("button", { name: "Create account" }).click();
  await signupPage.waitForSelector(".portal", { timeout: 20_000 });
  check(
    "a new person registers and lands in the dashboard with their name",
    (await signupPage.locator(".portal-top h1").innerText()) === "Overview" &&
      (await signupPage.locator(".portal-profile strong").innerText()) === "E2E Person",
  );

  // The account exists but cannot act until the registration number is saved.
  check(
    "the new account is not shown as verified",
    (await signupPage.locator(".portal-profile small").innerText()) === "Verification incomplete",
  );
  await signupPage.getByRole("button", { name: "Post an item" }).click();
  await signupPage.waitForSelector(".eligibility-notice");
  check(
    "a student without a registration number cannot post a listing",
    (await signupPage.getByText("You cannot post a listing yet").isVisible()) &&
      (await signupPage.locator(".type-grid").count()) === 0,
  );

  await signupPage.getByRole("button", { name: "Open account settings" }).click();
  await signupPage.getByLabel("CINEC registration number").fill(`e2e/${STAMP}`);
  await signupPage.getByRole("button", { name: "Save registration number" }).click();
  await signupPage.getByText(`E2E/${STAMP}`, { exact: true }).waitFor({ timeout: 15_000 });
  await signupPage.waitForFunction(
    () => document.querySelector(".portal-profile small")?.textContent === "Verified student",
    undefined,
    { timeout: 15_000 },
  );
  check("saving the registration number verifies the account", true);

  await signupPage.getByRole("button", { name: "Post an item" }).click();
  await signupPage.waitForSelector(".type-grid");
  check("after verification the listing wizard opens", true);

  await logout(signupPage);
  await login(signupPage, signupEmail, signupPassword);
  check("the new account can log in again", (await signupPage.locator(".portal-top h1").innerText()) === "Overview");
  await signupContext.close();

  // A third, brand-new session opens the listing by its link.
  const linkContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const linkPage = await linkContext.newPage();
  watch(linkPage);
  await ready(linkPage, `/#/detail/${listingId}`);
  await linkPage.waitForSelector(".detail-copy h1");
  check(
    "a new session opens the listing by link",
    (await linkPage.locator(".detail-copy h1").innerText()) === TITLE && (await imagesLoaded(linkPage, ".main-photo img")),
  );
  await linkContext.close();

  // Mobile critical path.
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const mobilePage = await mobileContext.newPage();
  watch(mobilePage);
  await ready(mobilePage, "/#/browse");
  await mobilePage.waitForSelector(".results .listing-card");
  const overflow = await mobilePage.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  check(
    "mobile browse shows the listing with its photo and no sideways scroll",
    (await mobilePage.locator(".results .listing-card", { hasText: TITLE }).count()) === 1 &&
      (await imagesLoaded(mobilePage, ".results .listing-card img")) &&
      !overflow,
  );
  await shot(mobilePage, "04-browse-mobile");
  await mobileContext.close();

  // --------------------------------------------------------------- user B
  await login(page, USER_B);
  await page.getByRole("button", { name: "Back to marketplace" }).click();
  await page.getByRole("button", { name: "See all listings" }).click();
  await page.locator(".results .listing-card", { hasText: TITLE }).getByRole("button", { name: `View ${TITLE}` }).click();
  await page.waitForSelector(".detail-copy h1");
  await page.getByRole("button", { name: "Request to buy" }).click();
  await page.getByLabel(/Message to the owner/).fill("Can I collect it after lectures?");
  await page.getByRole("button", { name: "Send request" }).click();
  await page.waitForSelector("text=Request sent", { timeout: 20_000 });
  check("user B sends a request for seller A's listing", true);

  await ready(page, "/#/admin");
  await page.getByText("Admin access required").waitFor({ timeout: 20_000 });
  check("a normal user cannot open the admin portal", true);
  await page.getByRole("button", { name: "Back to the marketplace" }).click();
  await logout(page);

  // ------------------------------------------------- seller A responds
  await login(page, SELLER_A);
  await page.getByRole("button", { name: "Requests Received" }).click();
  await page.waitForSelector(".request-card");
  await page.locator(".request-card", { hasText: TITLE }).getByRole("button", { name: "Accept" }).click();
  await page.locator(".request-card", { hasText: TITLE }).getByText("Accepted", { exact: true }).waitFor({ timeout: 20_000 });
  check("seller A accepts the request", (await page.locator(".request-card", { hasText: TITLE }).innerText()).includes("Accepted"));

  // Contact details appear only after acceptance, and both sides confirm the handover.
  const acceptedCard = page.locator(".request-card", { hasText: TITLE });
  await acceptedCard.getByRole("button", { name: "Show contact details" }).click();
  await acceptedCard.getByRole("link", { name: USER_B }).waitFor({ timeout: 20_000 });
  check("seller A sees user B's account email after acceptance", true);
  const agreedText = await acceptedCard.innerText();
  check("the accepted request shows the agreed amount", /Agreed: Rs\. [\d,]+/.test(agreedText), agreedText);
  await acceptedCard.getByRole("button", { name: "Confirm handover" }).click();
  await acceptedCard.getByText(/Waiting for the other participant/).waitFor({ timeout: 20_000 });
  check("seller A confirms the handover and waits for user B", true);
  await shot(page, "11-requests-received");

  await page.getByRole("button", { name: "My Listings" }).click();
  await page.locator(".tabs.compact button", { hasText: "Changes requested" }).click();
  const rejected = await page.locator(".manage-row", { hasText: REJECT_TITLE }).innerText();
  check("seller sees the rejection reason", rejected.includes(REJECT_REASON), rejected);
  await shot(page, "12-my-listings-rejected");

  // ------------------------------------------------- user B completes the handover
  await logout(page);
  await login(page, USER_B);
  await page.getByRole("button", { name: "Requests Sent" }).click();
  await page.waitForSelector(".request-card");
  const sentCard = page.locator(".request-card", { hasText: TITLE });
  await sentCard.getByRole("button", { name: "Confirm handover" }).click();
  await sentCard.getByText("Completed", { exact: true }).waitFor({ timeout: 20_000 });
  check(
    "the sale is completed when user B confirms the handover",
    (await sentCard.innerText()).includes("Completed"),
  );
  await shot(page, "13-requests-sent-completed");

  // ------------------------------------- user B: rating and notifications
  await sentCard.getByRole("button", { name: "Leave a rating" }).click();
  await page.getByRole("heading", { name: "Rate this exchange" }).waitFor({ timeout: 20_000 });
  await page.getByRole("radio", { name: "5" }).check();
  await page.getByRole("button", { name: "Save rating" }).click();
  await page.getByText("Your rating was saved.").waitFor({ timeout: 20_000 });
  check("user B rates the completed exchange", true);
  await sentCard.getByRole("button", { name: "Close" }).click();
  await sentCard.getByText("You rated this exchange 5 / 5.").waitFor({ timeout: 20_000 });
  check("the request shows the rating user B gave", true);

  await page.locator(".portal-nav-group button", { hasText: "Reviews" }).click();
  await page.getByRole("button", { name: "Given" }).click();
  await page.locator(".request-card", { hasText: TITLE }).first().waitFor({ timeout: 20_000 });
  check(
    "Reviews lists the rating user B gave",
    (await page.locator(".request-card", { hasText: TITLE }).first().innerText()).includes("5 / 5"),
  );

  await page.locator(".portal-nav-group button", { hasText: "Notifications" }).click();
  await page.locator(".request-card", { hasText: TITLE }).first().waitFor({ timeout: 20_000 });
  const notificationText = await page.locator(".portal-main").innerText();
  check(
    "Notifications lists the acceptance and the completion for user B",
    notificationText.includes("Your request was accepted") && notificationText.includes("Exchange completed"),
    notificationText,
  );
  await page.getByRole("button", { name: "Mark all as read" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".nav-count").length === 0, null, { timeout: 20_000 });
  check("marking all notifications as read clears the unread count", true);
  await shot(page, "14-notifications");

  // --------------------------------------- user B: wishlist and a report
  await page.getByRole("button", { name: "Back to marketplace" }).click();
  await page.getByRole("button", { name: "See all listings" }).click();
  await page.locator(".results .listing-card", { hasText: TITLE }).getByRole("button", { name: `View ${TITLE}` }).click();
  await page.waitForSelector(".detail-copy h1");
  await page.getByRole("button", { name: "Save to wishlist" }).click();
  await page.getByRole("button", { name: "Saved in wishlist" }).waitFor({ timeout: 20_000 });
  check("user B saves the listing to the wishlist", true);

  await page.getByRole("button", { name: "Report this listing" }).click();
  await page.getByRole("heading", { name: "Report this listing" }).waitFor({ timeout: 20_000 });
  await page.getByLabel("Reason").selectOption("misleading");
  await page.getByLabel(/Short description/).fill("The photo shows a different lamp.");
  await page.getByRole("button", { name: "Send report" }).click();
  await page.getByText("Your report was sent.").waitFor({ timeout: 20_000 });
  check("user B reports the listing", true);
  await page.locator(".modal .form-card").getByRole("button", { name: "Close" }).click();

  await ready(page, "/#/dashboard");
  await page.locator(".portal-nav-group button", { hasText: "Wishlist" }).click();
  await page.locator(".request-card", { hasText: TITLE }).first().waitFor({ timeout: 20_000 });
  check("the wishlist lists the saved listing", true);

  // ------------------------------------------------- admin closes the report
  await logout(page);
  await login(page, ADMIN);
  await page.getByRole("button", { name: "Back to marketplace" }).click();
  await page.getByRole("button", { name: "Admin portal" }).click();
  await page.getByRole("button", { name: "Reports" }).click();
  const reportCard = page.locator(".request-card", { hasText: TITLE }).first();
  await reportCard.waitFor({ timeout: 20_000 });
  const reportText = await reportCard.innerText();
  check(
    "the admin sees the report with the reason and the reporter",
    reportText.includes("Misleading description or photos") && reportText.includes("User B"),
    reportText,
  );
  await shot(page, "15-admin-reports");
  await reportCard.getByRole("button", { name: "Mark resolved" }).click();
  await reportCard.waitFor({ state: "detached", timeout: 20_000 });
  check("the admin resolves the report and it leaves the open queue", true);

  await sellerContext.close();
  await guestContext.close();
} catch (error) {
  if (current) {
    await shot(current, "99-failure").catch(() => {});
    const visible = await current.locator("body").innerText().catch(() => "");
    console.error(`--- visible page text ---\n${visible.slice(0, 1500)}\n------------------------`);
  }
  check("browser run completed without an unexpected exception", false, error.stack ?? String(error));
} finally {
  await browser.close();
}

check("no uncaught page errors", pageErrors.length === 0, pageErrors.join(" | "));
check("no server errors", serverErrors.length === 0, serverErrors.join(" | "));

const failed = results.filter((result) => !result.pass);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed, ${results.length} checks`);
process.exit(failed.length === 0 ? 0 : 1);
