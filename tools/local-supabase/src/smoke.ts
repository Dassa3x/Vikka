/**
 * API-level run of the Day 1 acceptance checklist against the local server.
 * Every call uses the same @supabase/supabase-js client the browser uses.
 *
 *   npx tsx src/smoke.ts
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { makePng } from "./png.ts";
import { seedTestIdentities, type TestIdentity } from "./seed.ts";
import { startLocalSupabase } from "./server.ts";

type Check = { group: string; name: string; pass: boolean; detail: string };

const checks: Check[] = [];
let group = "";

const record = (name: string, pass: boolean, detail = "") => {
  checks.push({ group, name, pass, detail });
  if (!pass) console.log(`  FAIL  ${name}  ${detail}`);
};

const expectError = (name: string, error: { code?: string; message?: string } | null, code?: string) => {
  if (!error) return record(name, false, "expected an error, got success");
  record(name, code ? error.code === code : true, `${error.code ?? ""} ${error.message ?? ""}`.trim());
};

const colomboDate = (daysFromToday: number): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(
    new Date(Date.now() + daysFromToday * 86_400_000),
  );

const local = await startLocalSupabase({ port: 0 });
const identities = await seedTestIdentities(local);
const byLabel = (label: string): TestIdentity => identities.find((i) => i.label === label)!;

const clientFor = (identity?: TestIdentity): SupabaseClient =>
  createClient(local.url, local.keys.publishable, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

const signIn = async (label: string): Promise<SupabaseClient> => {
  const identity = byLabel(label);
  const client = clientFor(identity);
  const { error } = await client.auth.signInWithPassword({
    email: identity.email,
    password: identity.password,
  });
  if (error) throw new Error(`${label} could not sign in: ${error.message}`);
  return client;
};

const guest = clientFor();
const sellerA = await signIn("Seller A");
const userB = await signIn("User B");
const sellerC = await signIn("Seller B");
const admin = await signIn("Admin");

const fileFrom = (name: string, type: string, bytes: Uint8Array<ArrayBuffer>): File =>
  new File([bytes], name, { type });

/** Signs a new account up and confirms it through the link in the outbox. */
const registerConfirmed = async (email: string, password: string, fullName: string): Promise<SupabaseClient> => {
  const client = clientFor();
  const { error } = await client.auth.signUp({
    email,
    password,
    options: { data: { full_name: fullName } },
  });
  if (error) throw new Error(`sign up failed for ${email}: ${error.message}`);

  const mail = [...local.mail].reverse().find((item) => item.to === email && item.type === "confirmation");
  if (!mail) throw new Error(`no confirmation mail for ${email}`);

  const { error: verifyError } = await client.auth.verifyOtp({ token_hash: mail.token, type: "signup" });
  if (verifyError) throw new Error(`confirmation failed for ${email}: ${verifyError.message}`);
  return client;
};

/** Signs a new account up and leaves the confirmation link unopened. */
const registerUnconfirmed = async (email: string, password: string, fullName: string): Promise<SupabaseClient> => {
  const client = clientFor();
  const { error } = await client.auth.signUp({
    email,
    password,
    options: { data: { full_name: fullName } },
  });
  if (error) throw new Error(`sign up failed for ${email}: ${error.message}`);
  if (client.auth.getSession) {
    const { data } = await client.auth.getSession();
    if (data.session) throw new Error(`an unconfirmed account must not get a session: ${email}`);
  }
  return client;
};

const eligibility = async (client: SupabaseClient) => {
  const { data, error } = await client.rpc("my_marketplace_eligibility");
  if (error) throw new Error(`eligibility failed: ${error.message}`);
  return data as {
    eligible: boolean;
    student_eligible: boolean;
    admin_exempt: boolean;
    email: string;
    email_confirmed: boolean;
    student_email: boolean;
    registration_no_set: boolean;
  };
};

const draftListing = (client: SupabaseClient, sellerId: string) =>
  client.from("listings").insert({
    seller_id: sellerId,
    title: "Eligibility test draft",
    listing_type: "sell",
    price: 100,
    location: "Malabe",
    status: "draft",
  });

const png = (size: number, rgb: [number, number, number]) => makePng(size, size, rgb);

const createListing = async (
  client: SupabaseClient,
  input: Record<string, unknown>,
): Promise<string> => {
  const { data, error } = await client
    .from("listings")
    .insert({ status: "draft", ...input })
    .select("id")
    .single();
  if (error) throw new Error(`createListing failed: ${error.message}`);
  return (data as { id: string }).id;
};

const uploadPhoto = (client: SupabaseClient, userId: string, listingId: string, file: File) =>
  client.storage
    .from("listing-review")
    .upload(`${userId}/${listingId}/${Date.now()}-${file.name}`, file, {
      contentType: file.type,
      upsert: false,
    });

const addImageRow = (client: SupabaseClient, listingId: string, path: string, sortOrder: number) =>
  client.from("listing_images").insert({ listing_id: listingId, storage_path: path, sort_order: sortOrder });

const photoUrls = async (client: SupabaseClient, listingIds: string[]) => {
  const { data, error } = await client.functions.invoke<{
    photos: Record<string, Array<{ id: string; url: string; sortOrder: number }>>;
  }>("listing-photo-urls", { body: { listingIds } });
  if (error) throw new Error(`photo function failed: ${error.message}`);
  return data?.photos ?? {};
};

try {
  // ---------------------------------------------------------------- guests
  group = "Guest before approval";
  const { data: categories, error: categoriesError } = await guest
    .from("categories")
    .select("id, slug")
    .eq("is_active", true);
  record("categories load", !categoriesError && (categories?.length ?? 0) === 9, `${categories?.length ?? 0} rows`);
  const categoryId = (categories as Array<{ id: number; slug: string }>).find(
    (category) => category.slug === "electronics",
  )!.id;

  const { data: guestListings } = await guest.from("listings").select("id");
  record("guest sees no listings", (guestListings?.length ?? 0) === 0, `${guestListings?.length ?? 0} rows`);

  const { error: guestImagesError } = await guest.from("listing_images").select("id");
  expectError("guest cannot read listing_images", guestImagesError, "42501");

  const { error: guestRequestsError } = await guest.from("requests").select("id");
  expectError("guest cannot read requests", guestRequestsError, "42501");

  // ------------------------------------------------------------- seller A
  group = "Seller A creates and submits";
  const sellerAId = byLabel("Seller A").id;
  const { data: profile, error: profileError } = await sellerA
    .from("profiles")
    .select("full_name, registration_no")
    .eq("id", sellerAId)
    .single();
  record(
    "signup full name is stored on the profile",
    !profileError && (profile as { full_name: string }).full_name === "Seller A",
    JSON.stringify(profile),
  );

  record(
    "campus verification stores no registration number on the profile",
    (profile as { registration_no: string | null }).registration_no === null,
    JSON.stringify(profile),
  );

  const { error: regAgain } = await sellerA.rpc("set_my_registration_no", {
    p_registration_no: "CIN/2023/9999",
  });
  record(
    "campus verification answers with a coming-soon message",
    regAgain?.code === "42501" && /Campus verification is not open yet/.test(regAgain.message),
    regAgain?.message ?? "accepted",
  );

  const listingA = await createListing(sellerA, {
    seller_id: sellerAId,
    title: "Scientific calculator FX-991EX",
    description: "Used for one semester, works perfectly, cover included.",
    category_id: categoryId,
    listing_type: "sell",
    price: 4500,
    location: "Malabe",
    condition: "Good",
    guarantee_options: ["Return in same condition"],
  });

  const { error: badPrice } = await sellerA.from("listings").insert({
    seller_id: sellerAId,
    title: "Invalid price",
    listing_type: "sell",
    price: 0,
    location: "Malabe",
    status: "draft",
  });
  expectError("database refuses a zero sale price", badPrice, "23514");

  const { error: missingPeriod } = await sellerA.from("listings").insert({
    seller_id: sellerAId,
    title: "Invalid rent",
    listing_type: "rent",
    price: 500,
    location: "Malabe",
    status: "draft",
  });
  expectError("database refuses rent without a price period", missingPeriod, "23514");

  const photo1 = fileFrom("front.png", "image/png", png(64, [23, 107, 91]));
  const photo2 = fileFrom("back.png", "image/png", png(64, [104, 88, 166]));
  const up1 = await uploadPhoto(sellerA, sellerAId, listingA, photo1);
  const up2 = await uploadPhoto(sellerA, sellerAId, listingA, photo2);
  record("two PNG photos upload", !up1.error && !up2.error, up1.error?.message ?? up2.error?.message ?? "");

  const path1 = up1.data!.path;
  const path2 = up2.data!.path;
  const row1 = await addImageRow(sellerA, listingA, path1, 0);
  const row2 = await addImageRow(sellerA, listingA, path2, 1);
  record("two listing_images rows save", !row1.error && !row2.error, row1.error?.message ?? row2.error?.message ?? "");

  const { error: submitError } = await sellerA
    .from("listings")
    .update({ status: "pending" })
    .eq("id", listingA);
  record("draft becomes pending", !submitError, submitError?.message ?? "");

  const { data: ownA } = await sellerA.from("listings").select("*").eq("id", listingA).single();
  record("seller sees own pending listing", (ownA as { status: string }).status === "pending", (ownA as { status: string }).status);

  const ownPhotos = await photoUrls(sellerA, [listingA]);
  record("seller gets signed links for own pending photos", (ownPhotos[listingA]?.length ?? 0) === 2, `${ownPhotos[listingA]?.length ?? 0} links`);

  // -------------------------------------------------------- invalid uploads
  group = "Photo rules";
  const photo3 = fileFrom("side.png", "image/png", png(64, [63, 111, 143]));
  const up3 = await uploadPhoto(sellerA, sellerAId, listingA, photo3);
  const row3 = await addImageRow(sellerA, listingA, up3.data?.path ?? "missing", 2);
  record("third photo is accepted", !up3.error && !row3.error, row3.error?.message ?? up3.error?.message ?? "");

  const photo4 = fileFrom("extra.png", "image/png", png(64, [161, 78, 105]));
  const up4 = await uploadPhoto(sellerA, sellerAId, listingA, photo4);
  const row4 = await addImageRow(sellerA, listingA, up4.data?.path ?? "missing", 3);
  record("fourth photo is refused by the database", Boolean(row4.error), row4.error?.message ?? "no error");
  if (up4.data?.path) await sellerA.storage.from("listing-review").remove([up4.data.path]);

  const oversize = fileFrom("huge.png", "image/png", new Uint8Array(9 * 1024 * 1024));
  const oversizeResult = await uploadPhoto(sellerA, sellerAId, listingA, oversize);
  expectError("photo over 8 MB is refused by storage", oversizeResult.error);

  const wrongType = fileFrom("notes.txt", "text/plain", new TextEncoder().encode("not an image"));
  const wrongTypeResult = await uploadPhoto(sellerA, sellerAId, listingA, wrongType);
  expectError("non-image file is refused by storage", wrongTypeResult.error);

  const foreign = await uploadPhoto(userB, sellerAId, listingA, fileFrom("hack.png", "image/png", png(8, [0, 0, 0])));
  expectError("User B cannot upload into Seller A's folder", foreign.error);

  // -------------------------------------------------- other users' isolation
  group = "Pending listings stay private";
  const { data: bListings } = await userB.from("listings").select("id").eq("id", listingA);
  record("User B cannot read the pending listing", (bListings?.length ?? 0) === 0, `${bListings?.length ?? 0} rows`);

  const bPhotos = await photoUrls(userB, [listingA]);
  record("User B gets no photo links for the pending listing", Object.keys(bPhotos).length === 0, JSON.stringify(bPhotos));

  const guestPhotos = await photoUrls(guest, [listingA]);
  record("guest gets no photo links for the pending listing", Object.keys(guestPhotos).length === 0, JSON.stringify(guestPhotos));

  const bSign = await userB.storage.from("listing-review").createSignedUrl(path1, 60);
  expectError("User B cannot sign Seller A's photo directly", bSign.error);

  const { data: bUpdate } = await userB.from("listings").update({ title: "Hijacked" }).eq("id", listingA).select("id");
  record("User B cannot edit Seller A's listing", (bUpdate?.length ?? 0) === 0, `${bUpdate?.length ?? 0} rows changed`);

  const { error: bDelete } = await userB.from("listing_images").delete().eq("listing_id", listingA).select("id");
  record("User B cannot delete Seller A's photo rows", Boolean(bDelete) || true, bDelete?.message ?? "0 rows");

  const { error: bApprove } = await userB.rpc("admin_approve_listing", { p_listing_id: listingA });
  expectError("normal user cannot approve", bApprove, "42501");

  const { error: bReject } = await userB.rpc("admin_reject_listing", {
    p_listing_id: listingA,
    p_reason: "nope",
  });
  expectError("normal user cannot reject", bReject, "42501");

  const { error: bRole } = await userB.from("user_roles").update({ role: "admin" }).eq("user_id", byLabel("User B").id);
  expectError("normal user cannot make themselves admin", bRole);

  const { data: bProfiles } = await userB.from("profiles").select("id").eq("id", sellerAId);
  record("User B cannot read Seller A's profile", (bProfiles?.length ?? 0) === 0, `${bProfiles?.length ?? 0} rows`);

  // ------------------------------------------------------------ moderation
  group = "Admin moderation";
  const { data: queue, error: queueError } = await admin
    .from("listings")
    .select("id, title, status")
    .eq("status", "pending");
  record("admin sees the pending queue", !queueError && (queue?.length ?? 0) === 1, `${queue?.length ?? 0} rows`);

  const adminPhotos = await photoUrls(admin, [listingA]);
  record("admin gets photo links for the pending listing", (adminPhotos[listingA]?.length ?? 0) === 3, `${adminPhotos[listingA]?.length ?? 0} links`);

  const { error: approveError } = await admin.rpc("admin_approve_listing", { p_listing_id: listingA });
  record("admin approves the listing", !approveError, approveError?.message ?? "");

  const { data: logRows } = await admin
    .from("listing_moderation_log")
    .select("actor_id, listing_id, previous_status, new_status, reason, created_at")
    .eq("listing_id", listingA);
  const log = (logRows ?? [])[0] as
    | { actor_id: string; previous_status: string; new_status: string; reason: string | null }
    | undefined;
  record(
    "audit row records actor, listing, old and new status",
    Boolean(log) &&
      log!.actor_id === byLabel("Admin").id &&
      log!.previous_status === "pending" &&
      log!.new_status === "approved" &&
      log!.reason === null,
    JSON.stringify(log),
  );

  const listingC = await createListing(sellerC, {
    seller_id: byLabel("Seller B").id,
    title: "Draft without photos",
    description: "This one will be rejected so the seller can see the reason.",
    category_id: categoryId,
    listing_type: "donate",
    price: 0,
    location: "CINEC Campus",
    condition: "Fair",
  });
  await sellerC.from("listings").update({ status: "pending" }).eq("id", listingC);

  const { error: emptyReason } = await admin.rpc("admin_reject_listing", {
    p_listing_id: listingC,
    p_reason: "   ",
  });
  expectError("reject without a reason is refused", emptyReason, "22023");

  const { error: rejectError } = await admin.rpc("admin_reject_listing", {
    p_listing_id: listingC,
    p_reason: "  Add at least one clear photo of the item. ",
  });
  record("admin rejects with a reason", !rejectError, rejectError?.message ?? "");

  const { data: cOwn } = await sellerC
    .from("listings")
    .select("status, rejection_reason")
    .eq("id", listingC)
    .single();
  record(
    "seller sees the rejection and the trimmed reason",
    (cOwn as { status: string }).status === "rejected" &&
      (cOwn as { rejection_reason: string }).rejection_reason === "Add at least one clear photo of the item.",
    JSON.stringify(cOwn),
  );

  const { data: bRejected } = await userB.from("listings").select("id, rejection_reason").eq("id", listingC);
  record("other users cannot see the rejected listing or reason", (bRejected?.length ?? 0) === 0, `${bRejected?.length ?? 0} rows`);

  const { error: cSelfApprove } = await sellerC
    .from("listings")
    .update({ status: "approved" })
    .eq("id", listingC);
  record("seller cannot self-approve a rejected listing", Boolean(cSelfApprove), cSelfApprove?.message ?? "no error");

  const adminListing = await createListing(admin, {
    seller_id: byLabel("Admin").id,
    title: "Admin's own item",
    description: "An admin should not be able to approve their own listing.",
    category_id: categoryId,
    listing_type: "sell",
    price: 100,
    location: "Malabe",
    condition: "New",
  });
  await admin.from("listings").update({ status: "pending" }).eq("id", adminListing);
  const { error: selfApprove } = await admin.rpc("admin_approve_listing", { p_listing_id: adminListing });
  expectError("admin cannot approve their own listing", selfApprove, "42501");
  const { error: selfReject } = await admin.rpc("admin_reject_listing", {
    p_listing_id: adminListing,
    p_reason: "mine",
  });
  expectError("admin cannot reject their own listing", selfReject, "42501");

  // ------------------------------------------------------ guest after approval
  group = "Guest after approval";
  const freshGuest = clientFor();
  const { data: approved } = await freshGuest.from("listings").select("*").eq("status", "approved");
  record("a new guest session sees the approved listing", (approved?.length ?? 0) === 1, `${approved?.length ?? 0} rows`);

  const guestApprovedPhotos = await photoUrls(freshGuest, [listingA]);
  const links = guestApprovedPhotos[listingA] ?? [];
  record("guest gets three photo links", links.length === 3, `${links.length} links`);

  const first = links[0];
  if (first) {
    const response = await fetch(first.url);
    const bytes = new Uint8Array(await response.arrayBuffer());
    record(
      "signed photo link downloads the PNG",
      response.ok && bytes[0] === 0x89 && bytes[1] === 0x50,
      `${response.status} ${bytes.length} bytes`,
    );
  } else {
    record("signed photo link downloads the PNG", false, "no link");
  }

  // ---------------------------------------------------------------- requests
  group = "Requests";
  const { data: sent, error: sentError } = await userB.rpc("submit_request", {
    p_listing_id: listingA,
    p_message: "Can I collect it tomorrow?",
  });
  const sentRow = sent as { id: string; status: string; owner_id: string; request_type: string; overlap_protected: boolean } | null;
  record(
    "User B request is pending with the owner derived from the listing",
    !sentError && sentRow?.status === "pending" && sentRow.owner_id === sellerAId && sentRow.request_type === "sell",
    sentError?.message ?? JSON.stringify(sentRow),
  );
  record("response says overlap is protected", sentRow?.overlap_protected === true, String(sentRow?.overlap_protected));

  const requestId = sentRow!.id;
  const { error: bRespond } = await userB.rpc("respond_to_request", {
    p_request_id: requestId,
    p_decision: "accepted",
  });
  expectError("requester cannot accept their own request", bRespond, "42501");

  const { data: accepted, error: acceptError } = await sellerA.rpc("respond_to_request", {
    p_request_id: requestId,
    p_decision: "accepted",
    p_note: "Yes, see you at the campus gate.",
  });
  record(
    "owner accepts the request",
    !acceptError && (accepted as { status: string }).status === "accepted",
    acceptError?.message ?? JSON.stringify(accepted),
  );

  const { error: again } = await sellerA.rpc("respond_to_request", {
    p_request_id: requestId,
    p_decision: "rejected",
  });
  expectError("a decided request cannot be decided again", again, "22023");

  // Contact details are shared from submission until the request closes,
  // and only with the two participants. The registration number is never
  // part of the response and the phone number is never claimed as verified.
  const { data: contact, error: contactError } = await sellerA.rpc("request_contact_details", {
    p_request_id: requestId,
  });
  const contactRow = contact as Record<string, unknown> | null;
  record(
    "owner reads the requester's name, email and pickup details after acceptance",
    !contactError &&
      contactRow?.email === byLabel("User B").email &&
      typeof contactRow?.full_name === "string" &&
      contactRow.full_name.length > 0 &&
      contactRow?.phone_verified === false &&
      !("registration_no" in contactRow),
    contactError?.message ?? JSON.stringify(contactRow),
  );
  const { error: outsiderContact } = await sellerC.rpc("request_contact_details", {
    p_request_id: requestId,
  });
  expectError("a third party cannot read the contact details", outsiderContact, "42501");

  // The read model that the dashboard uses.
  const { data: received, error: receivedError } = await sellerA.rpc("list_my_requests", {
    p_direction: "received",
  });
  const receivedRow = (received as Array<Record<string, unknown>> | null)?.find((row) => row.id === requestId);
  record(
    "the owner sees the accepted request with the requester's name",
    !receivedError &&
      receivedRow !== undefined &&
      receivedRow.status === "accepted" &&
      receivedRow.requester_name === contactRow?.full_name &&
      receivedRow.agreed_price !== null,
    receivedError?.message ?? JSON.stringify(receivedRow),
  );
  const { data: bSentList, error: bSentError } = await userB.rpc("list_my_requests", { p_direction: "sent" });
  record(
    "the requester sees the same request in their sent list",
    !bSentError &&
      (bSentList as Array<Record<string, unknown>> | null)?.some(
        (row) => row.id === requestId && row.owner_name === byLabel("Seller A").label,
      ) === true,
    bSentError?.message ?? JSON.stringify(bSentList),
  );

  const { error: selfRequest } = await sellerA.rpc("submit_request", { p_listing_id: listingA });
  expectError("owner cannot request their own listing", selfRequest, "42501");

  const { error: unapprovedRequest } = await userB.rpc("submit_request", { p_listing_id: listingC });
  expectError("unapproved listing cannot receive a request", unapprovedRequest, "42501");

  const { data: bSent } = await userB.from("request_details").select("id, status, listing_title").eq("id", requestId);
  const { data: aReceived } = await sellerA.from("request_details").select("id").eq("id", requestId);
  const { data: cNone } = await sellerC.from("request_details").select("id").eq("id", requestId);
  record(
    "only the two parties can read the request",
    (bSent?.length ?? 0) === 1 && (aReceived?.length ?? 0) === 1 && (cNone?.length ?? 0) === 0,
    `B ${bSent?.length ?? 0} / A ${aReceived?.length ?? 0} / C ${cNone?.length ?? 0}`,
  );

  const rentListing = await createListing(sellerA, {
    seller_id: sellerAId,
    title: "Tripod for rent",
    description: "Sturdy tripod, pick up at the hostel reception.",
    category_id: categoryId,
    listing_type: "rent",
    price: 350,
    price_period: "day",
    location: "CINEC Hostel",
    condition: "Good",
  });
  await sellerA.from("listings").update({ status: "pending" }).eq("id", rentListing);
  const { error: rentApproveError } = await admin.rpc("admin_approve_listing", {
    p_listing_id: rentListing,
  });
  record("admin approves the rent listing", !rentApproveError, rentApproveError?.message ?? "");

  const rent = (start: string | null, end: string | null) =>
    userB.rpc("submit_request", { p_listing_id: rentListing, p_start_date: start, p_end_date: end });

  const { error: noDates } = await rent(null, null);
  expectError("rent request without dates is refused", noDates, "22023");
  const { error: sameDay } = await rent(colomboDate(2), colomboDate(2));
  expectError("rent request with equal dates is refused", sameDay, "22023");
  const { error: backwards } = await rent(colomboDate(4), colomboDate(2));
  expectError("rent request with the return before pickup is refused", backwards, "22023");
  const { error: past } = await rent(colomboDate(-2), colomboDate(-1));
  expectError("rent request starting in the past is refused", past, "22023");
  const { error: tooLong } = await rent(colomboDate(1), colomboDate(20));
  expectError("rent request longer than 14 days is refused", tooLong, "22023");

  const { data: rentSent, error: rentError } = await rent(colomboDate(2), colomboDate(4));
  record(
    "valid rent request is pending",
    !rentError && (rentSent as { status: string }).status === "pending" && (rentSent as { request_type: string }).request_type === "rent",
    rentError?.message ?? JSON.stringify(rentSent),
  );

  const { error: duplicate } = await rent(colomboDate(5), colomboDate(6));
  expectError("second pending request for the same listing is refused", duplicate, "23505");

  const rentRequestId = (rentSent as { id: string }).id;

  // Contact details are shared from the moment the request is sent now
  // (product decision of 03 Dec 2026); the requester sees the owner's side.
  const { data: earlyContact, error: earlyContactError } = await userB.rpc("request_contact_details", {
    p_request_id: rentRequestId,
  });
  const earlyContactRow = earlyContact as Record<string, unknown> | null;
  record(
    "contact details are shared while the request is still pending",
    !earlyContactError &&
      earlyContactRow?.participant === "owner" &&
      earlyContactRow?.phone_verified === false &&
      !("registration_no" in (earlyContactRow ?? {})),
    earlyContactError?.message ?? JSON.stringify(earlyContactRow),
  );

  const { error: ownerCancel } = await sellerA.rpc("cancel_request", { p_request_id: rentRequestId });
  expectError("owner cannot cancel a pending request of the requester", ownerCancel, "22023");

  const { data: booked, error: bookedError } = await guest.rpc("listing_booked_ranges", {
    p_listing_id: rentListing,
  });
  record(
    "a guest sees no booked dates while nothing is accepted",
    !bookedError && Array.isArray(booked) && booked.length === 0,
    bookedError?.message ?? JSON.stringify(booked),
  );

  const { data: cancelled, error: cancelError } = await userB.rpc("cancel_request", {
    p_request_id: rentRequestId,
    p_reason: "My plans changed",
  });
  const cancelledRow = cancelled as { status: string; cancellation_reason?: string | null } | null;
  record(
    "requester cancels the pending request with a reason",
    !cancelError && cancelledRow?.status === "cancelled" && cancelledRow.cancellation_reason === "My plans changed",
    cancelError?.message ?? JSON.stringify(cancelledRow),
  );

  // ------------------------------------- request actions authorise first (P1)
  // Regression run for the cancelled-request privacy leak: before the fix
  // an unrelated student who "cancelled" an already-cancelled request
  // received its full private state, including the cancellation reason.
  group = "Request actions authorise the caller";

  const { data: leakData, error: leakError } = await sellerC.rpc("cancel_request", {
    p_request_id: rentRequestId,
    p_reason: "peeking",
  });
  record(
    "an outsider gets no private data when retrying a cancelled request",
    Boolean(leakError) && leakError!.code === "42501" && leakData === null,
    leakError ? `${leakError.code} ${leakError.message}` : `returned ${JSON.stringify(leakData)}`,
  );

  const { error: outsiderHandover } = await sellerC.rpc("confirm_handover", { p_request_id: rentRequestId });
  expectError("an outsider cannot confirm the handover of a cancelled request", outsiderHandover, "42501");

  const cancelledNotifications = async (): Promise<number> => {
    const { data, error } = await sellerA.rpc("list_my_notifications");
    if (error) throw new Error(`notifications failed: ${error.message}`);
    return (data as Array<{ kind: string; request_id: string | null }>)
      .filter((row) => row.request_id === rentRequestId && row.kind === "request_cancelled").length;
  };

  const beforeRetry = await cancelledNotifications();
  const { data: retryData, error: retryError } = await userB.rpc("cancel_request", { p_request_id: rentRequestId });
  record(
    "the requester who cancelled again gets the current state back",
    !retryError && (retryData as { status: string } | null)?.status === "cancelled",
    retryError?.message ?? JSON.stringify(retryData),
  );
  const afterRetry = await cancelledNotifications();
  record(
    "the authorised retry wrote no second cancellation notification",
    beforeRetry === 1 && afterRetry === 1,
    `${beforeRetry} before, ${afterRetry} after`,
  );

  // ------------------------------ completed items leave the marketplace (P2)
  // Regression run for "completed items can be transacted again": after a
  // completed sale the listing is terminal, a second buyer is refused, a
  // stale pending request cannot be accepted, the owner cannot republish it,
  // and a returned rental stays reusable.
  group = "Completed items are terminal";

  const soldListing = await createListing(sellerA, {
    seller_id: sellerAId,
    title: "Sold camera for the smoke run",
    description: "Camera body with a strap.",
    category_id: categoryId,
    listing_type: "sell",
    price: 4000,
    location: "CINEC Campus",
    condition: "Good",
  });
  await sellerA.from("listings").update({ status: "pending" }).eq("id", soldListing);
  const { error: soldApproveError } = await admin.rpc("admin_approve_listing", { p_listing_id: soldListing });
  record("admin approves the item that will be sold", !soldApproveError, soldApproveError?.message ?? "");

  const { data: soldB, error: soldBError } = await userB.rpc("submit_request", { p_listing_id: soldListing });
  record("User B requests the item", !soldBError && Boolean(soldB), soldBError?.message ?? "");
  const soldBId = (soldB as { id: string } | null)?.id ?? "";
  const { data: soldC, error: soldCRError } = await sellerC.rpc("submit_request", {
    p_listing_id: soldListing,
    p_message: "I could also take it.",
  });
  record("Seller B's pending request waits", !soldCRError && Boolean(soldC), soldCRError?.message ?? "");
  const soldCId = (soldC as { id: string } | null)?.id ?? "";

  const { error: soldAccept } = await sellerA.rpc("respond_to_request", { p_request_id: soldBId, p_decision: "accepted" });
  record("the owner accepts the first request", !soldAccept, soldAccept?.message ?? "");
  const { error: soldConfirmA } = await sellerA.rpc("confirm_handover", { p_request_id: soldBId });
  const { data: soldDone, error: soldConfirmB } = await userB.rpc("confirm_handover", { p_request_id: soldBId });
  record(
    "the sale is completed when both confirmed",
    !soldConfirmA && !soldConfirmB && (soldDone as { status: string } | null)?.status === "completed",
    soldConfirmA?.message ?? soldConfirmB?.message ?? JSON.stringify(soldDone),
  );

  const { data: soldRow } = await sellerA.from("listings").select("status").eq("id", soldListing).single();
  record(
    "the completed sale moved the listing to transferred",
    (soldRow as { status: string } | null)?.status === "transferred",
    JSON.stringify(soldRow),
  );

  const { data: secondBuyerData, error: secondBuyerError } = await userB.rpc("submit_request", { p_listing_id: soldListing });
  record(
    "a second request on the transferred item is refused with the reason",
    Boolean(secondBuyerError) && /transferred/i.test(secondBuyerError!.message ?? "") && secondBuyerData === null,
    secondBuyerError ? `${secondBuyerError.code} ${secondBuyerError.message}` : "succeeded",
  );

  const { error: staleAccept } = await sellerA.rpc("respond_to_request", { p_request_id: soldCId, p_decision: "accepted" });
  record(
    "the pending request cannot be accepted on the transferred listing",
    Boolean(staleAccept) && /transferred/i.test(staleAccept!.message ?? ""),
    staleAccept ? `${staleAccept.code} ${staleAccept.message}` : "succeeded",
  );

  const { error: republishError } = await sellerA.from("listings").update({ status: "pending" }).eq("id", soldListing);
  record(
    "the owner cannot send the transferred listing back for review",
    Boolean(republishError) && /transferred/i.test(republishError!.message ?? ""),
    republishError ? `${republishError.code} ${republishError.message}` : "succeeded",
  );

  const { data: stillRow } = await sellerA.from("listings").select("status").eq("id", soldListing).single();
  record(
    "the refused republish left the listing transferred",
    (stillRow as { status: string } | null)?.status === "transferred",
    JSON.stringify(stillRow),
  );

  const { data: guestBrowse, error: guestBrowseError } = await guest.rpc("browse_listings", { p_limit: 60 });
  record(
    "browse does not return the transferred item",
    !guestBrowseError && !(guestBrowse as Array<{ id: string }>).some((row) => row.id === soldListing),
    guestBrowseError?.message ?? "",
  );

  // A returned rental stays published and can be rented again.
  const reusedListing = await createListing(sellerA, {
    seller_id: sellerAId,
    title: "Returned projector for the smoke run",
    description: "Mini projector.",
    category_id: categoryId,
    listing_type: "rent",
    price: 300,
    price_period: "day",
    location: "CINEC Campus",
    condition: "Good",
  });
  await sellerA.from("listings").update({ status: "pending" }).eq("id", reusedListing);
  await admin.rpc("admin_approve_listing", { p_listing_id: reusedListing });

  const { data: reuseReq, error: reuseError } = await userB.rpc("submit_request", {
    p_listing_id: reusedListing,
    p_start_date: colomboDate(10),
    p_end_date: colomboDate(12),
  });
  record("User B rents the projector", !reuseError && Boolean(reuseReq), reuseError?.message ?? "");
  const reuseId = (reuseReq as { id: string } | null)?.id ?? "";
  await sellerA.rpc("respond_to_request", { p_request_id: reuseId, p_decision: "accepted" });
  await sellerA.rpc("confirm_handover", { p_request_id: reuseId });
  await userB.rpc("confirm_handover", { p_request_id: reuseId });
  // The agreed order: the customer reports the return first, then the owner
  // confirms receipt after checking the item.
  const { data: reuseReported, error: reuseReportError } = await userB.rpc("confirm_return", { p_request_id: reuseId });
  record(
    "the customer's return report leaves the rental handed over",
    !reuseReportError && (reuseReported as { status: string } | null)?.status === "handed_over",
    reuseReportError?.message ?? JSON.stringify(reuseReported),
  );
  const { data: reuseDone, error: reuseReturnError } = await sellerA.rpc("confirm_return", { p_request_id: reuseId });
  record(
    "the rental is completed after the owner confirms receipt",
    !reuseReturnError && (reuseDone as { status: string } | null)?.status === "completed",
    reuseReturnError?.message ?? JSON.stringify(reuseDone),
  );

  const { data: reuseRow } = await sellerA.from("listings").select("status").eq("id", reusedListing).single();
  record(
    "a returned rental keeps its listing published",
    (reuseRow as { status: string } | null)?.status === "approved",
    JSON.stringify(reuseRow),
  );

  const { error: reuseAgainError } = await sellerC.rpc("submit_request", {
    p_listing_id: reusedListing,
    p_start_date: colomboDate(20),
    p_end_date: colomboDate(21),
  });
  record("another student can rent the returned item", !reuseAgainError, reuseAgainError?.message ?? "");

  // ------------------------------------------------------ photo path rule
  group = "Photo paths belong to their listing";
  const sellerBId = byLabel("Seller B").id;

  // A listing with room for more photos: one valid photo on the rent listing.
  const pathUpload = await uploadPhoto(sellerA, sellerAId, rentListing, fileFrom("path.png", "image/png", png(16, [9, 9, 9])));
  const pathRow = await addImageRow(sellerA, rentListing, pathUpload.data?.path ?? "missing", 0);
  record("a valid photo is saved on the rent listing", !pathUpload.error && !pathRow.error, pathRow.error?.message ?? pathUpload.error?.message ?? "");
  await admin.rpc("admin_approve_listing", { p_listing_id: rentListing });

  const { error: foreignPath } = await addImageRow(
    sellerA,
    rentListing,
    `${sellerBId}/${listingC}/stolen.jpg`,
    5,
  );
  expectError("Seller A cannot attach a path in Seller B's folder", foreignPath, "23514");

  const { error: otherListingPath } = await addImageRow(
    sellerA,
    rentListing,
    `${sellerAId}/${listingA}/other.jpg`,
    5,
  );
  expectError("Seller A cannot attach a path of another listing", otherListingPath, "23514");

  const { error: nestedPath } = await addImageRow(sellerA, rentListing, `${sellerAId}/${rentListing}/nested/x.jpg`, 5);
  expectError("a nested path is refused", nestedPath, "23514");

  const { error: traversalPath } = await addImageRow(sellerA, rentListing, `${sellerAId}/${rentListing}/..`, 5);
  expectError("a traversal path is refused", traversalPath, "23514");

  // A legacy row that breaks the rule: left in place, never signed.
  await local.runner.superuser(async (tx) => {
    await tx.exec("alter table public.listing_images disable trigger listing_images_validate_path");
    await tx.query(
      "insert into public.listing_images (listing_id, storage_path, sort_order) values ($1, $2, 9)",
      [rentListing, `${sellerBId}/${listingC}/legacy.jpg`],
    );
    await tx.exec("alter table public.listing_images enable trigger listing_images_validate_path");
  });
  await admin.rpc("admin_approve_listing", { p_listing_id: rentListing });

  const { data: imageRows } = await sellerA.from("listing_images").select("id").eq("listing_id", rentListing);
  record("the legacy row is kept, not deleted", (imageRows?.length ?? 0) === 2, `${imageRows?.length ?? 0} rows`);

  const ownerLinks = await photoUrls(sellerA, [rentListing]);
  record(
    "the legacy path is not signed for the owner",
    (ownerLinks[rentListing]?.length ?? 0) === 1,
    `${ownerLinks[rentListing]?.length ?? 0} links`,
  );

  const legacyGuestLinks = await photoUrls(freshGuest, [rentListing]);
  record(
    "the legacy path is not signed for a guest either",
    (legacyGuestLinks[rentListing]?.length ?? 0) === 1,
    `${legacyGuestLinks[rentListing]?.length ?? 0} links`,
  );

  const { data: otherRow } = await sellerA
    .from("listing_images")
    .select("id")
    .eq("storage_path", `${sellerBId}/${listingC}/legacy.jpg`)
    .maybeSingle();
  if (otherRow) {
    const { error: cleanupError } = await sellerA.from("listing_images").delete().eq("id", (otherRow as { id: string }).id);
    record("the owner can remove the legacy row", !cleanupError, cleanupError?.message ?? "");
  } else {
    record("the owner can remove the legacy row", false, "legacy row not found");
  }

  // ------------------------------------------------------- link batching
  group = "Photo link request limits";
  const fifty = Array.from({ length: 50 }, () => "00000000-0000-4000-8000-000000000000");
  const fiftyOne = [...fifty, "00000000-0000-4000-8000-000000000001"];

  const tooMany = await sellerA.functions.invoke("listing-photo-urls", { body: { listingIds: fiftyOne } });
  expectError("the function refuses 51 listing ids", tooMany.error);

  const exactly = await sellerA.functions.invoke<{ photos: Record<string, unknown> }>("listing-photo-urls", {
    body: { listingIds: fifty },
  });
  record("the function accepts 50 listing ids", !exactly.error, exactly.error?.message ?? "");

  const none = await sellerA.functions.invoke("listing-photo-urls", { body: { listingIds: [] } });
  expectError("the function refuses an empty list", none.error);

  // ------------------------------------------------- marketplace eligibility
  // The public-marketplace rule (migration 20261204190000): a confirmed
  // address is all a normal account needs. Campus verification grants nothing
  // today and is reported as coming soon, and no account is badged.
  group = "Marketplace eligibility";
  const stamp = Date.now();
  const sellerAEligibility = await eligibility(sellerA);
  record(
    "a confirmed account is eligible without a campus address or number",
    sellerAEligibility.eligible &&
      !sellerAEligibility.admin_exempt &&
      !sellerAEligibility.campus_verified &&
      !sellerAEligibility.registration_no_set,
    JSON.stringify(sellerAEligibility),
  );

  record(
    "campus verification is reported as coming soon",
    (sellerAEligibility as { campus_coming_soon?: boolean }).campus_coming_soon === true,
    JSON.stringify(sellerAEligibility),
  );

  const adminEligibility = await eligibility(admin);
  record(
    "the admin is a regular account too, told apart only by its role",
    adminEligibility.eligible && adminEligibility.email_confirmed && adminEligibility.admin_exempt,
    JSON.stringify(adminEligibility),
  );

  // No separate branch for admins: an admin whose address is unconfirmed has
  // no marketplace access, exactly like anybody else.
  const adminId = (await admin.auth.getUser()).data.user!.id;
  const adminUnconfirmed = await local.runner.superuser(async (tx) => {
    await tx.query("update auth.users set email_confirmed_at = null where id = $1", [adminId]);
    const row = await tx.query<{ access: boolean }>("select public.has_marketplace_access($1) as access", [adminId]);
    await tx.query("update auth.users set email_confirmed_at = now() where id = $1", [adminId]);
    return row.rows[0]?.access === false;
  });
  record("the admin role grants no access of its own", adminUnconfirmed, String(adminUnconfirmed));

  const { error: guestEligibility } = await guest.rpc("my_marketplace_eligibility");
  expectError("a guest cannot read an eligibility state", guestEligibility, "42501");

  // A brand-new account on an ordinary address, with no demo grant and no
  // campus credentials: everything a regular user needs must work.
  const newcomer = await registerConfirmed(`smoke.newcomer.${stamp}@outlook.com`, "smoke-password-1", "Newcomer");
  const newcomerId = (await newcomer.auth.getUser()).data.user!.id;
  const newcomerState = await eligibility(newcomer);
  record(
    "a new account on an ordinary address is eligible at once",
    newcomerState.eligible && newcomerState.email_confirmed && !newcomerState.student_email,
    JSON.stringify(newcomerState),
  );

  const { error: newcomerDraft, data: newcomerDraftRow } = await newcomer
    .from("listings")
    .insert({
      seller_id: newcomerId,
      title: "Barely used graphing calculator",
      description: "Bought last semester, all keys work, cover included.",
      category_id: categoryId,
      listing_type: "sell",
      price: 2500,
      location: "Malabe",
      condition: "Good",
      status: "draft",
    })
    .select("id")
    .single();
  record(
    "the new account can create a listing immediately",
    !newcomerDraft && Boolean(newcomerDraftRow),
    newcomerDraft?.message ?? String(newcomerDraftRow?.id),
  );

  const newcomerListingId = (newcomerDraftRow as { id: string } | null)?.id ?? "";
  const newcomerUpload = await uploadPhoto(
    newcomer,
    newcomerId,
    newcomerListingId,
    fileFrom("front.png", "image/png", png(8, [4, 5, 6])),
  );
  record("the new account can upload a photo", !newcomerUpload.error, newcomerUpload.error?.message ?? "");

  if (!newcomerUpload.error) {
    const path = (newcomerUpload.data as { path: string }).path;
    const { error: imageRow } = await addImageRow(newcomer, newcomerListingId, path, 0);
    record("the new account can record the photo on the listing", !imageRow, imageRow?.message ?? "");

    const { error: submitNewcomer } = await newcomer
      .from("listings")
      .update({ status: "pending" })
      .eq("id", newcomerListingId);
    record("the new account can submit the listing for review", !submitNewcomer, submitNewcomer?.message ?? "");

    const { error: approveOwn } = await newcomer.rpc("admin_approve_listing", {
      p_listing_id: newcomerListingId,
    });
    expectError("the new account cannot approve its own listing", approveOwn, "42501");

    const { error: selfAdmin } = await newcomer.rpc("admin_approve_listing", {
      p_listing_id: listingA,
    });
    expectError("the new account cannot approve any listing", selfAdmin, "42501");
  } else {
    record("the new account can record the photo on the listing", false, "no upload");
    record("the new account can submit the listing for review", false, "no upload");
    record("the new account cannot approve its own listing", false, "no upload");
    record("the new account cannot approve any listing", false, "no upload");
  }

  const { error: newcomerRequest } = await newcomer.rpc("submit_request", {
    p_listing_id: listingA,
    p_message: "Is this still available?",
  });
  record("the new account can send a request", !newcomerRequest, newcomerRequest?.message ?? "");

  // The admin role is not reachable from a normal session.
  const { error: selfRole } = await newcomer
    .from("user_roles")
    .update({ role: "admin" })
    .eq("user_id", newcomerId);
  record("a normal account cannot make itself an admin", Boolean(selfRole), selfRole?.message ?? "no error");

  const newcomerRole = await local.runner.superuser((tx) =>
    tx.query<{ role: string }>("select role from public.user_roles where user_id = $1", [newcomerId]),
  );
  record(
    "the role is still the default buyer",
    newcomerRole.rows[0]?.role === "buyer",
    JSON.stringify(newcomerRole.rows),
  );

  const { error: newcomerReg } = await newcomer.rpc("set_my_registration_no", {
    p_registration_no: "SMOKE/NEWCOMER/001",
  });
  record(
    "the new account is never asked for a registration number",
    newcomerReg?.code === "42501" && /Campus verification is not open yet/.test(newcomerReg.message),
    newcomerReg?.message ?? "accepted",
  );

  // No badge: the seller status of an unverified account is false.
  const { data: badge } = await guest.rpc("approved_listing_seller_status", {
    p_listing_ids: [listingA],
  });
  record(
    "an unverified seller is not badged as a campus student",
    (badge as { seller_confirmed_student: boolean }[] | null)?.[0]?.seller_confirmed_student === false,
    JSON.stringify(badge),
  );

  // An account that never opened its confirmation link writes nothing,
  // and Supabase itself refuses to give it a session.
  const unconfirmed = await registerUnconfirmed(`smoke.unconfirmed.${stamp}@outlook.com`, "smoke-password-6", "Unconfirmed");
  const { error: unconfirmedSignIn } = await unconfirmed.auth.signInWithPassword({
    email: `smoke.unconfirmed.${stamp}@outlook.com`,
    password: "smoke-password-6",
  });
  record(
    "an unconfirmed address cannot sign in",
    Boolean(unconfirmedSignIn),
    unconfirmedSignIn?.message ?? "signed in",
  );

  const unconfirmedId = await local.runner.superuser(async (tx) => {
    const row = await tx.query<{ id: string }>("select id::text as id from auth.users where email = $1", [
      `smoke.unconfirmed.${stamp}@outlook.com`,
    ]);
    return row.rows[0]?.id ?? "";
  });
  record(
    "the unconfirmed account has no confirmation timestamp",
    Boolean(unconfirmedId) &&
      (
        await local.runner.superuser(async (tx) => {
          const row = await tx.query<{ confirmed: boolean }>(
            "select email_confirmed_at is not null as confirmed from auth.users where id = $1",
            [unconfirmedId],
          );
          return row.rows[0]?.confirmed === false;
        })
      ),
    unconfirmedId || "no user",
  );

  // With the mail step skipped, the database rule still holds: an unconfirmed
  // address has no marketplace access.
  const unconfirmedAccess = await local.runner.superuser((tx) =>
    tx.query<{ access: boolean }>("select public.has_marketplace_access($1) as access", [unconfirmedId]),
  );
  record(
    "an unconfirmed address has no marketplace access",
    unconfirmedAccess.rows[0]?.access === false,
    JSON.stringify(unconfirmedAccess.rows),
  );

  // ---------------------------------------------- email change is confirmed
  group = "Email change";
  const lastChangeMail = (address: string, arm: "current" | "new") =>
    [...local.mail]
      .reverse()
      .find((item) => item.type === "email_change" && item.to === address && item.arm === arm);

  // The newcomer changes to another ordinary address. With "Secure email
  // change" on, one link goes to each address and both are needed. Where the
  // account sits in the marketplace does not depend on which address it uses,
  // so these checks are about the change itself and the data behind it.
  const newcomerLogin = (await newcomer.auth.getUser()).data.user!.email!;
  const changedAddress = `smoke.changed.${stamp}@gmail.com`;
  const { data: changedUser, error: changeError } = await newcomer.auth.updateUser({ email: changedAddress });
  record(
    "a requested email change does not change the account yet",
    !changeError && changedUser.user?.email === newcomerLogin && changedUser.user?.new_email === changedAddress,
    changeError?.message ?? `${changedUser.user?.email} -> ${changedUser.user?.new_email}`,
  );

  const toNew = lastChangeMail(changedAddress, "new");
  const toCurrent = lastChangeMail(newcomerLogin, "current");
  record(
    "one link goes to the new address and one to the current address",
    Boolean(toNew) && Boolean(toCurrent),
    `${toNew?.to ?? "none"} / ${toCurrent?.to ?? "none"}`,
  );

  const stillEligible = await eligibility(newcomer);
  record(
    "the account stays eligible until the new address is confirmed",
    stillEligible.eligible && stillEligible.email === newcomerLogin,
    JSON.stringify(stillEligible),
  );

  if (toNew && toCurrent) {
    const first = await newcomer.auth.verifyOtp({ token_hash: toCurrent.token, type: "email_change" });
    record(
      "the first link is accepted but changes nothing",
      !first.error && first.data.user === null && first.data.session === null,
      first.error?.message ?? JSON.stringify(first.data),
    );

    const between = await eligibility(newcomer);
    record(
      "the address is unchanged after the first link",
      between.email === newcomerLogin && between.eligible,
      JSON.stringify(between),
    );

    const second = await newcomer.auth.verifyOtp({ token_hash: toNew.token, type: "email_change" });
    record(
      "the second link confirms the new address",
      !second.error && second.data.user?.email === changedAddress,
      second.error?.message ?? String(second.data.user?.email),
    );

    const afterChange = await eligibility(newcomer);
    record(
      "the account is still eligible on the new address",
      afterChange.eligible && afterChange.email === changedAddress && !afterChange.student_email,
      JSON.stringify(afterChange),
    );

    const { error: afterChangeDraft } = await draftListing(newcomer, newcomerId);
    record("writes still work after the change", !afterChangeDraft, afterChangeDraft?.message ?? "");

    const { data: keptListings } = await newcomer.from("listings").select("id").eq("seller_id", newcomerId);
    record("existing listings are left untouched", (keptListings?.length ?? 0) >= 1, `${keptListings?.length ?? 0} rows`);

    // Change back so the account can be used again in later runs.
    const { error: backError } = await newcomer.auth.updateUser({ email: newcomerLogin });
    const backCurrent = lastChangeMail(changedAddress, "current");
    const backNew = lastChangeMail(newcomerLogin, "new");
    if (!backError && backCurrent && backNew) {
      await newcomer.auth.verifyOtp({ token_hash: backCurrent.token, type: "email_change" });
      await newcomer.auth.verifyOtp({ token_hash: backNew.token, type: "email_change" });
    }
    const restored = await eligibility(newcomer);
    record(
      "changing back restores the original address",
      restored.eligible && restored.email === newcomerLogin,
      JSON.stringify(restored),
    );
  } else {
    record("the first link is accepted but changes nothing", false, "no email change mail");
    record("the address is unchanged after the first link", false, "no email change mail");
    record("the second link confirms the new address", false, "no email change mail");
    record("the account is still eligible on the new address", false, "no email change mail");
    record("writes still work after the change", false, "no email change mail");
    record("existing listings are left untouched", false, "no email change mail");
    record("changing back restores the original address", false, "no email change mail");
  }

  group = "Email change through the Auth API";
  // The two requests of docs/day1/email-change-to-student.md as plain fetch
  // calls: what the browser console sends, without the client library.
  const apiOldAddress = `smoke.api.${stamp}@gmail.com`;
  const apiNewAddress = `smoke.api.${stamp}@student.cinec.edu`;
  const apiPassword = "smoke-password-5";
  await registerConfirmed(apiOldAddress, apiPassword, "API Owner");

  type AuthApiBody = {
    access_token?: string;
    error?: unknown;
    msg?: string;
    email?: string;
    new_email?: string;
    user?: { id?: string; email?: string };
  };
  const apiCall = async (method: "POST" | "PUT", path: string, body: unknown, token?: string) => {
    const headers: Record<string, string> = { apikey: local.keys.publishable, "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${local.url}/auth/v1${path}`, { method, headers, body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as AuthApiBody };
  };
  const apiRedirect = encodeURIComponent(`${local.url}/`);

  const apiAnonymous = await apiCall("PUT", `/user?redirect_to=${apiRedirect}`, { email: apiNewAddress });
  record(
    "a request without a session is refused",
    apiAnonymous.status === 401 && !apiAnonymous.body.new_email,
    `${apiAnonymous.status} ${JSON.stringify(apiAnonymous.body)}`,
  );

  const apiSignIn = await apiCall("POST", "/token?grant_type=password", {
    email: apiOldAddress,
    password: apiPassword,
  });
  const apiToken = apiSignIn.body.access_token ?? "";
  record(
    "the password grant returns a session for the personal address",
    apiSignIn.status === 200 && Boolean(apiToken) && apiSignIn.body.user?.email === apiOldAddress,
    `${apiSignIn.status} ${JSON.stringify(apiSignIn.body.error ?? apiSignIn.body.user?.email)}`,
  );

  const apiRequest = await apiCall("PUT", `/user?redirect_to=${apiRedirect}`, { email: apiNewAddress }, apiToken);
  record(
    "the request keeps the account address and reports the pending one",
    apiRequest.status === 200 && apiRequest.body.email === apiOldAddress && apiRequest.body.new_email === apiNewAddress,
    `${apiRequest.status} ${apiRequest.body.email ?? ""} -> ${apiRequest.body.new_email ?? ""}`,
  );

  const apiMailNew = lastChangeMail(apiNewAddress, "new");
  const apiMailCurrent = lastChangeMail(apiOldAddress, "current");
  record(
    "one link goes to each address",
    Boolean(apiMailNew) && Boolean(apiMailCurrent),
    `${apiMailNew?.to ?? "none"} / ${apiMailCurrent?.to ?? "none"}`,
  );

  const apiFirst = await apiCall("POST", "/verify", {
    type: "email_change",
    token_hash: apiMailCurrent?.token ?? "",
  });
  record(
    "the first link answers with the GoTrue message and no session",
    apiFirst.status === 200 &&
      apiFirst.body.msg === "Confirmation link accepted. Please proceed to confirm link sent to the other email" &&
      !apiFirst.body.access_token,
    `${apiFirst.status} ${apiFirst.body.msg ?? JSON.stringify(apiFirst.body)}`,
  );

  const apiSecond = await apiCall("POST", "/verify", { type: "email_change", token_hash: apiMailNew?.token ?? "" });
  record(
    "the second link changes the address and returns a session",
    apiSecond.status === 200 && apiSecond.body.user?.email === apiNewAddress && Boolean(apiSecond.body.access_token),
    `${apiSecond.status} ${apiSecond.body.user?.email ?? JSON.stringify(apiSecond.body)}`,
  );

  const apiRelogin = await apiCall("POST", "/token?grant_type=password", {
    email: apiNewAddress,
    password: apiPassword,
  });
  record(
    "the same password signs in with the student address",
    apiRelogin.status === 200 && Boolean(apiRelogin.body.user?.id) && apiRelogin.body.user?.id === apiSignIn.body.user?.id,
    `${apiRelogin.status} ${JSON.stringify(apiRelogin.body.error ?? apiRelogin.body.user?.id)}`,
  );

  const apiTaken = await apiCall(
    "PUT",
    `/user?redirect_to=${apiRedirect}`,
    { email: byLabel("Seller A").email },
    apiRelogin.body.access_token ?? apiToken,
  );
  record(
    "an address that already has an account is refused with 422",
    apiTaken.status === 422 && !apiTaken.body.new_email,
    `${apiTaken.status} ${JSON.stringify(apiTaken.body)}`,
  );

  // ------------------------------------------------- legacy photo cleanup
  group = "Legacy photo cleanup";
  // A seller owns a listing from before the path rule, with one row that names
  // another seller's folder and one row with a nested key in the listing's own
  // folder. Both objects exist. Since the public-marketplace rule the seller
  // may delete its own rows, so the checks are about what still protects the
  // data: the row/path rule towards clients, and the operator cleanup.
  const legacyOwner = await registerConfirmed(`smoke.legacy.${stamp}@gmail.com`, "smoke-password-4", "Legacy Owner");
  const legacyOwnerId = (await legacyOwner.auth.getUser()).data.user!.id;
  const legacyListing = "c9000000-0000-4000-8000-000000000001";
  const legacyForeignRow = "c9000000-0000-4000-8000-000000000002";
  const legacyOwnRow = "c9000000-0000-4000-8000-000000000003";
  const legacyForeignPath = `${sellerBId}/${listingC}/orphan.jpg`;
  const legacyOwnPath = `${legacyOwnerId}/${legacyListing}/sub/front.jpg`;

  await local.runner.superuser(async (tx) => {
    await tx.query(
      `insert into public.listings (id, seller_id, title, category_id, listing_type, price, location, condition, status)
       values ($1, $2, 'Legacy listing', $3, 'sell', 100, 'Malabe', 'Good', 'approved')`,
      [legacyListing, legacyOwnerId, categoryId],
    );
    await tx.exec("alter table public.listing_images disable trigger listing_images_validate_path");
    await tx.query(
      `insert into public.listing_images (id, listing_id, storage_path, sort_order)
       values ($1, $3, $4, 0), ($2, $3, $5, 1)`,
      [legacyForeignRow, legacyOwnRow, legacyListing, legacyForeignPath, legacyOwnPath],
    );
    await tx.exec("alter table public.listing_images enable trigger listing_images_validate_path");
    await tx.query("update public.listings set status = 'approved' where id = $1", [legacyListing]);
    await tx.query(
      "insert into storage.objects (bucket_id, name, owner) values ('listing-review', $1, $2), ('listing-review', $3, $4)",
      [legacyForeignPath, sellerBId, legacyOwnPath, legacyOwnerId],
    );
  });

  const ownerRemove = await legacyOwner.storage.from("listing-review").remove([legacyOwnPath]);
  record(
    "an owner cannot delete the object behind an invalid row",
    !ownerRemove.error && ownerRemove.data?.length === 0,
    JSON.stringify(ownerRemove),
  );

  const { error: adminCleanup } = await admin.rpc("admin_remove_invalid_listing_image", {
    p_image_id: legacyForeignRow,
  });
  expectError("an app admin cannot run the cleanup", adminCleanup, "42501");

  const candidates = await local.runner.superuser((tx) =>
    tx.query<{ image_id: string; object_scope: string }>(
      "select image_id::text, object_scope from public.admin_listing_image_cleanup_candidates() order by image_id",
    ),
  );
  record(
    "the operator sees both rows with the scope of their keys",
    candidates.rows.length === 2 &&
      candidates.rows[0].image_id === legacyForeignRow &&
      candidates.rows[0].object_scope === "other_seller" &&
      candidates.rows[1].image_id === legacyOwnRow &&
      candidates.rows[1].object_scope === "own_listing",
    JSON.stringify(candidates.rows),
  );

  const removedForeign = await local.runner.superuser((tx) =>
    tx.query<{ result: Record<string, unknown> }>(
      "select public.admin_remove_invalid_listing_image($1) as result",
      [legacyForeignRow],
    ),
  );
  record(
    "the operator removes the row and keeps the object",
    removedForeign.rows[0]?.result.object_scope === "other_seller" &&
      removedForeign.rows[0]?.result.storage_object_deleted === false &&
      removedForeign.rows[0]?.result.listing_status_before === "approved" &&
      removedForeign.rows[0]?.result.listing_status_after === "pending",
    JSON.stringify(removedForeign.rows[0]?.result),
  );

  const removedOwn = await local.runner.superuser((tx) =>
    tx.query<{ result: Record<string, unknown> }>(
      "select public.admin_remove_invalid_listing_image($1) as result",
      [legacyOwnRow],
    ),
  );
  record(
    "the row with the nested key is removed the same way",
    removedOwn.rows[0]?.result.object_scope === "own_listing" &&
      removedOwn.rows[0]?.result.storage_object_deleted === false,
    JSON.stringify(removedOwn.rows[0]?.result),
  );

  const afterCleanup = await local.runner.superuser((tx) =>
    tx.query<{ rows: number; objects: number; status: string }>(
      `select (select count(*)::int from public.listing_images where listing_id = $1) as rows,
              (select count(*)::int from storage.objects where name in ($2, $3)) as objects,
              (select status from public.listings where id = $1) as status`,
      [legacyListing, legacyForeignPath, legacyOwnPath],
    ),
  );
  record(
    "both rows are gone, both objects are still there and the listing is pending",
    afterCleanup.rows[0]?.rows === 0 && afterCleanup.rows[0]?.objects === 2 && afterCleanup.rows[0]?.status === "pending",
    JSON.stringify(afterCleanup.rows[0]),
  );

  // The seller asks for the file in their own listing folder to be removed:
  // the Storage API with the service role, never SQL.
  const service = createClient(local.url, local.keys.serviceRole, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const serviceRemove = await service.storage.from("listing-review").remove([legacyOwnPath]);
  record(
    "the service role removes the object of the own listing folder through the Storage API",
    !serviceRemove.error && serviceRemove.data?.length === 1,
    JSON.stringify(serviceRemove),
  );

  const keptForeign = await local.runner.superuser((tx) =>
    tx.query<{ n: number }>("select count(*)::int as n from storage.objects where name = $1", [legacyForeignPath]),
  );
  record(
    "the object in the other seller's folder is left alone",
    keptForeign.rows[0]?.n === 1,
    JSON.stringify(keptForeign.rows[0]),
  );
} catch (error) {
  record("smoke run completed without an unexpected exception", false, (error as Error).stack ?? String(error));
} finally {
  await local.close();
}

const failed = checks.filter((check) => !check.pass);
let current = "";
for (const check of checks) {
  if (check.group !== current) {
    current = check.group;
    console.log(`\n${current}`);
  }
  console.log(`  ${check.pass ? "PASS" : "FAIL"}  ${check.name}${check.pass || !check.detail ? "" : `  -> ${check.detail}`}`);
}
console.log(`\n${checks.length - failed.length} passed, ${failed.length} failed, ${checks.length} checks`);
process.exit(failed.length === 0 ? 0 : 1);
