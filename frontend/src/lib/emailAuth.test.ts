import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  MAX_FULL_NAME,
  callbackTypeOf,
  isUnconfirmed,
  loginMessage,
  newPasswordMessage,
  recoveryMessage,
  resendConfirmation,
  signupMessage,
  validateRegistration,
} from "./emailAuth";

const valid = {
  fullName: "Nimal Perera",
  email: "nimal@example.com",
  password: "a-good-password",
  confirmPassword: "a-good-password",
};

describe("validateRegistration", () => {
  it("accepts a complete form", () => {
    expect(validateRegistration(valid)).toBeNull();
  });

  it("requires a full name and trims it", () => {
    expect(validateRegistration({ ...valid, fullName: "   " })).toBe("Enter your full name.");
    expect(validateRegistration({ ...valid, fullName: ` ${"a".repeat(MAX_FULL_NAME)} ` })).toBeNull();
  });

  it("refuses a name longer than the database allows", () => {
    expect(validateRegistration({ ...valid, fullName: "a".repeat(MAX_FULL_NAME + 1) })).toMatch(/100 characters/);
  });

  it("refuses a malformed address", () => {
    expect(validateRegistration({ ...valid, email: "nimal@" })).toMatch(/name@example\.com/);
    expect(validateRegistration({ ...valid, email: "nimal example.com" })).toMatch(/name@example\.com/);
  });

  it("refuses a short password and a mismatch", () => {
    expect(validateRegistration({ ...valid, password: "short", confirmPassword: "short" })).toMatch(/8 characters/);
    expect(validateRegistration({ ...valid, confirmPassword: "something-else" })).toBe("Passwords do not match.");
  });
});

describe("isUnconfirmed", () => {
  it("recognises the code and the message Supabase uses", () => {
    expect(isUnconfirmed({ code: "email_not_confirmed" })).toBe(true);
    expect(isUnconfirmed({ message: "Email not confirmed" })).toBe(true);
    expect(isUnconfirmed({ message: "Invalid login credentials" })).toBe(false);
    expect(isUnconfirmed(null)).toBe(false);
  });
});

describe("loginMessage", () => {
  it("tells an unconfirmed account what to do and where the link went", () => {
    const message = loginMessage({ code: "email_not_confirmed" }, "nimal@example.com");
    expect(message).toMatch(/not confirmed yet/i);
    expect(message).toContain("nimal@example.com");
    expect(message).toMatch(/send it again/i);
  });

  it("does not pretend a wrong password is a broken account", () => {
    expect(loginMessage({ message: "Invalid login credentials", status: 400 }, "a@b.com")).toMatch(
      /do not match an account/i,
    );
  });

  it("explains a rate limit and a network failure", () => {
    expect(loginMessage({ status: 429 }, "a@b.com")).toMatch(/wait a minute/i);
    expect(loginMessage({ message: "Failed to fetch" }, "a@b.com")).toMatch(/Could not reach the server/i);
  });
});

describe("signupMessage", () => {
  it("points an existing address at login instead of a dead end", () => {
    expect(signupMessage({ message: "User already registered" })).toMatch(/Log in instead/i);
  });

  it("translates a weak password and a malformed address", () => {
    expect(signupMessage({ code: "weak_password", message: "Password should be at least 8 characters" })).toMatch(
      /8 characters/,
    );
    expect(signupMessage({ message: "Unable to validate email address: invalid format" })).toMatch(/name@example\.com/);
  });

  it("falls back to a plain sentence when Supabase says nothing useful", () => {
    expect(signupMessage(null)).toMatch(/Could not create your account/i);
  });
});

describe("recoveryMessage", () => {
  it("explains the cooldown Supabase applies between reset emails", () => {
    expect(recoveryMessage({ status: 429 })).toMatch(/wait a minute/i);
    expect(recoveryMessage({ message: "For security purposes, you can only request this after 42 seconds." })).toMatch(
      /wait a minute/i,
    );
  });

  it("passes an unexpected message through", () => {
    expect(recoveryMessage({ message: "Something specific" })).toBe("Something specific");
  });
});

describe("newPasswordMessage", () => {
  it("says an expired link is expired", () => {
    expect(newPasswordMessage({ message: "Auth session missing" })).toMatch(/expired or was already used/i);
  });

  it("translates a weak new password", () => {
    expect(newPasswordMessage({ message: "Password should be at least 6 characters" })).toMatch(/8 characters/);
  });
});

describe("resendConfirmation", () => {
  const clientWith = (result: { error: unknown }) =>
    ({ auth: { resend: vi.fn().mockResolvedValue(result) } }) as unknown as SupabaseClient;

  it("asks Supabase for a new signup confirmation sent to the same origin", async () => {
    const client = clientWith({ error: null });
    await expect(resendConfirmation(client, " nimal@example.com ", "https://vikka.test/")).resolves.toBeNull();

    expect(client.auth.resend).toHaveBeenCalledWith({
      type: "signup",
      email: "nimal@example.com",
      options: { emailRedirectTo: "https://vikka.test/" },
    });
  });

  it("refuses to send without an address", async () => {
    await expect(resendConfirmation(clientWith({ error: null }), "  ", "https://vikka.test/")).resolves.toMatch(
      /email address first/i,
    );
  });

  it("turns the cooldown into a sentence instead of an error code", async () => {
    const client = clientWith({
      error: { message: "For security purposes, you can only request this after 59 seconds.", status: 429 },
    });
    await expect(resendConfirmation(client, "nimal@example.com", "https://vikka.test/")).resolves.toMatch(
      /wait a minute/i,
    );
  });

  it("does not throw when the request throws", async () => {
    const client = {
      auth: { resend: vi.fn().mockRejectedValue(new Error("network down")) },
    } as unknown as SupabaseClient;
    await expect(resendConfirmation(client, "nimal@example.com", "https://vikka.test/")).resolves.toMatch(
      /could not reach the server/i,
    );
  });
});

describe("resendConfirmation wording", () => {
  const client = (resend: () => Promise<{ error: unknown }>) =>
    ({ auth: { resend } } as unknown as SupabaseClient);

  it("points an already-confirmed address at the login form", async () => {
    const message = await resendConfirmation(
      client(async () => ({ error: { message: "Email address is already confirmed", code: "email_confirmed" } })),
      "a@example.com",
      "https://x/"
    );
    expect(message).toContain("already confirmed");
  });

  it("does not echo a raw server failure", async () => {
    const message = await resendConfirmation(
      client(async () => ({ error: { message: "PGRST302 unexpected" } })),
      "a@example.com",
      "https://x/"
    );
    expect(message).toBe("The confirmation email could not be sent just now. Please try again.");
  });

  it("turns a thrown network error into a next step", async () => {
    const message = await resendConfirmation(
      client(async () => { throw new Error("Failed to fetch"); }),
      "a@example.com",
      "https://x/"
    );
    expect(message).toContain("Could not reach the server");
  });
});

describe("callbackTypeOf", () => {
  it("reads a recovery link", () => {
    expect(callbackTypeOf("#access_token=abc&type=recovery&expires_in=3600")).toBe("recovery");
  });

  it("reads a sign-up confirmation link", () => {
    expect(callbackTypeOf("#access_token=abc&type=signup")).toBe("signup");
  });

  it("reads a link whose tokens only arrive in the query string", () => {
    expect(callbackTypeOf("", "?type=signup&code=xyz")).toBe("signup");
  });

  it("ignores anything that is not a one-time link we handle", () => {
    expect(callbackTypeOf("")).toBeNull();
    expect(callbackTypeOf("#/browse?type=rent")).toBeNull();
    expect(callbackTypeOf("#access_token=abc&type=magiclink")).toBeNull();
  });

  it("never returns the tokens themselves", () => {
    expect(callbackTypeOf("#access_token=secret&refresh_token=other&type=recovery")).toBe("recovery");
  });
});
