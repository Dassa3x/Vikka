import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The Supabase client is mocked so tests never touch the network. The mock
// is registered before ./App is imported (vi.mock is hoisted).
const { mockAuth } = vi.hoisted(() => ({
  mockAuth: {
    signInWithPassword: vi.fn(),
    signUp: vi.fn(),
    resetPasswordForEmail: vi.fn(),
    updateUser: vi.fn(),
    signOut: vi.fn(),
    getSession: vi.fn(),
    resend: vi.fn(),
    getUser: vi.fn(),
    onAuthStateChange: vi.fn(),
  },
}));

vi.mock("./lib/supabase", () => ({
  supabase: { auth: mockAuth },
}));

import { AuthFlow, Header, Footer, routeFromHash } from "./App";

type AuthMode = "register" | "login" | "forgot" | "sent" | "reset" | "exists";

function renderAuthFlow(mode: AuthMode) {
  const done = vi.fn();
  const setMode = vi.fn<(mode: AuthMode) => void>();
  const goBack = vi.fn();
  const onHome = vi.fn();
  const utils = render(
    <AuthFlow done={done} mode={mode} setMode={setMode} goBack={goBack} onHome={onHome} />
  );
  return { done, setMode, goBack, onHome, ...utils };
}

const ok = <T,>(data: T) => ({ data, error: null });
const fail = (error: { message: string; code?: string; status?: number }) => ({ data: null, error });

beforeEach(() => {
  vi.clearAllMocks();
  mockAuth.signInWithPassword.mockResolvedValue(fail({ message: "not configured" }));
  mockAuth.signUp.mockResolvedValue(fail({ message: "not configured" }));
  mockAuth.resetPasswordForEmail.mockResolvedValue(ok({}));
  mockAuth.updateUser.mockResolvedValue(ok({}));
  mockAuth.signOut.mockResolvedValue(fail({ message: "not configured" }));
  mockAuth.getSession.mockResolvedValue(ok({ session: null }));
  mockAuth.resend.mockResolvedValue(ok({}));
  mockAuth.getUser.mockResolvedValue(ok({ user: null }));
});

describe("Auth page wording — release policy", () => {
  it("asks for an email address, not a student email (login)", () => {
    renderAuthFlow("login");
    expect(screen.getByLabelText(/email address/i)).toBeInTheDocument();
    expect(screen.queryByText(/student email/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/only .*student\.cinec\.edu/i)).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("name@example.com")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("name@student.cinec.edu")).not.toBeInTheDocument();
  });

  it("explains that personal or campus emails are both fine (register)", () => {
    renderAuthFlow("register");
    expect(screen.getByText(/use your personal or campus email address/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText("name@example.com")).toBeInTheDocument();
  });

  it("does not call the account a student account and shows campus verification as coming soon", () => {
    renderAuthFlow("register");
    expect(screen.getByRole("heading", { name: /create your account/i })).toBeInTheDocument();
    expect(screen.queryByText(/create your student account/i)).not.toBeInTheDocument();
    expect(screen.getByText(/campus verification – coming soon/i)).toBeInTheDocument();
  });

  it("contains no Google sign-in UI in any mode", () => {
    for (const mode of ["login", "register", "forgot", "reset"] as AuthMode[]) {
      const { unmount } = renderAuthFlow(mode);
      expect(document.body.textContent ?? "").not.toMatch(/google/i);
      unmount();
    }
  });

  it("uses neutral campus-community branding on the auth art panel", () => {
    renderAuthFlow("login");
    expect(screen.getByText("Campus community")).toBeInTheDocument();
    expect(screen.queryByText(/verified campus community/i)).not.toBeInTheDocument();
  });
});

describe("Existing-account panel", () => {
  it("explains that no mail is sent and offers login / reset paths", async () => {
    const user = userEvent.setup();
    const { setMode } = renderAuthFlow("exists");

    expect(
      screen.getByRole("heading", { name: /already has an account/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/no confirmation email is sent/i)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /check your email/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /reset password/i }));
    expect(setMode).toHaveBeenCalledWith("forgot");
  });

  it("contains no student-domain or Google wording", () => {
    renderAuthFlow("exists");
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/student\.cinec\.edu|google/i);
  });
});

describe("Login", () => {
  it("signs in with a trimmed email and completes", async () => {
    mockAuth.signInWithPassword.mockResolvedValue(
      ok({ session: { access_token: "t", user: { email: "me@gmail.com" } } })
    );
    const user = userEvent.setup();
    const { done } = renderAuthFlow("login");

    await user.type(screen.getByLabelText(/email address/i), "  me@gmail.com  ");
    await user.type(screen.getByLabelText(/^password$/i), "password1");
    await user.click(screen.getByRole("button", { name: /^log in$/i }));

    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(mockAuth.signInWithPassword).toHaveBeenCalledWith({
      email: "me@gmail.com",
      password: "password1",
    });
  });

  it("shows a friendly error for incorrect credentials", async () => {
    mockAuth.signInWithPassword.mockResolvedValue(
      fail({ code: "invalid_credentials", message: "Invalid login credentials" })
    );
    const user = userEvent.setup();
    renderAuthFlow("login");

    await user.type(screen.getByLabelText(/email address/i), "me@gmail.com");
    await user.type(screen.getByLabelText(/^password$/i), "wrong-password");
    await user.click(screen.getByRole("button", { name: /^log in$/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/incorrect email or password/i);
  });

  it("handles an unverified account with guidance and a resend action", async () => {
    mockAuth.signInWithPassword.mockResolvedValue(
      fail({ code: "email_not_confirmed", message: "Email not confirmed" })
    );
    mockAuth.resend.mockResolvedValue(ok({}));
    const user = userEvent.setup();
    renderAuthFlow("login");

    await user.type(screen.getByLabelText(/email address/i), "me@gmail.com");
    await user.type(screen.getByLabelText(/^password$/i), "password1");
    await user.click(screen.getByRole("button", { name: /^log in$/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/not confirmed yet/i);
    const resend = await screen.findByRole("button", { name: /resend confirmation email/i });
    await user.click(resend);

    await waitFor(() =>
      expect(mockAuth.resend).toHaveBeenCalledWith({ type: "signup", email: "me@gmail.com" })
    );
    expect(await screen.findByRole("status")).toHaveTextContent(/confirmation email sent/i);
  });

  it("explains rate limiting when the resend email is throttled", async () => {
    mockAuth.signInWithPassword.mockResolvedValue(
      fail({ code: "email_not_confirmed", message: "Email not confirmed" })
    );
    mockAuth.resend.mockResolvedValue(
      fail({ code: "over_email_send_rate_limit", message: "For security, only once every 1 hours" })
    );
    const user = userEvent.setup();
    renderAuthFlow("login");

    await user.type(screen.getByLabelText(/email address/i), "me@gmail.com");
    await user.type(screen.getByLabelText(/^password$/i), "password1");
    await user.click(screen.getByRole("button", { name: /^log in$/i }));
    await user.click(await screen.findByRole("button", { name: /resend confirmation email/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/too many email requests/i);
  });

  it("blocks submission of an invalid email before calling Supabase", async () => {
    const user = userEvent.setup();
    renderAuthFlow("login");

    // "name@domain" passes the browser's native email check but fails the
    // app's stricter format rule — proving the client-side layer runs.
    await user.type(screen.getByLabelText(/email address/i), "name@domain");
    await user.type(screen.getByLabelText(/^password$/i), "password1");
    await user.click(screen.getByRole("button", { name: /^log in$/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/enter a valid email address/i);
    expect(mockAuth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("shows a loading state and prevents double submission", async () => {
    let resolveSignIn: (value: unknown) => void = () => undefined;
    mockAuth.signInWithPassword.mockReturnValue(
      new Promise((resolve) => {
        resolveSignIn = resolve;
      })
    );
    const user = userEvent.setup();
    renderAuthFlow("login");

    await user.type(screen.getByLabelText(/email address/i), "me@gmail.com");
    await user.type(screen.getByLabelText(/^password$/i), "password1");
    const submit = screen.getByRole("button", { name: /^log in$/i });
    await user.click(submit);

    expect(await screen.findByRole("button", { name: /logging in\.\.\./i })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: /logging in\.\.\./i })).catch(() => undefined);
    expect(mockAuth.signInWithPassword).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSignIn(ok({ session: { access_token: "t" } }));
    });
  });
});

describe("Registration", () => {
  async function fillRegisterForm(
    user: ReturnType<typeof userEvent.setup>,
    overrides: Partial<{
      name: string;
      phone: string;
      birthYear: string;
      faculty: string;
      cinecId: string;
      email: string;
      password: string;
      confirm: string;
      terms: boolean;
    }> = {}
  ) {
    const values = {
      name: "Kasun Dissanayake",
      phone: "0712 345 678",
      birthYear: "2002",
      faculty: "Faculty of Computing",
      cinecId: "CINEC-123456",
      email: "kasun@gmail.com",
      password: "password1",
      confirm: "password1",
      terms: true,
      ...overrides,
    };
    if (values.name) await user.type(screen.getByLabelText(/full name/i), values.name);
    if (values.phone) await user.type(screen.getByLabelText(/phone number/i), values.phone);
    if (values.birthYear) await user.type(screen.getByLabelText(/birth year/i), values.birthYear);
    if (values.faculty) await user.type(screen.getByLabelText(/faculty name/i), values.faculty);
    if (values.cinecId) await user.type(screen.getByLabelText(/CINEC ID number/i), values.cinecId);
    if (values.email) await user.type(screen.getByLabelText(/email address/i), values.email);
    const [pw, confirm] = screen.getAllByPlaceholderText(/at least 8 characters|repeat password/i);
    if (values.password) await user.type(pw, values.password);
    if (values.confirm) await user.type(confirm, values.confirm);
    if (values.terms) await user.click(screen.getByRole("checkbox"));
    return values;
  }

  it("registers with a personal email and shows the confirmation step", async () => {
    mockAuth.signUp.mockResolvedValue(ok({ session: null, user: { id: "u1", email: "kasun@gmail.com" } }));
    const user = userEvent.setup();
    renderAuthFlow("register");
    await fillRegisterForm(user);
    await user.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() =>
      expect(mockAuth.signUp).toHaveBeenCalledWith({
        email: "kasun@gmail.com",
        password: "password1",
        options: {
          emailRedirectTo: `${window.location.origin}/`,
          data: {
            full_name: "Kasun Dissanayake",
            phone_number: "0712 345 678",
            birth_year: 2002,
            faculty_name: "Faculty of Computing",
            cinec_id_number: "CINEC-123456",
          },
        },
      })
    );
    expect(await screen.findByRole("heading", { name: /check your email/i })).toBeInTheDocument();
    expect(screen.getByText("kasun@gmail.com")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /resend confirmation email/i })).toBeInTheDocument();
  });

  it("accepts a campus email address (no student-domain restriction)", async () => {
    mockAuth.signUp.mockResolvedValue(ok({ session: null, user: { id: "u2" } }));
    const user = userEvent.setup();
    renderAuthFlow("register");
    await fillRegisterForm(user, { email: "kasun@student.cinec.edu" });
    await user.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => expect(mockAuth.signUp).toHaveBeenCalled());
    expect(mockAuth.signUp.mock.calls[0][0].email).toBe("kasun@student.cinec.edu");
    expect(await screen.findByRole("heading", { name: /check your email/i })).toBeInTheDocument();
  });

  it("sends the full name so the database trigger can create the profile", async () => {
    mockAuth.signUp.mockResolvedValue(ok({ session: null, user: { id: "u3" } }));
    const user = userEvent.setup();
    renderAuthFlow("register");
    await fillRegisterForm(user, { name: "Amaya Perera" });
    await user.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => expect(mockAuth.signUp).toHaveBeenCalled());
    expect(mockAuth.signUp.mock.calls[0][0].options.data.full_name).toBe("Amaya Perera");
    // The client never sends a role.
    expect(JSON.stringify(mockAuth.signUp.mock.calls[0][0])).not.toMatch(/role/i);
  });

  it("handles a duplicate registration safely", async () => {
    mockAuth.signUp.mockResolvedValue(
      fail({ code: "user_already_registered", message: "User already registered" })
    );
    const user = userEvent.setup();
    renderAuthFlow("register");
    await fillRegisterForm(user);
    await user.click(screen.getByRole("button", { name: /create account/i }));

    expect(await screen.findByText(/an account with this email already exists/i)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /check your email/i })).not.toBeInTheDocument();
  });

  it("selects the existing-account mode when Supabase fake-succeeds", async () => {
    // With confirmation mandatory, Supabase returns a success response with
    // an EMPTY identities list for an email that already has an account and
    // sends no confirmation email. The app must not pretend otherwise.
    mockAuth.signUp.mockResolvedValue(
      ok({ session: null, user: { id: "u9", email: "kasun@gmail.com", identities: [] } })
    );
    const user = userEvent.setup();
    const { setMode } = renderAuthFlow("register");
    await fillRegisterForm(user);
    await user.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => expect(setMode).toHaveBeenCalledWith("exists"));
    expect(screen.queryByRole("heading", { name: /check your email/i })).not.toBeInTheDocument();
  });

  it("keeps the confirmation step for genuinely new accounts (identities present)", async () => {
    mockAuth.signUp.mockResolvedValue(
      ok({
        session: null,
        user: { id: "u10", email: "new@gmail.com", identities: [{ id: "i1" }] },
      })
    );
    const user = userEvent.setup();
    const { setMode } = renderAuthFlow("register");
    await fillRegisterForm(user, { email: "new@gmail.com" });
    await user.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => expect(mockAuth.signUp).toHaveBeenCalled());
    expect(setMode).not.toHaveBeenCalledWith("exists");
    expect(await screen.findByRole("heading", { name: /check your email/i })).toBeInTheDocument();
  });

  it("rejects mismatched passwords without calling Supabase", async () => {
    const user = userEvent.setup();
    renderAuthFlow("register");
    await fillRegisterForm(user, { confirm: "different1" });
    await user.click(screen.getByRole("button", { name: /create account/i }));

    expect(await screen.findByText(/passwords do not match/i)).toBeInTheDocument();
    expect(mockAuth.signUp).not.toHaveBeenCalled();
  });

  it("rejects a weak password without calling Supabase", async () => {
    const user = userEvent.setup();
    renderAuthFlow("register");
    await fillRegisterForm(user, { password: "short", confirm: "short" });
    // The inputs carry native minLength=8, which jsdom would enforce before
    // the submit event; dispatch submit directly to exercise the app-level
    // validation layer (the second line of defence).
    fireEvent.submit(screen.getByRole("button", { name: /create account/i }).closest("form")!);

    expect(await screen.findByText(/use at least 8 characters/i, { selector: ".error-text" })).toBeInTheDocument();
    expect(mockAuth.signUp).not.toHaveBeenCalled();
  });

  it("rejects an invalid email format without calling Supabase", async () => {
    const user = userEvent.setup();
    renderAuthFlow("register");
    await fillRegisterForm(user, { email: "name@domain" });
    await user.click(screen.getByRole("button", { name: /create account/i }));

    expect(
      await screen.findByText(/enter a valid email address/i, { selector: ".error-text" })
    ).toBeInTheDocument();
    expect(mockAuth.signUp).not.toHaveBeenCalled();
  });

  it("requires the terms agreement", async () => {
    const user = userEvent.setup();
    renderAuthFlow("register");
    await fillRegisterForm(user, { terms: false });
    // Native constraint validation would block the click; dispatch submit
    // directly to verify the app-level terms check.
    fireEvent.submit(screen.getByRole("button", { name: /create account/i }).closest("form")!);

    expect(
      await screen.findByText(/agree to the terms and privacy policy to create your account/i)
    ).toBeInTheDocument();
    expect(mockAuth.signUp).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox")).toBeRequired();
  });

  it("prevents double submission while the request is in flight", async () => {
    let resolveSignUp: (value: unknown) => void = () => undefined;
    mockAuth.signUp.mockReturnValue(
      new Promise((resolve) => {
        resolveSignUp = resolve;
      })
    );
    const user = userEvent.setup();
    renderAuthFlow("register");
    await fillRegisterForm(user);

    const submit = screen.getByRole("button", { name: /create account/i });
    await user.click(submit);
    const busyButton = await screen.findByRole("button", { name: /creating account\.\.\./i });
    expect(busyButton).toBeDisabled();
    await user.click(busyButton).catch(() => undefined);
    expect(mockAuth.signUp).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSignUp(ok({ session: null, user: { id: "u9" } }));
    });
  });

  it("signs the user straight in if a session is returned (defensive auto-confirm)", async () => {
    mockAuth.signUp.mockResolvedValue(
      ok({ session: { access_token: "t", user: { email: "kasun@gmail.com" } }, user: { id: "u4" } })
    );
    const user = userEvent.setup();
    const { done } = renderAuthFlow("register");
    await fillRegisterForm(user);
    await user.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => expect(done).toHaveBeenCalled());
  });

  it("can resend the confirmation email from the confirmation step", async () => {
    mockAuth.signUp.mockResolvedValue(ok({ session: null, user: { id: "u5" } }));
    const user = userEvent.setup();
    renderAuthFlow("register");
    await fillRegisterForm(user);
    await user.click(screen.getByRole("button", { name: /create account/i }));

    await screen.findByRole("heading", { name: /check your email/i });
    await user.click(screen.getByRole("button", { name: /resend confirmation email/i }));

    await waitFor(() =>
      expect(mockAuth.resend).toHaveBeenCalledWith({ type: "signup", email: "kasun@gmail.com" })
    );
    expect(await screen.findByRole("status")).toHaveTextContent(/confirmation email sent/i);
  });
});

describe("Forgot password", () => {
  it("sends a recovery email and shows a neutral success message", async () => {
    mockAuth.resetPasswordForEmail.mockResolvedValue(ok({}));
    const user = userEvent.setup();
    const { setMode } = renderAuthFlow("forgot");

    await user.type(screen.getByLabelText(/email address/i), "me@gmail.com");
    await user.click(screen.getByRole("button", { name: /send reset link/i }));

    await waitFor(() =>
      expect(mockAuth.resetPasswordForEmail).toHaveBeenCalledWith("me@gmail.com", {
        redirectTo: `${window.location.origin}/`,
      })
    );
    expect(setMode).toHaveBeenCalledWith("sent");
  });

  it("shows the neutral 'check your email' copy that never confirms account existence", () => {
    renderAuthFlow("sent");
    expect(screen.getByRole("heading", { name: /check your email/i })).toBeInTheDocument();
    expect(
      screen.getByText(/if the address matches an active account/i)
    ).toBeInTheDocument();
  });

  it("handles email-send failures gracefully", async () => {
    mockAuth.resetPasswordForEmail.mockResolvedValue(
      fail({ code: "over_email_send_rate_limit", message: "For security, only once every 1 hours" })
    );
    const user = userEvent.setup();
    const { setMode } = renderAuthFlow("forgot");

    await user.type(screen.getByLabelText(/email address/i), "me@gmail.com");
    await user.click(screen.getByRole("button", { name: /send reset link/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/too many email requests/i);
    expect(setMode).not.toHaveBeenCalledWith("sent");
  });
});

describe("Reset password", () => {
  function withRecoverySession() {
    mockAuth.getSession.mockResolvedValue(
      ok({ session: { access_token: "t", user: { id: "u6", email: "me@gmail.com" } } })
    );
  }

  it("refuses to change a password without a recovery session", async () => {
    mockAuth.getSession.mockResolvedValue(ok({ session: null }));
    const user = userEvent.setup();
    const { setMode } = renderAuthFlow("reset");

    const inputs = screen.getAllByLabelText(/new password|confirm new password/i);
    await user.type(inputs[0], "newpassword1");
    await user.type(inputs[1], "newpassword1");
    await user.click(screen.getByRole("button", { name: /update password/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/reset session has expired/i);
    expect(setMode).toHaveBeenCalledWith("forgot");
    expect(mockAuth.updateUser).not.toHaveBeenCalled();
  });

  it("rejects a weak or mismatched new password", async () => {
    withRecoverySession();
    const user = userEvent.setup();
    renderAuthFlow("reset");

    const inputs = screen.getAllByLabelText(/new password|confirm new password/i);
    await user.type(inputs[0], "short");
    await user.type(inputs[1], "short");
    await user.click(screen.getByRole("button", { name: /update password/i }));

    expect(await screen.findByText(/at least 8 characters/i)).toBeInTheDocument();
    expect(mockAuth.updateUser).not.toHaveBeenCalled();

    await user.clear(inputs[0]);
    await user.clear(inputs[1]);
    await user.type(inputs[0], "newpassword1");
    await user.type(inputs[1], "newpassword2");
    await user.click(screen.getByRole("button", { name: /update password/i }));

    expect(await screen.findByText(/passwords do not match/i)).toBeInTheDocument();
    expect(mockAuth.updateUser).not.toHaveBeenCalled();
  });

  it("updates the password, signs out and returns to login with confirmation", async () => {
    withRecoverySession();
    mockAuth.updateUser.mockResolvedValue(ok({}));
    mockAuth.getUser.mockResolvedValue(ok({ user: { email: "me@gmail.com" } }));
    mockAuth.signOut.mockResolvedValue(ok({}));
    const user = userEvent.setup();
    const { setMode } = renderAuthFlow("reset");

    const inputs = screen.getAllByLabelText(/new password|confirm new password/i);
    await user.type(inputs[0], "newpassword1");
    await user.type(inputs[1], "newpassword1");
    await user.click(screen.getByRole("button", { name: /update password/i }));

    await waitFor(() => expect(mockAuth.updateUser).toHaveBeenCalledWith({ password: "newpassword1" }));
    await waitFor(() => expect(mockAuth.signOut).toHaveBeenCalled());
    await waitFor(() => expect(setMode).toHaveBeenCalledWith("login"));
  });

  it("maps a rejected password change to a friendly message", async () => {
    withRecoverySession();
    mockAuth.updateUser.mockResolvedValue(
      fail({ code: "same_password", message: "New password should be different from the old password." })
    );
    const user = userEvent.setup();
    renderAuthFlow("reset");

    const inputs = screen.getAllByLabelText(/new password|confirm new password/i);
    await user.type(inputs[0], "password1");
    await user.type(inputs[1], "password1");
    await user.click(screen.getByRole("button", { name: /update password/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/different from your current one/i);
  });
});

describe("shared auth UI affordances", () => {
  it("offers a password visibility toggle", async () => {
    const user = userEvent.setup();
    renderAuthFlow("login");

    const toggle = screen.getByRole("button", { name: /show password/i });
    const passwordInput = screen.getByLabelText(/^password$/i);
    expect(passwordInput).toHaveAttribute("type", "password");

    await user.click(toggle);
    expect(passwordInput).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: /hide password/i })).toHaveAttribute("aria-pressed", "true");
  });

  it("navigates from login to register, register back, and login to forgot", async () => {
    const user = userEvent.setup();
    const first = renderAuthFlow("login");
    await user.click(screen.getByRole("button", { name: /create an account/i }));
    expect(first.setMode).toHaveBeenCalledWith("register");
    first.unmount();

    const second = renderAuthFlow("register");
    await user.click(screen.getByRole("button", { name: /log in/i }));
    expect(second.setMode).toHaveBeenCalledWith("login");
    second.unmount();

    const third = renderAuthFlow("login");
    await user.click(screen.getByRole("button", { name: /forgot password\?/i }));
    expect(third.setMode).toHaveBeenCalledWith("forgot");
  });

  it("keeps the terms checkbox required at the markup level", () => {
    renderAuthFlow("register");
    const terms = within(screen.getByRole("checkbox").closest("label") as HTMLElement);
    expect(screen.getByRole("checkbox")).toBeRequired();
    expect(terms.getByText(/i agree to the terms and privacy policy/i)).toBeInTheDocument();
  });
});
describe("Admin navigation visibility", () => {
  it("never advertises admin in the public footer", () => {
    render(<Footer navigate={vi.fn()} openBrowse={vi.fn()} />);
    expect(screen.queryByText(/admin/i)).not.toBeInTheDocument();
  });
  it.each([[false, false], [false, true], [true, false]])("hides admin for loggedIn=%s isAdmin=%s", (loggedIn, isAdmin) => {
    render(<Header navigate={vi.fn()} openBrowse={vi.fn()} loggedIn={loggedIn} isAdmin={isAdmin} accountName="Test" />);
    expect(screen.queryByText("Admin dashboard")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Notifications/ })).not.toBeInTheDocument();
  });
  it("offers admin navigation only to a signed-in admin", async () => {
    const navigate = vi.fn();
    render(<Header navigate={navigate} openBrowse={vi.fn()} loggedIn isAdmin accountName="Test" />);
    const user = userEvent.setup();
    await user.click(screen.getByText("Test"));
    await user.click(screen.getByRole("button", { name: "Admin dashboard" }));
    expect(navigate).toHaveBeenCalledWith("admin", { adminSection: "Dashboard" });
    expect(screen.getByText("Test").closest("details")).not.toHaveAttribute("open");
  });
  it("closes the account disclosure on Escape", async () => {
    render(<Header navigate={vi.fn()} openBrowse={vi.fn()} loggedIn isAdmin accountName="Test" />);
    const user = userEvent.setup();
    await user.click(screen.getByText("Test"));
    await user.keyboard("{Escape}");
    expect(screen.getByText("Test").closest("details")).not.toHaveAttribute("open");
  });
});

describe("Direct listing and protected links", () => {
  it("preserves the real listing identifier in a fresh-tab detail route", () => {
    expect(routeFromHash("#/detail/12345678-abcd-4321-abcd-123456789012")).toMatchObject({ page: "detail", listingId: "12345678-abcd-4321-abcd-123456789012" });
  });
  it("routes direct admin links to the protected admin page, not home", () => {
    expect(routeFromHash("#/admin").page).toBe("admin");
  });
  it("does not interpret auth tokens as routes", () => {
    expect(routeFromHash("#access_token=secret&type=recovery").page).toBe("home");
  });
});
