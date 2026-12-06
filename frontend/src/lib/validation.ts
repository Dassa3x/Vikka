/**
 * Client-side validation and friendly Supabase auth error mapping for Vikka.
 * Pure functions — no Supabase or DOM dependency — so they are unit testable.
 *
 * Release policy (P0 Goal 1):
 * - ANY valid email address can register. Personal and campus addresses are
 *   both allowed. There is deliberately NO student-domain restriction here
 *   or anywhere else in the client.
 * - Minimum password length is 8 characters (the server minimum is lower;
 *   the app enforces the stronger 8-character rule in the UI).
 */

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_FULL_NAME_LENGTH = 100;
export const MAX_FACULTY_NAME_LENGTH = 120;
export const MAX_CINEC_ID_NUMBER_LENGTH = 80;
export const MAX_LIVING_ADDRESS_LENGTH = 300;
export const MIN_BIRTH_YEAR = 1900;

// Practical email shape check: local@domain.tld. Deliberately does not
// restrict the domain — campus addresses (student.cinec.edu) and personal
// providers (gmail.com, outlook.com, ...) both pass.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidEmailFormat(email: string): boolean {
  return EMAIL_PATTERN.test(email.trim());
}

export function validateFullName(rawName: string): string | null {
  const name = rawName.trim();
  if (!name) return "Enter your full name.";
  if (name.length < 2) return "Enter your full name (at least 2 characters).";
  if (name.length > MAX_FULL_NAME_LENGTH) {
    return `Full name must be ${MAX_FULL_NAME_LENGTH} characters or fewer.`;
  }
  return null;
}

export function validatePhoneNumber(rawPhone: string): string | null {
  const phone = rawPhone.trim().replace(/[\s\-().]/g, "");
  if (!phone) return "Enter your phone number.";
  const valid =
    /^\+94[1-9][0-9]{8}$/.test(phone) ||
    /^0094[1-9][0-9]{8}$/.test(phone) ||
    /^94[1-9][0-9]{8}$/.test(phone) ||
    /^0[1-9][0-9]{8}$/.test(phone) ||
    /^[1-9][0-9]{8}$/.test(phone);
  return valid
    ? null
    : "Enter a Sri Lankan phone number, for example 0712 345 678 or +94 71 234 5678.";
}

export function validateBirthYear(rawYear: string): string | null {
  const value = rawYear.trim();
  if (!value) return "Enter your birth year.";
  if (!/^[0-9]{4}$/.test(value)) return "Enter your birth year as a four-digit year.";
  const year = Number(value);
  const currentYear = new Date().getFullYear();
  if (year < MIN_BIRTH_YEAR || year > currentYear) {
    return `Enter a year from ${MIN_BIRTH_YEAR} to ${currentYear}.`;
  }
  return null;
}

export function validateFacultyName(rawFaculty: string): string | null {
  const faculty = rawFaculty.trim();
  if (!faculty) return "Enter your faculty name.";
  if (faculty.length > MAX_FACULTY_NAME_LENGTH) {
    return `Faculty name must be ${MAX_FACULTY_NAME_LENGTH} characters or fewer.`;
  }
  return null;
}

export function validateCinecIdNumber(rawId: string): string | null {
  const id = rawId.trim();
  if (!id) return "Enter your CINEC ID number.";
  if (id.length > MAX_CINEC_ID_NUMBER_LENGTH) {
    return `CINEC ID number must be ${MAX_CINEC_ID_NUMBER_LENGTH} characters or fewer.`;
  }
  return null;
}

export function validateLivingAddress(rawAddress: string): string | null {
  const address = rawAddress.trim();
  if (address.length > MAX_LIVING_ADDRESS_LENGTH) {
    return `Living address must be ${MAX_LIVING_ADDRESS_LENGTH} characters or fewer.`;
  }
  return null;
}

export function validateEmailInput(rawEmail: string): string | null {
  const email = rawEmail.trim();
  if (!email) return "Enter your email address.";
  if (!isValidEmailFormat(email)) {
    return "Enter a valid email address, for example name@example.com.";
  }
  return null;
}

export function validatePassword(password: string): string | null {
  if (!password) return "Enter a password.";
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  return null;
}

export function validatePasswordConfirmation(password: string, confirmation: string): string | null {
  if (!confirmation) return "Confirm your password.";
  if (password !== confirmation) return "Passwords do not match.";
  return null;
}

export function validateTerms(accepted: boolean): string | null {
  if (!accepted) return "Agree to the Terms and Privacy Policy to create your account.";
  return null;
}

type AuthErrorLike = { message?: string; code?: string; status?: number } | null | undefined;

/** True when Supabase rejected the sign-in because the email is unconfirmed. */
export function isEmailNotConfirmedError(error: AuthErrorLike): boolean {
  if (!error) return false;
  const code = (error.code ?? "").toLowerCase();
  const message = (error.message ?? "").toLowerCase();
  return code === "email_not_confirmed" || message.includes("email not confirmed");
}

/**
 * Maps Supabase auth errors to clear, user-safe messages.
 * Login-type failures stay neutral and never reveal whether an account
 * exists. Unmapped Supabase messages are written for end users, so they
 * pass through; anything else falls back to the provided generic message.
 */
export function friendlyAuthErrorMessage(error: AuthErrorLike, fallback: string): string {
  if (!error) return fallback;
  const code = (error.code ?? "").toLowerCase();
  const message = (error.message ?? "").toLowerCase();

  if (isEmailNotConfirmedError(error)) {
    return "Your email address is not confirmed yet. Open the confirmation link we sent you, or request a new email below.";
  }
  if (
    code === "invalid_credentials" ||
    code === "user_not_found" ||
    message.includes("invalid login credentials")
  ) {
    return "Incorrect email or password. Check your details and try again.";
  }
  if (
    code === "user_already_registered" ||
    message.includes("already been registered") ||
    message.includes("user already registered")
  ) {
    return "An account with this email already exists. Try logging in, or reset your password.";
  }
  if (code === "email_address_invalid" || code === "email_address_bad") {
    return "Enter a valid email address.";
  }
  if (message.includes("banned") || code === "user_banned") {
    return "This account is suspended. Contact Vikka support for help.";
  }
  if (code === "weak_password" || message.includes("password is too weak")) {
    return `Choose a stronger password with at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (code === "same_password") {
    return "Choose a new password that is different from your current one.";
  }
  if (
    code === "over_email_send_rate_limit" ||
    code === "over_request_rate_limit" ||
    error.status === 429 ||
    message.includes("once every") ||
    message.includes("rate limit")
  ) {
    return "Too many email requests. For security, wait a few minutes and try again.";
  }
  if (code === "otp_expired") {
    return "That link has expired. Request a new confirmation or reset email.";
  }
  if (code === "access_denied" || code === "otp_disabled") {
    return "That link is invalid or was already used. Request a new one.";
  }
  if (code === "signup_disabled") {
    return "Registration is temporarily closed. Please try again later.";
  }
  if (code === "network" || message.includes("failed to fetch") || message.includes("network")) {
    return "Could not reach Vikka. Check your connection and try again.";
  }
  return error.message?.trim() ? error.message : fallback;
}