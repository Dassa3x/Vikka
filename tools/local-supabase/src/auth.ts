import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { ApiError, type DbRunner } from "./db.ts";
import { signJwt, verifyJwt } from "./jwt.ts";

export type Mail = {
  to: string;
  type: "confirmation" | "recovery" | "email_change";
  /** email_change only: the link sent to the current or to the new address. */
  arm?: "current" | "new";
  link: string;
  token: string;
  createdAt: string;
};

type UserRow = {
  id: string;
  email: string;
  encrypted_password: string | null;
  email_confirmed_at: string | null;
  email_change: string | null;
  email_change_sent_at: string | null;
  raw_user_meta_data: Record<string, unknown>;
  raw_app_meta_data: Record<string, unknown>;
  last_sign_in_at: string | null;
  created_at: string;
  updated_at: string;
};

export type LocalAuthOptions = {
  jwtSecret: string;
  /** true: signup returns a session; false: the user must confirm the email first. */
  autoConfirm: boolean;
  /**
   * true (default, like `double_confirm_changes` in supabase/config.toml): an
   * email change is confirmed by a link sent to the current address and a
   * link sent to the new address, and both must be opened. false: only the
   * new address receives a link.
   */
  doubleConfirmChanges?: boolean;
  /** Emails allowed before the next one is refused with 429 (default: unlimited). */
  emailRateLimit?: number;
  mail: Mail[];
};

const ACCESS_TOKEN_SECONDS = 3600;
const REFRESH_TOKEN_SECONDS = 60 * 60 * 24 * 7;

const hashPassword = (password: string): string => {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
};

const checkPassword = (password: string, stored: string | null): boolean => {
  if (!stored) return false;
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, "hex");
  const actual = scryptSync(password, salt, 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
};

const userJson = (user: UserRow) => ({
  id: user.id,
  aud: "authenticated",
  role: "authenticated",
  email: user.email,
  email_confirmed_at: user.email_confirmed_at,
  // The requested address. Current Auth versions call it new_email; the
  // column name is kept as well for older clients.
  email_change: user.email_change ?? "",
  new_email: user.email_change || undefined,
  email_change_sent_at: user.email_change_sent_at,
  phone: "",
  confirmed_at: user.email_confirmed_at,
  last_sign_in_at: user.last_sign_in_at,
  app_metadata: user.raw_app_meta_data,
  user_metadata: user.raw_user_meta_data,
  identities: [
    {
      identity_id: user.id,
      id: user.id,
      user_id: user.id,
      identity_data: { sub: user.id, email: user.email },
      provider: "email",
      created_at: user.created_at,
      updated_at: user.updated_at,
      last_sign_in_at: user.last_sign_in_at,
    },
  ],
  created_at: user.created_at,
  updated_at: user.updated_at,
  is_anonymous: false,
});

/** GoTrue stand-in: only the email/password flows the Vikka app uses. */
export class LocalAuth {
  private sessions = new Map<string, { userId: string; expiresAt: number }>();

  /**
   * Session ids that have been signed out. A real Supabase project rejects an
   * access token whose session was revoked; without this, `signOut()` only
   * dropped the refresh token and the old access token kept working until it
   * expired, which is not what users experience.
   */
  private revokedSessions = new Set<string>();
  private pendingTokens = new Map<
    string,
    { userId: string; type: "confirmation" | "recovery" | "email_change"; arm?: "current" | "new" }
  >();
  /** The requested address change of a user, until its links are confirmed. */
  private pendingEmailChanges = new Map<
    string,
    { newEmail: string; confirmed: Set<"current" | "new"> }
  >();
  private emailsSent = 0;

  constructor(
    private runner: DbRunner,
    private options: LocalAuthOptions,
  ) {}

  /** Every query goes through the serialised runner, like an API request. */
  private query<T>(sql: string, params: unknown[] = []) {
    return this.runner.superuser((tx) => tx.query<T>(sql, params));
  }

  private async findByEmail(email: string): Promise<UserRow | null> {
    const { rows } = await this.query<UserRow>(
      "select * from auth.users where lower(email) = lower($1)",
      [email],
    );
    return rows[0] ?? null;
  }

  private async findById(id: string): Promise<UserRow | null> {
    const { rows } = await this.query<UserRow>("select * from auth.users where id = $1", [id]);
    return rows[0] ?? null;
  }

  private issueSession(user: UserRow) {
    const now = Math.floor(Date.now() / 1000);
    const refreshToken = randomBytes(24).toString("hex");
    this.sessions.set(refreshToken, {
      userId: user.id,
      expiresAt: now + REFRESH_TOKEN_SECONDS,
    });

    const accessToken = signJwt(
      {
        sub: user.id,
        email: user.email,
        role: "authenticated",
        aud: "authenticated",
        iat: now,
        exp: now + ACCESS_TOKEN_SECONDS,
        session_id: refreshToken.slice(0, 16),
      },
      this.options.jwtSecret,
    );

    return {
      access_token: accessToken,
      token_type: "bearer",
      expires_in: ACCESS_TOKEN_SECONDS,
      expires_at: now + ACCESS_TOKEN_SECONDS,
      refresh_token: refreshToken,
      user: userJson(user),
    };
  }

  /**
   * Records the email in the local outbox. The link carries a real session,
   * like a Supabase implicit-flow email; `token` is what /verify accepts.
   */
  private sendMail(
    to: string,
    type: Mail["type"],
    token: string,
    redirectTo: string,
    user: UserRow,
    arm?: "current" | "new",
  ) {
    if (this.options.emailRateLimit !== undefined && this.emailsSent >= this.options.emailRateLimit) {
      throw new ApiError(429, {
        code: "over_email_send_rate_limit",
        message: "Email rate limit exceeded",
        status: 429,
      });
    }
    this.emailsSent++;

    const session = this.issueSession(user);
    const hash = new URLSearchParams({
      access_token: session.access_token,
      expires_in: String(ACCESS_TOKEN_SECONDS),
      refresh_token: session.refresh_token,
      token_type: "bearer",
      type: type === "confirmation" ? "signup" : type,
    }).toString();

    this.options.mail.push({
      to,
      type,
      arm,
      link: `${redirectTo}#${hash}`,
      token,
      createdAt: new Date().toISOString(),
    });
  }

  /** A new request replaces an earlier one: its links stop working. */
  private clearPendingEmailChange(userId: string) {
    this.pendingEmailChanges.delete(userId);
    for (const [token, pending] of this.pendingTokens) {
      if (pending.userId === userId && pending.type === "email_change") {
        this.pendingTokens.delete(token);
      }
    }
  }

  private async requireUser(headers: Headers): Promise<UserRow> {
    const authorization = headers.get("authorization");
    if (!authorization?.startsWith("Bearer ")) {
      throw new ApiError(401, { message: "Missing authorization token", code: "bad_jwt" });
    }
    const claims = verifyJwt(authorization.slice(7), this.options.jwtSecret);
    if (!claims) {
      throw new ApiError(401, { message: "Invalid or expired token", code: "bad_jwt" });
    }
    if (claims.session_id && this.revokedSessions.has(claims.session_id)) {
      throw new ApiError(401, { message: "Invalid or expired token", code: "session_not_found" });
    }
    const user = await this.findById(claims.sub);
    if (!user) {
      throw new ApiError(403, { message: "User from sub claim in JWT does not exist", code: "user_not_found" });
    }
    return user;
  }

  async handle(request: Request, url: URL): Promise<Response> {
    const path = url.pathname.replace(/^\/auth\/v1/, "");
    const method = request.method.toUpperCase();
    const json = async () => {
      const text = await request.text();
      return text ? (JSON.parse(text) as Record<string, unknown>) : {};
    };

    if (method === "GET" && path === "/health") {
      return Response.json({ version: "local", name: "GoTrue", description: "local test server" });
    }

    if (method === "POST" && path === "/signup") {
      return this.signUp(await json());
    }

    if (method === "POST" && path === "/token") {
      const body = await json();
      const grantType = url.searchParams.get("grant_type");
      if (grantType === "password") return this.signIn(body);
      if (grantType === "refresh_token") return this.refresh(body);
      throw new ApiError(400, { error: "unsupported_grant_type", error_description: "Unsupported grant_type" });
    }

    if (method === "GET" && path === "/user") {
      return Response.json(userJson(await this.requireUser(request.headers)));
    }

    if (method === "PUT" && path === "/user") {
      return this.updateUser(request.headers, await json(), url.searchParams.get("redirect_to"));
    }

    if (method === "POST" && path === "/logout") {
      const authorization = request.headers.get("authorization");
      const claims = authorization?.startsWith("Bearer ")
        ? verifyJwt(authorization.slice(7), this.options.jwtSecret)
        : null;
      if (claims?.session_id) {
        this.revokedSessions.add(claims.session_id);
        for (const [token, session] of this.sessions) {
          if (session.userId === claims.sub && token.slice(0, 16) === claims.session_id) {
            this.sessions.delete(token);
          }
        }
      }
      return new Response(null, { status: 204 });
    }

    if (method === "POST" && path === "/resend") {
      return this.resend(await json(), url.searchParams.get("redirect_to"));
    }

    if (method === "POST" && path === "/recover") {
      return this.recover(await json(), url.searchParams.get("redirect_to"));
    }

    if (method === "POST" && path === "/verify") {
      return this.verify(await json());
    }

    throw new ApiError(404, { message: `Local auth server has no route for ${method} ${path}` });
  }

  private async signUp(body: Record<string, unknown>): Promise<Response> {
    const email = String(body.email ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    const data = (body.data ?? {}) as Record<string, unknown>;
    const redirectTo = String(body.emailRedirectTo ?? body.redirect_to ?? "http://localhost/");

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new ApiError(422, { code: "validation_failed", message: "Unable to validate email address: invalid format" });
    }
    if (password.length < 8) {
      throw new ApiError(422, {
        code: "weak_password",
        message: "Password should be at least 8 characters",
        weak_password: { reasons: ["length"] },
      });
    }
    if (await this.findByEmail(email)) {
      throw new ApiError(422, { code: "user_already_exists", message: "User already registered" });
    }

    const confirmed = this.options.autoConfirm;
    const { rows } = await this.query<UserRow>(
      `insert into auth.users (email, encrypted_password, raw_user_meta_data, email_confirmed_at)
       values ($1, $2, $3::jsonb, $4)
       returning *`,
      [email, hashPassword(password), JSON.stringify(data), confirmed ? new Date().toISOString() : null],
    );
    const user = rows[0];

    if (!confirmed) {
      const token = randomBytes(24).toString("hex");
      this.pendingTokens.set(token, { userId: user.id, type: "confirmation" });
      this.sendMail(email, "confirmation", token, redirectTo, user);
      return Response.json(userJson(user));
    }

    return Response.json(this.issueSession(user));
  }

  private async signIn(body: Record<string, unknown>): Promise<Response> {
    const email = String(body.email ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    const user = await this.findByEmail(email);

    if (!user || !checkPassword(password, user.encrypted_password)) {
      throw new ApiError(400, { error: "invalid_grant", error_description: "Invalid login credentials" });
    }
    if (!user.email_confirmed_at) {
      throw new ApiError(400, { error: "invalid_grant", error_description: "Email not confirmed", code: "email_not_confirmed" });
    }

    const { rows } = await this.query<UserRow>(
      "update auth.users set last_sign_in_at = now() where id = $1 returning *",
      [user.id],
    );
    return Response.json(this.issueSession(rows[0]));
  }

  private async refresh(body: Record<string, unknown>): Promise<Response> {
    const token = String(body.refresh_token ?? "");
    const session = this.sessions.get(token);
    if (!session || session.expiresAt * 1000 <= Date.now()) {
      this.sessions.delete(token);
      throw new ApiError(400, { error: "invalid_grant", error_description: "Invalid Refresh Token: Refresh Token Not Found" });
    }
    const user = await this.findById(session.userId);
    if (!user) {
      this.sessions.delete(token);
      throw new ApiError(400, { error: "invalid_grant", error_description: "User from sub claim in JWT does not exist" });
    }
    this.sessions.delete(token);
    return Response.json(this.issueSession(user));
  }

  private async updateUser(
    headers: Headers,
    body: Record<string, unknown>,
    redirectParam: string | null,
  ): Promise<Response> {
    const user = await this.requireUser(headers);
    const updates: string[] = [];
    const params: unknown[] = [];
    let pendingEmail: string | null = null;

    if (typeof body.password === "string") {
      if (body.password.length < 8) {
        throw new ApiError(422, {
          code: "weak_password",
          message: "Password should be at least 8 characters",
          weak_password: { reasons: ["length"] },
        });
      }
      params.push(hashPassword(body.password));
      updates.push(`encrypted_password = $${params.length}`);
    }

    if (typeof body.email === "string" && body.email.trim().toLowerCase() !== user.email) {
      const email = body.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new ApiError(422, { code: "validation_failed", message: "Unable to validate email address: invalid format" });
      }
      if (await this.findByEmail(email)) {
        throw new ApiError(422, { code: "email_exists", message: "A user with this email address has already been registered" });
      }

      // Like the project: the address is only requested. The account email
      // (which the eligibility rule reads) changes when the links are opened.
      pendingEmail = email;
      params.push(email);
      updates.push(`email_change = $${params.length}`);
      updates.push("email_change_sent_at = now()");
    }

    if (body.data && typeof body.data === "object") {
      params.push(JSON.stringify({ ...user.raw_user_meta_data, ...(body.data as object) }));
      updates.push(`raw_user_meta_data = $${params.length}::jsonb`);
    }

    if (updates.length === 0) return Response.json(userJson(user));

    params.push(user.id);
    const { rows } = await this.query<UserRow>(
      `update auth.users set ${updates.join(", ")}, updated_at = now() where id = $${params.length} returning *`,
      params,
    );
    const updated = rows[0];

    if (pendingEmail) {
      // The account email (which the eligibility rule reads) changes only
      // when the links are opened. A new request replaces an earlier one.
      this.clearPendingEmailChange(user.id);

      const doubleConfirm = (this.options.doubleConfirmChanges ?? true) && Boolean(user.email);
      const newToken = randomBytes(24).toString("hex");
      const currentToken = doubleConfirm ? randomBytes(24).toString("hex") : null;
      const redirectTo = String(
        body.emailRedirectTo ?? body.redirect_to ?? redirectParam ?? "http://localhost/",
      );

      this.pendingTokens.set(newToken, { userId: user.id, type: "email_change", arm: "new" });
      this.pendingEmailChanges.set(user.id, { newEmail: pendingEmail, confirmed: new Set() });
      this.sendMail(pendingEmail, "email_change", newToken, redirectTo, updated, "new");

      if (currentToken) {
        this.pendingTokens.set(currentToken, { userId: user.id, type: "email_change", arm: "current" });
        this.sendMail(user.email, "email_change", currentToken, redirectTo, updated, "current");
      }
    }

    return Response.json(userJson(updated));
  }

  private async recover(body: Record<string, unknown>, redirectParam: string | null): Promise<Response> {
    const email = String(body.email ?? "").trim().toLowerCase();
    const redirectTo = String(body.redirectTo ?? body.redirect_to ?? redirectParam ?? "http://localhost/");
    const user = await this.findByEmail(email);

    // The answer never reveals whether the address exists.
    if (user) {
      const token = randomBytes(24).toString("hex");
      this.pendingTokens.set(token, { userId: user.id, type: "recovery" });
      this.sendMail(email, "recovery", token, redirectTo, user);
    }

    return Response.json({});
  }

  /**
   * POST /resend — the confirmation email again.
   *
   * Only a signup confirmation is supported here, which is the only one the
   * app asks for. Like the hosted API, an unknown or already-confirmed address
   * is answered the same way, so the endpoint cannot be used to discover who
   * has an account.
   */
  private async resend(body: Record<string, unknown>, redirectParam: string | null): Promise<Response> {
    const type = String(body.type ?? "signup");
    const email = String(body.email ?? "").trim().toLowerCase();
    const redirectTo = String(body.redirectTo ?? body.redirect_to ?? redirectParam ?? "http://localhost/");

    if (type !== "signup") {
      throw new ApiError(422, { code: "validation_failed", message: `Resend does not support type ${type}` });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new ApiError(422, { code: "validation_failed", message: "Unable to validate email address: invalid format" });
    }

    const user = await this.findByEmail(email);
    if (user && !user.email_confirmed_at) {
      const token = randomBytes(24).toString("hex");
      this.pendingTokens.set(token, { userId: user.id, type: "signup" });
      this.sendMail(email, "confirmation", token, redirectTo, user);
    }

    return Response.json({});
  }

  private async verify(body: Record<string, unknown>): Promise<Response> {
    const type = String(body.type ?? "");
    // supabase-js sends the one-time token as `token_hash`; the GoTrue API
    // also accepts it as `token`.
    const token = String(body.token_hash ?? body.token ?? "");
    const pending = this.pendingTokens.get(token);

    if (!pending) {
      throw new ApiError(403, { error: "invalid_token", error_description: "Token has expired or is invalid" });
    }
    // A confirmation token is verified as "signup" or "email" by supabase-js;
    // a recovery or email-change token only as its own type.
    const matches =
      pending.type === "confirmation"
        ? ["confirmation", "signup", "email"].includes(type)
        : type === pending.type;
    if (!matches) {
      throw new ApiError(403, { error: "invalid_token", error_description: "Token type does not match" });
    }

    const user = await this.findById(pending.userId);
    if (!user) {
      throw new ApiError(403, { error: "invalid_token", error_description: "User not found" });
    }

    if (pending.type === "confirmation") {
      this.pendingTokens.delete(token);
      const { rows } = await this.query<UserRow>(
        "update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()) where id = $1 returning *",
        [user.id],
      );
      return Response.json(this.issueSession(rows[0]));
    }

    if (pending.type === "email_change") {
      const change = this.pendingEmailChanges.get(pending.userId);
      if (!change || !pending.arm) {
        throw new ApiError(403, { error: "invalid_token", error_description: "Token has expired or is invalid" });
      }

      const doubleConfirm = (this.options.doubleConfirmChanges ?? true) && Boolean(user.email);
      if (doubleConfirm && change.confirmed.size === 0) {
        // The first of the two links: nothing changes yet and the other
        // link stays valid. Same answer as the GoTrue API.
        change.confirmed.add(pending.arm);
        this.pendingTokens.delete(token);
        return Response.json({
          msg: "Confirmation link accepted. Please proceed to confirm link sent to the other email",
          code: "200",
        });
      }

      const newEmail = change.newEmail;
      const holder = await this.findByEmail(newEmail);
      if (holder && holder.id !== user.id) {
        throw new ApiError(422, { code: "email_exists", error_description: "A user with this email address has already been registered" });
      }
      const { rows } = await this.query<UserRow>(
        `update auth.users
            set email = $2,
                email_change = null,
                email_change_sent_at = null,
                email_confirmed_at = coalesce(email_confirmed_at, now()),
                updated_at = now()
          where id = $1
          returning *`,
        [user.id, newEmail],
      );
      this.clearPendingEmailChange(user.id);
      return Response.json(this.issueSession(rows[0]));
    }

    // Recovery: the caller receives a session and can set a new password.
    this.pendingTokens.delete(token);
    return Response.json(this.issueSession(user));
  }

  /** Signs a user in without a password. Used by the seed script only. */
  async createConfirmedUser(email: string, password: string, metadata: Record<string, unknown>): Promise<UserRow> {
    const existing = await this.findByEmail(email);

    // With a persistent data directory the account may already exist; the
    // password is then reset to the newly generated one.
    const { rows } = await this.query<UserRow>(
      `insert into auth.users (email, encrypted_password, raw_user_meta_data, email_confirmed_at)
       values ($1, $2, $3::jsonb, now())
       on conflict (email) do update
         set encrypted_password = excluded.encrypted_password,
             raw_user_meta_data = excluded.raw_user_meta_data,
             email_confirmed_at = coalesce(auth.users.email_confirmed_at, now())
       returning *`,
      [email.toLowerCase(), hashPassword(password), JSON.stringify(metadata)],
    );
    return rows[0] ?? existing!;
  }

  /**
   * Creates a user whose address is not confirmed. Used by tests that need an
   * account in exactly the state a sign-up leaves it in before the link in
   * the email is opened.
   */
  async createUnconfirmedUser(email: string, password: string, metadata: Record<string, unknown>): Promise<UserRow> {
    const { rows } = await this.query<UserRow>(
      `insert into auth.users (email, encrypted_password, raw_user_meta_data, email_confirmed_at)
       values ($1, $2, $3::jsonb, null)
       returning *`,
      [email.toLowerCase(), hashPassword(password), JSON.stringify(metadata)],
    );
    return rows[0]!;
  }

  /** Signs in and returns the session. Used by the seed script only. */
  async signInDirect(email: string, password: string) {
    return this.signIn({ email, password });
  }
}
