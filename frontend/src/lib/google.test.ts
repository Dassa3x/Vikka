import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { clearOAuthParams, googleMessage, oauthRedirectTo, oauthResultFromUrl, startGoogleSignIn } from "./google";

const clientWith = (result: { error: unknown }) =>
  ({ auth: { signInWithOAuth: vi.fn().mockResolvedValue(result) } }) as unknown as SupabaseClient;

describe("startGoogleSignIn", () => {
  it("asks Supabase for the google provider and the app's own origin", async () => {
    const client = clientWith({ error: null });
    const message = await startGoogleSignIn(client);

    expect(message).toBeNull();
    expect(client.auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/`,
        queryParams: { prompt: "select_account" },
      },
    });
    expect(oauthRedirectTo()).toBe(`${window.location.origin}/`);
  });

  it("returns a readable message when the provider is not enabled", async () => {
    const client = clientWith({
      error: { message: "Unsupported provider: provider is not enabled", code: "validation_failed", status: 400 },
    });
    const message = await startGoogleSignIn(client);

    expect(message).toMatch(/not switched on/i);
  });

  it("does not throw when Supabase throws", async () => {
    const client = {
      auth: { signInWithOAuth: vi.fn().mockRejectedValue(new Error("network down")) },
    } as unknown as SupabaseClient;

    await expect(startGoogleSignIn(client)).resolves.toMatch(/network down/i);
  });
});

describe("googleMessage", () => {
  it("turns a cancelled consent into plain words", () => {
    expect(googleMessage({ message: "access_denied", code: "access_denied" })).toMatch(/cancelled/i);
  });

  it("turns a redirect mismatch into plain words", () => {
    expect(googleMessage({ message: "redirect_uri is not allowed" })).toMatch(/allowed list/i);
  });

  it("falls back to the message Supabase gave", () => {
    expect(googleMessage({ message: "Something odd happened" })).toBe("Something odd happened");
  });

  it("never shows an empty message", () => {
    expect(googleMessage(null)).toMatch(/could not be started/i);
  });
});

describe("oauthResultFromUrl", () => {
  it("reports a cancelled Google consent", () => {
    const result = oauthResultFromUrl("?error=access_denied&error_description=User+denied", "");
    expect(result?.error).toMatch(/cancelled/i);
  });

  it("is quiet when the URL carries nothing", () => {
    expect(oauthResultFromUrl("", "")).toBeNull();
    expect(oauthResultFromUrl("?code=abc123", "")).toBeNull();
  });
});

describe("clearOAuthParams", () => {
  it("removes the handshake parameters and leaves the rest", () => {
    window.history.replaceState({}, "", "/?code=abc&state=xyz&error=access_denied&keep=1");
    clearOAuthParams();

    expect(window.location.search).toBe("?keep=1");
    expect(window.location.hash).toBe("");
  });
});
