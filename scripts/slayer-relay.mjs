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
import { spawn, execFileSync } from "node:child_process";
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
  "https://rust-anime-53zy.onrender.com/api/admin/relay?key=rust-fix-2026";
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
let publishTimer = null;

async function publish(url, attempt = 0) {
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
    if (!res.ok) throw new Error(`status ${res.status}`);
  } catch (e) {
    console.error("[relay] publish failed:", e.message);
    // The site may be mid-deploy (Render answers 404 while building); keep
    // retrying for a few minutes so the database ends up with this URL.
    if (attempt < 20) {
      setTimeout(() => {
        if (currentUrl === url) publish(url, attempt + 1);
      }, 20000);
    }
  }
}

async function waitForReachable(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(4000) });
      if (res.ok) return true;
    } catch {
      // not reachable yet
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  return false;
}

async function announceTunnelUrl(url, healthTimeoutMs) {
  // Quick tunnels can take a few minutes before their DNS record propagates.
  // When a tunnel has already confirmed it is connected, publish immediately
  // and let the edge DNS catch up instead of discarding a healthy tunnel.
  if (healthTimeoutMs > 0) {
    const ok = await waitForReachable(url, healthTimeoutMs);
    if (!ok) return false;
  }
  console.log(`\n[relay] PUBLIC URL: ${url}\n`);
  fs.writeFileSync(path.join(process.cwd(), "slayer-relay-url.txt"), url + "\n");
  if (!args.has("--no-publish")) await publish(url);
  // A quick tunnel can outlive a forgotten publish (the database row may be
  // reset on a fresh Neon branch), so refresh it periodically.
  if (!publishTimer) {
    publishTimer = setInterval(() => {
      if (currentUrl) publish(currentUrl);
    }, 10 * 60 * 1000);
  }
  return true;
}

// "auto" tries localhost.run (SSH, immediate DNS, no interstitial) first,
// then Cloudflare quick tunnel, then localtunnel. localtunnel is last because
// its public edge shows a password reminder to visitors outside the tunnel
// host's IP (HTTP 511), which breaks server-side playback from Render.
const TUNNEL_MODE = (process.env.SLAYER_RELAY_TUNNEL || "auto").toLowerCase();

function startTunnel() {
  if (TUNNEL_MODE === "localtunnel") return startLocaltunnel();
  if (TUNNEL_MODE === "cloudflared") return startCloudflared();
  if (TUNNEL_MODE === "localhostrun") return startLocalhostRun();
  if (TUNNEL_MODE === "tunnelmole") return startTunnelmole();
  startTunnelmole({
    fallback: () =>
      startLocalhostRun({ fallback: () => startCloudflared({ fallback: () => startLocaltunnel() }) }),
  });
}

function startTunnelmole({ fallback } = {}) {
  const bin =
    process.env.SLAYER_RELAY_TUNNELMOLE ||
    path.join(
      process.env.LOCALAPPDATA || "",
      "slayer-relay",
      "tm",
      "node_modules",
      "tunnelmole",
      "dist",
      "bin",
      "tunnelmole.js"
    );
  if (!fs.existsSync(bin)) {
    console.error(`[relay] tunnelmole not found at ${bin}`);
    if (fallback) fallback();
    return;
  }
  console.log(`[relay] starting tunnelmole (${bin})...`);
  const child = spawn(process.execPath, [bin, String(PORT)], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let found = false;
  let handedOff = false;
  const fallbackTimer = setTimeout(() => {
    if (!found && fallback && !handedOff) {
      console.error("[relay] tunnelmole did not produce a URL in time");
      handedOff = true;
      try {
        child.kill();
      } catch {
        // ignore
      }
      fallback();
    }
  }, 40000);
  const onData = (buf) => {
    const text = buf.toString();
    const m = text.match(/https:\/\/[a-z0-9-]+\.tunnelmole\.net/i);
    if (m && !found) {
      found = true;
      clearTimeout(fallbackTimer);
      announceTunnelUrl(m[0], 12000).then((ok) => {
        if (!ok) {
          console.error(`[relay] tunnelmole URL ${m[0]} is not reachable`);
          try {
            child.kill();
          } catch {
            // ignore
          }
        }
      });
    }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("error", (err) => {
    clearTimeout(fallbackTimer);
    console.error(`[relay] tunnelmole spawn failed: ${err.message}`);
    if (fallback && !handedOff) {
      handedOff = true;
      fallback();
    }
  });
  child.on("exit", (code) => {
    clearTimeout(fallbackTimer);
    console.error(`[relay] tunnelmole exited (${code})`);
    if (handedOff) return;
    if (!found) {
      console.error("[relay] no tunnelmole URL was produced");
      if (fallback) {
        handedOff = true;
        fallback();
        return;
      }
    }
    if (!args.has("--no-restart")) {
      console.log("[relay] restarting tunnel in 5s...");
      setTimeout(startTunnel, 5000);
    }
  });
}

function startLocalhostRun({ fallback } = {}) {
  const sshBin = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "OpenSSH", "ssh.exe");
  const keyPath =
    process.env.SLAYER_RELAY_SSH_KEY ||
    path.join(process.env.LOCALAPPDATA || "", "slayer-relay", "localhostrun_key");
  if (!fs.existsSync(sshBin)) {
    console.error(`[relay] localhost.run skipped: ${sshBin} not found`);
    if (fallback) fallback();
    return;
  }
  if (!fs.existsSync(keyPath)) {
    try {
      const keygen = path.join(path.dirname(sshBin), "ssh-keygen.exe");
      execFileSync(keygen, ["-t", "ed25519", "-N", "", "-f", keyPath, "-q"], {
        stdio: "ignore",
        windowsHide: true,
      });
    } catch (e) {
      console.error(`[relay] localhost.run key generation failed: ${e.message}`);
      if (fallback) fallback();
      return;
    }
  }
  console.log("[relay] starting localhost.run tunnel...");
  const child = spawn(
    sshBin,
    [
      "-i",
      keyPath,
      "-o",
      "StrictHostKeyChecking=no",
      "-o",
      "UserKnownHostsFile=NUL",
      "-o",
      "BatchMode=yes",
      "-o",
      "ServerAliveInterval=30",
      "-o",
      "ServerAliveCountMax=3",
      "-o",
      "ExitOnForwardFailure=yes",
      "-T",
      "-R",
      `80:localhost:${PORT}`,
      "nokey@localhost.run",
    ],
    { stdio: ["ignore", "pipe", "pipe"], windowsHide: true }
  );
  let found = false;
  let handedOff = false;
  const fallbackTimer = setTimeout(() => {
    if (!found && fallback && !handedOff) {
      console.error("[relay] localhost.run did not produce a URL in time");
      handedOff = true;
      try {
        child.kill();
      } catch {
        // ignore
      }
      fallback();
    }
  }, 35000);
  const onData = (buf) => {
    const text = buf.toString();
    const m = text.match(/https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.lhr\.life/i);
    if (m && !found) {
      found = true;
      clearTimeout(fallbackTimer);
      // The SSH banner prints the URL only once forwarding is active.
      announceTunnelUrl(m[0], 12000).then((ok) => {
        if (!ok) {
          console.error(`[relay] localhost.run URL ${m[0]} is not reachable`);
          try {
            child.kill();
          } catch {
            // ignore
          }
        }
      });
    }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("error", (err) => {
    clearTimeout(fallbackTimer);
    console.error(`[relay] localhost.run spawn failed: ${err.message}`);
    if (fallback && !handedOff) {
      handedOff = true;
      fallback();
    }
  });
  child.on("exit", (code) => {
    clearTimeout(fallbackTimer);
    console.error(`[relay] localhost.run exited (${code})`);
    if (handedOff) return;
    if (!found) {
      console.error("[relay] no localhost.run URL was produced");
      if (fallback) {
        handedOff = true;
        fallback();
        return;
      }
    }
    if (!args.has("--no-restart")) {
      console.log("[relay] restarting tunnel in 5s...");
      setTimeout(startTunnel, 5000);
    }
  });
}

function startCloudflared({ fallback } = {}) {
  const candidates = [
    process.env.SLAYER_RELAY_CLOUDFLARED,
    path.join(process.env.LOCALAPPDATA || "", "slayer-relay", "cloudflared.exe"),
    path.join(os.tmpdir(), "cloudflared.exe"),
    path.join(process.cwd(), "cloudflared.exe"),
    "cloudflared",
  ].filter(Boolean);
  const bin = candidates.find((p) => p === "cloudflared" || fs.existsSync(p)) || "cloudflared";
  console.log(`[relay] starting cloudflared quick tunnel (${bin})...`);
  const child = spawn(
    bin,
    [
      "tunnel",
      "--url",
      `http://127.0.0.1:${PORT}`,
      "--no-autoupdate",
      // HTTPS over TCP 443 works on networks that block Cloudflare's UDP 7844.
      "--protocol",
      "http2",
      "--edge-ip-version",
      "4",
    ],
    {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    }
  );
  let pendingUrl = null;
  let found = false;
  let handedOff = false;
  const finishUrl = () => {
    if (!pendingUrl || found) return;
    found = true;
    announceTunnelUrl(pendingUrl, 0);
  };
  const fallbackTimer = setTimeout(() => {
    if (!found && fallback && !handedOff) {
      console.error("[relay] cloudflared did not establish a tunnel in time");
      handedOff = true;
      try {
        child.kill();
      } catch {
        // ignore
      }
      fallback();
    }
  }, 45000);
  const onData = (buf) => {
    const text = buf.toString();
    const urlMatch = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (urlMatch && !pendingUrl) pendingUrl = urlMatch[0];
    if (pendingUrl && /Registered tunnel connection/.test(text)) {
      clearTimeout(fallbackTimer);
      finishUrl();
    }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("error", (err) => {
    console.error(`[relay] cloudflared spawn failed: ${err.message}`);
    clearTimeout(fallbackTimer);
    if (fallback && !handedOff) {
      handedOff = true;
      fallback();
    }
  });
  child.on("exit", (code) => {
    clearTimeout(fallbackTimer);
    console.error(`[relay] cloudflared exited (${code})`);
    if (handedOff) return;
    if (!found) {
      console.error("[relay] no tunnel URL was produced");
      if (fallback) {
        handedOff = true;
        fallback();
        return;
      }
    }
    if (!args.has("--no-restart")) {
      // Quick tunnels are best-effort; a fresh one gets a new URL which is
      // published to the site automatically.
      console.log("[relay] restarting tunnel in 5s...");
      setTimeout(startTunnel, 5000);
    }
  });
}

function startLocaltunnel() {
  const candidates = [
    process.env.SLAYER_RELAY_LOCALTUNNEL,
    path.join(
      process.env.LOCALAPPDATA || "",
      "slayer-relay",
      "lt",
      "node_modules",
      "localtunnel",
      "bin",
      "lt.js"
    ),
  ].filter(Boolean);
  const bin = candidates.find((p) => fs.existsSync(p));
  if (!bin) {
    console.error("[relay] localtunnel is not installed");
    if (!args.has("--no-restart")) setTimeout(startTunnel, 10000);
    return;
  }
  console.log(`[relay] starting localtunnel (${bin})...`);
  const child = spawn(process.execPath, [bin, "--port", String(PORT)], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let found = false;
  const onData = (buf) => {
    const text = buf.toString();
    const m = text.match(/https:\/\/[a-z0-9-]+\.loca\.lt/);
    if (m && !found) {
      found = true;
      announceTunnelUrl(m[0], 25000).then((ok) => {
        if (!ok) {
          console.error(`[relay] localtunnel URL ${m[0]} is not reachable`);
          try {
            child.kill();
          } catch {
            // ignore
          }
        }
      });
    }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("error", (err) => {
    console.error(`[relay] localtunnel spawn failed: ${err.message}`);
  });
  child.on("exit", (code) => {
    console.error(`[relay] localtunnel exited (${code})`);
    if (!found) console.error("[relay] no tunnel URL was produced");
    if (!args.has("--no-restart")) {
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
const SITE_URL = process.env.SLAYER_SITE_URL || "https://rust-anime-53zy.onrender.com";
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

