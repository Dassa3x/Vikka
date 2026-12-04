/**
 * Profile and role service (Malsha, Day 1).
 *
 * - the full name is the only profile column a student can update directly;
 * - the registration number is written once through set_my_registration_no,
 *   which trims, upper-cases and validates it on the server;
 * - the role is read from user_roles and is never writable by the client;
 * - marketplace access (a confirmed email address, and nothing else) is
 *   computed by the database and only read here through
 *   my_marketplace_eligibility. Campus verification is reported as coming
 *   soon and is never required.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { fail, ok, toServiceError, type ServiceResult } from "./types";

export type UserRole = "buyer" | "seller" | "admin";

export type MyProfile = {
  id: string;
  fullName: string;
  registrationNo: string | null;
  /** Normalised +94 form, or null when never saved. Format-validated, never verified. */
  contactPhone: string | null;
  role: UserRole;
};

/**
 * The caller's marketplace access as computed by the database. `eligible` is
 * the only field the UI acts on; the others explain why.
 */
export type MarketplaceEligibility = {
  /** May create listings, upload photos, send and answer requests. */
  eligible: boolean;
  /** Campus verification: a confirmed student.cinec.edu email and a saved
   *  registration number. Not open yet, so false for every account today. */
  studentEligible: boolean;
  /** Campus verification exists in the product but is not open to anyone yet. */
  campusVerified: boolean;
  campusComingSoon: boolean;
  /** Allowed through the admin role instead. */
  adminExempt: boolean;
  /** Allowed through the campus-demo grant instead of a student address. */
  demoAccess: boolean;
  /** A demo account that also holds the admin role: the only demo moderator. */
  demoAdmin: boolean;
  role: UserRole;
  email: string;
  emailConfirmed: boolean;
  studentEmail: boolean;
  registrationNoSet: boolean;
};

export const MAX_FULL_NAME = 100;

export function createProfileService(client: SupabaseClient) {
  async function fetchMyProfile(): Promise<ServiceResult<MyProfile>> {
    try {
      const { data: userData, error: userError } = await client.auth.getUser();
      if (userError || !userData.user) {
        return fail({ code: "not_authenticated", message: "Please log in to see your profile." });
      }

      const [profile, roles] = await Promise.all([
        client
          .from("profiles")
          .select("id, full_name, registration_no, contact_phone")
          .eq("id", userData.user.id)
          .maybeSingle(),
        client.from("user_roles").select("role").eq("user_id", userData.user.id).maybeSingle(),
      ]);

      if (profile.error) return fail(toServiceError(profile.error, "Your profile could not be loaded."));
      if (roles.error) return fail(toServiceError(roles.error, "Your role could not be loaded."));

      return ok({
        id: userData.user.id,
        fullName: (profile.data as { full_name: string | null } | null)?.full_name ?? "",
        registrationNo: (profile.data as { registration_no: string | null } | null)?.registration_no ?? null,
        contactPhone: (profile.data as { contact_phone: string | null } | null)?.contact_phone ?? null,
        role: ((roles.data as { role: UserRole } | null)?.role ?? "buyer") as UserRole,
      });
    } catch (error) {
      return fail(toServiceError(error, "Your profile could not be loaded. Please try again."));
    }
  }

  async function fetchMyRole(): Promise<ServiceResult<UserRole>> {
    const profile = await fetchMyProfile();
    if (profile.error) return fail(profile.error);
    return ok(profile.data.role);
  }

  async function updateFullName(fullName: string): Promise<ServiceResult<string>> {
    const name = fullName.trim();
    if (name.length === 0) return fail({ code: "validation", message: "Enter your full name." });
    if (name.length > MAX_FULL_NAME) {
      return fail({ code: "validation", message: `Use ${MAX_FULL_NAME} characters or fewer.` });
    }

    try {
      const { data: userData, error: userError } = await client.auth.getUser();
      if (userError || !userData.user) {
        return fail({ code: "not_authenticated", message: "Please log in again." });
      }

      const { data, error } = await client
        .from("profiles")
        .update({ full_name: name })
        .eq("id", userData.user.id)
        .select("full_name")
        .single();

      if (error) return fail(toServiceError(error, "Your name could not be saved."));
      return ok((data as { full_name: string }).full_name);
    } catch (error) {
      return fail(toServiceError(error, "Your name could not be saved. Please try again."));
    }
  }

  /** Stores the registration number. It can be set once and never changed by the student. */
  async function setRegistrationNumber(value: string): Promise<ServiceResult<string>> {
    const registrationNo = value.trim();
    if (registrationNo.length === 0) {
      return fail({ code: "validation", message: "Enter your registration number." });
    }

    try {
      const { data, error } = await client.rpc("set_my_registration_no", {
        p_registration_no: registrationNo,
      });
      if (error) {
        const service = toServiceError(error, "Your registration number could not be saved.");
        const raw = error as { code?: string; message?: string };
        const known = ["42501", "22023", "23505", "P0002"].includes(raw.code ?? "");
        return fail({
          ...service,
          code: known ? (raw.code === "42501" ? "permission_denied" : raw.code === "23505" ? "duplicate" : "invalid") : service.code,
          message: known && raw.message ? raw.message : service.message,
        });
      }
      return ok(String(data));
    } catch (error) {
      return fail(toServiceError(error, "Your registration number could not be saved. Please try again."));
    }
  }

  /**
   * Saves the caller's contact phone number. The server trims, validates the
   * Sri Lankan formats and normalises the value to +94 form; an empty input
   * clears the stored number again. The number is format-validated only and
   * is never claimed as verified. This is the only write path: clients have
   * no UPDATE grant on the column.
   */
  async function setMyContactPhone(value: string): Promise<ServiceResult<string | null>> {
    try {
      const { data, error } = await client.rpc("set_my_contact_phone", { p_phone: value });
      if (error) {
        const service = toServiceError(error, "Your phone number could not be saved.");
        const raw = error as { code?: string; message?: string };
        const known = ["42501", "22023", "P0002"].includes(raw.code ?? "");
        return fail({
          ...service,
          code: known ? (raw.code === "42501" ? "permission_denied" : raw.code === "P0002" ? "not_found" : "invalid") : service.code,
          message: known && raw.message ? raw.message : service.message,
        });
      }
      return ok(data === null || data === undefined ? null : String(data));
    } catch (error) {
      return fail(toServiceError(error, "Your phone number could not be saved. Please try again."));
    }
  }

  /** Reads the database's verdict; the client never recomputes eligibility. */
  async function fetchMarketplaceEligibility(): Promise<ServiceResult<MarketplaceEligibility>> {
    try {
      const { data, error } = await client.rpc("my_marketplace_eligibility");
      if (error) {
        return fail(toServiceError(error, "Your account could not be checked. Please try again."));
      }

      const row = data as
        | {
            eligible: boolean;
            student_eligible: boolean;
            campus_verified: boolean;
            campus_coming_soon: boolean;
            admin_exempt: boolean;
            demo_access: boolean;
            demo_admin: boolean;
            role: UserRole;
            email: string;
            email_confirmed: boolean;
            student_email: boolean;
            registration_no_set: boolean;
          }
        | null;
      if (!row) {
        return fail({ code: "not_authenticated", message: "Please log in to see your account." });
      }

      return ok({
        eligible: row.eligible === true,
        studentEligible: row.student_eligible === true,
        campusVerified: row.campus_verified === true,
        campusComingSoon: row.campus_coming_soon === true,
        adminExempt: row.admin_exempt === true,
        demoAccess: row.demo_access === true,
        demoAdmin: row.demo_admin === true,
        role: row.role,
        email: row.email ?? "",
        emailConfirmed: row.email_confirmed === true,
        studentEmail: row.student_email === true,
        registrationNoSet: row.registration_no_set === true,
      });
    } catch (error) {
      return fail(toServiceError(error, "Your account could not be checked. Please try again."));
    }
  }

  return {
    fetchMyProfile,
    fetchMyRole,
    fetchMarketplaceEligibility,
    updateFullName,
    setRegistrationNumber,
    setMyContactPhone,
  };
}

export type ProfileService = ReturnType<typeof createProfileService>;
