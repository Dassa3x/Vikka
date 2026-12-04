import { describe, expect, it } from "vitest";

import {
  authCallbackErrorMessage,
  confirmationSuccessMessage,
  parseAuthCallback,
} from "./auth-callback";

describe("parseAuthCallback", () => {
  it("detects a password recovery link in the hash", () => {
    const result = parseAuthCallback(
      "https://vikka.example/#access_token=token&refresh_token=refresh&expires_in=3600&type=recovery"
    );
    expect(result.kind).toBe("recovery");
    expect(result.hasSessionParams).toBe(true);
    expect(result.errorCode).toBeNull();
  });

  it("detects an email confirmation link (type=signup)", () => {
    const result = parseAuthCallback(
      "https://vikka.example/#access_token=token&refresh_token=refresh&type=signup"
    );
    expect(result.kind).toBe("confirmation");
    expect(result.hasSessionParams).toBe(true);
  });

  it("detects email-change confirmations", () => {
    expect(parseAuthCallback("https://vikka.example/#type=email_change").kind).toBe("email-change");
    expect(parseAuthCallback("https://vikka.example/#type=email_change_old").kind).toBe("email-change");
  });

  it("detects PKCE-style codes in the query string", () => {
    const result = parseAuthCallback("https://vikka.example/?code=abc123");
    expect(result.hasSessionParams).toBe(true);
  });

  it("detects expired-link errors in the hash", () => {
    const result = parseAuthCallback(
      "https://vikka.example/#error_code=otp_expired&error=Email%20link%20is%20expired"
    );
    expect(result.kind).toBe("auth-error");
    expect(result.errorCode).toBe("otp_expired");
  });

  it("detects errors in the query string too", () => {
    const result = parseAuthCallback(
      "https://vikka.example/?error_code=access_denied&error_description=Already%20used"
    );
    expect(result.kind).toBe("auth-error");
    expect(result.errorCode).toBe("access_denied");
  });

  it("lets query parameters take precedence over hash parameters (auth-js parity)", () => {
    // Hash says recovery, query says signup — auth-js gives the query the
    // win, and this parser must behave the same way.
    const result = parseAuthCallback("https://vikka.example/?type=signup#type=recovery");
    expect(result.kind).toBe("confirmation");
  });

  it("ignores the app's own hash routing", () => {
    expect(parseAuthCallback("https://vikka.example/#/home").kind).toBeNull();
    expect(parseAuthCallback("https://vikka.example/#/dashboard").kind).toBeNull();
    expect(parseAuthCallback("https://vikka.example/#/auth").kind).toBeNull();
  });

  it("returns no callback for plain URLs", () => {
    expect(parseAuthCallback("https://vikka.example/").kind).toBeNull();
    expect(parseAuthCallback("https://vikka.example/?q=1").kind).toBeNull();
  });

  it("survives malformed input", () => {
    expect(parseAuthCallback("").kind).toBeNull();
    expect(parseAuthCallback("not a url at all").kind).toBeNull();
  });

  it("treats session material without a readable type as a confirmation", () => {
    const result = parseAuthCallback("https://vikka.example/#access_token=abc");
    expect(result.kind).toBe("confirmation");
    expect(result.hasSessionParams).toBe(true);
  });
});

describe("authCallbackErrorMessage", () => {
  it("explains expired links", () => {
    expect(authCallbackErrorMessage({ kind: "auth-error", errorCode: "otp_expired", hasSessionParams: false }))
      .toMatch(/expired/i);
  });

  it("explains invalid or already-used links", () => {
    expect(authCallbackErrorMessage({ kind: "auth-error", errorCode: "access_denied", hasSessionParams: false }))
      .toMatch(/invalid or was already used/i);
  });

  it("falls back to a generic message for unknown codes", () => {
    expect(authCallbackErrorMessage({ kind: "auth-error", errorCode: "weird_code", hasSessionParams: false }))
      .toMatch(/couldn't verify that link/i);
    expect(authCallbackErrorMessage({ kind: "auth-error", errorCode: null, hasSessionParams: false }))
      .toMatch(/couldn't verify that link/i);
  });
});

describe("confirmationSuccessMessage", () => {
  it("is user-safe feedback text", () => {
    expect(confirmationSuccessMessage).toMatch(/email confirmed/i);
  });
});