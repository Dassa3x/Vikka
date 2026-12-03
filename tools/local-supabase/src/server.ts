import { randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createDatabase } from "./bootstrap.ts";
import { LocalAuth, type Mail } from "./auth.ts";
import { ApiError, createDbRunner, type DbRunner, type RequestContext } from "./db.ts";
import { createFunctionsHost } from "./functions.ts";
import { verifyJwt } from "./jwt.ts";
import { createRest, toApiError } from "./rest.ts";
import { createStorage } from "./storage.ts";

export type LocalSupabaseOptions = {
  /** Port to listen on. 0 picks a free port. Default 54321. */
  port?: number;
  host?: string;
  /** Directory for a persistent database and stored files. Omit for in-memory. */
  dataDir?: string;
  /** false (default): signup requires email confirmation, like the project. */
  autoConfirm?: boolean;
  /**
   * true (default, like supabase/config.toml): an email change needs the link
   * sent to the current address and the link sent to the new one.
   */
  doubleConfirmChanges?: boolean;
  /** Emails allowed before the next one is refused with 429. */
  emailRateLimit?: number;
  /** Path prefix when the server is mounted behind a proxy, for example "/sb". */
  basePath?: string;
};

export type LocalSupabase = {
  url: string;
  port: number;
  keys: { publishable: string; serviceRole: string };
  mail: Mail[];
  auth: LocalAuth;
  runner: DbRunner;
  close: () => Promise<void>;
};

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info, x-supabase-api-version, prefer, range, range-unit, accept-profile, content-profile, x-upsert, cache-control",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS",
  "Access-Control-Expose-Headers": "Content-Range, Range-Unit, Preference-Applied, Location",
};

/**
 * Starts a Supabase-compatible server backed by PGlite and the real Vikka
 * migrations. It speaks enough of GoTrue, PostgREST, Storage and Functions
 * for the app and the tests. Development and testing only.
 */
export async function startLocalSupabase(
  options: LocalSupabaseOptions = {},
): Promise<LocalSupabase> {
  const { db } = await createDatabase({ dataDir: options.dataDir });
  const runner = createDbRunner(db);
  const jwtSecret = randomBytes(32).toString("hex");
  const keys = { publishable: "local-publishable-key", serviceRole: "local-service-role-key" };
  const mail: Mail[] = [];

  const auth = new LocalAuth(runner, {
    jwtSecret,
    autoConfirm: options.autoConfirm ?? false,
    doubleConfirmChanges: options.doubleConfirmChanges ?? true,
    emailRateLimit: options.emailRateLimit,
    mail,
  });
  const rest = createRest(runner);
  const storage = createStorage(runner, { dataDir: options.dataDir });

  const basePath = (options.basePath ?? "").replace(/\/+$/, "");
  let baseUrl = "";

  // Created on the first request, once the listening port is known.
  let functions: ReturnType<typeof createFunctionsHost> | null = null;
  const getFunctions = () =>
    (functions ??= createFunctionsHost({
      url: baseUrl,
      publishableKey: keys.publishable,
      serviceRoleKey: keys.serviceRole,
    }));

  /** The address the caller used, including any proxy prefix. */
  const publicBase = (headers: Headers): string => {
    const forwardedProto = headers.get("x-forwarded-proto")?.split(",")[0].trim();
    const forwardedHost = headers.get("x-forwarded-host")?.split(",")[0].trim();
    const host = forwardedHost || headers.get("host") || "localhost";
    // Behind a proxy that does not send X-Forwarded-Proto, the browser's
    // Origin still says which scheme the page was loaded with. Returning an
    // http link on an https page would be blocked as mixed content.
    let proto = forwardedProto;
    if (!proto) {
      try {
        proto = new URL(headers.get("origin") ?? "").protocol.replace(":", "");
      } catch {
        // No usable Origin header; fall back to http.
      }
    }
    return `${proto || "http"}://${host}${basePath}`;
  };

  const resolveContext = (headers: Headers): RequestContext => {
    const authorization = headers.get("authorization");
    const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : null;

    if (token === keys.serviceRole) {
      return { role: "service_role", claims: { role: "service_role" }, userId: null };
    }
    if (token) {
      const claims = verifyJwt(token, jwtSecret);
      if (claims) {
        return {
          role: claims.role === "service_role" ? "service_role" : "authenticated",
          claims: claims as Record<string, unknown>,
          userId: claims.sub,
        };
      }
    }
    return { role: "anon", claims: { role: "anon" }, userId: null };
  };

  const route = async (request: Request, url: URL): Promise<Response> => {
    if (basePath && url.pathname !== basePath && !url.pathname.startsWith(`${basePath}/`)) {
      throw new ApiError(404, { message: "Not found" });
    }
    const path = basePath ? url.pathname.slice(basePath.length) || "/" : url.pathname;
    const base = publicBase(request.headers);

    // The handlers route on the path without the proxy prefix.
    const apiUrl = new URL(url);
    apiUrl.pathname = path;

    if (path === "/health") return Response.json({ status: "ok" });

    if (path.startsWith("/auth/v1")) return auth.handle(request, apiUrl);

    if (path.startsWith("/rest/v1") || path.startsWith("/storage/v1") || path.startsWith("/functions/v1")) {
      // A signed photo link is opened directly by the browser: the token in
      // the URL is the authorisation, so no API key header is sent.
      const isSignedDownload =
        path.startsWith("/storage/v1/object/sign/") && ["GET", "HEAD"].includes(request.method);
      if (!request.headers.get("apikey") && !isSignedDownload) {
        throw new ApiError(401, { message: "No API key found in request" });
      }
      const ctx = resolveContext(request.headers);
      if (path.startsWith("/rest/v1")) return rest(request, apiUrl, ctx);
      if (path.startsWith("/storage/v1")) return storage(request, apiUrl, ctx);
      return getFunctions()(request, path, base);
    }

    throw new ApiError(404, { message: "Not found" });
  };

  const server = http.createServer((req, res) => {
    void (async () => {
      let response: Response;
      try {
        const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers)) {
          if (Array.isArray(value)) value.forEach((item) => headers.append(key, item));
          else if (value !== undefined) headers.set(key, value);
        }

        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const method = (req.method ?? "GET").toUpperCase();
        const body = method === "GET" || method === "HEAD" ? undefined : Buffer.concat(chunks);

        if (method === "OPTIONS") {
          response = new Response(null, { status: 204 });
        } else {
          response = await route(new Request(url, { method, headers, body }), url);
        }
      } catch (error) {
        const api = toApiError(error);
        response = Response.json(api.body, { status: api.status });
      }

      const outHeaders: Record<string, string> = { ...CORS_HEADERS };
      response.headers.forEach((value, key) => {
        outHeaders[key] = value;
      });

      const payload = Buffer.from(await response.arrayBuffer());
      res.writeHead(response.status, outHeaders);
      res.end(payload);
    })().catch(() => {
      if (!res.headersSent) res.writeHead(500, CORS_HEADERS);
      res.end(JSON.stringify({ message: "Local server failure" }));
    });
  });

  const host = options.host ?? "0.0.0.0";
  const requestedPort = options.port ?? 54321;

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => resolve());
  });

  const port = (server.address() as AddressInfo).port;
  // Includes the proxy prefix so server-side clients use the same paths as
  // the browser.
  baseUrl = `http://127.0.0.1:${port}${basePath}`;

  return {
    url: baseUrl,
    port,
    keys,
    mail,
    auth,
    runner,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.close();
    },
  };
}
