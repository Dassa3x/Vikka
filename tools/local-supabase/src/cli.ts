/**
 * Starts the local Supabase-compatible server for development and demos.
 *
 *   npm start                       # in-memory database
 *   npm start -- --seed             # also create the four test identities
 *   npm start -- --seed --demo      # plus sample listings made through the API
 *   npm start -- --data-dir .data   # keep the database and photos on disk
 *
 * Test passwords are random per run and printed here only; nothing is written
 * to the repository.
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makePng } from "./png.ts";
import { seedTestIdentities } from "./seed.ts";
import { startLocalSupabase } from "./server.ts";

const args = process.argv.slice(2);
const flag = (name: string): boolean => args.includes(`--${name}`);
const value = (name: string): string | undefined => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = value("data-dir") ? path.resolve(here, "..", value("data-dir")!) : undefined;
if (dataDir) await mkdir(dataDir, { recursive: true });

const local = await startLocalSupabase({
  port: Number(value("port") ?? 54321),
  host: value("host") ?? "0.0.0.0",
  dataDir,
  basePath: value("base-path"),
  autoConfirm: flag("auto-confirm"),
  doubleConfirmChanges: !flag("single-confirm-changes"),
});

console.log(`Local Supabase listening on ${local.url}`);
console.log(`  publishable key : ${local.keys.publishable}`);
console.log(`  service key     : ${local.keys.serviceRole}  (server-side use only)`);

if (flag("seed") || flag("demo")) {
  const identities = await seedTestIdentities(local);
  console.log("\nTest identities (passwords are generated for this run):");
  for (const identity of identities) {
    console.log(
      `  ${identity.label.padEnd(9)} ${identity.email.padEnd(22)} ${identity.password}  ${identity.role}`,
    );
  }

  if (flag("demo")) {
    const { createClient } = await import("@supabase/supabase-js");
    const seller = identities.find((i) => i.label === "Seller A")!;
    const other = identities.find((i) => i.label === "Seller B")!;
    const adminIdentity = identities.find((i) => i.label === "Admin")!;

    const sellerClient = createClient(local.url, local.keys.publishable, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: sellerSession } = await sellerClient.auth.signInWithPassword({
      email: seller.email,
      password: seller.password,
    });
    const sellerId = sellerSession.user!.id;

    const { data: categories } = await sellerClient.from("categories").select("id, slug");
    const categoryId = (categories as Array<{ id: number; slug: string }>).find(
      (category) => category.slug === "electronics",
    )!.id;

    const samples = [
      {
        title: "Casio FX-991EX calculator",
        description: "Used for two semesters. Cover and battery included. Pickup at the campus gate.",
        listing_type: "sell",
        price: 4500,
        location: "Malabe",
        condition: "Good",
        status: "approved" as const,
        colour: [23, 107, 91] as [number, number, number],
      },
      {
        title: "Tripod, daily rental",
        description: "Sturdy tripod with phone mount. Collect from the hostel reception.",
        listing_type: "rent",
        price: 350,
        price_period: "day",
        location: "CINEC Hostel",
        condition: "Like new",
        status: "approved" as const,
        colour: [104, 88, 166] as [number, number, number],
      },
      {
        title: "Past paper bundle",
        description: "Printed past papers for the first two years, free to collect.",
        listing_type: "donate",
        price: 0,
        location: "CINEC Campus",
        condition: "Fair",
        status: "pending" as const,
        colour: [63, 111, 143] as [number, number, number],
      },
    ];

    for (const sample of samples) {
      const { data: listing, error } = await sellerClient
        .from("listings")
        .insert({
          seller_id: sellerId,
          title: sample.title,
          description: sample.description,
          category_id: categoryId,
          listing_type: sample.listing_type,
          price: sample.price,
          price_period: sample.price_period ?? null,
          location: sample.location,
          condition: sample.condition,
          status: "draft",
        })
        .select("id")
        .single();
      if (error) throw new Error(`demo listing failed: ${error.message}`);

      const listingId = (listing as { id: string }).id;
      const file = new File([makePng(480, 360, sample.colour)], "photo.png", { type: "image/png" });
      const storagePath = `${sellerId}/${listingId}/demo.png`;
      const upload = await sellerClient.storage
        .from("listing-review")
        .upload(storagePath, file, { contentType: "image/png", upsert: false });
      if (upload.error) throw new Error(`demo photo failed: ${upload.error.message}`);
      await sellerClient
        .from("listing_images")
        .insert({ listing_id: listingId, storage_path: storagePath, sort_order: 0 });

      await sellerClient.from("listings").update({ status: "pending" }).eq("id", listingId);

      if (sample.status === "approved") {
        const adminClient = createClient(local.url, local.keys.publishable, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        await adminClient.auth.signInWithPassword({
          email: adminIdentity.email,
          password: adminIdentity.password,
        });
        const { error: approveError } = await adminClient.rpc("admin_approve_listing", {
          p_listing_id: listingId,
        });
        if (approveError) throw new Error(`demo approval failed: ${approveError.message}`);
      }
    }

    // One rejected listing from another seller, so the seller view shows a reason.
    const otherClient = createClient(local.url, local.keys.publishable, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: otherSession } = await otherClient.auth.signInWithPassword({
      email: other.email,
      password: other.password,
    });
    const { data: rejected } = await otherClient
      .from("listings")
      .insert({
        seller_id: otherSession.user!.id,
        title: "Desk lamp",
        description: "Small desk lamp, works.",
        category_id: categoryId,
        listing_type: "sell",
        price: 1200,
        location: "Kaduwela",
        condition: "Good",
        status: "pending",
      })
      .select("id")
      .single();

    const adminClient = createClient(local.url, local.keys.publishable, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    await adminClient.auth.signInWithPassword({
      email: adminIdentity.email,
      password: adminIdentity.password,
    });
    await adminClient.rpc("admin_reject_listing", {
      p_listing_id: (rejected as { id: string }).id,
      p_reason: "Add a clear photo of the lamp switched on.",
    });

    console.log("\nDemo data created: 2 approved listings, 1 pending, 1 rejected.");
  }
}

console.log("\nPress Ctrl+C to stop.");
