// @vitest-environment node
/**
 * The email + password flows the release depends on, run against the local
 * Supabase-compatible server (the real migrations, the real auth endpoints,
 * the real mail outbox), for one brand-new account with no help from anybody:
 *
 *   registration → confirmation email → login → persistent session →
 *   logout → forgot password → reset → login with the new password.
 *
 * The browser cannot reach a mail provider from a test, so the outbox plays the
 * part of the inbox: it is the same object `{{ .ConfirmationURL }}` and
 * `{{ .RecoveryURL }}` are built from.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startLocalSupabase, type LocalSupabase } from "../../tools/local-supabase/src/server.ts";
import { loginMessage, resendConfirmation, signupMessage, validateRegistration } from "../src/lib/emailAuth";

let local: LocalSupabase;

const stamp = Date.now();
const PASSWORD = "first-password-1";
const NEW_PASSWORD = "second-password-2";

const newClient = (): SupabaseClient =>
  createClient(local.url, local.keys.publishable, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

const lastMailTo = (to: string, type: "confirmation" | "recovery") =>
  [...local.mail].reverse().find((mail) => mail.to === to && mail.type === type);

const register = async (email: string, fullName: string) => {
  const client = newClient();
  const { data, error } = await client.auth.signUp({
    email,
    password: PASSWORD,
    options: { data: { full_name: fullName }, emailRedirectTo: `${local.url}/` },
  });
  return { client, data, error };
};

beforeAll(async () => {
  local = await startLocalSupabase({ port: 0 });
});

afterAll(async () => {
  await local?.close();
});

describe("registration", () => {
  it("creates an unconfirmed account with the full name on the profile and no session", async () => {
    const email = `flows.name.${stamp}@example.com`;
    const { data, error } = await register(email, "  Nimal Perera  ");

    expect(error).toBeNull();
    expect(data.user?.email).toBe(email);
    // The one gate the marketplace keeps: nothing is usable until the address
    // is confirmed, so sign-up alone never returns a session.
    expect(data.session).toBeNull();

    const profile = await local.runner.superuser((tx) =>
      tx.query<{ full_name: string; role: string; confirmed: boolean }>(
        `select p.full_name, coalesce(ur.role::text, 'none') as role,
                (u.email_confirmed_at is not null) as confirmed
         from auth.users u
         left join public.profiles p on p.id = u.id
         left join public.user_roles ur on ur.user_id = u.id
         where u.email = $1`,
        [email],
      ),
    );

    // Trimmed by the sign-up trigger, and a plain buyer: no admin, no campus.
    expect(profile.rows[0]).toEqual({ full_name: "Nimal Perera", role: "buyer", confirmed: false });
  });

  it("refuses the same address twice with a message that says what to do", async () => {
    const email = `flows.duplicate.${stamp}@example.com`;
    await register(email, "First Person");
    const { error } = await register(email, "Second Person");

    expect(error).not.toBeNull();
    expect(signupMessage(error)).toMatch(/Log in instead/i);
  });

  it("catches an incomplete form before it reaches the server", () => {
    expect(
      validateRegistration({ fullName: "", email: "a@b.com", password: PASSWORD, confirmPassword: PASSWORD }),
    ).toBe("Enter your full name.");
    expect(
      validateRegistration({ fullName: "A", email: "a@b.com", password: "short", confirmPassword: "short" }),
    ).toMatch(/8 characters/);
  });
});

describe("email confirmation", () => {
  it("sends a confirmation mail whose link confirms the account", async () => {
    const email = `flows.confirm.${stamp}@example.com`;
    await register(email, "Confirm Me");

    const mail = lastMailTo(email, "confirmation");
    expect(mail, "the confirmation mail must exist in the outbox").toBeTruthy();
    expect(mail!.link).toContain("type=signup");

    // Cannot log in before using the link.
    const early = await newClient().auth.signInWithPassword({ email, password: PASSWORD });
    expect(early.error).not.toBeNull();
    expect(early.data.session).toBeNull();

    const client = newClient();
    const { error } = await client.auth.verifyOtp({ token_hash: mail!.token, type: "signup" });
    expect(error).toBeNull();

    const confirmed = await local.runner.superuser((tx) =>
      tx.query<{ confirmed: boolean }>(
        "select email_confirmed_at is not null as confirmed from auth.users where email = $1",
        [email],
      ),
    );
    expect(confirmed.rows[0]?.confirmed).toBe(true);

    // The link is single-use.
    const again = await newClient().auth.verifyOtp({ token_hash: mail!.token, type: "signup" });
    expect(again.error).not.toBeNull();
  });

  it("can send the confirmation again, and the newest link is the one that works", async () => {
    const email = `flows.resend.${stamp}@example.com`;
    const { client } = await register(email, "Resend Me");

    await expect(resendConfirmation(client, email, `${local.url}/`)).resolves.toBeNull();

    const mails = local.mail.filter((mail) => mail.to === email && mail.type === "confirmation");
    expect(mails.length).toBe(2);

    const { error } = await newClient().auth.verifyOtp({ token_hash: mails.at(-1)!.token, type: "signup" });
    expect(error).toBeNull();
  });

  it("explains the refused login of an unconfirmed account", async () => {
    const email = `flows.unconfirmed.${stamp}@example.com`;
    await register(email, "Unconfirmed Person");

    const { error } = await newClient().auth.signInWithPassword({ email, password: PASSWORD });
    const message = loginMessage(error, email);
    expect(message).toMatch(/not confirmed yet/i);
    expect(message).toContain(email);
  });
});

describe("login, persistent session and logout", () => {
  it("logs in after confirmation and keeps the session across a page reload", async () => {
    const email = `flows.login.${stamp}@example.com`;
    await register(email, "Login Person");
    const mail = lastMailTo(email, "confirmation")!;
    await newClient().auth.verifyOtp({ token_hash: mail.token, type: "signup" });

    const first = newClient();
    const signIn = await first.auth.signInWithPassword({ email, password: PASSWORD });
    expect(signIn.error).toBeNull();
    const token = signIn.data.session?.access_token;
    expect(token).toBeTruthy();

    // A reload: a fresh client that is handed the stored tokens, which is what
    // the browser does from localStorage. The session must still be good.
    const reloaded = newClient();
    const restored = await reloaded.auth.setSession({
      access_token: signIn.data.session!.access_token,
      refresh_token: signIn.data.session!.refresh_token,
    });
    expect(restored.error).toBeNull();
    expect(restored.data.user?.email).toBe(email);

    const user = await restored.data.user!;
    expect(user.user_metadata?.full_name).toBe("Login Person");
  });

  it("logs out and the old token stops working", async () => {
    const email = `flows.logout.${stamp}@example.com`;
    await register(email, "Logout Person");
    const mail = lastMailTo(email, "confirmation")!;
    await newClient().auth.verifyOtp({ token_hash: mail.token, type: "signup" });

    const client = newClient();
    const signIn = await client.auth.signInWithPassword({ email, password: PASSWORD });
    const token = signIn.data.session!.access_token;

    const before = await fetch(`${local.url}/auth/v1/user`, {
      headers: { apikey: local.keys.publishable, Authorization: `Bearer ${token}` },
    });
    expect(before.status).toBe(200);

    const out = await client.auth.signOut();
    expect(out.error).toBeNull();
    expect((await client.auth.getSession()).data.session).toBeNull();

    const after = await fetch(`${local.url}/auth/v1/user`, {
      headers: { apikey: local.keys.publishable, Authorization: `Bearer ${token}` },
    });
    expect(after.status).toBe(401);
  });

  it("refuses a wrong password without leaking whether the address exists", async () => {
    const email = `flows.wrong.${stamp}@example.com`;
    await register(email, "Wrong Password");
    const mail = lastMailTo(email, "confirmation")!;
    await newClient().auth.verifyOtp({ token_hash: mail.token, type: "signup" });

    const wrong = await newClient().auth.signInWithPassword({ email, password: "not-the-password" });
    const unknown = await newClient().auth.signInWithPassword({
      email: `nobody.${stamp}@example.com`,
      password: "not-the-password",
    });

    expect(wrong.error?.message).toBe(unknown.error?.message);
  });
});

describe("forgot password and reset", () => {
  it("sends a recovery mail, sets a new password, and retires the old one", async () => {
    const email = `flows.reset.${stamp}@example.com`;
    await register(email, "Reset Person");
    await newClient().auth.verifyOtp({ token_hash: lastMailTo(email, "confirmation")!.token, type: "signup" });

    const client = newClient();
    expect((await client.auth.signInWithPassword({ email, password: PASSWORD })).error).toBeNull();

    const request = await client.auth.resetPasswordForEmail(email, { redirectTo: `${local.url}/` });
    expect(request.error).toBeNull();

    const mail = lastMailTo(email, "recovery");
    expect(mail, "the recovery mail must exist in the outbox").toBeTruthy();

    const recoveryClient = newClient();
    const verify = await recoveryClient.auth.verifyOtp({ token_hash: mail!.token, type: "recovery" });
    expect(verify.error).toBeNull();
    expect(verify.data.session, "a recovery link signs the person in to change the password").toBeTruthy();

    const changed = await recoveryClient.auth.updateUser({ password: NEW_PASSWORD });
    expect(changed.error).toBeNull();

    // The forced re-login the app performs: out, then in with the new password.
    expect((await recoveryClient.auth.signOut()).error).toBeNull();

    expect((await newClient().auth.signInWithPassword({ email, password: PASSWORD })).error).not.toBeNull();
    const after = await newClient().auth.signInWithPassword({ email, password: NEW_PASSWORD });
    expect(after.error).toBeNull();
    expect(after.data.user?.email).toBe(email);
  });

  it("answers the same way for an address with no account", async () => {
    const request = await newClient().auth.resetPasswordForEmail(`nobody.${stamp}@example.com`, {
      redirectTo: `${local.url}/`,
    });
    // No error, and no mail: the form cannot be used to discover accounts.
    expect(request.error).toBeNull();
    expect(lastMailTo(`nobody.${stamp}@example.com`, "recovery")).toBeUndefined();
  });

  it("refuses a recovery link that has already been used", async () => {
    const email = `flows.reuse.${stamp}@example.com`;
    await register(email, "Reuse Link");
    await newClient().auth.verifyOtp({ token_hash: lastMailTo(email, "confirmation")!.token, type: "signup" });
    await newClient().auth.resetPasswordForEmail(email, { redirectTo: `${local.url}/` });

    const mail = lastMailTo(email, "recovery")!;
    expect((await newClient().auth.verifyOtp({ token_hash: mail.token, type: "recovery" })).error).toBeNull();

    const second = await newClient().auth.verifyOtp({ token_hash: mail.token, type: "recovery" });
    expect(second.error).not.toBeNull();
  });
});

describe("roles are never a client decision", () => {
  it("a freshly registered account is a buyer and cannot change that", async () => {
    const email = `flows.role.${stamp}@example.com`;
    await register(email, "Role Person");
    await newClient().auth.verifyOtp({ token_hash: lastMailTo(email, "confirmation")!.token, type: "signup" });

    const client = newClient();
    const signIn = await client.auth.signInWithPassword({ email, password: PASSWORD });
    const id = signIn.data.user!.id;

    const update = await client.from("user_roles").update({ role: "admin" }).eq("user_id", id);
    const insert = await client.from("user_roles").insert({ user_id: id, role: "admin" });
    expect(update.error).not.toBeNull();
    expect(insert.error).not.toBeNull();

    const role = await local.runner.superuser((tx) =>
      tx.query<{ role: string }>("select role::text as role from public.user_roles where user_id = $1", [id]),
    );
    expect(role.rows[0]?.role).toBe("buyer");
  });
});
