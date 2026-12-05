import { expect, it } from "vitest";
import { safeServiceCall } from "./safe-service-call";
import { fail, ok } from "../services/types";
it("preserves structured permission errors", async () => {
  const result = fail({ code: "permission_denied", message: "Only the owner can respond" });
  expect(await safeServiceCall(async () => result)).toBe(result);
});
it("turns rejected and synchronous exceptions into safe errors without raw internals", async () => {
  for (const op of [() => { throw new Error("private-token"); }, async () => { throw new Error("private-token"); }]) {
    const result = await safeServiceCall(op);
    expect(result.data).toBeNull(); expect(result.error?.code).toBe("unexpected");
    expect(JSON.stringify(result)).not.toContain("private-token");
  }
});
it("rejects a malformed response instead of fabricating success", async () => {
  const result = await safeServiceCall(async () => undefined as never);
  expect(result.error?.code).toBe("invalid_response");
});
it("preserves valid empty results", async () => {
  expect(await safeServiceCall(async () => ok(null))).toEqual(ok(null));
});
