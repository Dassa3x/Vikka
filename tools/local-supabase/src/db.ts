import type { PGlite, Transaction } from "@electric-sql/pglite";

export type Role = "anon" | "authenticated" | "service_role" | "postgres";

export type RequestContext = {
  role: Role;
  claims: Record<string, unknown> | null;
  userId: string | null;
};

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: unknown,
  ) {
    super(typeof body === "string" ? body : JSON.stringify(body));
  }
}

const ROLES: Role[] = ["anon", "authenticated", "service_role", "postgres"];

/**
 * Runs `fn` inside one transaction as the given role, exactly like a
 * PostgREST request: `set local role` plus `request.jwt.claims` for auth.uid().
 * Requests are serialised because PGlite is a single connection.
 */
export function createDbRunner(db: PGlite) {
  let queue: Promise<unknown> = Promise.resolve();

  const run = async <T>(ctx: RequestContext, fn: (tx: Transaction) => Promise<T>): Promise<T> => {
    if (!ROLES.includes(ctx.role)) throw new ApiError(400, { message: "Invalid role" });

    const task = queue.then(() =>
      db.transaction(async (tx) => {
        await tx.exec(`set local role ${ctx.role}`);
        await tx.query("select set_config('request.jwt.claims', $1, true)", [
          ctx.claims ? JSON.stringify(ctx.claims) : "",
        ]);
        return fn(tx);
      }),
    );

    queue = task.catch(() => undefined);
    return task;
  };

  const superuser = <T>(fn: (tx: Transaction) => Promise<T>): Promise<T> =>
    run({ role: "postgres", claims: null, userId: null }, fn);

  return { run, superuser };
}

export type DbRunner = ReturnType<typeof createDbRunner>;
