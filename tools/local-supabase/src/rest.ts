import type { Transaction } from "@electric-sql/pglite";
import { ApiError, type DbRunner, type RequestContext } from "./db.ts";

const RESERVED_PARAMS = new Set([
  "select",
  "order",
  "limit",
  "offset",
  "on_conflict",
  "columns",
  "apikey",
]);

const OPERATORS: Record<string, string> = {
  eq: "=",
  neq: "<>",
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
  like: "like",
  ilike: "ilike",
};

type Relation = { columns: Set<string> };

type PgError = Error & {
  code?: string;
  detail?: string;
  hint?: string;
  severity?: string;
};

const statusForCode = (code: string | undefined): number => {
  if (!code) return 500;
  if (code === "42501") return 403;
  if (code === "23505") return 409;
  if (code === "P0002") return 404;
  if (code.startsWith("22") || code.startsWith("23") || code.startsWith("42") || code === "P0001") {
    return 400;
  }
  return 500;
};

/** Converts a Postgres error into the JSON PostgREST returns. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  const pg = error as PgError;
  return new ApiError(statusForCode(pg.code), {
    code: pg.code ?? "XX000",
    message: pg.message ?? "Unexpected error",
    details: pg.detail ?? null,
    hint: pg.hint ?? null,
  });
}

const quoteIdent = (name: string): string => `"${name.replace(/"/g, '""')}"`;

const parseInList = (raw: string): string[] => {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("(") || !trimmed.endsWith(")")) {
    throw new ApiError(400, { code: "PGRST100", message: `Invalid in.() filter: ${raw}` });
  }
  const body = trimmed.slice(1, -1);
  const values: string[] = [];
  let current = "";
  let quoted = false;
  let seen = false;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
      seen = true;
      continue;
    }
    if (ch === ",") {
      values.push(seen ? current : current.trim());
      current = "";
      seen = false;
      continue;
    }
    current += ch;
  }
  values.push(seen ? current : current.trim());
  return values;
};

/** PostgREST stand-in: GET/POST/PATCH/DELETE on public tables and views, plus RPC. */
export function createRest(runner: DbRunner) {
  const relations = new Map<string, Relation>();

  const relation = async (tx: Transaction, name: string): Promise<Relation> => {
    if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
      throw new ApiError(400, { code: "PGRST102", message: `Invalid relation name "${name}"` });
    }
    const cached = relations.get(name);
    if (cached) return cached;

    const { rows } = await tx.query<{ attname: string }>(
      `select a.attname
         from pg_attribute a
         join pg_class c on c.oid = a.attrelid
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relname = $1
          and a.attnum > 0
          and not a.attisdropped`,
      [name],
    );

    if (rows.length === 0) {
      throw new ApiError(404, {
        code: "42P01",
        message: `relation "public.${name}" does not exist`,
        details: null,
        hint: null,
      });
    }

    const value = { columns: new Set(rows.map((row) => row.attname)) };
    relations.set(name, value);
    return value;
  };

  const column = (rel: Relation, name: string): string => {
    if (!rel.columns.has(name)) {
      throw new ApiError(400, {
        code: "42703",
        message: `column "${name}" does not exist`,
        details: null,
        hint: null,
      });
    }
    return quoteIdent(name);
  };

  const parseSelect = (select: string | null, rel: Relation): string => {
    if (!select || select.trim() === "" || select.trim() === "*") return "*";
    return select
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => (part === "*" ? "*" : column(rel, part)))
      .join(", ");
  };

  const buildWhere = (params: URLSearchParams, rel: Relation, start = 0) => {
    const clauses: string[] = [];
    const values: unknown[] = [];

    for (const [key, rawValues] of params) {
      if (RESERVED_PARAMS.has(key)) continue;
      const col = column(rel, key);

      for (const raw of params.getAll(key)) {
        const match = /^(not\.)?([a-z]+)\.(.*)$/s.exec(raw);
        if (!match) {
          throw new ApiError(400, { code: "PGRST100", message: `Invalid filter: ${key}=${raw}` });
        }
        const negate = Boolean(match[1]);
        const op = match[2];
        const operand = match[3];
        let clause: string;

        if (op in OPERATORS) {
          values.push(operand);
          clause = `${col} ${OPERATORS[op]} $${start + values.length}`;
        } else if (op === "is") {
          if (operand === "null") clause = `${col} is null`;
          else if (operand === "true") clause = `${col} is true`;
          else if (operand === "false") clause = `${col} is false`;
          else {
            values.push(operand);
            clause = `${col} = $${start + values.length}`;
          }
        } else if (op === "in") {
          const list = parseInList(operand);
          if (list.length === 0) {
            clause = "false";
          } else {
            values.push(list);
            clause = `${col} = any($${start + values.length})`;
          }
        } else if (op === "cs") {
          values.push(parseInList(operand));
          clause = `${col} @> $${start + values.length}`;
        } else {
          throw new ApiError(400, { code: "PGRST100", message: `Unknown filter operator "${op}"` });
        }

        clauses.push(negate ? `not (${clause})` : clause);
      }
    }

    return { sql: clauses.length ? ` where ${clauses.join(" and ")}` : "", values };
  };

  const parseOrder = (order: string | null, rel: Relation): string => {
    if (!order) return "";
    const parts = order
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const [name, direction = "asc", nulls] = part.split(".");
        const dir = direction === "desc" ? "desc" : "asc";
        const nullsClause =
          nulls === "nullsfirst" ? " nulls first" : nulls === "nullslast" ? " nulls last" : "";
        return `${column(rel, name)} ${dir}${nullsClause}`;
      });
    return parts.length ? ` order by ${parts.join(", ")}` : "";
  };

  const parseWindow = (url: URL, rangeHeader: string | null) => {
    let limit: number | null = null;
    let offset = 0;

    const limitParam = url.searchParams.get("limit");
    const offsetParam = url.searchParams.get("offset");
    if (limitParam !== null) limit = Number(limitParam);
    if (offsetParam !== null) offset = Number(offsetParam);

    if (rangeHeader) {
      const match = /^(\d+)-(\d+)$/.exec(rangeHeader.trim());
      if (match) {
        const from = Number(match[1]);
        const to = Number(match[2]);
        offset = from;
        limit = Math.max(0, to - from + 1);
      }
    }

    if (limit !== null && (!Number.isInteger(limit) || limit < 0)) {
      throw new ApiError(400, { code: "PGRST100", message: "Invalid limit" });
    }
    if (!Number.isInteger(offset) || offset < 0) {
      throw new ApiError(400, { code: "PGRST100", message: "Invalid offset" });
    }

    return { limit, offset };
  };

  const objectOrError = (rows: unknown[], wantsObject: boolean): unknown => {
    if (!wantsObject) return rows;
    if (rows.length !== 1) {
      throw new ApiError(406, {
        code: "PGRST116",
        details: `Results contain ${rows.length} rows, application/vnd.pgrst.object+json requires 1 row`,
        hint: null,
        message: "JSON object requested, multiple (or no) rows returned",
      });
    }
    return rows[0];
  };

  const table = async (name: string, request: Request, url: URL, ctx: RequestContext) => {
    const method = request.method.toUpperCase();
    const prefer = request.headers.get("prefer") ?? "";
    const accept = request.headers.get("accept") ?? "";
    const wantsObject = accept.includes("application/vnd.pgrst.object+json");
    const returnRepresentation = /return=representation/.test(prefer);
    const countExact = /count=exact/.test(prefer);

    let body: unknown = null;
    if (method === "POST" || method === "PATCH" || method === "PUT") {
      const text = await request.text();
      body = text ? JSON.parse(text) : null;
    }

    return runner.run(ctx, async (tx) => {
      const rel = await relation(tx, name);
      const selectList = parseSelect(url.searchParams.get("select"), rel);
      const where = buildWhere(url.searchParams, rel, method === "PATCH" ? Object.keys(body ?? {}).length : 0);
      const order = parseOrder(url.searchParams.get("order"), rel);
      const { limit, offset } = parseWindow(url, request.headers.get("range"));
      const windowSql = `${limit !== null ? ` limit ${limit}` : ""}${offset ? ` offset ${offset}` : ""}`;
      const target = `public.${quoteIdent(name)}`;

      if (method === "GET" || method === "HEAD") {
        const { rows } = await tx.query(`select ${selectList} from ${target}${where.sql}${order}${windowSql}`, where.values);
        let total: number | null = null;
        if (countExact) {
          const count = await tx.query<{ n: number }>(
            `select count(*)::int as n from ${target}${where.sql}`,
            where.values,
          );
          total = count.rows[0].n;
        }

        const payload = method === "HEAD" ? null : objectOrError(rows, wantsObject);
        const range =
          rows.length === 0
            ? `*/${total ?? "*"}`
            : `${offset}-${offset + rows.length - 1}/${total ?? "*"}`;

        return new Response(method === "HEAD" ? null : JSON.stringify(payload), {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8", "content-range": range },
        });
      }

      if (method === "POST") {
        const rowsIn = (Array.isArray(body) ? body : [body]) as Record<string, unknown>[];
        if (rowsIn.length === 0 || rowsIn.some((row) => !row || typeof row !== "object")) {
          throw new ApiError(400, { code: "PGRST102", message: "Invalid request body" });
        }
        const columns = Object.keys(rowsIn[0]).map((key) => column(rel, key));
        const values: unknown[] = [];
        const tuples = rowsIn
          .map(
            (row) =>
              `(${Object.keys(row)
                .map((key) => {
                  values.push(row[key] ?? null);
                  return `$${values.length}`;
                })
                .join(", ")})`,
          )
          .join(", ");

        const returning = returnRepresentation ? ` returning ${selectList}` : "";
        const { rows } = await tx.query(
          `insert into ${target} (${columns.join(", ")}) values ${tuples}${returning}`,
          values,
        );

        return new Response(returnRepresentation ? JSON.stringify(objectOrError(rows, wantsObject)) : null, {
          status: 201,
          headers: { "content-type": "application/json; charset=utf-8" },
        });
      }

      if (method === "PATCH") {
        const patch = (body ?? {}) as Record<string, unknown>;
        const keys = Object.keys(patch);
        if (keys.length === 0) {
          throw new ApiError(400, { code: "PGRST102", message: "No values to update" });
        }
        const values: unknown[] = [];
        const assignments = keys
          .map((key) => {
            values.push(patch[key] ?? null);
            return `${column(rel, key)} = $${values.length}`;
          })
          .join(", ");
        const returning = returnRepresentation ? ` returning ${selectList}` : "";
        const { rows } = await tx.query(
          `update ${target} set ${assignments}${where.sql}${returning}`,
          [...values, ...where.values],
        );

        return new Response(returnRepresentation ? JSON.stringify(objectOrError(rows, wantsObject)) : null, {
          status: returnRepresentation ? 200 : 204,
          headers: { "content-type": "application/json; charset=utf-8" },
        });
      }

      if (method === "DELETE") {
        const returning = returnRepresentation ? ` returning ${selectList}` : "";
        const { rows } = await tx.query(`delete from ${target}${where.sql}${returning}`, where.values);
        return new Response(returnRepresentation ? JSON.stringify(objectOrError(rows, wantsObject)) : null, {
          status: returnRepresentation ? 200 : 204,
          headers: { "content-type": "application/json; charset=utf-8" },
        });
      }

      throw new ApiError(405, { message: `Method ${method} is not supported` });
    });
  };

  const rpc = async (name: string, request: Request, url: URL, ctx: RequestContext) => {
    const method = request.method.toUpperCase();
    if (method !== "POST" && method !== "GET") {
      throw new ApiError(405, { message: `Method ${method} is not supported for RPC` });
    }
    if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
      throw new ApiError(400, { code: "PGRST102", message: `Invalid function name "${name}"` });
    }

    let args: Record<string, unknown> = {};
    if (method === "POST") {
      const text = await request.text();
      args = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } else {
      args = Object.fromEntries(url.searchParams);
    }

    return runner.run(ctx, async (tx) => {
      const { rows: functions } = await tx.query<{
        proretset: boolean;
        proargnames: string[] | null;
        arg_types: string[] | null;
        return_type: string;
        return_typtype: string;
      }>(
        `select p.proretset,
                p.proargnames,
                (select array_agg(format_type(u.oid, null) order by u.ord)
                   from unnest(p.proargtypes::oid[]) with ordinality as u(oid, ord)) as arg_types,
                format_type(p.prorettype, null) as return_type,
                t.typtype as return_typtype
           from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
           join pg_type t on t.oid = p.prorettype
          where n.nspname = 'public'
            and p.proname = $1`,
        [name],
      );

      const fn = functions[0];
      if (!fn) {
        throw new ApiError(404, {
          code: "PGRST202",
          message: `Could not find the function public.${name} in the schema cache`,
          details: null,
          hint: null,
        });
      }

      const argNames = fn.proargnames ?? [];
      const argTypes = fn.arg_types ?? [];
      const values: unknown[] = [];

      // Named notation, like PostgREST: arguments the caller left out keep
      // their declared defaults.
      const provided = argNames
        .map((argName, index) => ({ argName, value: args[argName], type: argTypes[index] ?? "text" }))
        .filter((arg) => arg.value !== undefined);

      const callArgs =
        provided.length > 0
          ? provided.map((arg) => {
              values.push(arg.value);
              return `${quoteIdent(arg.argName)} := $${values.length}::${arg.type}`;
            })
          : Object.values(args).map((value, index) => {
              values.push(value);
              return `$${values.length}::${argTypes[index] ?? "text"}`;
            });

      const call = `public.${quoteIdent(name)}(${callArgs.join(", ")})`;

      if (fn.proretset || fn.return_typtype === "c") {
        const { rows } = await tx.query(`select * from ${call}`, values);
        return Response.json(rows);
      }

      const { rows } = await tx.query<{ result: unknown }>(`select ${call} as result`, values);
      if (fn.return_type === "void") return new Response(null, { status: 204 });
      return Response.json(rows[0]?.result ?? null);
    });
  };

  return async function handle(request: Request, url: URL, ctx: RequestContext): Promise<Response> {
    const segments = url.pathname.replace(/^\/rest\/v1\/?/, "").split("/").filter(Boolean);
    if (segments[0] === "rpc" && segments[1]) return rpc(segments[1], request, url, ctx);
    if (segments.length !== 1) throw new ApiError(404, { message: "Not found" });
    return table(segments[0], request, url, ctx);
  };
}
