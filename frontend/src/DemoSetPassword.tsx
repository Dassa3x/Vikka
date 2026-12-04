/**
 * One-time password setter for the campus-demo accounts.
 *
 * This page exists for exactly one job: let an operator finish setting up a
 * demo account on a project that has no SMTP, so no recovery email can be
 * delivered. It is not part of the app and not linked from it.
 *
 * How it stays safe:
 *   - it does nothing without the `type=recovery&token_hash=...` link that
 *     Supabase Auth itself generates, and those tokens are single use and
 *     short lived;
 *   - the token is exchanged for a session with the publishable key, so only
 *     the project's own Auth server can vouch for it;
 *   - the password is read from a masked field and sent straight to
 *     `supabase.auth.updateUser`, never to this page's URL, storage, or logs;
 *   - after the change it signs out, clears the address bar and says so.
 *
 * Open it as:
 *   https://<preview>/#/set-demo-password
 * then paste the whole recovery link into the box.
 */

import { useEffect, useState, type FormEvent } from "react";
import { createClient } from "@supabase/supabase-js";
import { isSupabaseConfigured, publishableKey, readRecoveryParams, supabaseUrl } from "./lib/supabase";

const MIN_LENGTH = 8;

export default function DemoSetPassword() {
  const [link, setLink] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [email, setEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // Drop any fragment left over from an earlier attempt so a stale token is
    // never silently reused; the operator pastes a fresh link instead.
    if (window.location.hash.includes("access_token")) {
      history.replaceState(null, "", window.location.pathname + "#/set-demo-password");
    }
    setReady(isSupabaseConfigured && Boolean(publishableKey));
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    if (password.length < MIN_LENGTH) {
      setError(`Use at least ${MIN_LENGTH} characters.`);
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }

    // The recovery link carries the tokens in the URL fragment, never in the
    // query string, so they cannot end up in a server log.
    const trimmed = link.trim();
    const hash = trimmed.includes("#") ? trimmed.slice(trimmed.indexOf("#")) : "";
    const tokens = readRecoveryParams(hash);

    if (!tokens) {
      setError("That does not look like the recovery link. Paste the whole link, including the part after the #.");
      return;
    }

    setError("");
    setBusy(true);

    try {
      const client = createClient(supabaseUrl!, publishableKey!, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      });

      const { error: sessionError } = await client.auth.setSession({
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken,
      });

      if (sessionError) {
        setError(
          `That link could not be used: ${sessionError.message}. Recovery links are single use — request a fresh one.`,
        );
        return;
      }

      const { data, error: updateError } = await client.auth.updateUser({ password });

      if (updateError) {
        setError(updateError.message);
        return;
      }

      setEmail(data.user?.email ?? null);
      await client.auth.signOut();
      setDone(true);
      setLink("");
      setPassword("");
      setConfirm("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="form-page">
      <section className="panel form-stack">
        <h1>Set a demo password</h1>

        {!ready && (
          <p className="error-text" role="alert">
            This page needs the frontend to be built with the project URL and publishable key.
          </p>
        )}

        {done ? (
          <>
            <p role="status">
              The password for {email ?? "the account"} is now set, and this page signed itself out. You can close
              the tab and sign in to the app with that address and password.
            </p>
            <p>If you are setting up more than one demo account, request a fresh link and start again.</p>
          </>
        ) : (
          <form className="form-stack" onSubmit={submit}>
            <p>
              Paste the recovery link for the demo account. It contains the address, so you will see which account
              you are changing.
            </p>
            <label>
              Recovery link
              <textarea
                value={link}
                onChange={(event) => setLink(event.target.value)}
                rows={3}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label>
              New password
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password"
                minLength={MIN_LENGTH}
                required
              />
            </label>
            <label>
              Repeat password
              <input
                type="password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                autoComplete="new-password"
                minLength={MIN_LENGTH}
                required
              />
            </label>
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="btn btn-secondary" disabled={busy || !ready}>
              {busy ? "Setting…" : "Set password"}
            </button>
            <p>
              The password is sent straight to Supabase Auth. It is not stored in this page, in the address bar, or
              in any log.
            </p>
          </form>
        )}
      </section>
    </main>
  );
}
