import { randomBytes } from "node:crypto";
import type { LocalSupabase } from "./server.ts";

export type TestIdentity = {
  label: string;
  role: "buyer" | "admin";
  email: string;
  password: string;
  id: string;
};

const SPECS = [
  { label: "Seller A", role: "buyer", email: "seller.a@local.test", fullName: "Seller A" },
  { label: "User B", role: "buyer", email: "user.b@local.test", fullName: "User B" },
  { label: "Seller B", role: "buyer", email: "seller.b@local.test", fullName: "Seller B" },
  { label: "Admin", role: "admin", email: "admin@local.test", fullName: "Admin" },
] as const;

/**
 * Creates the four local test identities. Passwords are random per run and
 * are only printed to the console, never stored in the repository.
 */
export async function seedTestIdentities(local: LocalSupabase): Promise<TestIdentity[]> {
  const identities: TestIdentity[] = [];

  for (const spec of SPECS) {
    const password = randomBytes(12).toString("base64url");
    const user = await local.auth.createConfirmedUser(spec.email, password, {
      full_name: spec.fullName,
    });

    if (spec.role === "admin") {
      await local.runner.superuser((tx) =>
        tx.query("update public.user_roles set role = 'admin' where user_id = $1", [user.id]),
      );
    }

    identities.push({
      label: spec.label,
      role: spec.role,
      email: spec.email,
      password,
      id: user.id,
    });
  }

  return identities;
}
