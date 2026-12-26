#!/usr/bin/env node
/**
 * Match catalogue titles without an Anime Slayer id against the provider's
 * search API and persist confident matches in `app_settings.slayer_anime_map`.
 *
 * Conservative by design: a match is accepted only when the romaji/English
 * title, season/cour marker, format (TV/Movie/OVA) and release year all line
 * up. Unclear cases are skipped instead of risking a wrong stream.
 *
 * Usage:
 *   node scripts/match-slayer.mjs                 # dry-run
 *   node scripts/match-slayer.mjs --apply         # write matches to the database
 *   node scripts/match-slayer.mjs --apply --limit=100 --delay=350
 *   node scripts/match-slayer.mjs --all           # include no-episode titles too
 */

import fs from "node:fs";
import path from "node:path";
import { resolveDatabaseUrl, createSql } from "./pg-client.mjs";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const includeAll = args.includes("--all");
const limit = Number(args.find((a) => a.startsWith("--limit="))?.slice(8) || 0);
const delay = Number(args.find((a) => a.startsWith("--delay="))?.slice(8) || 350);
const baseArg = args.find((a) => a.startsWith("--provider="))?.slice(11);
const providerBase = (baseArg || process.env.SLAYER_BASE || "https://anslayer.com/anime/public/").replace(/\/+$/, "") + "/";

const env = {};
for (const line of fs.readFileSync(path.join(process.cwd(), ".env"), "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i > 0) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
}
const dbUrl = resolveDatabaseUrl(env);
if (!dbUrl) throw new Error("PRISMA_DATABASE_URL / DATABASE_URL not found in .env");

const romajiMap = JSON.parse(fs.readFileSync(path.join(process.cwd(), "src/data/animeRomajiMap.json"), "utf8"));
const staticMap = JSON.parse(fs.readFileSync(path.join(process.cwd(), "src/data/animeSlayerMap.json"), "utf8"));

const HEADERS = {
  "Client-Id": "android-app2",
  "Client-Secret": "7befba6263cc14c90d2f1d6da2c5cf9b251bfbbd",
  Accept: "application/json",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
};

const STOP = new Set([
  "the", "a", "an", "of", "on", "in", "to", "at", "for", "and", "or", "vs",
  "no", "wa", "ga", "wo", "ni", "de", "mo", "tv", "series", "movie", "film",
  "season", "seasons", "part", "parts", "final", "chapter", "chapters",
  "ova", "oad", "ona", "special", "specials", "arc", "hen", "cour", "ban",
  "1st", "2nd", "3rd", "4th", "5th", "first", "second", "third", "fourth", "fifth",
]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function norm(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function compact(value) {
  return norm(value).replace(/\s+/g, "");
}

function tokens(value) {
  return norm(value).split(" ").filter((t) => t.length > 1 && !STOP.has(t));
}

function seasonKey(value) {
  const text = norm(value);
  const ord = { first: "1", second: "2", third: "3", fourth: "4", fifth: "5" };
  const rom = { ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9" };
  let key = "";
  if (/\bfinal\b/.test(text) && /\bseason\b/.test(text)) key = "final";
  else {
    const m = text.match(/(?:season\s+(\d+)|(\d+)(?:st|nd|rd|th)?\s+season|(first|second|third|fourth|fifth)\s+season)/);
    if (m) key = m[1] || m[2] || ord[m[3] || ""] || "";
    if (!key) {
      const r = text.match(/(?:^|\s)(ii|iii|iv|v|vi|vii|viii|ix)(?=\s|$)/);
      if (r) key = rom[r[1]] || "";
    }
  }
  const part = text.match(/part\s+(\d+)/);
  if (part) key += `p${part[1]}`;
  const cour = text.match(/cour\s+(\d+)/);
  if (cour && Number(cour[1]) > 1) key += `c${cour[1]}`;
  if (!key) {
    const trailing = text.match(/(?:^|\s)([2-9])$/);
    if (trailing) key = trailing[1];
  }
  return key;
}

function seasonsCompatible(a, b) {
  const left = seasonKey(a);
  const right = seasonKey(b);
  if (left === right) return true;
  const base = (k) => k.replace(/c\d+$/, "");
  if (/c\d+$/.test(left) && !/c\d+$/.test(right) && base(right) && base(right) === base(left)) return true;
  if (left === "1" && right === "") return true;
  if (right === "1" && left === "") return true;
  return false;
}

function formatOfType(value) {
  const t = String(value || "").toLowerCase();
  if (t === "movie" || t === "film") return "movie";
  if (t === "ova" || t === "oav") return "ova";
  if (t === "special" || t === "specials") return "special";
  if (t === "tv" || t === "ona") return "tv";
  return "";
}

function kindFromText(value) {
  const t = String(value || "").toLowerCase();
  if (/\b(movie|film)\b/.test(t)) return "movie";
  if (/\b(ova|oav)\b/.test(t)) return "ova";
  if (/\bspecials?\b/.test(t)) return "special";
  return "";
}

function formatsCompatible(wanted, got) {
  if (wanted === "movie" || got === "movie") return wanted === "movie" && got === "movie";
  if (wanted === "ova" || got === "ova") return wanted === "ova" && got === "ova";
  if (wanted === "special" || got === "special") return (wanted === "special" || wanted === "ova") && got !== "tv";
  return got === "tv" || got === "";
}

function titleMatchScore(needle, candidate) {
  const a = norm(needle);
  const b = norm(candidate);
  if (!a || !b) return 0;
  if (compact(needle) === compact(candidate)) return 1;
  const ac = compact(needle);
  const bc = compact(candidate);
  if (ac.length >= 6 && bc.length >= 6 && (ac.includes(bc) || bc.includes(ac))) {
    const ratio = Math.min(ac.length, bc.length) / Math.max(ac.length, bc.length);
    if (ratio >= 0.78) return 0.88 + (ratio - 0.78) * 0.4;
  }
  const at = tokens(needle);
  const bt = tokens(candidate);
  if (!at.length || !bt.length) return 0;
  let shared = 0;
  for (const x of at) {
    if (bt.some((y) => y === x || (x.length >= 5 && y.length >= 5 && (x.slice(0, 5) === y.slice(0, 5) || x.slice(-5) === y.slice(-5))))) shared += 1;
  }
  const coverage = shared / at.length;
  const precision = shared / bt.length;
  if (at.length === 1) return 0; // one-word titles only match by exact/compacted equality
  if (shared >= 2 && coverage >= 0.7 && precision >= 0.45) return 0.55 + Math.min(0.25, coverage * 0.25);
  return 0;
}

function lookupKeys(slug) {
  const base = slug.replace(/-\d{4,6}$/, "");
  return [
    slug,
    base,
    slug.replace(/-wo-/g, "-o-"),
    slug.replace(/-o-/g, "-wo-"),
    base.replace(/-wo-/g, "-o-"),
    base.replace(/-o-/g, "-wo-"),
  ];
}

async function providerJson(url, retries = 3) {
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
      if (res.status === 403 || res.status === 429 || res.status >= 500) {
        await sleep(2500 * (attempt + 1));
        continue;
      }
      if (!res.ok) return null;
      return await res.json();
    } catch {
      await sleep(1500 * (attempt + 1));
    }
  }
  return null;
}

const searchCache = new Map();
async function searchProvider(name) {
  const key = name.toLowerCase();
  if (searchCache.has(key)) return searchCache.get(key);
  const payload = JSON.stringify({ list_type: "anime_list", anime_name: name, limit: 15 });
  const json = await providerJson(`${providerBase}animes/get-published-animes?json=${encodeURIComponent(payload)}`);
  const hits = json?.response?.data || [];
  searchCache.set(key, hits);
  return hits;
}

const detailsCache = new Map();
async function fetchDetails(id) {
  if (detailsCache.has(id)) return detailsCache.get(id);
  const json = await providerJson(`${providerBase}anime/get-anime-details?anime_id=${id}&fetch_episodes=Yes&more_info=No`);
  const response = json?.response || null;
  detailsCache.set(id, response);
  return response;
}

function buildCandidates(anime) {
  const base = anime.slug.replace(/-\d{4,6}$/, "");
  const titles = [];
  const add = (value) => {
    const text = String(value || "")
      .replace(/\s*\((?:TV|ONA|OVA|Special|Movie|Film)\)\s*$/i, "")
      .replace(/\s*\((?:19|20)\d{2}\)\s*$/, "")
      .replace(/\s*∬\s*/g, " 2 ")
      .trim();
    if (text.length >= 2 && !titles.some((t) => t.toLowerCase() === text.toLowerCase())) titles.push(text);
  };
  add(romajiMap[anime.slug]);
  add(romajiMap[base]);
  add(anime.title);
  const slugText = base.replace(/-/g, " ");
  if (slugText.length >= 3) add(slugText);
  return titles.slice(0, 4);
}

async function findMatch(anime) {
  const candidates = buildCandidates(anime);
  const wantedType = formatOfType(anime.type) || kindFromText(anime.slug) || "tv";
  const wantedSeason = seasonKey(romajiMap[anime.slug] || romajiMap[anime.slug.replace(/-\d{4,6}$/, "")] || anime.slug);
  const dbYear = Number(anime.release_year) || 0;

  const viable = [];
  const seenIds = new Set();

  for (const candidate of candidates) {
    const hits = await searchProvider(candidate);
    if (!hits.length) continue;
    for (const hit of hits) {
      const id = String(hit.anime_id || "");
      if (!id || seenIds.has(id)) continue;
      const name = String(hit.anime_name || "");
      if (!name) continue;
      if (!seasonsCompatible(candidate, name) || !seasonsCompatible(anime.slug, name)) continue;
      const sKey = seasonKey(name);
      if (wantedSeason && sKey && wantedSeason !== sKey) continue;
      if (!wantedSeason && sKey && sKey !== "1") continue;

      const gotType = formatOfType(hit.anime_type) || kindFromText(name) || "tv";
      if (!formatsCompatible(wantedType, gotType)) continue;
      if (gotType === "movie" && !/\bmovie\b|\bfilm\b/i.test(anime.slug + " " + anime.type + " " + candidate)) continue;

      const year = Number(hit.anime_release_year) || 0;
      if (dbYear && year && Math.abs(year - dbYear) > 1) continue;

      let score = 0;
      for (const c of candidates) score = Math.max(score, titleMatchScore(c, name));
      // Also compare against the database title for English-synonym hits.
      if (score < 0.75) score = Math.max(score, titleMatchScore(anime.title, name));
      if (score < 0.75) continue;

      // An exact title with a matching year is stronger than a partial match.
      if (compact(candidate) === compact(name)) score = Math.max(score, 1);
      if (dbYear && year && year === dbYear) score += 0.05;
      seenIds.add(id);
      viable.push({ id, name, year, type: hit.anime_type, score });
    }
    if (viable.length && Math.max(...viable.map((v) => v.score)) >= 1) break;
    await sleep(Math.min(180, delay));
  }

  if (!viable.length) return null;
  viable.sort((a, b) => b.score - a.score || Math.abs((a.year || dbYear) - dbYear) - Math.abs((b.year || dbYear) - dbYear));
  const best = viable[0];
  if (best.score < 0.75) return null;
  const second = viable.find((v) => v.id !== best.id);
  if (second && second.score >= best.score && second.year === best.year) return null;

  // Confirm the provider details before trusting the id.
  const details = await fetchDetails(best.id);
  if (!details) return null;
  const detailsName = String(details.anime_name || "");
  const detailsYear = Number(details.anime_release_year) || 0;
  if (!detailsName) return null;
  if (!seasonsCompatible(anime.slug, detailsName)) return null;
  if (dbYear && detailsYear && Math.abs(detailsYear - dbYear) > 1) return null;
  let detailScore = 0;
  for (const c of candidates) detailScore = Math.max(detailScore, titleMatchScore(c, detailsName));
  if (detailScore < 0.75) detailScore = Math.max(detailScore, titleMatchScore(anime.title, detailsName));
  if (detailScore < 0.75) return null;
  const eps = details.episodes?.data || details.episodes || [];
  if (!eps.length) return null;
  if (wantedType === "movie" && eps.length > 1) return null;

  return { id: best.id, name: detailsName, year: detailsYear || best.year };
}

const sql = createSql(dbUrl);
async function readRuntimeMap() {
  const rows = await sql`SELECT value FROM app_settings WHERE key = 'slayer_anime_map'`;
  let runtimeMap = {};
  if (rows?.[0]?.value) {
    try {
      const parsed = JSON.parse(rows[0].value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) runtimeMap = parsed;
    } catch {}
  }
  return runtimeMap;
}

async function saveMap(map) {
  const value = JSON.stringify(map);
  await sql`
    INSERT INTO app_settings (key, value) VALUES ('slayer_anime_map', ${value})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
}

async function main() {
  console.log(`Provider: ${providerBase}`);
  console.log(`${apply ? "APPLY" : "DRY-RUN"} mode, delay=${delay}ms`);
  await sql`CREATE TABLE IF NOT EXISTS app_settings (key text PRIMARY KEY, value text NOT NULL)`;
  const runtimeMap = await readRuntimeMap();
  const mergedMap = { ...staticMap, ...runtimeMap };

  const rows = await sql`
    SELECT a.slug, a.title, a.type, a.release_year,
           EXISTS (SELECT 1 FROM episodes e WHERE e.anime_id = a.id) AS has_episodes
    FROM animes a
    ORDER BY has_episodes DESC, a.slug
  `;

  const unmapped = rows.filter((row) => {
    if (!includeAll && !row.has_episodes) return false;
    return !lookupKeys(row.slug).some((key) => mergedMap[key]);
  });
  const targets = limit > 0 ? unmapped.slice(0, limit) : unmapped;
  console.log(`Catalogue: ${rows.length}, unmapped targets: ${targets.length}`);

  let matched = 0;
  let checked = 0;
  const found = {};
  for (const anime of targets) {
    checked += 1;
    try {
      const match = await findMatch(anime);
      if (match) {
        found[anime.slug] = match.id;
        runtimeMap[anime.slug] = match.id;
        matched += 1;
        console.log(`[${checked}/${targets.length}] MATCH ${anime.slug} -> ${match.id} "${match.name}" (${match.year})`);
        if (apply && Object.keys(found).length % 20 === 0) await saveMap(runtimeMap);
      } else {
        if (checked % 25 === 0) console.log(`[${checked}/${targets.length}] ... ${matched} matched so far`);
      }
    } catch (error) {
      console.log(`[${checked}/${targets.length}] ERROR ${anime.slug}: ${error.message}`);
    }
    await sleep(delay);
  }

  if (apply && Object.keys(found).length > 0) await saveMap(runtimeMap);
  console.log(`\nDone. Checked ${checked}, matched ${matched}${apply ? ", saved to app_settings" : " (dry-run, not saved)"}.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
