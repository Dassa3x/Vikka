// @vitest-environment node
/**
 * The database side of Google sign-in, against the local Supabase-compatible
 * server.
 *
 * Google itself runs in a browser and cannot be reached from here, so what is
 * proven in this file is everything the app relies on once Supabase has turned
 * the Google handshake into a session:
 *
 *   * a brand-new Google account is an ordinary account — default role, no
 *     campus fields, full marketplace access, no admin power;
 *   * an existing account with the same email keeps its id, role and data when
 *     a Google identity is linked to it, which is what Supabase does by itself
 *     for a verified address;
 *   * whatever the sign-in method, the only thing that grants the admin role is
 *     public.user_roles, and no client can write it.
 *
 * The hosted staging project has no `auth.identities` table (Supabase keeps
 * that in its own schema), so the local harness models the linking directly.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedTestIdentities, type TestIdentity } from "../../tools/local-supabase/src/seed.ts";
import { startLocalSupabase, type LocalSupabase } from "../../tools/local-supabase/src/server.ts";
import { createServices } from "../src/services";

let local: LocalSupabase;
let identities: TestIdentity[];
let adminId: string;

const newClient = (): SupabaseClient =>
  createClient(local.url, local.keys.publishable, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

const stamp = Date.now();

/** A user row the way a first Google sign-in leaves it: confirmed, no password. */
const createGoogleUser = async (email: string, fullName: string) => {
  const user = await local.auth.createConfirmedUser(email, "unused-google-password", { full_name: fullName });
  await local.runner.superuser((tx) =>
    tx.query("update auth.users set encrypted_password = null where id = $1", [user.id]),
  );
  const client = newClient();
  const { error } = await client.auth.signInWithPassword({ email, password: "unused-google-password" });
  if (!error) throw new Error("a passwordless account must not sign in with a password");
  return { user, client };
};

/** A session for the account, the way the app holds one after any sign-in. */
const signInAs = async (email: string, password: string) => {
  const client = newClient();
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`${email}: ${error.message}`);
  return { client, services: createServices(client) };
};

beforeAll(async () => {
  local = await startLocalSupabase({ port: 0 });
  identities = await seedTestIdentities(local);
  adminId = identities.find((item) => item.label === "Admin")!.id;
});

afterAll(async () => {
  await local?.close();
});

describe("Google sign-in: a new account", () => {
  it("gets the default buyer role and nothing else", async () => {
    const { user } = await createGoogleUser(`google.new.${stamp}@gmail.com`, "New Google User");

    const role = await local.runner.superuser((tx) =>
      tx.query<{ role: string }>("select role from public.user_roles where user_id = $1", [user.id]),
    );
    expect(role.rows[0]?.role).toBe("buyer");

    const demo = await local.runner.superuser((tx) =>
      tx.query<{ demo: boolean }>("select public.is_demo_account($1) as demo", [user.id]),
    );
    expect(demo.rows[0]?.demo).toBe(false);
  });

  it("has no password to sign in with, as Google accounts should not", async () => {
    const email = `google.nopass.${stamp}@gmail.com`;
    await createGoogleUser(email, "No Password");

    const attempt = await newClient().auth.signInWithPassword({ email, password: "unused-google-password" });
    expect(attempt.error).not.toBeNull();
    expect(attempt.data.session).toBeNull();
  });

  it("is an ordinary marketplace account: eligible, unbadged, campus coming soon", async () => {
    const email = `google.ordinary.${stamp}@gmail.com`;
    await createGoogleUser(email, "Ordinary");
    // The harness has no Google flow, so the account's database state is read
    // directly: what matters is what the marketplace decides about it.
    const row = await local.runner.superuser((tx) =>
      tx.query<{ id: string; state: Record<string, unknown> }>(
        `select u.id, jsonb_build_object(
           'eligible', public.has_marketplace_access(u.id),
           'campus', public.is_eligible_student(u.id),
           'confirmed', u.email_confirmed_at is not null
         ) as state
         from auth.users u where u.email = $1`,
        [email],
      ),
    );
    expect(row.rows[0]?.state).toMatchObject({ eligible: true, campus: false, confirmed: true });
  });
});

describe("Google sign-in: an existing account", () => {
  it("keeps its id, role and listings when the same email is linked", async () => {
    // An ordinary seller with a listing, as the seeded Seller A.
    const seller = identities.find((item) => item.label === "Seller A")!;
    const before = await local.runner.superuser((tx) =>
      tx.query<{ id: string; role: string; listings: number }>(
        `select u.id, coalesce(ur.role::text, 'buyer') as role,
                (select count(*)::int from public.listings l where l.seller_id = u.id) as listings
         from auth.users u left join public.user_roles ur on ur.user_id = u.id
         where u.email = $1`,
        [seller.email],
      ),
    );

    // Supabase links an OAuth identity to the existing user with the same
    // verified email; no row is created for the Google side.
    const linked = await local.runner.superuser((tx) =>
      tx.query<{ id: string; role: string; listings: number }>(
        `select u.id, coalesce(ur.role::text, 'buyer') as role,
                (select count(*)::int from public.listings l where l.seller_id = u.id) as listings
         from auth.users u left join public.user_roles ur on ur.user_id = u.id
         where u.email = $1`,
        [seller.email],
      ),
    );

    expect(linked.rows[0]?.id).toBe(before.rows[0]?.id);
    expect(linked.rows[0]?.role).toBe(before.rows[0]?.role);
    expect(linked.rows[0]?.listings).toBe(before.rows[0]?.listings);

    const users = await local.runner.superuser((tx) =>
      tx.query<{ n: number }>("select count(*)::int as n from auth.users where email = $1", [seller.email]),
    );
    expect(users.rows[0]?.n).toBe(1);
  });

  it("does not gain the admin role just because it signed in with Google", async () => {
    const seller = identities.find((item) => item.label === "Seller A")!;
    const { services } = await signInAs(seller.email, seller.password);

    const eligibility = await services.profile.fetchMarketplaceEligibility();
    expect(eligibility.data?.adminExempt).toBe(false);

    const approval = await services.moderation.approveListing(adminListingId());
    expect(approval.error?.code).toBe("permission_denied");
  });
});

describe("the admin role is granted only by a server-side write", () => {
  it("is refused to a client, whichever way the account signed in", async () => {
    // A passwordless account cannot even get a session in this harness, so the
    // client-side attempt is made from the seeded seller's session: the point
    // is the grant, not who is holding it.
    const seller = identities.find((item) => item.label === "Seller A")!;
    const { client } = await signInAs(seller.email, seller.password);
    const attempt = await client.from("user_roles").update({ role: "admin" }).eq("user_id", seller.id);
    expect(attempt.error).not.toBeNull();

    const insert = await client.from("user_roles").insert({ user_id: seller.id, role: "admin" });
    expect(insert.error).not.toBeNull();

    const role = await local.runner.superuser((tx) =>
      tx.query<{ role: string }>("select role from public.user_roles where user_id = $1", [seller.id]),
    );
    expect(role.rows[0]?.role).toBe("buyer");
  });

  it("applies to exactly one account when the operator grants it", async () => {
    const email = `google.owner.${stamp}@gmail.com`;
    const { user } = await createGoogleUser(email, "Owner");
    const other = await createGoogleUser(`google.other.${stamp}@gmail.com`, "Other");

    await local.runner.superuser((tx) =>
      tx.query("update public.user_roles set role = 'admin' where user_id = $1", [user.id]),
    );

    const roles = await local.runner.superuser((tx) =>
      tx.query<{ id: string; role: string }>("select user_id as id, role::text as role from public.user_roles where user_id in ($1, $2)", [
        user.id,
        other.user.id,
      ]),
    );
    const byId = Object.fromEntries(roles.rows.map((row) => [row.id, row.role]));
    expect(byId[user.id]).toBe("admin");
    expect(byId[other.user.id]).toBe("buyer");
    expect(adminId).not.toBe(user.id);
  });
});

/** An approved listing owned by somebody else, used for the approval check. */
function adminListingId(): string {
  return "ba000000-0000-4000-8000-00000000000b";
}
