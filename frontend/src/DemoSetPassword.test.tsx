import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The demo password tool must never send a password to Supabase Auth without a
 * recovery link, and must never report success when the update failed. Both
 * are checked here, with the Auth client mocked so nothing leaves the test.
 */

const setSession = vi.fn();
const updateUser = vi.fn();
const signOut = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      setSession: (...args: unknown[]) => setSession(...args),
      updateUser: (...args: unknown[]) => updateUser(...args),
      signOut: (...args: unknown[]) => signOut(...args),
    },
  }),
}));

vi.mock("./lib/supabase", () => ({
  isSupabaseConfigured: true,
  publishableKey: "publishable-test-key",
  supabaseUrl: "https://staging.example.test",
  readRecoveryParams: (hash: string) => {
    const params = new URLSearchParams(hash.replace(/^#/, ""));
    const accessToken = params.get("access_token");
    const refreshToken = params.get("refresh_token");
    if (!accessToken || !refreshToken) return null;
    return { accessToken, refreshToken };
  },
}));

const recoveryLink =
  "https://preview.example.test/#access_token=access-123&refresh_token=refresh-123&type=recovery";

describe("DemoSetPassword", () => {
  beforeEach(() => {
    setSession.mockReset().mockResolvedValue({ error: null });
    updateUser.mockReset().mockResolvedValue({
      data: { user: { email: "demo.seller@vikka.test" } },
      error: null,
    });
    signOut.mockReset().mockResolvedValue({ error: null });
  });

  it("refuses to change anything until a recovery link is pasted", async () => {
    const { default: DemoSetPassword } = await import("./DemoSetPassword");
    render(<DemoSetPassword />);

    await userEvent.type(screen.getByLabelText(/^New password$/), "longenough1");
    await userEvent.type(screen.getByLabelText(/^Repeat password$/), "longenough1");
    await userEvent.click(screen.getByRole("button", { name: "Set password" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/does not look like the recovery link/i);
    expect(setSession).not.toHaveBeenCalled();
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("asks for matching passwords of at least eight characters", async () => {
    const { default: DemoSetPassword } = await import("./DemoSetPassword");
    render(<DemoSetPassword />);

    await userEvent.type(screen.getByLabelText(/Recovery link/), recoveryLink);
    await userEvent.type(screen.getByLabelText(/^New password$/), "short");
    await userEvent.type(screen.getByLabelText(/^Repeat password$/), "short");
    await userEvent.click(screen.getByRole("button", { name: "Set password" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/at least 8 characters/i);
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("sets the password through the recovery session, then signs out", async () => {
    const { default: DemoSetPassword } = await import("./DemoSetPassword");
    render(<DemoSetPassword />);

    await userEvent.type(screen.getByLabelText(/Recovery link/), recoveryLink);
    await userEvent.type(screen.getByLabelText(/^New password$/), "a-long-enough-one");
    await userEvent.type(screen.getByLabelText(/^Repeat password$/), "a-long-enough-one");
    await userEvent.click(screen.getByRole("button", { name: "Set password" }));

    expect(await screen.findByRole("status")).toHaveTextContent(/demo\.seller@vikka\.test/);
    expect(setSession).toHaveBeenCalledWith({ access_token: "access-123", refresh_token: "refresh-123" });
    expect(updateUser).toHaveBeenCalledWith({ password: "a-long-enough-one" });
    expect(signOut).toHaveBeenCalled();
    expect(screen.queryByLabelText(/^New password$/)).toBeNull();
  });

  it("does not claim success when the link is expired or already used", async () => {
    setSession.mockResolvedValue({ error: { message: "Invalid or expired token" } });
    const { default: DemoSetPassword } = await import("./DemoSetPassword");
    render(<DemoSetPassword />);

    await userEvent.type(screen.getByLabelText(/Recovery link/), recoveryLink);
    await userEvent.type(screen.getByLabelText(/^New password$/), "a-long-enough-one");
    await userEvent.type(screen.getByLabelText(/^Repeat password$/), "a-long-enough-one");
    await userEvent.click(screen.getByRole("button", { name: "Set password" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Invalid or expired token/);
    expect(updateUser).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
  });
});
