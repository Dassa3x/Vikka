// @vitest-environment node
/**
 * Day 1 auth retest against the local Supabase-compatible server: sign-up,
 * email confirmation, session, sign-out and password reset.
 *
 *   cd frontend && npm test
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedTestIdentities, type TestIdentity } from "../../tools/local-supabase/src/seed.ts";
import { startLocalSupabase, type LocalSupabase } from "../../tools/local-supabase/src/server.ts";
import { createServices } from "../src/services";

let local: LocalSupabase;
let autoConfirmLocal: LocalSupabase;
let identities: TestIdentity[];

const newClient = (server: LocalSupabase = local): SupabaseClient =>
  createClient(server.url, server.keys.publishable, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

const identityOf = (label: string) => identities.find((item) => item.label === label)!;

const lastMail = (server: LocalSupabase, to: string) =>
  [...server.mail].reverse().find((mail) => mail.to === to);

const stamp = Date.now();

beforeAll(async () => {
  local = await startLocalSupabase({ port: 0 });
  autoConfirmLocal = await startLocalSupabase({ port: 0, autoConfirm: true });
  identities = await seedTestIdentities(local);
});

afterAll(async () => {
  await local?.close();
  await autoConfirmLocal?.close();
});

describe("Day 1 auth: sign-up and email confirmation", () => {
  it("sign-up waits for the confirmation link and creates the profile and buyer role", async () => {
    // An ordinary address: the marketplace is open to any confirmed email.
    const email = `new.person.${stamp}@outlook.com`;
    const password = "day1-password-1";
    const client = newClient();

    const { data, error } = await client.auth.signUp({
      email,
      password,
      options: { data: { full_name: "  New Student  " } },
    });

    expect(error).toBeNull();
    expect(data.user?.email).toBe(email);
    expect(data.session).toBeNull();

    const mail = lastMail(local, email)!;
    expect(mail.type).toBe("confirmation");
    expect(mail.link).toContain("type=signup");

    const before = await client.auth.signInWithPassword({ email, password });
    expect(before.error?.message).toMatch(/not confirmed/i);

    const { data: verified, error: verifyError } = await client.auth.verifyOtp({
      token_hash: mail.token,
      type: "signup",
    });
    expect(verifyError).toBeNull();
    expect(verified.session?.access_token).toBeTruthy();

    const services = createServices(client);
    const profile = await services.profile.fetchMyProfile();
    expect(profile.error).toBeNull();
    expect(profile.data!.fullName).toBe("New Student");
    expect(profile.data!.registrationNo).toBeNull();
    expect(profile.data!.role).toBe("buyer");
    expect((await services.profile.fetchMyRole()).data).toBe("buyer");

    // Once the address is confirmed the account can post and request: no
    // campus address, no registration number, nothing to enable by hand.
    const eligibility = await services.profile.fetchMarketplaceEligibility();
    expect(eligibility.data).toMatchObject({
      eligible: true,
      studentEmail: false,
      emailConfirmed: true,
      registrationNoSet: false,
      campusVerified: false,
      campusComingSoon: true,
    });

    const again = await newClient().auth.verifyOtp({ token_hash: mail.token, type: "signup" });
    expect(again.error).not.toBeNull();
  });

  it("sign-up returns a session when the project does not require confirmation", async () => {
    const email = `auto.student.${stamp}@student.cinec.edu`;
    const client = newClient(autoConfirmLocal);

    const { data, error } = await client.auth.signUp({
      email,
      password: "day1-password-2",
      options: { data: { full_name: "Auto Student" } },
    });

    expect(error).toBeNull();
    expect(data.session?.access_token).toBeTruthy();
    expect(autoConfirmLocal.mail.some((mail) => mail.to === email)).toBe(false);

    const profile = await createServices(client).profile.fetchMyProfile();
    expect(profile.data!.fullName).toBe("Auto Student");
  });

  it("refuses a short password and a second sign-up for the same address", async () => {
    const email = `weak.${stamp}@student.cinec.edu`;
    const short = await newClient().auth.signUp({ email, password: "short" });
    expect(short.error?.message).toMatch(/at least 8 characters/i);

    const first = await newClient().auth.signUp({ email, password: "day1-password-3" });
    expect(first.error).toBeNull();

    const second = await newClient().auth.signUp({ email, password: "day1-password-4" });
    expect(second.error?.message).toMatch(/already registered/i);
  });
});

describe("Day 1 auth: session and password reset", () => {
  it("signs in, reads the user, signs out and signs in again", async () => {
    const identity = identityOf("Seller A");
    const client = newClient();

    const { data, error } = await client.auth.signInWithPassword({
      email: identity.email,
      password: identity.password,
    });
    expect(error).toBeNull();
    expect(data.session?.user.id).toBe(identity.id);

    const { data: session } = await client.auth.getSession();
    expect(session.session?.access_token).toBe(data.session?.access_token);

    const { data: user, error: userError } = await client.auth.getUser();
    expect(userError).toBeNull();
    expect(user.user?.email).toBe(identity.email);

    const { error: signOutError } = await client.auth.signOut();
    expect(signOutError).toBeNull();
    expect((await client.auth.getSession()).data.session).toBeNull();

    const again = await client.auth.signInWithPassword({
      email: identity.email,
      password: identity.password,
    });
    expect(again.error).toBeNull();
  });

  it("resets a password with the recovery link and invalidates the old one", async () => {
    const identity = identityOf("User B");
    const client = newClient();
    const redirectTo = "http://127.0.0.1:8443/";

    const { error } = await client.auth.resetPasswordForEmail(identity.email, { redirectTo });
    expect(error).toBeNull();

    const mail = lastMail(local, identity.email)!;
    expect(mail.type).toBe("recovery");
    expect(mail.link.startsWith(`${redirectTo}#access_token=`)).toBe(true);
    expect(mail.link).toContain("type=recovery");

    // The answer must not reveal whether an address exists.
    const sent = local.mail.length;
    const unknown = await newClient().auth.resetPasswordForEmail(`nobody.${stamp}@local.test`, {
      redirectTo,
    });
    expect(unknown.error).toBeNull();
    expect(local.mail.length).toBe(sent);

    const { data, error: verifyError } = await client.auth.verifyOtp({
      token_hash: mail.token,
      type: "recovery",
    });
    expect(verifyError).toBeNull();
    expect(data.session?.access_token).toBeTruthy();

    const { error: updateError } = await client.auth.updateUser({ password: "day1-new-password" });
    expect(updateError).toBeNull();

    const oldLogin = await newClient().auth.signInWithPassword({
      email: identity.email,
      password: identity.password,
    });
    expect(oldLogin.error?.message).toMatch(/invalid login credentials/i);

    const newLogin = await newClient().auth.signInWithPassword({
      email: identity.email,
      password: "day1-new-password",
    });
    expect(newLogin.error).toBeNull();

    const reuse = await newClient().auth.verifyOtp({ token_hash: mail.token, type: "recovery" });
    expect(reuse.error).not.toBeNull();
  });

  it("refuses a new password shorter than eight characters", async () => {
    const identity = identityOf("Seller B");
    const client = newClient();
    const { error: loginError } = await client.auth.signInWithPassword({
      email: identity.email,
      password: identity.password,
    });
    expect(loginError).toBeNull();

    const { error } = await client.auth.updateUser({ password: "short" });
    expect(error?.message).toMatch(/at least 8 characters/i);
  });
});
