import { describe, expect, it } from "vitest";
import { readRecoveryParams } from "./supabase";

/**
 * The campus-demo password tool is the only place that parses a recovery link.
 * If this returns null for a real link the operator cannot finish the setup,
 * and if it returns tokens for anything else the tool would try to use
 * something that is not a session. Both directions are pinned here.
 */
describe("readRecoveryParams", () => {
  const accessToken = "eyJhbGciOiJIUzI1NiJ9.access";
  const refreshToken = "refresh-value";

  it("reads a recovery fragment as Supabase Auth emits it", () => {
    const hash = `#access_token=${accessToken}&expires_in=3600&refresh_token=${refreshToken}&token_type=bearer&type=recovery`;

    expect(readRecoveryParams(hash)).toEqual({ accessToken, refreshToken });
  });

  it("accepts the fragment without the leading #", () => {
    const hash = `access_token=${accessToken}&refresh_token=${refreshToken}`;

    expect(readRecoveryParams(hash)).toEqual({ accessToken, refreshToken });
  });

  it("ignores extra parameters such as the PKCE code", () => {
    const hash = `#access_token=${accessToken}&refresh_token=${refreshToken}&type=recovery&code=abc123`;

    expect(readRecoveryParams(hash)).toEqual({ accessToken, refreshToken });
  });

  it("refuses a fragment that carries only one of the two tokens", () => {
    expect(readRecoveryParams(`#access_token=${accessToken}`)).toBeNull();
    expect(readRecoveryParams(`#refresh_token=${refreshToken}`)).toBeNull();
  });

  it("refuses an empty or unparseable fragment", () => {
    expect(readRecoveryParams("")).toBeNull();
    expect(readRecoveryParams("#")).toBeNull();
    expect(readRecoveryParams("#/set-demo-password")).toBeNull();
    expect(readRecoveryParams("https://example.test/#nothing=here")).toBeNull();
  });
});
