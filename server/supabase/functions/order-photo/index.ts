// order-photo: hands out one-time upload links for a buyer's photo, then a
// long-lived read link the shop opens from the Shopify order.
//
// The page (index.html, uploadOrderPhoto) calls it twice around one upload:
//   POST {action:'start', ref, kind, name, type, size} -> {path, uploadUrl}
//   PUT  <the file> to uploadUrl            (straight to Supabase Storage)
//   POST {action:'finish', path}                       -> {url}
//
// The bucket is private. Nobody can list it or read from it without a link
// this function signed. The service-role key never leaves this function.
//
// Env (set as function secrets):
//   ALLOWED_ORIGINS  comma-separated, e.g.
//                    https://www.memorymugco.com,https://memorymugco.com
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY  (provided by Supabase)
//
// Deploy with JWT verification OFF: the page calls it without a login.

import { createClient } from "npm:@supabase/supabase-js@2";

const BUCKET = "order-photos";
const MAX_BYTES = 25 * 1024 * 1024; // keep in step with the bucket's limit
const LINK_DAYS = 365;              // how long the shop's link keeps working

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/gif": "gif",
};

// The http:// names are there because HTTPS is not enforced on GitHub Pages
// yet; drop them once it is. signarama2023.github.io is the Pages fallback
// address. localhost:8000 is the local preview (tools/serve-*). An Origin
// header only stops other websites in a browser; it is not authentication.
const ALLOWED = (Deno.env.get("ALLOWED_ORIGINS") ??
  "https://www.memorymugco.com,https://memorymugco.com," +
  "http://www.memorymugco.com,http://memorymugco.com," +
  "https://signarama2023.github.io,http://localhost:8000")
  .split(",").map((s) => s.trim()).filter(Boolean);

function headersFor(origin: string): HeadersInit {
  return {
    "Access-Control-Allow-Origin": ALLOWED.includes(origin) ? origin : ALLOWED[0],
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
    "Content-Type": "application/json",
  };
}

function reply(body: unknown, status: number, h: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers: h });
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") ?? "";
  const h = headersFor(origin);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (req.method !== "POST") return reply({ error: "method" }, 405, h);
  if (!ALLOWED.includes(origin)) return reply({ error: "origin" }, 403, h);

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return reply({ error: "body" }, 400, h);

  const sb = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  if (body.action === "start") {
    const type = String(body.type ?? "").toLowerCase();
    const size = Number(body.size ?? 0);
    const ext = EXT[type];
    if (!ext) return reply({ error: "type" }, 400, h);
    if (!(size > 0 && size <= MAX_BYTES)) return reply({ error: "size" }, 400, h);
    const ref = String(body.ref ?? "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 24) || "order";
    const kind = body.kind === "original" ? "original" : "cropped";
    const month = new Date().toISOString().slice(0, 7);
    const path = `${month}/${ref}-${crypto.randomUUID()}-${kind}.${ext}`;
    const { data, error } = await sb.storage.from(BUCKET).createSignedUploadUrl(path);
    if (error || !data) return reply({ error: "sign" }, 500, h);
    return reply({ path, uploadUrl: data.signedUrl }, 200, h);
  }

  if (body.action === "finish") {
    const path = String(body.path ?? "");
    if (!/^\d{4}-\d{2}\/[A-Za-z0-9-]+\.(jpg|png|webp|heic|heif|gif)$/.test(path)) {
      return reply({ error: "path" }, 400, h);
    }
    const { data, error } = await sb.storage.from(BUCKET)
      .createSignedUrl(path, LINK_DAYS * 24 * 60 * 60);
    if (error || !data) return reply({ error: "missing" }, 404, h);
    return reply({ url: data.signedUrl }, 200, h);
  }

  return reply({ error: "action" }, 400, h);
});
