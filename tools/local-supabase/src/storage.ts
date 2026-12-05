import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Transaction } from "@electric-sql/pglite";
import { ApiError, type DbRunner, type RequestContext } from "./db.ts";
import { toApiError } from "./rest.ts";

type StoredObject = { bytes: Buffer; contentType: string };

const storageError = (status: number, error: string, message: string) =>
  new ApiError(status, { statusCode: String(status), error, message });

const encodePath = (value: string): string =>
  value
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");

/**
 * Storage stand-in for the private `listing-review` bucket.
 *
 * Object rows live in storage.objects and are protected by the real RLS
 * policies; the bytes are kept in memory (and on disk when dataDir is set).
 * Bucket limits (size, mime types) are enforced here, as the Storage API does.
 */
export function createStorage(runner: DbRunner, options: { dataDir?: string } = {}) {
  const objects = new Map<string, StoredObject>();
  const signedTokens = new Map<string, { key: string; expiresAt: number }>();

  const filePath = (key: string) =>
    options.dataDir ? path.join(options.dataDir, "storage", ...key.split("/")) : null;

  const put = async (key: string, object: StoredObject) => {
    objects.set(key, object);
    const target = filePath(key);
    if (target) {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, object.bytes);
    }
  };

  const drop = async (key: string) => {
    objects.delete(key);
    const target = filePath(key);
    if (target) await rm(target, { force: true });
  };

  /** Reads the uploaded file from either a raw body or a multipart form. */
  const readUpload = async (request: Request): Promise<StoredObject> => {
    const contentType = request.headers.get("content-type") ?? "application/octet-stream";

    if (contentType.startsWith("multipart/form-data")) {
      const form = await request.formData();
      for (const value of form.values()) {
        if (typeof value !== "string") {
          return {
            bytes: Buffer.from(await value.arrayBuffer()),
            contentType: value.type || "application/octet-stream",
          };
        }
      }
      throw storageError(400, "InvalidRequest", "No file found in the upload");
    }

    return {
      bytes: Buffer.from(await request.arrayBuffer()),
      contentType: contentType.split(";")[0].trim(),
    };
  };

  const upload = async (request: Request, bucket: string, name: string, ctx: RequestContext) => {
    const file = await readUpload(request);
    const upsert = request.headers.get("x-upsert") === "true";

    return runner.run(ctx, async (tx) => {
      const { rows: buckets } = await tx.query<{
        file_size_limit: number | null;
        allowed_mime_types: string[] | null;
      }>("select file_size_limit, allowed_mime_types from storage.buckets where id = $1", [bucket]);

      const info = buckets[0];
      if (!info) throw storageError(404, "Bucket not found", "Bucket not found");

      if (info.file_size_limit !== null && file.bytes.length > Number(info.file_size_limit)) {
        throw storageError(
          413,
          "Payload too large",
          `The object exceeded the maximum allowed size of ${info.file_size_limit} bytes`,
        );
      }
      if (info.allowed_mime_types && !info.allowed_mime_types.includes(file.contentType)) {
        throw storageError(
          415,
          "Unsupported Media Type",
          `mime type ${file.contentType} is not supported`,
        );
      }

      const existing = await tx.query<{ id: string }>(
        "select id from storage.objects where bucket_id = $1 and name = $2",
        [bucket, name],
      );

      let id: string;
      if (existing.rows[0]) {
        if (!upsert) throw storageError(409, "Duplicate", "The resource already exists");
        id = existing.rows[0].id;
        await tx.query(
          "update storage.objects set updated_at = now(), metadata = $2::jsonb where id = $1",
          [id, JSON.stringify({ mimetype: file.contentType, size: file.bytes.length })],
        );
      } else {
        const inserted = await tx.query<{ id: string }>(
          `insert into storage.objects (bucket_id, name, owner, metadata)
           values ($1, $2, $3, $4::jsonb)
           returning id`,
          [bucket, name, ctx.userId, JSON.stringify({ mimetype: file.contentType, size: file.bytes.length })],
        );
        id = inserted.rows[0].id;
      }

      await put(`${bucket}/${name}`, file);
      return Response.json({ Id: id, Key: `${bucket}/${name}` });
    });
  };

  const canRead = (tx: Transaction, bucket: string, name: string) =>
    tx.query<{ id: string }>("select id from storage.objects where bucket_id = $1 and name = $2", [
      bucket,
      name,
    ]);

  const signOne = async (request: Request, bucket: string, name: string, ctx: RequestContext) => {
    const body = (await request.json().catch(() => ({}))) as { expiresIn?: number };
    const expiresIn = Number(body.expiresIn ?? 3600);

    return runner.run(ctx, async (tx) => {
      const { rows } = await canRead(tx, bucket, name);
      if (!rows[0]) throw storageError(400, "InvalidRequest", "Object not found");

      const token = randomBytes(24).toString("hex");
      signedTokens.set(token, { key: `${bucket}/${name}`, expiresAt: Date.now() + expiresIn * 1000 });
      // Relative, like the Storage API: the client prefixes its own URL.
      return Response.json({ signedURL: `/object/sign/${bucket}/${encodePath(name)}?token=${token}` });
    });
  };

  const signMany = async (request: Request, bucket: string, ctx: RequestContext) => {
    const body = (await request.json()) as { expiresIn?: number; paths?: string[] };
    const expiresIn = Number(body.expiresIn ?? 3600);
    const paths = body.paths ?? [];

    return runner.run(ctx, async (tx) => {
      const results = [];
      for (const name of paths) {
        const { rows } = await canRead(tx, bucket, name);
        if (!rows[0]) {
          results.push({ path: name, error: "Object not found" });
          continue;
        }
        const token = randomBytes(24).toString("hex");
        signedTokens.set(token, { key: `${bucket}/${name}`, expiresAt: Date.now() + expiresIn * 1000 });
        results.push({ path: name, signedURL: `/object/sign/${bucket}/${encodePath(name)}?token=${token}` });
      }
      return Response.json(results);
    });
  };

  const remove = async (request: Request, bucket: string, ctx: RequestContext) => {
    const body = (await request.json()) as { prefixes?: string[] };
    const prefixes = body.prefixes ?? [];

    return runner.run(ctx, async (tx) => {
      const removed: Array<{ name: string }> = [];
      for (const name of prefixes) {
        const result = await tx.query<{ name: string }>(
          "delete from storage.objects where bucket_id = $1 and name = $2 returning name",
          [bucket, name],
        );
        if (result.rows[0]) {
          await drop(`${bucket}/${name}`);
          removed.push({ name });
        }
      }
      return Response.json(removed);
    });
  };

  const download = async (bucket: string, name: string, ctx: RequestContext) => {
    const visible = await runner.run(ctx, (tx) => canRead(tx, bucket, name));
    if (!visible.rows[0]) throw storageError(400, "InvalidRequest", "Object not found");
    return serve(`${bucket}/${name}`);
  };

  const serve = async (key: string) => {
    let object = objects.get(key);
    if (!object) {
      const target = filePath(key);
      if (target) {
        const bytes = await readFile(target).catch(() => null);
        if (bytes) object = { bytes, contentType: "application/octet-stream" };
      }
    }
    if (!object) throw storageError(404, "Not Found", "Object not found");

    return new Response(new Uint8Array(object.bytes), {
      status: 200,
      headers: { "content-type": object.contentType, "content-length": String(object.bytes.length) },
    });
  };

  const route = async (request: Request, url: URL, ctx: RequestContext): Promise<Response> => {
    const rest = url.pathname.replace(/^\/storage\/v1\//, "");
    const method = request.method.toUpperCase();

    if (rest.startsWith("object/sign/")) {
      const tail = rest.slice("object/sign/".length);
      const slash = tail.indexOf("/");

      if (slash === -1) {
        if (method !== "POST") throw storageError(405, "Method Not Allowed", "Method not allowed");
        return signMany(request, decodeURIComponent(tail), ctx);
      }

      const bucket = decodeURIComponent(tail.slice(0, slash));
      const name = decodeURIComponent(tail.slice(slash + 1));

      if (method === "POST") return signOne(request, bucket, name, ctx);

      if (method === "GET" || method === "HEAD") {
        const token = url.searchParams.get("token") ?? "";
        const entry = signedTokens.get(token);
        if (!entry || entry.key !== `${bucket}/${name}` || entry.expiresAt <= Date.now()) {
          throw storageError(400, "InvalidRequest", "Invalid or expired signed URL");
        }
        return serve(entry.key);
      }

      throw storageError(405, "Method Not Allowed", "Method not allowed");
    }

    if (rest.startsWith("object/")) {
      const tail = rest.slice("object/".length);
      const slash = tail.indexOf("/");

      if (slash === -1) {
        if (method !== "DELETE") throw storageError(405, "Method Not Allowed", "Method not allowed");
        return remove(request, decodeURIComponent(tail), ctx);
      }

      const bucket = decodeURIComponent(tail.slice(0, slash));
      const name = decodeURIComponent(tail.slice(slash + 1));

      if (method === "POST" || method === "PUT") return upload(request, bucket, name, ctx);
      if (method === "GET" || method === "HEAD") return download(bucket, name, ctx);
      throw storageError(405, "Method Not Allowed", "Method not allowed");
    }

    throw storageError(404, "Not Found", `Local storage server has no route for ${method} /${rest}`);
  };

  return async function handle(request: Request, url: URL, ctx: RequestContext): Promise<Response> {
    try {
      return await route(request, url, ctx);
    } catch (error) {
      // Postgres errors (for example an RLS denial) become Storage API errors.
      const api = toApiError(error);
      const body = api.body as { message?: string };
      throw storageError(
        api.status,
        api.status === 403 ? "Unauthorized" : "Error",
        body.message ?? "Storage request failed",
      );
    }
  };
}
