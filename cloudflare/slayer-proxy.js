/**
 * Anime Slayer relay for Cloudflare Workers.
 *
 * Render's IP range is blocked by Anime Slayer's Cloudflare rules (every API
 * request returns 403), so the deployed site uses this Worker as its egress.
 *
 * Deploy (once):
 *   1. Open https://dash.cloudflare.com -> Workers & Pages -> rust-anime
 *      -> Edit code.
 *   2. Replace the whole file with this file and click Deploy.
 *   3. In Render -> rust-anime! -> Environment, set:
 *        RELAY_URL = https://<name>.<account>.workers.dev
 *      (SLAYER_PROXY_URL is also accepted and wins over RELAY_URL.)
 *   4. Render redeploys automatically after saving the env var.
 *
 * Supported routes:
 *   GET  /health                         -> { ok: true, relay: "cloudflare-worker" }
 *   *    /animes/get-published-animes... -> https://anslayer.com/anime/public/animes/...
 *   *    /anime/get-anime-details...     -> https://anslayer.com/anime/public/anime/...
 *   *    /google.php, /v-qs.php          -> https://anslayer.com/anime/public/...
 *   GET  /?url=<encoded absolute URL>    -> stream/file proxy with browser headers
 *   (The /anime/public/... prefix is accepted too and normalised.)
 *
 * Optional:
 *   RELAY_TOKEN secret -> require ?token=... or x-relay-token header on API paths.
 *   SLAYER_CLIENT_ID / SLAYER_CLIENT_SECRET overrides the bundled app headers.
 */

const ORIGIN = "https://anslayer.com/anime/public";
const DEFAULT_CLIENT_ID = "android-app2";
const DEFAULT_CLIENT_SECRET = "7befba6263cc14c90d2f1d6da2c5cf9b251bfbbd";
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const HOP_BY_HOP = new Set([
  "host",
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "cf-connecting-ip",
  "cf-ipcountry",
  "cf-ray",
  "cf-visitor",
  "cf-worker",
  "x-forwarded-for",
  "x-forwarded-proto",
  "x-real-ip",
]);

function corsHeaders(extra) {
  const headers = new Headers(extra || {});
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Headers", "Range, Content-Type, x-relay-token, x-relay-secret, x-upstream-cookie, x-upstream-ua, x-upstream-referer");
  headers.set("Access-Control-Allow-Methods", "GET, HEAD, POST, OPTIONS");
  headers.set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges, Content-Type");
  return headers;
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: corsHeaders({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }),
  });
}

function isAuthorized(request, env, url) {
  if (!env || !env.RELAY_TOKEN) return true;
  const token = request.headers.get("x-relay-token") || url.searchParams.get("token") || "";
  return token === env.RELAY_TOKEN;
}

async function proxyStream(request, url, env) {
  const targetRaw = url.searchParams.get("url");
  if (!targetRaw) return new Response("Missing url param", { status: 400, headers: corsHeaders() });
  let target;
  try {
    target = new URL(targetRaw);
  } catch {
    return new Response("Invalid url param", { status: 400, headers: corsHeaders() });
  }
  if (target.protocol !== "https:" && target.protocol !== "http:") {
    return new Response("Invalid url protocol", { status: 400, headers: corsHeaders() });
  }

  const headers = new Headers();
  const range = request.headers.get("range");
  if (range) headers.set("Range", range);
  headers.set("User-Agent", request.headers.get("x-upstream-ua") || BROWSER_UA);
  headers.set("Referer", request.headers.get("x-upstream-referer") || `${target.origin}/`);
  headers.set("Origin", target.origin);
  const cookie = request.headers.get("x-upstream-cookie");
  if (cookie) headers.set("Cookie", cookie);

  const upstream = await fetch(target.toString(), {
    method: request.method === "HEAD" ? "HEAD" : "GET",
    headers,
    redirect: "follow",
  });

  const out = corsHeaders();
  for (const name of ["content-type", "content-length", "content-range", "accept-ranges", "cache-control", "etag", "last-modified"]) {
    const value = upstream.headers.get(name);
    if (value) out.set(name, value);
  }
  if (!out.has("cache-control")) out.set("Cache-Control", "no-store");
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

async function relaySlayerApi(request, url, env) {
  let path = url.pathname;
  if (path === "/") return new Response("slayer relay ok", { status: 200, headers: corsHeaders() });
  if (path.startsWith("/anime/public/")) path = path.slice("/anime/public".length);
  else if (path === "/anime/public") path = "/";

  const allowed =
    path.startsWith("/animes/") ||
    path.startsWith("/anime/") ||
    path === "/google.php" ||
    path === "/v-qs.php";
  if (!allowed) return new Response("Not found", { status: 404, headers: corsHeaders() });

  const headers = new Headers();
  for (const [key, value] of request.headers) {
    if (!HOP_BY_HOP.has(key.toLowerCase())) headers.set(key, value);
  }
  headers.set("Client-Id", env?.SLAYER_CLIENT_ID || headers.get("Client-Id") || DEFAULT_CLIENT_ID);
  headers.set("Client-Secret", env?.SLAYER_CLIENT_SECRET || headers.get("Client-Secret") || DEFAULT_CLIENT_SECRET);
  headers.set("Accept", headers.get("Accept") || "application/json");
  headers.set("Accept-Language", "ar,en;q=0.9");
  headers.set("User-Agent", BROWSER_UA);
  headers.set("Referer", "https://anslayer.com/");
  headers.delete("x-relay-token");
  headers.delete("x-relay-secret");

  const method = request.method.toUpperCase();
  let body;
  if (method !== "GET" && method !== "HEAD") {
    body = await request.arrayBuffer();
    headers.set("Content-Length", String(body.byteLength));
  }

  const upstream = await fetch(`${ORIGIN}${path}${url.search}`, {
    method,
    headers,
    body,
    redirect: "follow",
  });

  const out = corsHeaders();
  const type = upstream.headers.get("content-type");
  if (type) out.set("Content-Type", type);
  const len = upstream.headers.get("content-length");
  if (len) out.set("Content-Length", len);
  out.set("Cache-Control", "no-store");
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: out,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    if (url.pathname === "/health" || url.pathname === "/healthz") {
      return jsonResponse({ ok: true, relay: "cloudflare-worker" });
    }

    if (url.searchParams.has("url")) {
      try {
        return await proxyStream(request, url, env);
      } catch (error) {
        return jsonResponse({ ok: false, error: String(error?.message || error) }, 502);
      }
    }

    if (!isAuthorized(request, env, url)) {
      return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
    }

    try {
      return await relaySlayerApi(request, url, env);
    } catch (error) {
      return jsonResponse({ ok: false, error: String(error?.message || error) }, 502);
    }
  },
};
