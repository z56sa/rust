#!/usr/bin/env node
/**
 * Local Anime Slayer relay.
 *
 * Anime Slayer (anslayer.com) blocks datacenter IPs such as Render's with a
 * Cloudflare 403. This tiny relay runs on a residential connection, forwards
 * the few API calls the player needs, and can publish its public tunnel URL so
 * the deployed site picks it up automatically.
 *
 * Usage:
 *   node scripts/slayer-relay.mjs                 # listen on :8787
 *   node scripts/slayer-relay.mjs --tunnel        # tunnel + publish the URL
 *   node scripts/slayer-relay.mjs --publish       # publish the current URL
 *   node scripts/slayer-relay.mjs --tunnel --no-publish
 *   node scripts/slayer-relay.mjs --tunnel --no-restart
 *   node scripts/slayer-relay.mjs --tunnel --no-sync
 *
 * While it runs, the relay also syncs new episodes for still-airing series on a
 * timer (scripts/sync-slayer.mjs --ongoing --apply) so the site updates without
 * any manual work. Tune it with SLAYER_SYNC_INTERVAL_MS (default 30 minutes).
 */
import http from "node:http";
import https from "node:https";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const PORT = Number(process.env.SLAYER_RELAY_PORT || 8787);
const ORIGIN = "https://anslayer.com";
const CLIENT_ID = "android-app2";
const CLIENT_SECRET = "7befba6263cc14c90d2f1d6da2c5cf9b251bfbbd";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const PUBLISH_URL =
  process.env.SLAYER_RELAY_PUBLISH_URL ||
  "https://rust-anime.onrender.com/api/admin/relay?key=rust-fix-2026";
const args = new Set(process.argv.slice(2));

function forward(req, res) {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    // Accept both /anime/public/<path> (direct style) and /<path> (Worker
    // style). The deployed site uses the Worker-style root, so /v-qs.php has
    // to become /anime/public/v-qs.php upstream.
    let rawPath = req.url || "/";
    if (!rawPath.startsWith("/anime/public/")) {
      rawPath = "/anime/public" + (rawPath.startsWith("/") ? rawPath : "/" + rawPath);
    }
    const target = new URL(rawPath, ORIGIN);
    const headers = {
      "Client-Id": req.headers["client-id"] || CLIENT_ID,
      "Client-Secret": req.headers["client-secret"] || CLIENT_SECRET,
      Accept: req.headers.accept || "application/json",
      "User-Agent": UA,
      "Accept-Language": "ar,en;q=0.9",
      Referer: "https://anslayer.com/",
    };
    if (req.headers["content-type"]) headers["Content-Type"] = req.headers["content-type"];
    if (body.length) headers["Content-Length"] = String(body.length);

    const started = Date.now();
    const upstream = https.request(
      {
        hostname: target.hostname,
        port: 443,
        path: target.pathname + target.search,
        method: req.method,
        headers,
        timeout: 25000,
        // google.php returns the caller IP and v-qs.php must arrive from that
        // same IP. Pinning to IPv4 keeps the seed stable (otherwise one call
        // can leave over IPv6 and the other over IPv4 and v-qs fails).
        family: 4,
      },
      (up) => {
        const outHeaders = {
          "Content-Type": up.headers["content-type"] || "application/octet-stream",
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "*",
          "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
          "Cache-Control": "no-store",
        };
        res.writeHead(up.statusCode || 502, outHeaders);
        up.pipe(res);
        console.log(
          `[relay] ${req.method} ${target.pathname}${target.search.slice(0, 60)} -> ${up.statusCode} (${Date.now() - started}ms)`
        );
      }
    );
    upstream.on("timeout", () => upstream.destroy(new Error("upstream timeout")));
    upstream.on("error", (err) => {
      console.error(`[relay] ${req.method} ${req.url} -> ${err.message}`);
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
      res.end(JSON.stringify({ error: "relay_failed", message: err.message }));
    });
    if (body.length) upstream.write(body);
    upstream.end();
  });
}

const server = http.createServer((req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    });
    res.end();
    return;
  }
  if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, uptime: process.uptime() }));
    return;
  }
  forward(req, res);
});

server.listen(PORT, () => {
  console.log(`[relay] listening on http://127.0.0.1:${PORT}`);
  if (args.has("--tunnel")) startTunnel();
});

let currentUrl = "";

async function publish(url) {
  currentUrl = url;
  try {
    const res = await fetch(PUBLISH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(30000),
    });
    const text = await res.text();
    console.log(`[relay] publish -> ${res.status} ${text.slice(0, 120)}`);
  } catch (e) {
    console.error("[relay] publish failed:", e.message);
  }
}

function startTunnel() {
  const candidates = [
    process.env.SLAYER_RELAY_CLOUDFLARED,
    path.join(process.env.LOCALAPPDATA || "", "slayer-relay", "cloudflared.exe"),
    path.join(os.tmpdir(), "cloudflared.exe"),
    path.join(process.cwd(), "cloudflared.exe"),
    "cloudflared",
  ].filter(Boolean);
  const bin = candidates.find((p) => p === "cloudflared" || fs.existsSync(p)) || "cloudflared";
  console.log(`[relay] starting cloudflared quick tunnel (${bin})...`);
  const child = spawn(bin, ["tunnel", "--url", `http://127.0.0.1:${PORT}`, "--no-autoupdate"], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let found = false;
  const onData = (buf) => {
    const text = buf.toString();
    const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (m && !found) {
      found = true;
      console.log(`\n[relay] PUBLIC URL: ${m[0]}\n`);
      fs.writeFileSync(path.join(process.cwd(), "slayer-relay-url.txt"), m[0] + "\n");
      if (!args.has("--no-publish")) publish(m[0]);
      // A quick tunnel can outlive a forgotten publish (the database row may be
      // reset on a fresh Neon branch), so refresh it periodically.
      setInterval(() => {
        if (currentUrl) publish(currentUrl);
      }, 10 * 60 * 1000);
    }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("exit", (code) => {
    console.error(`[relay] cloudflared exited (${code})`);
    if (!found) console.error("[relay] no tunnel URL was produced");
    if (!args.has("--no-restart")) {
      // Quick tunnels are best-effort; a fresh one gets a new URL which is
      // published to the site automatically.
      console.log("[relay] restarting tunnel in 5s...");
      setTimeout(startTunnel, 5000);
    }
  });
}

// ---------------------------------------------------------------------------
// Automatic new-episode sync.
//
// Anime Slayer publishes new episodes at unpredictable times, and it blocks
// Render's datacenter IPs, so the only machine that can see them is this relay
// on a residential connection. The relay therefore runs the incremental sync
// itself on a timer, in two passes:
//
//   1. --latest --add-new  reads Anime Slayer's update feed, which catches
//      shows that are not in animeSlayerMap.json and can even add a genuinely
//      new airing show to the catalogue.
//   2. --ongoing           walks every mapped still-airing series, so a busy
//      update feed (only the newest 25 rows are exposed) cannot hide episodes.
//
// Both passes only insert episode rows the database is missing, so every run is
// safe to repeat. Start the relay with --no-sync to disable it, or tune the
// interval with SLAYER_SYNC_INTERVAL_MS (default 30 minutes).
// ---------------------------------------------------------------------------
const SITE_URL = process.env.SLAYER_SITE_URL || "https://rust-anime.onrender.com";
const SYNC_INTERVAL_MS = Number(process.env.SLAYER_SYNC_INTERVAL_MS || 30 * 60 * 1000);
const SYNC_START_DELAY_MS = Number(process.env.SLAYER_SYNC_START_DELAY_MS || 60 * 1000);
const SYNC_PASSES = [["--latest", "--add-new"], ["--ongoing"]];
let syncRunning = false;
let syncQueue = [];

function runEpisodeSync(reason) {
  if (args.has("--no-sync") || syncRunning) return;
  const script = path.join(process.cwd(), "scripts", "sync-slayer.mjs");
  if (!fs.existsSync(script)) {
    console.error(`[sync] skipped: ${script} not found`);
    return;
  }

  syncRunning = true;
  syncQueue = SYNC_PASSES.map((pass) => pass.slice());
  runNextSyncPass(reason);
}

function runNextSyncPass(reason) {
  const pass = syncQueue.shift();
  if (!pass) {
    syncRunning = false;
    return;
  }

  const script = path.join(process.cwd(), "scripts", "sync-slayer.mjs");
  const started = Date.now();
  console.log(`[sync] start ${pass.join(" ")} (${reason}) at ${new Date().toISOString()}`);
  const child = spawn(
    process.execPath,
    [script, ...pass, "--apply", `--base=${SITE_URL}`, "--delay=1200"],
    { cwd: process.cwd(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }
  );

  child.stdout.on("data", (buf) => process.stdout.write(`[sync] ${buf}`));
  child.stderr.on("data", (buf) => process.stderr.write(`[sync] ${buf}`));
  child.on("error", (err) => {
    syncRunning = false;
    console.error(`[sync] spawn failed: ${err.message}`);
  });
  child.on("exit", (code) => {
    console.log(
      `[sync] done ${pass.join(" ")} (code ${code}) in ${Math.round((Date.now() - started) / 1000)}s`
    );
    runNextSyncPass(reason);
  });
}

if (!args.has("--no-sync")) {
  setTimeout(() => runEpisodeSync("startup"), SYNC_START_DELAY_MS);
  setInterval(() => runEpisodeSync("timer"), SYNC_INTERVAL_MS);
  console.log(
    `[sync] automatic episode sync enabled (every ${Math.round(SYNC_INTERVAL_MS / 60000)} min)`
  );
}

