import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { LocalSupabase } from "./server.ts";

export type TestIdentity = {
  label: string;
  role: "buyer" | "admin";
  email: string;
  password: string;
  id: string;
  /** null for the admin: a staff account has no student registration number. */
  registrationNo: string | null;
};

const SPECS = [
  {
    label: "Seller A",
    role: "buyer",
    email: "seller.a@student.cinec.edu",
    fullName: "Seller A",
    registrationNo: "CIN/2023/0001",
  },
  {
    label: "User B",
    role: "buyer",
    email: "user.b@student.cinec.edu",
    fullName: "User B",
    registrationNo: "CIN/2023/0002",
  },
  {
    label: "Seller B",
    role: "buyer",
    email: "seller.b@student.cinec.edu",
    fullName: "Seller B",
    registrationNo: "CIN/2023/0003",
  },
  {
    label: "Admin",
    role: "admin",
    email: "admin@local.test",
    fullName: "Admin",
    registrationNo: null,
  },
] as const;

/**
 * Creates the four local test identities. Passwords are random per run and
 * are only printed to the console, never stored in the repository.
 *
 * The three students are confirmed student.cinec.edu accounts and save a
 * registration number through public.set_my_registration_no, exactly as the
 * app does, so they pass the student-eligibility rule. The admin keeps a
 * non-student address and is allowed by the admin exception.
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

    if (spec.registrationNo) {
      const session = (await (await local.auth.signInDirect(spec.email, password)).json()) as {
        access_token: string;
      };
      const client = createClient(local.url, local.keys.publishable, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { headers: { Authorization: `Bearer ${session.access_token}` } },
      });
      const { error } = await client.rpc("set_my_registration_no", {
        p_registration_no: spec.registrationNo,
      });
      // With a persistent data directory the number is already saved, and
      // the protected flow refuses a second write.
      if (error && !/already set/i.test(error.message)) {
        throw new Error(`${spec.label}: registration number could not be saved: ${error.message}`);
      }
    }

    identities.push({
      label: spec.label,
      role: spec.role,
      email: spec.email,
      password,
      id: user.id,
      registrationNo: spec.registrationNo,
    });
  }

  return identities;
}
