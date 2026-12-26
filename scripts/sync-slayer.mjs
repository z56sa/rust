#!/usr/bin/env node
/**
 * Import missing episodes from Anime Slayer.
 *
 * Anime Slayer is blocked from Render's datacenter IPs, but it works from a
 * normal connection. This script fetches the episode lists locally and sends
 * them to the site's maintenance endpoint, which writes them to the database.
 *
 * With --ongoing (the relay timer) AniList also supplies the real broadcast
 * schedule, so episodes the provider has not published yet are still added and
 * seeded rows for episodes that have not aired are removed.
 *
 * Usage:
 *   node scripts/sync-slayer.mjs --slug=one-piece            # dry-run
 *   node scripts/sync-slayer.mjs --slug=one-piece --apply
 *   node scripts/sync-slayer.mjs --all --apply --delay=400
 *   node scripts/sync-slayer.mjs --all --apply --limit=100
 *   node scripts/sync-slayer.mjs --unmapped --apply --limit=100
 *   node scripts/sync-slayer.mjs --ongoing --apply --delay=1200
 *   node scripts/sync-slayer.mjs --latest --apply --delay=1200
 *   node scripts/sync-slayer.mjs --latest --add-new --apply --delay=1200
 *
 *   --all       every anime that already has an Anime Slayer mapping
 *   --ongoing   only series whose status is "مستمر" (still airing). This is
 *               what the relay timer runs, so new episodes appear by themselves.
 *   --latest    read Anime Slayer's "latest updates" feed (ordered by update
 *               time) and import new episodes for every show it recognises,
 *               including shows that were never added to animeSlayerMap.json.
 *   --add-new   with --latest, also create catalogue entries for genuinely new
 *               still-airing shows (never ones already present under another
 *               spelling).
 *   --unmapped  every anime without a mapping, resolved through Slayer search
 *               (strict title matching)
 *
 * Options:
 *   --base=https://rust-anime-53zy.onrender.com   site base URL
 *   --delay=400                              ms between Anime Slayer requests
 *   --max-new=300                            skip an anime when more episodes than
 *                                            this would be added in one run
 */

import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const SLAYER_CLIENT_ID = "android-app2";
const SLAYER_CLIENT_SECRET = "7befba6263cc14c90d2f1d6da2c5cf9b251bfbbd";
const SLAYER_BASE_URL = "https://anslayer.com/anime/public/";
const SLAYER_HEADERS = {
  "Client-Id": SLAYER_CLIENT_ID,
  "Client-Secret": SLAYER_CLIENT_SECRET,
  Accept: "application/json",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
};

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const all = args.includes("--all");
const unmapped = args.includes("--unmapped");
const ongoing = args.includes("--ongoing");
const latestMode = args.includes("--latest");
const addNew = args.includes("--add-new");
const slugArg = args.find((arg) => arg.startsWith("--slug="))?.slice("--slug=".length);
const base = args.find((arg) => arg.startsWith("--base="))?.slice("--base=".length) || "https://rust-anime-53zy.onrender.com";
const delay = Number(args.find((arg) => arg.startsWith("--delay="))?.slice("--delay=".length) || 800);
const limit = Number(args.find((arg) => arg.startsWith("--limit="))?.slice("--limit=".length) || 0);
const maxNew = Number(args.find((arg) => arg.startsWith("--max-new="))?.slice("--max-new=".length) || 300);
const KEY = "rust-fix-2026";

// Words that carry no identifying weight when matching an Anime Slayer title
// against a slug.
const STOP_WORDS = new Set([
  "the", "a", "an", "of", "no", "to", "in", "on", "wa", "ga", "wo", "ni",
  "de", "mo", "vs", "and", "or", "movie", "special", "ova", "ona", "season",
  "part", "arc", "tv", "hen", "series", "2nd", "3rd", "4th", "final",
]);

function tokensOf(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
}

if (!slugArg && !all && !unmapped && !ongoing && !latestMode) {
  console.error("Pass --slug=<slug>, --all, --ongoing, --latest or --unmapped.");
  process.exit(1);
}

const slayerMap = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "src/data/animeSlayerMap.json"), "utf8")
);
// Slugs whose mapping came from the runtime store (already validated by the
// season-aware latest matcher), not from the bundled JSON.
const runtimeMapped = new Set();
const romajiMap = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "src/data/animeRomajiMap.json"), "utf8")
);
const malMap = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "src/data/animeMalMap.json"), "utf8")
);
// Shows whose episodes are only streamed by Anikoto (slug -> {id}). AniList may
// already count an episode as aired while the provider still has not released a
// subtitled file, so the provider's list caps how many episodes the site shows.
const anikotoMap = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "src/data/anikotoMap.json"), "utf8")
);
// Titles removed for explicit/ecchi content. Matching strips the numeric Slayer
// suffix so a re-import cannot sneak the same show back under a new slug.
const contentBlocklist = new Set(
  JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "src/data/contentBlocklist.json"), "utf8")
  )
);
const isContentBlocked = (slug) => {
  if (!slug) return false;
  const value = String(slug).toLowerCase();
  return (
    contentBlocklist.has(value) ||
    contentBlocklist.has(value.replace(/-\d{3,6}$/, ""))
  );
};
const anikotoCountCache = new Map();
// Hand-written Arabic titles/synopses for the hero strip, keyed by slug. The
// relay reuses these when a show is picked; unknown shows get a generic line.
const heroMeta = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "src/data/witHeroSlides.json"), "utf8")
);
const heroMetaBySlug = new Map(heroMeta.map((slide) => [slide.slug, slide]));

// Ordered preference for the hero strip: recognised, currently-airing shows
// first. Anything else is filled from AniList popularity.
const HERO_PRIORITY = [
  "one-piece",
  "detective-conan",
  "black-clover-2nd-season",
  "kusuriya-no-hitorigoto-3rd-season-cour-1",
  "ao-no-hako-season-2",
  "tensei-shitara-ken-deshita-ii",
  "hotaru-no-yomeiri",
  "aoashi-season-2",
  "tempal-item-no-chikara",
  "koori-no-jouheki-2nd-season",
];

const GENRE_AR = new Map([
  ["Action", "أكشن"],
  ["Adventure", "مغامرة"],
  ["Comedy", "كوميديا"],
  ["Drama", "دراما"],
  ["Fantasy", "فانتازيا"],
  ["Mystery", "غموض"],
  ["Romance", "رومانسي"],
  ["Sci-Fi", "خيال علمي"],
  ["Slice of Life", "شرائح من الحياة"],
  ["Sports", "رياضة"],
  ["Supernatural", "خارق للطبيعة"],
  ["Thriller", "إثارة"],
  ["Horror", "رعب"],
  ["Music", "موسيقى"],
  ["Mecha", "ميكا"],
  ["Psychological", "نفسي"],
  ["School", "مدرسي"],
  ["Ecchi", "إيتشي"],
]);

function storedMaxOf(storedMap, anime) {
  return Number(storedMap[anime.id]?.maxNumber || 0);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function httpJson(url, { method = "GET", headers = {}, body = null } = {}, retries = 3) {
  const args = ["-s", "--max-time", "60", "-w", "\n__STATUS__%{http_code}"];
  for (const [name, value] of Object.entries(headers)) {
    args.push("-H", `${name}: ${value}`);
  }
  if (method !== "GET") args.push("-X", method);
  if (body) args.push("--data-binary", body, "-H", "Content-Type: application/json");
  args.push(url);

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const { stdout } = await execFileAsync("curl", args, { maxBuffer: 64 * 1024 * 1024 });
      const marker = "\n__STATUS__";
      const index = stdout.lastIndexOf(marker);
      const status = index === -1 ? 0 : Number(stdout.slice(index + marker.length));
      const text = index === -1 ? "" : stdout.slice(0, index);

      if (status === 403 || status === 429 || status >= 500 || status === 0) {
        await sleep(status === 403 ? 8000 * (attempt + 1) : 2500 * (attempt + 1));
        continue;
      }

      return {
        ok: status >= 200 && status < 300,
        status,
        json: status >= 200 && status < 300 ? JSON.parse(text) : null,
      };
    } catch (error) {
      if (attempt === retries) throw error;
      await sleep(2500 * (attempt + 1));
    }
  }

  return { ok: false, status: 0, json: null };
}

async function fetchSlayerEpisodes(animeId) {
  const { ok, status, json } = await httpJson(
    `${SLAYER_BASE_URL}anime/get-anime-details?anime_id=${animeId}&fetch_episodes=Yes&more_info=No`,
    { headers: SLAYER_HEADERS }
  );

  if (!ok) {
    throw new Error(`Anime Slayer returned ${status} for anime_id=${animeId}`);
  }

  const list = json.response?.episodes?.data || json.response?.episodes || [];
  const indexes = [...new Set(
    list
      .map((episode) => Number(episode.episode_number))
      .filter((value) => Number.isFinite(value) && value > 0)
  )].sort((a, b) => a - b);

  return {
    name: json.response?.anime_name || "",
    indexes,
    updatedAt: json.response?.anime_updated_at || "",
  };
}

// Counts how many words the slug and the provider title share. Tokens are
// compared loosely so romanisation variants ("shippuden"/"shippuuden") still
// match.
function tokenOverlap(slug, name) {
  const slugTokens = tokensOf(slug);
  const nameTokens = tokensOf(name);
  let overlap = 0;
  for (const a of slugTokens) {
    const hit = nameTokens.some(
      (b) => a === b || (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5))
    );
    if (hit) overlap += 1;
  }
  return overlap;
}

function searchCandidates(slug, title) {
  const words = slug
    .split("-")
    .filter((word) => word.length > 1 && !/^\d+$/.test(word));
  const list = [
    title,
    words.join(" "),
    words.slice(0, 3).join(" "),
    words.slice(0, 2).join(" "),
  ];
  return [...new Set(list.filter((candidate) => candidate && candidate.length >= 3))];
}

function normalizePhrase(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Season/cour/part markers, used to reject a base series when the slug asks for
// a specific season (e.g. "…-3rd-season" must not match the plain series).
function qualifiersOf(value) {
  const tokens = normalizePhrase(value).split(" ").filter(Boolean);
  const out = new Set();
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (/^(season|cour|part)$/.test(token) && tokens[i + 1]) {
      out.add(`${token} ${tokens[i + 1]}`);
    }
    if (/^\d+(st|nd|rd|th)$/.test(token)) out.add(token);
    if (/^(final|movie|special|ova|ona)$/.test(token)) out.add(token);
  }
  return out;
}

// Strict matcher used for anime that have no stored mapping, where a wrong hit
// would import another series' episodes.
function isStrongMatch(slug, name) {
  const slugPhrase = normalizePhrase(slug.replace(/-/g, " "));
  const namePhrase = normalizePhrase(name);
  if (!slugPhrase || !namePhrase) return false;

  const nameQualifiers = qualifiersOf(name);
  for (const qualifier of qualifiersOf(slug)) {
    if (!nameQualifiers.has(qualifier)) return false;
  }

  if (namePhrase === slugPhrase) return true;
  if (namePhrase.startsWith(slugPhrase + " ") || slugPhrase.startsWith(namePhrase + " ")) {
    return true;
  }

  const slugTokens = tokensOf(slug);
  const nameTokens = new Set(tokensOf(name));
  let overlap = 0;
  for (const token of slugTokens) {
    const hit = [...nameTokens].some(
      (other) =>
        token === other ||
        (token.length >= 5 && other.length >= 5 && token.slice(0, 5) === other.slice(0, 5))
    );
    if (hit) overlap += 1;
  }

  return overlap >= 2 && overlap / slugTokens.length >= 0.5;
}

async function searchSlayer(name) {
  const payload = JSON.stringify({ list_type: "anime_list", anime_name: name, limit: 10 });
  const { ok, json } = await httpJson(
    `${SLAYER_BASE_URL}animes/get-published-animes?json=${encodeURIComponent(payload)}`,
    { headers: SLAYER_HEADERS }
  );
  return ok ? json.response?.data || [] : [];
}

// Returns { id, name, indexes, source } or null. The stored mapping is trusted
// only when its title still matches the slug; otherwise the Slayer search is
// used to find the right entry. `strict` is used for anime without a mapping,
// where only near-exact title matches are accepted.
async function resolveSlayer(anime, { strict = false } = {}) {
  const mappedId = strict ? null : slayerMap[anime.slug];

  if (mappedId) {
    try {
      const details = await fetchSlayerEpisodes(mappedId);
      // Runtime mappings were written only after a season-aware feed match, so
      // they do not need the loose token check (it fails for titles like
      // "Ao Ashi" vs the slug "aoashi-season-2"). A stale bundled mapping still
      // has to prove it belongs to this show.
      const trusted = runtimeMapped.has(anime.slug);
      if (details.indexes.length > 0 && (trusted || tokenOverlap(anime.slug, details.name) > 0)) {
        return { id: mappedId, ...details, source: "map" };
      }
    } catch {
      // fall through to the search
    }
  }

  for (const candidate of searchCandidates(anime.slug, anime.title)) {
    const hits = await searchSlayer(candidate);
    let best = null;
    for (const hit of hits) {
      const name = hit.anime_name || "";
      const accepted = strict ? isStrongMatch(anime.slug, name) : tokenOverlap(anime.slug, name) > 0;
      if (!accepted) continue;
      const score = tokenOverlap(anime.slug, name);
      if (!best || score > best.score) {
        best = { id: hit.anime_id, name, score };
      }
    }

    if (best) {
      try {
        const details = await fetchSlayerEpisodes(best.id);
        if (details.indexes.length > 0) {
          return { id: best.id, ...details, source: "search" };
        }
      } catch {
        // try the next candidate
      }
    }

    await sleep(400);
  }

  return null;
}

// The "latest_episodes" feed is ordered by update time. It is the only signal
// that a show which is missing from animeSlayerMap.json has new episodes.
async function fetchLatestSlayer() {
  const payload = JSON.stringify({ list_type: "latest_episodes", limit: 100 });
  const { ok, json } = await httpJson(
    `${SLAYER_BASE_URL}animes/get-published-animes?json=${encodeURIComponent(payload)}`,
    { headers: SLAYER_HEADERS }
  );
  return ok ? json.response?.data || [] : [];
}

// Season/cour/part/final markers. A feed title naming a season must not be
// applied to the base series (that is how "Ao Ashi Season 2" used to land on
// season one), and a base title must not be applied to a season-specific row.
function seasonKeys(value) {
  const text = normalizePhrase(value);
  const keys = new Set();
  for (const match of text.matchAll(/(\d+)(?:st|nd|rd|th)\s+season/g)) keys.add(`s${match[1]}`);
  for (const match of text.matchAll(/season\s*(\d+)/g)) keys.add(`s${match[1]}`);
  for (const match of text.matchAll(/(\d+)(?:st|nd|rd|th)\s+cour/g)) keys.add(`c${match[1]}`);
  for (const match of text.matchAll(/cour\s*(\d+)/g)) keys.add(`c${match[1]}`);
  for (const match of text.matchAll(/(\d+)(?:st|nd|rd|th)\s+part/g)) keys.add(`p${match[1]}`);
  for (const match of text.matchAll(/part\s*(\d+)/g)) keys.add(`p${match[1]}`);
  if (/\bfinal\b/.test(text)) keys.add("final");
  return keys;
}

function seasonsCompatible(a, b) {
  const left = seasonKeys(a);
  const right = seasonKeys(b);
  if (left.size === 0 && right.size === 0) return true;
  // One side names a season/part and the other does not: different entries.
  if (left.size === 0 || right.size === 0) return false;

  const leftSeasons = [...left].filter((key) => key.startsWith("s")).sort();
  const rightSeasons = [...right].filter((key) => key.startsWith("s")).sort();
  if (
    leftSeasons.length &&
    rightSeasons.length &&
    leftSeasons.join(",") !== rightSeasons.join(",")
  ) {
    return false;
  }
  // "final" is a distinct season marker, unlike an extra "cour 1" row.
  if (left.has("final") !== right.has("final")) return false;
  return true;
}

function titleScore(feedTitle, dbTitle) {
  const feedTokens = tokensOf(feedTitle);
  const dbTokens = new Set(tokensOf(dbTitle));
  if (feedTokens.length === 0 || dbTokens.size === 0) return 0;

  // Romanisation spacing differs between sources ("Ao Ashi" vs "Aoashi"), so
  // compare the compacted strings as well as the word tokens.
  const feedCompact = normalizePhrase(feedTitle).replace(/\s+/g, "");
  const dbCompact = normalizePhrase(dbTitle).replace(/\s+/g, "");
  if (feedCompact && feedCompact === dbCompact) return 1;
  if (
    feedCompact.length >= 6 &&
    dbCompact.length >= 6 &&
    (feedCompact.includes(dbCompact) || dbCompact.includes(feedCompact))
  ) {
    return 0.9;
  }

  let overlap = 0;
  for (const token of feedTokens) {
    if (
      [...dbTokens].some(
        (other) =>
          token === other ||
          (token.length >= 5 && other.length >= 5 && token.slice(0, 5) === other.slice(0, 5))
      )
    ) {
      overlap += 1;
    }
  }
  return overlap / feedTokens.length;
}

function slugify(value) {
  return (
    String(value || "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "anime"
  );
}

// Anime Slayer's image host blocks Render's datacenter IP, so its covers cannot
// pass through Next's image optimizer. New catalogue entries therefore use an
// AniList cover (which the optimizer can fetch) and fall back to no creation if
// no confident match exists.
async function anilistArt(name) {
  const query = `query ($search: String) { Media(search: $search, type: ANIME) { title { romaji english native } coverImage { extraLarge large } bannerImage } }`;
  try {
    const { ok, json } = await httpJson("https://graphql.anilist.co", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query, variables: { search: name } }),
    });
    if (!ok) return null;
    const media = json?.data?.Media;
    const cover = media?.coverImage?.extraLarge || media?.coverImage?.large;
    if (!media || !cover) return null;

    // Only accept a confident hit so a new entry never gets another show's art.
    const aliases = [media.title?.romaji, media.title?.english, media.title?.native].filter(
      Boolean
    );
    const confident = aliases.some(
      (alias) =>
        titleScore(name, alias) >= 0.6 ||
        normalizePhrase(name) === normalizePhrase(alias)
    );
    if (!confident) return null;

    return { cover, banner: media.bannerImage || cover };
  } catch {
    return null;
  }
}

// Creates a catalogue entry for a still-airing show that is not present yet.
// One full details call supplies the Arabic synopsis and the episode list, and
// AniList supplies the portrait artwork. AniList is used deliberately: Anime
// Slayer's image host rejects Render's datacenter IP, so a Slayer-hosted poster
// would never load on the deployed site.
async function createAnimeFromSlayer(entry) {
  const slayerId = String(entry.anime_id || "");
  const fallbackName = entry.anime_name || "";
  if (!slayerId || !fallbackName) return null;

  let full = null;
  try {
    const { ok, json } = await httpJson(
      `${SLAYER_BASE_URL}anime/get-anime-details?anime_id=${slayerId}&fetch_episodes=Yes&more_info=Yes`,
      { headers: SLAYER_HEADERS }
    );
    if (ok) full = json.response || null;
  } catch {
    // Fall back to the feed row for the basic fields.
  }

  const info = full || entry;
  const name = info.anime_name || fallbackName;

  const art = await anilistArt(name);
  if (!art) {
    console.log(`  skipped new entry ${name}: no matching AniList artwork`);
    return null;
  }

  const slug = `${slugify(name)}-${slayerId}`;
  if (isContentBlocked(slug) || isContentBlocked(slugify(name))) {
    console.log(`  skipped new entry ${name}: blocked content`);
    return null;
  }
  const airing = /currently airing/i.test(info.anime_status || entry.anime_status || "");
  const type = /^movie$/i.test(info.anime_type || entry.anime_type || "") ? "Movie" : "TV";
  const genres = String(info.anime_genres || entry.anime_genres || "")
    .split(",")
    .map((genre) => genre.trim())
    .filter(Boolean);

  const result = await httpJson(`${base}/api/admin/animes?key=${KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: name,
      slug,
      synopsis: info.anime_description || null,
      poster: art.cover,
      banner: art.banner,
      rating: info.anime_rating || entry.anime_rating,
      genres,
      status: airing ? "مستمر" : "مكتمل",
      type,
      season: info.anime_season || entry.anime_season || null,
      releaseYear: info.anime_release_year || entry.anime_release_year,
      totalEpisodes: info.anime_episodes || entry.anime_episodes || "?",
      studio: null,
    }),
  });

  if (!result.ok || !result.json?.success) {
    console.log(`  could not create ${name}: ${result.json?.error || `status ${result.status}`}`);
    return null;
  }

  const list = full?.episodes?.data || full?.episodes || [];
  const indexes = [
    ...new Set(
      list
        .map((episode) => Number(episode.episode_number))
        .filter((value) => Number.isFinite(value) && value > 0)
    ),
  ].sort((a, b) => a - b);

  console.log(`  created catalogue entry: ${name} (${slug}, ${indexes.length} episodes)`);
  return {
    anime: { id: result.json.id, slug, title: name, type, status: airing ? "مستمر" : "مكتمل" },
    details: { name, indexes, updatedAt: entry.anime_updated_at || "" },
  };
}

// Anime Slayer often publishes a subbed episode hours (or days) after it airs,
// and some currently airing shows are not on the provider at all. AniList knows
// the real broadcast schedule, so use it to append only episodes that have
// actually aired and to drop seeded rows for episodes that have not aired yet.
// Restricted to shows that already have rows: the catalogue has thousands of
// entries with no episodes, and mass-creating placeholder rows for those would
// flood the site.
// Highest episode number Anikoto actually publishes for a show. Zero means the
// lookup failed (network hiccup, provider change) and must never cap anything.
async function anikotoEpisodeCount(animeId) {
  if (!animeId) return 0;
  if (anikotoCountCache.has(animeId)) return anikotoCountCache.get(animeId);
  let count = 0;
  try {
    const res = await fetch(`https://anikoto.cz/ajax/episode/list/${animeId}`, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36",
        Accept: "application/json, text/javascript, */*; q=0.01",
        "X-Requested-With": "XMLHttpRequest",
      },
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const json = await res.json();
      const numbers = [...String(json?.result || "").matchAll(/data-num="(\d+)"/g)]
        .map((match) => Number(match[1]))
        .filter((number) => number > 0);
      if (numbers.length) count = Math.max(...numbers);
    }
  } catch {
    count = 0;
  }
  if (count > 0) anikotoCountCache.set(animeId, count);
  return count;
}

async function fetchAniListSchedule(storedMap, slugById, candidateIds) {
  const idBySlug = new Map();
  for (const [id, row] of Object.entries(storedMap || {})) {
    // Only airing shows need a schedule. The catalogue has thousands of
    // finished entries; querying every one rate-limits AniList and is useless.
    if (candidateIds && !candidateIds.has(id)) continue;
    // IDs are not always `ani_wit_<slug>` (the merged catalogue also uses
    // `ani_kt_*`, `ani_mv_*`, …), so resolve the real slug from the anime list.
    const slug = slugById?.get(id) || id.replace(/^ani_wit_/, "");
    const have = Number(row?.maxNumber || 0);
    if (!slug || have <= 0) continue;
    const current = idBySlug.get(slug);
    if (!current || have > current.have) idBySlug.set(slug, { id, have });
  }

  // One AniList entry per MAL id. A few slugs are stored twice (with and
  // without a trailing provider id); only reconcile the copy with more rows.
  const byMal = new Map();
  for (const [slug, malRaw] of Object.entries(malMap)) {
    const mal = Number(malRaw);
    const stored = idBySlug.get(slug);
    if (!mal || !stored) continue;
    const existing = byMal.get(mal);
    if (!existing) {
      byMal.set(mal, { mal, slug, ...stored });
      continue;
    }
    const slugHasId = /-\d+$/.test(slug);
    const existingHasId = /-\d+$/.test(existing.slug);
    if (
      stored.have > existing.have ||
      (stored.have === existing.have && existingHasId && !slugHasId)
    ) {
      byMal.set(mal, { mal, slug, ...stored });
    }
  }

  const entries = [...byMal.values()];
  const schedule = [];
  let complete = true;
  // Smaller batches keep each AniList query fast; a 50-id page occasionally
  // times out and a timeout must not be read as "this episode never aired".
  for (let start = 0; start < entries.length; start += 25) {
    const chunk = entries.slice(start, start + 25);
    const query =
      `{ Page(perPage: 25) { media(idMal_in: [${chunk.map((entry) => entry.mal).join(",")}], type: ANIME) { ` +
      `idMal status episodes nextAiringEpisode { episode } popularity averageScore ` +
      `bannerImage coverImage { extraLarge } genres startDate { year } title { romaji english } } } }`;
    let media = [];
    let chunkOk = false;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        const res = await fetch("https://graphql.anilist.co", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query }),
          signal: AbortSignal.timeout(45000),
        });
        if (res.status === 429) {
          await sleep(3000);
          continue;
        }
        if (!res.ok) {
          await sleep(1500);
          continue;
        }
        const json = await res.json();
        media = json?.data?.Page?.media || [];
        chunkOk = true;
        break;
      } catch {
        await sleep(1500);
      }
    }
    // A failed chunk means we do not know the schedule for those shows. Never
    // use a partial answer to decide that a stored episode did not air.
    if (!chunkOk) {
      complete = false;
      console.log(
        `[AniList] batch ${start}-${start + chunk.length} failed; trims disabled this run`
      );
    }

    const infoByMal = new Map(media.map((item) => [Number(item.idMal), item]));
    for (const entry of chunk) {
      const info = infoByMal.get(entry.mal);
      if (!info || info.status !== "RELEASING" || !info.nextAiringEpisode?.episode) {
        continue;
      }
      let aired = Math.max(0, Number(info.nextAiringEpisode.episode) - 1);
      // AniList counts the broadcast, not the subtitled release. If the only
      // provider for this show has fewer episodes ready, do not invent rows the
      // player cannot stream. A failed provider lookup (0) leaves `aired` alone.
      const anikotoCap = await anikotoEpisodeCount(anikotoMap[entry.slug]?.id);
      if (anikotoCap > 0 && aired > anikotoCap) {
        console.log(
          `[Anikoto] ${entry.slug}: aired ${aired}, provider has ${anikotoCap} — capping`
        );
        aired = anikotoCap;
      }
      if (aired <= 0) continue;
      schedule.push({
        id: entry.id,
        slug: entry.slug,
        have: entry.have,
        aired,
        title: info.title?.romaji || entry.slug,
        popularity: Number(info.popularity) || 0,
        score: Number(info.averageScore) || 0,
        banner: info.bannerImage || null,
        cover: info.coverImage?.extraLarge || null,
        genres: Array.isArray(info.genres) ? info.genres : [],
        year: Number(info.startDate?.year) || 0,
        episodes: Number(info.episodes) || 0,
      });
    }

    await sleep(400);
  }

  return { schedule, complete };
}

// A few airing shows are not indexed on AniList (for example the 2026 French
// series Dreamland). TVMaze publishes their weekly air dates, so use those to
// count only the episodes that have actually aired. A failed request is simply
// skipped: it must never be read as "no episode aired" and trim real rows.
async function fetchExtraSchedule(animes, storedMap) {
  const file = path.join(process.cwd(), "src/data/extraSchedule.json");
  let config = [];
  try {
    config = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return [];
  }

  const bySlug = new Map(animes.map((anime) => [anime.slug, anime]));
  const now = Date.now();
  const out = [];

  for (const item of Array.isArray(config) ? config : []) {
    const anime = bySlug.get(item?.slug);
    if (!anime) continue;

    try {
      if (item.source !== "tvmaze") continue;
      const res = await fetch(`https://api.tvmaze.com/shows/${Number(item.id)}/episodes`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw new Error(`TVMaze status ${res.status}`);
      const list = await res.json();
      const episodesList = Array.isArray(list) ? list : [];
      const aired = episodesList.filter((episode) => {
        const stamp = episode?.airstamp ? Date.parse(episode.airstamp) : NaN;
        if (Number.isFinite(stamp)) return stamp <= now;
        const date = episode?.airdate ? Date.parse(`${episode.airdate}T23:59:59Z`) : NaN;
        return Number.isFinite(date) && date <= now;
      }).length;

      if (aired <= 0) continue;
      out.push({
        id: anime.id,
        slug: anime.slug,
        have: Number(storedMap[anime.id]?.maxNumber || 0),
        aired,
        title: item.title || anime.title || anime.slug,
        popularity: 0,
        score: 0,
        banner: anime.banner || null,
        cover: anime.poster || null,
        genres: [],
        year: Number(anime.releaseYear) || 0,
        episodes: episodesList.length,
      });
    } catch (error) {
      console.log(`[Extra] ${item.slug}: ${error.message}`);
    }
  }

  return out;
}

async function applyAniListSchedule(schedule, { apply }) {
  const summary = { inserted: 0, trimmed: 0, shows: 0, skipped: 0 };
  if (!schedule.length) return summary;

  // Refresh the stored counts: the provider pass above may already have added
  // or trimmed rows for some of these shows.
  const progress = await httpJson(`${base}/api/admin/import-episodes?key=${KEY}`);
  const storedNow = progress.json?.animes || {};

  for (const entry of schedule) {
    if (isContentBlocked(entry.slug)) {
      summary.skipped += 1;
      continue;
    }
    const have = Number(storedNow[entry.id]?.maxNumber || 0);
    if (have <= 0) {
      summary.skipped += 1;
      continue;
    }

    if (entry.aired > have) {
      const add = entry.aired - have;
      if (add > 50) {
        summary.skipped += 1;
        console.log(
          `[AniList] ${entry.slug}: skipped — +${add} episodes (stored ${have}, aired ${entry.aired})`
        );
        continue;
      }
      console.log(
        `[AniList] ${entry.slug}: +${add} episode(s) (stored ${have} -> ${entry.aired}, ${entry.title})`
      );
      if (apply) {
        const indexes = [];
        for (let number = have + 1; number <= entry.aired; number += 1) indexes.push(number);
        const result = await httpJson(`${base}/api/admin/import-episodes?key=${KEY}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ animeId: entry.id, indexes }),
        });
        if (!result.ok || !result.json?.success) {
          summary.skipped += 1;
          console.log(`  insert failed: ${result.json?.error || `status ${result.status}`}`);
        } else {
          summary.inserted += Number(result.json.inserted || 0);
          if (Number(result.json.inserted || 0) > 0) summary.shows += 1;
        }
      }
    } else if (
      entry.aired < have &&
      !slayerMap[entry.slug] &&
      // Seeded rows are at most a cour behind. A larger difference can mean
      // the catalogue numbers the show continuously while AniList restarts at
      // one for the cour, so trimming would delete real episodes.
      have - entry.aired <= 6
    ) {
      console.log(
        `[AniList] ${entry.slug}: trim ${have - entry.aired} unaired (stored ${have} -> ${entry.aired}, ${entry.title})`
      );
      if (apply) {
        const result = await httpJson(
          `${base}/api/admin/fix-db?key=${KEY}&action=trim-episodes&animeId=${encodeURIComponent(entry.id)}&slug=${encodeURIComponent(entry.slug)}&max=${entry.aired}`
        );
        if (!result.ok || !result.json?.success) {
          summary.skipped += 1;
          console.log(`  trim failed: ${result.json?.error || `status ${result.status}`}`);
        } else {
          summary.trimmed +=
            Number(result.json.removed || 0) + Number(result.json.duplicates || 0);
        }
      }
    } else {
      summary.skipped += 1;
    }
  }

  return summary;
}

// Publish the top currently-airing shows to the homepage hero strip. Only
// shows AniList reports as RELEASING this run are eligible, so a finished
// series can never stay in the strip. Known shows come first (with their
// hand-written Arabic copy); the rest are ranked by AniList popularity.
function episodeLabel(count) {
  if (count === 1) return "حلقة واحدة";
  if (count === 2) return "حلقتان";
  if (count >= 3 && count <= 10) return `${count} حلقات`;
  return `${count} حلقة`;
}

function buildHeroSlides(schedule, animeBySlug, limit = 6) {
  const seen = new Set();
  const candidates = [];
  for (const entry of schedule) {
    if (seen.has(entry.slug)) continue;
    if (isContentBlocked(entry.slug)) continue;
    const anime = animeBySlug.get(entry.slug);
    const banner = entry.banner || anime?.banner || "";
    if (!/^https:\/\//.test(banner)) continue;
    seen.add(entry.slug);
    const meta = heroMetaBySlug.get(entry.slug);
    const priority = HERO_PRIORITY.indexOf(entry.slug);
    const genres = (entry.genres || [])
      .map((genre) => GENRE_AR.get(genre) || genre)
      .filter(Boolean)
      .join("، ");
    candidates.push({
      priority: priority === -1 ? Number.MAX_SAFE_INTEGER : priority,
      popularity: entry.popularity || 0,
      slide: {
        title: meta?.title || entry.title,
        fullTitle: meta?.fullTitle || entry.title,
        slug: entry.slug,
        banner,
        type: meta?.type || "TV",
        rating:
          meta?.rating ||
          (entry.score ? Number((entry.score / 10).toFixed(1)) : 0),
        year: entry.year || anime?.releaseYear || 0,
        episodes: `+${episodeLabel(entry.aired)}`,
        status: "مستمر",
        genres: meta?.genres || genres,
        synopsis:
          meta?.synopsis ||
          `متابعة أحدث حلقات ${entry.title} المترجمة أولاً بأول.`,
      },
    });
  }
  candidates.sort(
    (a, b) => a.priority - b.priority || b.popularity - a.popularity
  );
  return candidates.slice(0, limit).map((candidate, index) => ({
    index: index + 1,
    ...candidate.slide,
  }));
}

async function publishHeroSlides(schedule, animeBySlug, { apply }) {
  if (!schedule.length) return 0;
  if (process.env.PUBLISH_HERO !== "1") {
    console.log("[Hero] Skipped overwrite (keep WitAnime hero slides intact).");
    return 0;
  }
  const slides = buildHeroSlides(schedule, animeBySlug).filter(
    (slide) => !isContentBlocked(slide.slug)
  );
  if (!slides.length) return 0;
  console.log(
    `[Hero] ${slides.length} slide(s): ${slides.map((slide) => slide.slug).join(", ")}`
  );
  if (!apply) return 0;
  const result = await httpJson(`${base}/api/admin/hero-slides?key=${KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slides }),
  });
  if (!result.ok || !result.json?.success) {
    console.log(`  hero publish failed: ${result.json?.error || `status ${result.status}`}`);
    return 0;
  }
  return Number(result.json.count || slides.length);
}

async function main() {
  console.log(`Site: ${base}`);
  console.log(`${apply ? "APPLY" : "DRY-RUN"} mode`);

  const animesRes = await httpJson(`${base}/api/admin/animes?key=${KEY}`);
  if (!animesRes.ok) {
    throw new Error(`Failed to load anime list (status ${animesRes.status})`);
  }

  const animes = animesRes.json.animes || [];
  console.log(`Anime in database: ${animes.length}`);

  const progressRes = await httpJson(`${base}/api/admin/import-episodes?key=${KEY}`);
  if (!progressRes.ok) {
    throw new Error(`Failed to load import progress (status ${progressRes.status})`);
  }

  const storedMap = progressRes.json.animes || {};

  // Mappings discovered on previous runs live in the database so they survive
  // without a redeploy. Merge them into the bundled map for this run.
  try {
    const runtimeMapRes = await httpJson(`${base}/api/admin/slayer-map`);
    const runtimeMap = runtimeMapRes.ok ? runtimeMapRes.json?.map || {} : {};
    for (const [slug, id] of Object.entries(runtimeMap)) {
      if (!slayerMap[slug] && /^\d{1,10}$/.test(String(id))) {
        slayerMap[slug] = String(id);
        runtimeMapped.add(slug);
      }
    }
  } catch {
    // Older deployments may not expose the endpoint yet; continue with the file.
  }

  // The catalog contains a few duplicate slug rows imported from different
  // sources. Keep one row per slug (the one with the most stored episodes) so a
  // scheduled run does not insert the same episodes into several copies.
  const bySlug = new Map();
  for (const anime of animes) {
    const previous = bySlug.get(anime.slug);
    if (!previous || storedMaxOf(storedMap, anime) > storedMaxOf(storedMap, previous)) {
      bySlug.set(anime.slug, anime);
    }
  }

  let targets = [];

  if (latestMode) {
    const feed = await fetchLatestSlayer();
    console.log(`Latest Anime Slayer updates: ${feed.length}`);

    // Reverse the stored mapping so a feed id can be resolved without any
    // title matching, which is the most reliable path.
    const idToSlugs = new Map();
    for (const [slug, id] of Object.entries(slayerMap)) {
      const key = String(id);
      if (!idToSlugs.has(key)) idToSlugs.set(key, []);
      idToSlugs.get(key).push(slug);
    }

    const seen = new Set();
    const toCreate = [];

    for (const entry of feed) {
      const slayerId = String(entry.anime_id || "");
      const slayerName = entry.anime_name || "";
      if (!slayerId || !slayerName) continue;

      let anime = null;

      // 1. Stored mapping (trusted).
      for (const slug of idToSlugs.get(slayerId) || []) {
        const candidate = bySlug.get(slug);
        if (
          candidate &&
          (!anime || storedMaxOf(storedMap, candidate) > storedMaxOf(storedMap, anime))
        ) {
          anime = candidate;
        }
      }

      // 2. Season-aware title match against the catalogue (romaji included).
      if (!anime) {
        const feedYear = Number(entry.anime_release_year) || 0;
        let best = null;
        for (const candidate of bySlug.values()) {
          for (const title of [candidate.title, romajiMap[candidate.slug]].filter(Boolean)) {
            if (!seasonsCompatible(slayerName, title)) continue;
            let score = titleScore(slayerName, title);
            if (score < 0.6) continue;
            if (normalizePhrase(slayerName) === normalizePhrase(title)) score += 0.5;
            const dbYear = Number(candidate.releaseYear) || 0;
            if (feedYear && dbYear && Math.abs(feedYear - dbYear) <= 1) score += 0.25;
            if (!best || score > best.score) best = { anime: candidate, score };
          }
        }
        anime = best ? best.anime : null;
      }

      if (anime) {
        if (isContentBlocked(anime.slug)) continue;
        const key = `a:${anime.id}`;
        if (!seen.has(key)) {
          seen.add(key);
          targets.push({ anime, slayerId, slayerName });
        }
        continue;
      }

      // 3. A genuinely new, still-airing show can be created automatically.
      if (!addNew) continue;
      if (!/currently airing/i.test(entry.anime_status || "")) continue;
      if (!/^(TV|ONA|OVA)$/i.test(entry.anime_type || "")) continue;

      // Be conservative: a loose title match anywhere in the catalogue means
      // the show already exists under another spelling, so do not create a
      // duplicate row for it.
      let alreadyKnown = false;
      for (const candidate of bySlug.values()) {
        for (const title of [candidate.title, romajiMap[candidate.slug]].filter(Boolean)) {
          if (
            seasonsCompatible(slayerName, title) &&
            titleScore(slayerName, title) >= 0.5
          ) {
            alreadyKnown = true;
            break;
          }
        }
        if (alreadyKnown) break;
      }
      if (alreadyKnown) continue;
      if (!toCreate.some((item) => String(item.anime_id) === slayerId)) toCreate.push(entry);
    }

    // Create the new shows first, then let the normal loop import their
    // episodes exactly like any other catalogue entry.
    for (const entry of toCreate) {
      if (!apply) {
        console.log(`  would create catalogue entry: ${entry.anime_name}`);
        continue;
      }
      const created = await createAnimeFromSlayer(entry);
      if (!created) continue;
      targets.push({
        anime: created.anime,
        slayerId: String(entry.anime_id),
        slayerName: entry.anime_name,
        details: created.details,
      });
    }

    console.log(
      `Latest shows matched to the catalogue: ${targets.length}` +
        (toCreate.length ? ` (+${toCreate.length} new)` : "")
    );
  } else {
    for (const anime of bySlug.values()) {
      // The relay timer only walks series that are still airing, so a scheduled
      // run stays small and gentle on Anime Slayer.
      if (ongoing && anime.status !== "مستمر") continue;
      if (unmapped) {
        if (slayerMap[anime.slug] || anime.type === "Movie") continue;
      } else if (!slayerMap[anime.slug]) {
        continue;
      }
      targets.push({ anime });
    }

    console.log(
      `${unmapped ? "Anime without a stored mapping" : ongoing ? "Ongoing anime with a mapping" : "Anime with a mapping"}: ${targets.length}`
    );
  }

  if (slugArg) {
    targets = targets.filter((target) => target.anime.slug === slugArg);
  }
  if (limit > 0) targets = targets.slice(0, limit);
  // Central guard: no blocked title may reach import-episodes or trim-episodes.
  targets = targets.filter((target) => !isContentBlocked(target.anime.slug));

  if (targets.length === 0) {
    console.log("No matching anime found.");
    return;
  }

  // Fetch AniList once: its aired counts drive both the provider trim decision
  // and the trailing-episode import below.
  let anilistSchedule = [];
  let anilistComplete = true;
  let airedBySlug = new Map();
  if ((ongoing || latestMode) && !slugArg) {
    console.log("\nFetching AniList broadcast schedule...");
    const scheduleResult = await fetchAniListSchedule(
      storedMap,
      new Map(animes.map((anime) => [anime.id, anime.slug])),
      new Set([
        ...animes
          .filter((anime) => anime.status === "مستمر")
          .map((anime) => anime.id),
        // The latest feed can include a show whose status field is stale, so
        // always cover the shows this run is actually about to check.
        ...targets.map((target) => target.anime.id),
      ])
    );
    anilistSchedule = scheduleResult.schedule;
    anilistComplete = scheduleResult.complete;
    airedBySlug = new Map(anilistSchedule.map((entry) => [entry.slug, entry.aired]));
    console.log(
      `AniList shows with rows: ${anilistSchedule.length}` +
        (anilistComplete ? "" : " (incomplete — trims disabled this run)")
    );

    // Merge the non-AniList schedule (TVMaze) into the same list, so the
    // existing reconciliation adds a new episode once it airs and trims seeded
    // rows that never existed.
    const extraSchedule = await fetchExtraSchedule(animes, storedMap);
    if (extraSchedule.length > 0) {
      const knownSlugs = new Set(anilistSchedule.map((entry) => entry.slug));
      let added = 0;
      for (const entry of extraSchedule) {
        if (knownSlugs.has(entry.slug)) continue;
        anilistSchedule.push(entry);
        airedBySlug.set(entry.slug, entry.aired);
        added += 1;
      }
      if (added > 0) console.log(`Extra schedule shows: ${added}`);
    }
  }

  let checked = 0;
  let updatedAnime = 0;
  let insertedEpisodes = 0;
  let refreshedEpisodes = 0;
  let trimmedEpisodes = 0;
  let failed = 0;
  let skipped = 0;

  for (const target of targets) {
    const anime = target.anime;
    checked += 1;
    const stored = storedMap[anime.id];

    let details;
    try {
      if (target.details && target.details.indexes.length > 0) {
        details = target.details;
      } else if (target.slayerId) {
        // The latest feed already told us the exact Anime Slayer id.
        details = await fetchSlayerEpisodes(target.slayerId);
        if (!details.name) details.name = target.slayerName || "";
      } else {
        details = await resolveSlayer(anime, { strict: unmapped });
      }
    } catch (error) {
      failed += 1;
      console.log(`[${checked}/${targets.length}] ${anime.slug}: fetch failed — ${error.message}`);
      await sleep(delay);
      continue;
    }

    if (!details || details.indexes.length === 0) {
      skipped += 1;
      console.log(
        `[${checked}/${targets.length}] ${anime.slug}: skipped — no matching Anime Slayer entry`
      );
      await sleep(delay);
      continue;
    }

    const indexes = details.indexes;

    // A movie can only have one episode. A longer list means the slug points at
    // the wrong Anime Slayer id.
    if (anime.type === "Movie" && indexes.length > 1) {
      skipped += 1;
      console.log(
        `[${checked}/${targets.length}] ${anime.slug}: skipped — movie mapped to ${indexes.length} episodes (${details.name})`
      );
      await sleep(delay);
      continue;
    }

    // Remember the provider id for shows discovered through the latest feed or
    // a strong title match. The player then resolves them directly instead of
    // relying on a loose search (which used to fall back to MultiEmbed for
    // titles like "Aoashi Season 2").
    const resolvedId = String(details.id || target.slayerId || "");
    const trustedMapping =
      Boolean(target.slayerId) ||
      (details.name ? isStrongMatch(anime.slug, details.name) : false);

    if (apply && resolvedId && trustedMapping && !slayerMap[anime.slug]) {
      const saved = await httpJson(`${base}/api/admin/slayer-map?key=${KEY}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: anime.slug, id: resolvedId }),
      });
      if (saved.ok && saved.json?.success) {
        slayerMap[anime.slug] = resolvedId;
        console.log(`  saved mapping ${anime.slug} -> ${resolvedId}`);
      }
    }

    const slayerMax = indexes[indexes.length - 1];
    let storedMax = stored ? Number(stored.maxNumber) : 0;

    // The provider is not always the whole schedule: it can be a week behind,
    // while AniList already knows the episode aired. Keep any episode AniList
    // confirms, even when the provider has not published it yet; otherwise this
    // pass deletes the row the AniList pass just added.
    const airedMax = airedBySlug.get(anime.slug) || 0;
    const keepMax = Math.max(slayerMax, airedMax);

    // Legacy imports seeded rows up to the planned episode count, so `storedMax`
    // can be larger than the real list. Those rows are pages for episodes that
    // never aired. Remove them, otherwise every new episode is treated as
    // "already stored" and the sync inserts nothing. Only trim a contiguous
    // list, and never a large drop that would suggest a bad mapping. When the
    // AniList schedule is incomplete, leave the rows alone: a transient API
    // failure must not delete an episode that really aired.
    if (!anilistComplete && storedMax > keepMax && keepMax > 0) {
      skipped += 1;
      console.log(
        `[${checked}/${targets.length}] ${anime.slug}: kept ${storedMax} episode(s) — AniList schedule incomplete`
      );
    } else if (storedMax > keepMax && keepMax > 0) {
      const extra = storedMax - keepMax;
      const contiguous = indexes.every((value, index) => value === index + 1);
      if (!contiguous || extra > 60) {
        skipped += 1;
        console.log(
          `[${checked}/${targets.length}] ${anime.slug}: skipped — stored ${storedMax} vs provider ${slayerMax}/aired ${airedMax} (unsafe to trim)`
        );
        await sleep(delay);
        continue;
      }

      if (apply) {
        const result = await httpJson(
          `${base}/api/admin/fix-db?key=${KEY}&action=trim-episodes&animeId=${encodeURIComponent(anime.id)}&slug=${encodeURIComponent(anime.slug)}&max=${keepMax}`
        );
        if (!result.ok || !result.json?.success) {
          failed += 1;
          console.log(`  trim failed: ${result.json?.error || `status ${result.status}`}`);
          await sleep(delay);
          continue;
        }
        trimmedEpisodes += Number(result.json.removed || 0) + Number(result.json.duplicates || 0);
        console.log(
          `[${checked}/${targets.length}] ${anime.slug}: trimmed ${extra} unaired episode(s) (stored ${storedMax} -> ${keepMax}, ${details.name})`
        );
      } else {
        console.log(
          `[${checked}/${targets.length}] ${anime.slug}: would trim ${extra} unaired episode(s) (stored ${storedMax} -> ${keepMax}, ${details.name})`
        );
      }
      storedMax = keepMax;
    }

    const newCount = indexes.filter((index) => index > storedMax).length;

    if (newCount > maxNew) {
      skipped += 1;
      console.log(
        `[${checked}/${targets.length}] ${anime.slug}: skipped — +${newCount} episodes exceeds --max-new=${maxNew} ` +
          `(stored ${storedMax}, slayer ${slayerMax}, ${details.name})`
      );
      await sleep(delay);
      continue;
    }

    // On the latest pass the provider tells us the show was updated. Even when
    // the newest episode already exists as a seeded row, send that timestamp so
    // the API can refresh the row and surface it in "latest episodes".
    const reportUpdate = latestMode && Boolean(details.updatedAt);

    if (newCount === 0 && !reportUpdate) {
      await sleep(delay);
      continue;
    }

    console.log(
      `[${checked}/${targets.length}] ${anime.slug}: +${newCount} episode(s) ` +
        `(stored ${storedMax}, slayer ${slayerMax})`
    );

    if (apply) {
      const payload = { animeId: anime.id, indexes };
      if (reportUpdate) payload.updatedAt = details.updatedAt;

      const result = await httpJson(
        `${base}/api/admin/import-episodes?key=${KEY}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );

      if (!result.ok || !result.json?.success) {
        failed += 1;
        console.log(`  insert failed: ${result.json?.error || `status ${result.status}`}`);
      } else {
        if (result.json.inserted > 0) updatedAnime += 1;
        insertedEpisodes += result.json.inserted || 0;
        if (result.json.refreshed) refreshedEpisodes += 1;
        console.log(
          `  inserted ${result.json.inserted}` +
            (result.json.refreshed ? ", refreshed latest episode" : "")
        );
      }
    }

    await sleep(delay);
  }

  // The provider list is not the whole schedule. Run the AniList pass on the
  // timer's ongoing sync so late subbed releases and provider-less shows still
  // get only episodes that have really aired.
  let anilist = { inserted: 0, trimmed: 0, shows: 0, skipped: 0 };
  if (ongoing && !slugArg) {
    console.log("\n=== AniList schedule ===");
    anilist = await applyAniListSchedule(anilistSchedule, { apply });
    console.log(`AniList inserted:  ${anilist.inserted}`);
    console.log(`AniList trimmed:   ${anilist.trimmed}`);
  }

  // Keep the hero strip on currently-airing shows only.
  if (anilistSchedule.length > 0 && !slugArg) {
    console.log("\n=== Hero slides ===");
    const published = await publishHeroSlides(
      anilistSchedule,
      new Map(animes.map((anime) => [anime.slug, anime])),
      { apply }
    );
    if (published) console.log(`Hero slides published: ${published}`);
  }

  console.log("\n=== Summary ===");
  console.log(`Anime checked:     ${checked}`);
  console.log(`Anime updated:     ${updatedAnime}`);
  console.log(`Episodes inserted: ${insertedEpisodes}`);
  console.log(`Latest refreshed:  ${refreshedEpisodes}`);
  console.log(`Unaired trimmed:   ${trimmedEpisodes}`);
  console.log(`Skipped:           ${skipped}`);
  console.log(`Failures:          ${failed}`);
  if (!apply) console.log("\nDry-run only. Re-run with --apply to write the changes.");
}

main().catch((error) => {
  console.error("\nSync failed:", error);
  process.exit(1);
});
