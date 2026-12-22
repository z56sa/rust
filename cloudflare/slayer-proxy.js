/**
 * Anime Slayer relay for Cloudflare Workers.
 *
 * Render's IP range is blocked by Anime Slayer's Cloudflare rules (every API
 * request returns 403), which is why the site falls back to third-party
 * players. Deploying this Worker gives the site an egress that is not blocked.
 *
 * Deploy:
 *   1. https://dash.cloudflare.com -> Workers & Pages -> Create -> Worker
 *   2. Paste this file, click Deploy.
 *   3. Copy the worker URL (https://<name>.<account>.workers.dev).
 *   4. In Render -> your service -> Environment, add:
 *        SLAYER_PROXY_URL = https://<name>.<account>.workers.dev
 *   5. Redeploy the site (or just wait for the next deploy).
 *
 * The Worker forwards:
 *   /anime/get-anime-details?...  -> https://anslayer.com/anime/public/anime/get-anime-details?...
 *   /animes/get-published-animes  -> https://anslayer.com/anime/public/animes/get-published-animes
 *   /google.php, /v-qs.php        -> https://anslayer.com/anime/public/...
 *
 * Optional: set the RELAY_TOKEN secret and append ?token=... to the Worker URL
 * used in SLAYER_PROXY_URL to keep the relay private.
 */

const ORIGIN = "https://anslayer.com/anime/public";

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
  "x-forwarded-for",
  "x-forwarded-proto",
  "x-real-ip",
]);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (env.RELAY_TOKEN && url.searchParams.get("token") !== env.RELAY_TOKEN) {
      return new Response("Unauthorized", { status: 401 });
    }

    if (url.pathname === "/" || url.pathname === "/health") {
      return new Response("slayer relay ok", { status: 200 });
    }

    const target = `${ORIGIN}${url.pathname}${url.search}`;

    const headers = new Headers();
    for (const [key, value] of request.headers) {
      if (!HOP_BY_HOP.has(key.toLowerCase())) headers.set(key, value);
    }

    const init = { method: request.method, headers, redirect: "follow" };
    if (request.method !== "GET" && request.method !== "HEAD") {
      init.body = request.body;
    }

    const upstream = await fetch(target, init);

    const response = new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: upstream.headers,
    });

    response.headers.set("Access-Control-Allow-Origin", "*");
    response.headers.set("Access-Control-Allow-Headers", "*");
    response.headers.set("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    response.headers.set("Cache-Control", "no-store");

    return response;
  },
};
