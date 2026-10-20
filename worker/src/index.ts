/**
 * KeepVault API — a thin, authenticated proxy in front of an R2 bucket.
 *
 * The Worker never sees plaintext: every object is encrypted on the device
 * before upload. It only enforces auth, key hygiene and conditional writes.
 *
 *   GET    /api/health              -> { ok: true }            (no auth)
 *   GET    /api/obj/<key>           -> object bytes, ETag header
 *   HEAD   /api/obj/<key>           -> 200/404 + ETag
 *   PUT    /api/obj/<key>           -> { etag }   honours If-Match / If-None-Match: *
 *   DELETE /api/obj/<key>           -> 204
 *   POST   /api/delete              -> body { keys: string[] } -> { deleted }
 *   GET    /api/usage               -> { objects, bytes }
 */

export interface Env {
  VAULT: R2Bucket;
  API_TOKEN: string;
  ALLOWED_ORIGINS?: string;
}

// Origins used by the Capacitor Android WebView.
const BUILTIN_ORIGINS = ["https://localhost", "http://localhost", "capacitor://localhost"];
const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._\-/]{0,511}$/;
const MAX_BODY = 100 * 1024 * 1024; // Workers request-body ceiling on the free plan

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });

    const cors = corsHeaders(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    let res: Response;
    try {
      res = await route(req, env, url);
    } catch (err) {
      console.error(err);
      res = json({ error: "internal" }, 500);
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    out.headers.set("Cache-Control", "no-store");
    out.headers.set("X-Content-Type-Options", "nosniff");
    return out;
  },
} satisfies ExportedHandler<Env>;

async function route(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname;

  if (path === "/api/health") return json({ ok: true });

  if (!env.API_TOKEN || env.API_TOKEN.length < 16) {
    return json({ error: "server_not_configured", hint: "set the API_TOKEN secret (16+ chars)" }, 500);
  }
  if (!(await authorized(req, env.API_TOKEN))) return json({ error: "unauthorized" }, 401);

  if (path.startsWith("/api/obj/")) {
    const key = decodeURIComponent(path.slice("/api/obj/".length));
    if (!validKey(key)) return json({ error: "bad_key" }, 400);
    switch (req.method) {
      case "GET":
      case "HEAD":
        return getObject(req, env, key);
      case "PUT":
        return putObject(req, env, key);
      case "DELETE":
        await env.VAULT.delete(key);
        return new Response(null, { status: 204 });
    }
    return json({ error: "method_not_allowed" }, 405);
  }

  if (path === "/api/delete" && req.method === "POST") {
    const body = (await req.json().catch(() => null)) as { keys?: unknown } | null;
    const keys = Array.isArray(body?.keys) ? body!.keys.filter((k): k is string => typeof k === "string") : [];
    if (keys.length === 0 || keys.length > 1000 || !keys.every(validKey)) return json({ error: "bad_keys" }, 400);
    await env.VAULT.delete(keys);
    return json({ deleted: keys.length });
  }

  if (path === "/api/usage" && req.method === "GET") {
    let objects = 0;
    let bytes = 0;
    let cursor: string | undefined;
    do {
      const page = await env.VAULT.list({ cursor, limit: 1000 });
      for (const o of page.objects) {
        objects++;
        bytes += o.size;
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return json({ objects, bytes });
  }

  return json({ error: "not_found" }, 404);
}

async function getObject(req: Request, env: Env, key: string): Promise<Response> {
  if (req.method === "HEAD") {
    const head = await env.VAULT.head(key);
    if (!head) return new Response(null, { status: 404 });
    return new Response(null, { headers: { ETag: head.httpEtag, "Content-Length": String(head.size) } });
  }
  const obj = await env.VAULT.get(key);
  if (!obj) return json({ error: "not_found" }, 404);
  return new Response(obj.body, {
    headers: {
      ETag: obj.httpEtag,
      "Content-Type": "application/octet-stream",
      "Content-Length": String(obj.size),
    },
  });
}

async function putObject(req: Request, env: Env, key: string): Promise<Response> {
  const len = Number(req.headers.get("Content-Length") ?? "0");
  if (len > MAX_BODY) return json({ error: "too_large" }, 413);

  const ifMatch = req.headers.get("If-Match");
  const ifNoneMatch = req.headers.get("If-None-Match");
  const onlyIf: R2Conditional = {};
  if (ifMatch) onlyIf.etagMatches = stripQuotes(ifMatch);
  if (ifNoneMatch === "*") {
    // Create-only. R2 has no direct "must not exist" flag, so check first.
    if (await env.VAULT.head(key)) return json({ error: "precondition_failed" }, 412);
  }

  const body = await req.arrayBuffer();
  const put = await env.VAULT.put(key, body, {
    onlyIf: ifMatch ? onlyIf : undefined,
    httpMetadata: { contentType: "application/octet-stream" },
  });
  // With onlyIf, R2 returns null when the condition fails.
  if (!put) return json({ error: "precondition_failed" }, 412);
  return json({ etag: put.httpEtag }, 200, { ETag: put.httpEtag });
}

async function authorized(req: Request, token: string): Promise<boolean> {
  const header = req.headers.get("Authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  // Constant-time comparison via hashing both sides.
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(given)),
    crypto.subtle.digest("SHA-256", enc.encode(token)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b) && given.length > 0;
}

function validKey(key: string): boolean {
  return KEY_RE.test(key) && !key.includes("..") && !key.includes("//");
}

function stripQuotes(s: string): string {
  return s.replace(/^W\//, "").replace(/^"|"$/g, "");
}

function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get("Origin");
  const extra = (env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const self = new URL(req.url).origin;
  const allowed = origin && (origin === self || BUILTIN_ORIGINS.includes(origin) || extra.includes(origin));
  if (!allowed) return {};
  return {
    "Access-Control-Allow-Origin": origin!,
    "Access-Control-Allow-Methods": "GET, HEAD, PUT, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, If-Match, If-None-Match",
    "Access-Control-Expose-Headers": "ETag",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}
