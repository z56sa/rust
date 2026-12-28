#!/usr/bin/env node
/**
 * Sync latest Arabic-subbed episodes from Anime4up into the PostgreSQL database.
 *
 * Usage:
 *   node scripts/sync-anime4up.mjs           # dry-run
 *   node scripts/sync-anime4up.mjs --apply   # insert missing episodes into the database
 */

import fs from "node:fs";
import path from "node:path";
import { resolveDatabaseUrl, createSql } from "./pg-client.mjs";

const apply = process.argv.includes("--apply");
const baseUrl = (process.env.ANIME4UP_URL || "https://4v.yxqyziq.shop/").replace(/\/+$/, "") + "/";

const env = {};
const envPath = path.join(process.cwd(), ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const i = line.indexOf("=");
    if (i > 0) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
}
const dbUrl = resolveDatabaseUrl(env);
if (!dbUrl) throw new Error("PRISMA_DATABASE_URL / DATABASE_URL not found");

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
  "Accept-Language": "ar,en;q=0.9",
};

function norm(value) {
  return String(value || "")
    .replace(/&#0*38;|&amp;/g, "and")
    .replace(/&#\d+;/g, " ")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function parseLatestEpisodes(html) {
  const seen = new Set();
  const items = [];
  const re = /<a[^>]+href=["'](https?:\/\/[^"']+\/episode\/[^"']+)["'][^>]+class=["']overlay["'][^>]+aria-label=["']([^"']+)["']/gi;
  for (const m of html.matchAll(re)) {
    const url = m[1];
    const label = m[2];
    const epMatch = label.match(/الحلقة\s+(\d+(?:\.\d+)?)/);
    if (!epMatch) continue;
    const epNum = Number(epMatch[1]);
    let title = label
      .replace(/^انمي\s+/i, "")
      .replace(/\s*الحلقة\s+\d+(?:\.\d+)?.*$/i, "")
      .replace(/&#0*38;|&amp;/g, "&")
      .trim();
    if (!title || !Number.isFinite(epNum)) continue;
    const key = `${norm(title)}::${epNum}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ title, normTitle: norm(title), epNum, url });
  }
  return items;
}

function parseWitAnimeEpisodes(html) {
  const seen = new Set();
  const items = [];
  const re = /href=["'](https?:\/\/witanime\.site\/watch\/([^"'/]+)\/(\d+(?:\.\d+)?))["']/gi;
  for (const m of html.matchAll(re)) {
    const url = m[1];
    const slug = m[2];
    const epNum = Number(m[3]);
    if (!slug || !Number.isFinite(epNum)) continue;
    const normTitle = norm(slug);
    const key = `${normTitle}::${epNum}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ title: slug, normTitle, epNum, url, source: "witanime" });
  }
  return items;
}

const sql = createSql(dbUrl);

const latest = [];
const witUrl = (process.env.WITANIME_URL || "https://witanime.site/").replace(/\/+$/, "") + "/";
console.log(`Fetching latest episodes from ${witUrl} (${apply ? "APPLY" : "DRY-RUN"})...`);
try {
  const witRes = await fetch(witUrl, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
  if (witRes.ok) {
    const witItems = parseWitAnimeEpisodes(await witRes.text());
    console.log(`Found ${witItems.length} latest episodes on WitAnime.`);
    latest.push(...witItems);
  }
} catch (err) {
  console.warn(`WitAnime fetch warning: ${err.message}`);
}

console.log(`Fetching latest episodes from ${baseUrl} (${apply ? "APPLY" : "DRY-RUN"})...`);
try {
  const res = await fetch(baseUrl, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
  if (res.ok) {
    const html = await res.text();
    const a4uItems = parseLatestEpisodes(html);
    console.log(`Found ${a4uItems.length} latest episode cards on Anime4up.`);
    latest.push(...a4uItems);
  } else {
    console.warn(`Anime4up HTTP ${res.status}`);
  }
} catch (err) {
  console.warn(`Anime4up fetch warning: ${err.message}`);
}

const animes = await sql`SELECT id, slug, title, japanese_title FROM animes`;
const byNorm = new Map();
for (const a of animes) {
  for (const k of [a.slug, a.title, a.japanese_title]) {
    const n = norm(k);
    if (n && !byNorm.has(n)) byNorm.set(n, a);
  }
}

async function extractServers(url) {
  try {
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
    if (!res.ok) return [];
    const html = await res.text();
    const seen = new Set();
    const servers = [];

    const add = (rawUrl, label) => {
      if (!rawUrl) return;
      let u = rawUrl.trim();
      if (u.startsWith("//")) u = "https:" + u;
      if (!/^https?:\/\//i.test(u)) return;
      if (/google|facebook|twitter|disqus|cloudflare|recaptcha|youtube/i.test(u)) return;
      if (seen.has(u)) return;
      seen.add(u);
      let name = label || "سيرفر عربي";
      if (/vidmoly/i.test(u)) name = "Vidmoly HD";
      else if (/ok\.ru/i.test(u)) name = "OK.ru";
      else if (/streamtape/i.test(u)) name = "Streamtape";
      else if (/uqload/i.test(u)) name = "Uqload";
      else if (/dood/i.test(u)) name = "DoodStream";
      else if (/mega/i.test(u)) name = "Mega";
      else if (/mp4upload/i.test(u)) name = "MP4Upload";
      servers.push({ name, url: u, quality: "1080p" });
    };

    for (const m of html.matchAll(/https?:\/\/[^"'\s<>\\]+?\.(?:mp4|m3u8)(?:\?[^"'\s<>\\]*)?/gi)) {
      const raw = m[0];
      if (/\.m3u8/i.test(raw)) add(raw, "سيرفر مباشر (HLS)");
      else add(raw, "سيرفر مباشر (MP4)");
    }
    for (const m of html.matchAll(/href=["'](https?:\/\/(?:www\.)?megamax\.me\/[^"']+)["']/gi)) {
      add(m[1], "MegaMax (FHD)");
    }
    for (const m of html.matchAll(/<iframe[^>]+src=["']([^"']+)["']/gi)) {
      add(m[1], "سيرفر عربي");
    }
    for (const m of html.matchAll(/data-(?:url|embed|src)=["'](https?:\/\/[^"']+)["']/gi)) {
      add(m[1], "سيرفر عربي");
    }
    return servers.slice(0, 6);
  } catch {
    return [];
  }
}

let matched = 0;
let inserted = 0;
let skippedExisting = 0;
let unmatched = 0;
let serversSaved = 0;

for (const item of latest) {
  const anime = byNorm.get(item.normTitle);
  if (!anime) {
    unmatched++;
    continue;
  }
  matched++;
  const epId = `${anime.id}_ep_${item.epNum}`;
  if (!apply) {
    console.log(`[MATCH] ${anime.slug} #${item.epNum} <- ${item.title}`);
    continue;
  }
  const existing = await sql`
    SELECT id FROM episodes WHERE anime_id = ${anime.id} AND number = ${item.epNum} LIMIT 1
  `;
  const targetEpId = existing.length > 0 ? existing[0].id : epId;
  if (existing.length > 0) {
    skippedExisting++;
  } else {
    await sql`
      INSERT INTO episodes (id, anime_id, number, title, duration, is_filler)
      VALUES (${epId}, ${anime.id}, ${item.epNum}, ${`الحلقة ${item.epNum}`}, ${"24 دقيقة"}, ${0})
      ON CONFLICT (id) DO NOTHING
    `;
    inserted++;
    console.log(`[ADDED] ${anime.slug} #${item.epNum}`);
  }

  // Extract & save real streaming servers if not already saved for this episode
  const existingServers = await sql`
    SELECT id FROM episode_servers WHERE episode_id = ${targetEpId} LIMIT 1
  `;
  if (existingServers.length === 0 && item.url) {
    const servers = await extractServers(item.url);
    for (let i = 0; i < servers.length; i++) {
      const s = servers[i];
      const srvId = `${targetEpId}_srv_${i + 1}`;
      await sql`
        INSERT INTO episode_servers (id, episode_id, name, url, quality)
        VALUES (${srvId}, ${targetEpId}, ${s.name}, ${s.url}, ${s.quality})
        ON CONFLICT (id) DO NOTHING
      `;
      serversSaved++;
    }
  }
}

console.log(
  `Done. latest=${latest.length}, matched=${matched}, unmatched=${unmatched}, inserted=${inserted}, existing=${skippedExisting}, serversSaved=${serversSaved}`
);
await sql.end();
