import { describe, expect, it } from "vitest";

import {
  MAX_CINEC_ID_NUMBER_LENGTH,
  MAX_FACULTY_NAME_LENGTH,
  MAX_FULL_NAME_LENGTH,
  MAX_LIVING_ADDRESS_LENGTH,
  MIN_BIRTH_YEAR,
  MIN_PASSWORD_LENGTH,
  friendlyAuthErrorMessage,
  isEmailNotConfirmedError,
  isValidEmailFormat,
  validateBirthYear,
  validateCinecIdNumber,
  validateEmailInput,
  validateFacultyName,
  validateFullName,
  validatePassword,
  validatePhoneNumber,
  validateLivingAddress,
  validatePasswordConfirmation,
  validateTerms,
} from "./validation";

describe("isValidEmailFormat — any valid email, no domain restriction", () => {
  it.each([
    "student@gmail.com",
    "kasun.dissanayake@yahoo.co.uk",
    "name@student.cinec.edu",
    "someone@sub.domain.cinec.edu",
    "first+tag@example.com",
    "a@b.co",
  ])("accepts %s", (email) => {
    expect(isValidEmailFormat(email)).toBe(true);
  });

  it.each([
    "",
    "not-an-email",
    "name@domain",
    "@example.com",
    "name@",
    "na me@example.com",
    "name @example.com",
    "name@@example.com",
  ])("rejects %s", (email) => {
    expect(isValidEmailFormat(email)).toBe(false);
  });

  it("trims surrounding whitespace before checking", () => {
    expect(isValidEmailFormat("  student@gmail.com  ")).toBe(true);
  });
});

describe("validateFullName", () => {
  it("requires a name", () => {
    expect(validateFullName("")).toMatch(/full name/i);
    expect(validateFullName("   ")).toMatch(/full name/i);
  });

  it("requires at least 2 characters", () => {
    expect(validateFullName("A")).toMatch(/full name/i);
  });

  it("enforces the maximum length", () => {
    expect(validateFullName("x".repeat(MAX_FULL_NAME_LENGTH + 1))).toMatch(/100 characters/);
    expect(validateFullName("x".repeat(MAX_FULL_NAME_LENGTH))).toBeNull();
  });

  it("accepts a normal name and ignores surrounding whitespace", () => {
    expect(validateFullName("  Kasun Dissanayake ")).toBeNull();
  });
});

describe("validatePhoneNumber", () => {
  it.each(["0712 345 678", "+94 71 234 5678", "0094712345678", "94712345678", "712345678"])(
    "accepts Sri Lankan number %s",
    (phone) => expect(validatePhoneNumber(phone)).toBeNull()
  );

  it.each(["", "0712 345", "+1 212 555 0100"])("rejects invalid phone number %s", (phone) => {
    expect(validatePhoneNumber(phone)).toMatch(/phone number/i);
  });
});

describe("validateBirthYear", () => {
  it("accepts a four-digit year from 1900 through the current year", () => {
    expect(validateBirthYear(String(MIN_BIRTH_YEAR))).toBeNull();
    expect(validateBirthYear(String(new Date().getFullYear()))).toBeNull();
  });

  it("rejects missing, malformed, or future birth years", () => {
    expect(validateBirthYear("")).toMatch(/birth year/i);
    expect(validateBirthYear("02")).toMatch(/four-digit/i);
    expect(validateBirthYear(String(new Date().getFullYear() + 1))).toMatch(/year from/i);
  });
});

describe("validateFacultyName", () => {
  it("requires a faculty name and enforces its length cap", () => {
    expect(validateFacultyName("   ")).toMatch(/faculty name/i);
    expect(validateFacultyName("Faculty of Engineering")).toBeNull();
    expect(validateFacultyName("x".repeat(MAX_FACULTY_NAME_LENGTH + 1))).toMatch(/120 characters/);
  });
});

describe("validateCinecIdNumber", () => {
  it("requires a CINEC ID and enforces its length cap", () => {
    expect(validateCinecIdNumber("")).toMatch(/CINEC ID/i);
    expect(validateCinecIdNumber("CINEC-123456")).toBeNull();
    expect(validateCinecIdNumber("x".repeat(MAX_CINEC_ID_NUMBER_LENGTH + 1))).toMatch(/80 characters/);
  });
});

describe("validateLivingAddress", () => {
  it("allows an optional blank address and accepts a normal Sri Lankan address", () => {
    expect(validateLivingAddress("   ")).toBeNull();
    expect(validateLivingAddress("No. 10, Galle Road, Matara")).toBeNull();
  });

  it("enforces the address length cap", () => {
    expect(validateLivingAddress("x".repeat(MAX_LIVING_ADDRESS_LENGTH + 1))).toMatch(/300 characters/);
  });
});

describe("validateEmailInput", () => {
  it("requires an address", () => {
    expect(validateEmailInput("")).toMatch(/enter your email/i);
  });

  it("rejects invalid formats with a helpful example", () => {
    expect(validateEmailInput("nope")).toMatch(/valid email address/i);
  });

  it("accepts personal and campus addresses", () => {
    expect(validateEmailInput("me@gmail.com")).toBeNull();
    expect(validateEmailInput("me@student.cinec.edu")).toBeNull();
  });
});

describe("validatePassword", () => {
  it("requires a password", () => {
    expect(validatePassword("")).toMatch(/enter a password/i);
  });

  it("enforces the 8-character minimum", () => {
    expect(validatePassword("a".repeat(MIN_PASSWORD_LENGTH - 1))).toMatch(/at least 8 characters/);
    expect(validatePassword("a".repeat(MIN_PASSWORD_LENGTH))).toBeNull();
  });
});

describe("validatePasswordConfirmation", () => {
  it("requires confirmation", () => {
    expect(validatePasswordConfirmation("password1", "")).toMatch(/confirm your password/i);
  });

  it("rejects mismatched passwords", () => {
    expect(validatePasswordConfirmation("password1", "password2")).toBe("Passwords do not match.");
  });

  it("accepts matching passwords", () => {
    expect(validatePasswordConfirmation("password1", "password1")).toBeNull();
  });
});

describe("validateTerms", () => {
  it("requires agreement", () => {
    expect(validateTerms(false)).toMatch(/agree to the terms/i);
    expect(validateTerms(true)).toBeNull();
  });
});

describe("isEmailNotConfirmedError", () => {
  it("detects the unconfirmed-error by code or message", () => {
    expect(isEmailNotConfirmedError({ code: "email_not_confirmed", message: "Email not confirmed" })).toBe(true);
    expect(isEmailNotConfirmedError({ message: "Email not confirmed" })).toBe(true);
    expect(isEmailNotConfirmedError({ code: "EMAIL_NOT_CONFIRMED" })).toBe(true);
  });

  it("returns false for other errors", () => {
    expect(isEmailNotConfirmedError({ code: "invalid_credentials" })).toBe(false);
    expect(isEmailNotConfirmedError(null)).toBe(false);
    expect(isEmailNotConfirmedError(undefined)).toBe(false);
  });
});

describe("friendlyAuthErrorMessage", () => {
  const fallback = "Something went wrong.";

  it("keeps login failures neutral (never reveals account existence)", () => {
    const invalid = friendlyAuthErrorMessage(
      { code: "invalid_credentials", message: "Invalid login credentials" },
      fallback
    );
    const notFound = friendlyAuthErrorMessage(
      { code: "user_not_found", message: "Unable to find a user with this identifier" },
      fallback
    );
    expect(invalid).toMatch(/incorrect email or password/i);
    expect(notFound).toBe(invalid);
  });

  it("maps unconfirmed emails to actionable guidance", () => {
    expect(
      friendlyAuthErrorMessage({ code: "email_not_confirmed", message: "Email not confirmed" }, fallback)
    ).toMatch(/not confirmed yet/i);
  });

  it("maps duplicate registration safely", () => {
    expect(
      friendlyAuthErrorMessage({ code: "user_already_registered", message: "User already registered" }, fallback)
    ).toMatch(/already exists/i);
    expect(
      friendlyAuthErrorMessage({ message: "A user with this email has already been registered" }, fallback)
    ).toMatch(/already exists/i);
  });

  it("maps rate limiting from code, status and message", () => {
    expect(friendlyAuthErrorMessage({ code: "over_email_send_rate_limit" }, fallback)).toMatch(/too many email requests/i);
    expect(friendlyAuthErrorMessage({ status: 429, message: "x" }, fallback)).toMatch(/too many email requests/i);
    expect(
      friendlyAuthErrorMessage({ message: "For security purposes, you can only request this once every 1 hours" }, fallback)
    ).toMatch(/too many email requests/i);
  });

  it("maps expired and used tokens", () => {
    expect(friendlyAuthErrorMessage({ code: "otp_expired" }, fallback)).toMatch(/expired/i);
    expect(friendlyAuthErrorMessage({ code: "access_denied" }, fallback)).toMatch(/invalid or was already used/i);
  });

  it("maps weak/same passwords, banned accounts, network and disabled signup", () => {
    expect(friendlyAuthErrorMessage({ code: "weak_password" }, fallback)).toMatch(/stronger password/i);
    expect(friendlyAuthErrorMessage({ code: "same_password" }, fallback)).toMatch(/different from your current one/i);
    expect(friendlyAuthErrorMessage({ message: "Account is banned" }, fallback)).toMatch(/suspended/i);
    expect(friendlyAuthErrorMessage({ code: "network", message: "Failed to fetch" }, fallback)).toMatch(/could not reach vikka/i);
    expect(friendlyAuthErrorMessage({ code: "signup_disabled" }, fallback)).toMatch(/registration is temporarily closed/i);
    expect(friendlyAuthErrorMessage({ code: "email_address_invalid" }, fallback)).toMatch(/valid email address/i);
  });

  it("passes unmapped Supabase messages through and falls back when empty", () => {
    expect(friendlyAuthErrorMessage({ message: "Custom server message" }, fallback)).toBe("Custom server message");
    expect(friendlyAuthErrorMessage({ code: "something_new", message: "" }, fallback)).toBe(fallback);
    expect(friendlyAuthErrorMessage(null, fallback)).toBe(fallback);
  });
});