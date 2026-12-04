/**
 * Email and password authentication.
 *
 * Supabase is the only authentication provider. This module holds the small
 * amount of logic the auth screens need that is not the Supabase call itself:
 *
 *   * turning Supabase's error into a sentence a person can act on — in
 *     particular, an unconfirmed address gets "open the link we emailed you"
 *     and a button to send that link again;
 *   * the client-side rules for the registration form, which the database
 *     repeats (profiles.full_name is capped at 100 characters);
 *   * a small cooldown on the resend button, so one impatient person cannot
 *     burn the project's hourly mail allowance.
 *
 * Nothing here decides access. Whether an account may write to the marketplace
 * is decided by the database (public.has_marketplace_access) and read through
 * my_marketplace_eligibility(); whether an account is an admin comes from
 * public.user_roles, which no client can write.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

/** Matches the database constraint on profiles.full_name. */
/**
 * Which one-time link, if any, the page was opened from. Read only the type:
 * the URL also carries session tokens, which must never be stored or logged.
 * Parse it before creating the Supabase client, since that consumes the tokens.
 */
export type CallbackType = "recovery" | "signup" | null;

export function callbackTypeOf(hash: string, search = ""): CallbackType {
  const fromHash = new URLSearchParams(hash.replace(/^#/, "")).get("type");
  const fromSearch = new URLSearchParams(search.replace(/^\?/, "")).get("type");
  const type = fromHash ?? fromSearch;
  return type === "recovery" || type === "signup" ? type : null;
}

export const MAX_FULL_NAME = 100;
export const MIN_PASSWORD = 8;

/** Seconds between two confirmation emails for the same address. */
export const RESEND_COOLDOWN_SECONDS = 60;

export type AuthError = { message?: string; code?: string; status?: number } | null;

/** True when Supabase refused the login because the address is not confirmed. */
export function isUnconfirmed(error: AuthError): boolean {
  const text = `${error?.message ?? ""} ${error?.code ?? ""}`.toLowerCase();
  return (
    error?.code === "email_not_confirmed" ||
    text.includes("email not confirmed") ||
    text.includes("email_not_confirmed")
  );
}

/** The login error, written for the person typing. */
export function loginMessage(error: AuthError, email: string): string {
  if (isUnconfirmed(error)) {
    return `Your email address is not confirmed yet. Open the confirmation link we sent to ${email}, or send it again below.`;
  }

  const text = `${error?.message ?? ""}`.toLowerCase();
  if (text.includes("invalid login credentials")) {
    return "That email and password do not match an account. Check them, or use “Forgot password?”.";
  }
  if (error?.status === 429 || text.includes("rate limit") || text.includes("too many")) {
    return "Too many attempts just now. Please wait a minute and try again.";
  }
  if (text.includes("failed to fetch") || text.includes("network")) {
    return "Could not reach the server. Check your connection and try again.";
  }
  return error?.message || "Could not log in. Please try again.";
}

/** Validates the registration form before anything is sent. */
export function validateRegistration(input: {
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
}): string | null {
  const fullName = input.fullName.trim();

  if (fullName.length === 0) return "Enter your full name.";
  if (fullName.length > MAX_FULL_NAME) return `Use ${MAX_FULL_NAME} characters or fewer for your name.`;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
    return "Enter an email address in the form name@example.com.";
  }
  if (input.password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters for your password.`;
  if (input.password !== input.confirmPassword) return "Passwords do not match.";
  return null;
}

/** The sign-up error, written for the person typing. */
export function signupMessage(error: AuthError): string {
  const text = `${error?.message ?? ""} ${error?.code ?? ""}`.toLowerCase();
  if (text.includes("already registered") || text.includes("user_already_exists")) {
    return "An account already uses this email address. Log in instead, or reset the password if you have forgotten it.";
  }
  if (text.includes("weak_password") || text.includes("at least 8")) {
    return `Use at least ${MIN_PASSWORD} characters for your password.`;
  }
  if (text.includes("invalid format") || text.includes("unable to validate email")) {
    return "Enter an email address in the form name@example.com.";
  }
  if (error?.status === 429 || text.includes("rate limit")) {
    return "Too many sign-up attempts just now. Please wait a minute and try again.";
  }
  if (text.includes("failed to fetch") || text.includes("network")) {
    return "Could not reach the server. Check your connection and try again.";
  }
  return error?.message || "Could not create your account. Please try again.";
}

/**
 * Asks Supabase to send the confirmation email again.
 *
 * Returns a reason on failure, or null when it was accepted. Supabase answers
 * the same way for an unknown address, so this never reveals who has an
 * account.
 */
export async function resendConfirmation(client: SupabaseClient, email: string, redirectTo: string): Promise<string | null> {
  const address = email.trim();
  if (!address) return "Enter your email address first.";

  try {
    const { error } = await client.auth.resend({ type: "signup", email: address, options: { emailRedirectTo: redirectTo } });
    if (!error) return null;

    const text = `${error.message} ${error.code ?? ""}`.toLowerCase();
    if (error.status === 429 || text.includes("rate limit") || text.includes("security purposes")) {
      return "A confirmation email was sent a moment ago. Please wait a minute before asking for another.";
    }
    if (text.includes("already confirmed") || text.includes("email_confirmed")) {
      return "This address is already confirmed. Log in instead.";
    }
    if (text.includes("failed to fetch") || text.includes("network")) {
      return "Could not reach the server. Check your connection and try again.";
    }
    return "The confirmation email could not be sent just now. Please try again.";
  } catch (error) {
    const text = ((error as Error)?.message ?? "").toLowerCase();
    if (text.includes("failed to fetch") || text.includes("network")) {
      return "Could not reach the server. Check your connection and try again.";
    }
    return "The confirmation email could not be sent. Please try again.";
  }
}

/** The recovery request error, written for the person typing. */
export function recoveryMessage(error: AuthError): string {
  const text = `${error?.message ?? ""} ${error?.code ?? ""}`.toLowerCase();
  if (error?.status === 429 || text.includes("rate limit") || text.includes("security purposes")) {
    return "A reset email was requested a moment ago. Please wait a minute before asking for another.";
  }
  if (text.includes("invalid format") || text.includes("unable to validate email")) {
    return "Enter an email address in the form name@example.com.";
  }
  if (text.includes("failed to fetch") || text.includes("network")) {
    return "Could not reach the server. Check your connection and try again.";
  }
  return error?.message || "Could not send the reset link. Please try again.";
}

/** The new-password error, written for the person typing. */
export function newPasswordMessage(error: AuthError): string {
  const text = `${error?.message ?? ""} ${error?.code ?? ""}`.toLowerCase();
  if (text.includes("should be at least") || text.includes("weak_password")) {
    return `Use at least ${MIN_PASSWORD} characters for your password.`;
  }
  if (text.includes("same password") || text.includes("different from the old")) {
    return "Choose a password you have not used for this account before.";
  }
  if (text.includes("session") || text.includes("not authenticated")) {
    return "This reset link has expired or was already used. Request a new one.";
  }
  return error?.message || "Your password could not be updated. Please try again.";
}
