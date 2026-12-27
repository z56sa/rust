import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { client } from "@/db";
import animeMalMap from "@/data/animeMalMap.json";
import animeTmdbMap from "@/data/animeTmdbMap.json";
import animeSlayerMap from "@/data/animeSlayerMap.json";
import animeRomajiMap from "@/data/animeRomajiMap.json";
import slayerRelay from "@/data/slayerRelay.json";

// In-memory cache for resolved stream URLs
const streamCache = new Map<string, { url: string; time: number }>();
// Episodes the provider definitively does not have (another season, an episode
// that has not aired yet). Only definitive negatives are remembered, keyed by
// slug+episode; a transient network or rate-limit failure must never hide a
// working stream for minutes. A warm cache always wins over this map.
const slayerMiss = new Map<string, number>();
const SLAYER_MISS_TTL = 1000 * 60 * 10;
// Stream URLs carry a ~24h signed token. Caching them for six hours keeps
// playback instant and protects the relay IP from Anime Slayer's rate limit.
const CACHE_TTL = 1000 * 60 * 60 * 6;

let streamCacheTableReady = false;
async function ensureStreamCacheTable() {
  if (streamCacheTableReady) return;
  await client`
    CREATE TABLE IF NOT EXISTS stream_cache (
      key text PRIMARY KEY,
      url text NOT NULL,
      updated_at bigint NOT NULL
    )
  `;
  streamCacheTableReady = true;
}

async function readDbStreamCache(key: string): Promise<string | null> {
  try {
    await ensureStreamCacheTable();
    const rows = await client<{ url: string; updated_at: string }>`
      SELECT url, updated_at FROM stream_cache WHERE key = ${key} LIMIT 1
    `;
    if (!rows.length) return null;
    const updatedAt = Number(rows[0].updated_at || 0);
    if (Date.now() - updatedAt >= CACHE_TTL) return null;
    streamCache.set(key, { url: rows[0].url, time: updatedAt });
    return rows[0].url;
  } catch {
    return null;
  }
}

function writeDbStreamCache(key: string, url: string) {
  const now = Date.now();
  ensureStreamCacheTable()
    .then(() =>
      client`
        INSERT INTO stream_cache (key, url, updated_at)
        VALUES (${key}, ${url}, ${now})
        ON CONFLICT (key) DO UPDATE SET url = EXCLUDED.url, updated_at = EXCLUDED.updated_at
      `
    )
    .catch(() => {});
}

// Anime Slayer API credentials & constants
const SLAYER_CLIENT_ID = "android-app2";
const SLAYER_CLIENT_SECRET = "7befba6263cc14c90d2f1d6da2c5cf9b251bfbbd";
const SLAYER_APK_CERT = "44D8B79265DDBB9C887320F64521A76D72F6D7D4";
const SLAYER_RNC_PASSWORD = Buffer.from("android-app9>E>VBa=X%;[5BX~=Q~K");
// Anime Slayer blocks Render's datacenter IPs with a Cloudflare 403. The
// deployed site talks to a relay: either the Cloudflare Worker configured by
// SLAYER_PROXY_URL / RELAY_URL, or the local residential relay whose tunnel
// URL is published to app_settings by /api/admin/relay.
const SLAYER_DIRECT_BASE = "https://anslayer.com/anime/public/";
let relayCache: { base: string; at: number } | null = null;

function normalizeRelayEnv(raw: string | undefined): string {
  const value = String(raw || "").trim();
  if (!value) return "";
  // Be forgiving if the env var was pasted with duplicated text/links.
  const match = value.match(/https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[^\s]*)?/i);
  if (!match) return "";
  return match[0].replace(/\/+$/, "");
}

async function getDbRelayBase(): Promise<string> {
  const now = Date.now();
  if (relayCache && now - relayCache.at < 60_000) return relayCache.base;

  let url = (slayerRelay as { url?: string }).url || "";
  try {
    const rows = await client`SELECT value FROM app_settings WHERE key = 'slayer_relay_url'`;
    if (rows?.[0]?.value) url = String(rows[0].value);
  } catch {
    // app_settings may not exist yet; the bundled URL is a safe fallback.
  }

  const base = url ? `${normalizeRelayUrl(url)}/` : SLAYER_DIRECT_BASE;
  relayCache = { base, at: now };
  return base;
}

function normalizeRelayUrl(url: string): string {
  return String(url || "").trim().replace(/\/+$/, "");
}

async function getSlayerBase(): Promise<string> {
  const env = normalizeRelayEnv(process.env.SLAYER_PROXY_URL || process.env.RELAY_URL);
  if (env) return `${env}/`;
  return getDbRelayBase();
}

// Resolve through the configured relay (Worker/env or local tunnel) and fall
// back to the other relay then to the direct provider. This keeps playback
// working while the Worker is being updated or if its tunnel is down.
async function resolveSlayerWithFallback(
  slug: string,
  ep: number,
  firstBase: string,
  titleHint: string,
  realEp: number,
  typeHint: string,
  yearHint: number
): Promise<{ resolution: { url: string | null; definitive: boolean }; base: string }> {
  const tried = new Set<string>();
  const tryBase = async (base: string) => {
    const normalized = normalizeRelayUrl(base) + "/";
    if (tried.has(normalized)) return null;
    tried.add(normalized);
    const resolution = await resolveSlayerStream(slug, ep, normalized, titleHint, realEp, typeHint, yearHint);
    return { resolution, base: normalized };
  };

  const first = await tryBase(firstBase);
  if (first?.resolution.url) return first;

  let last = first || {
    resolution: { url: null, definitive: false },
    base: normalizeRelayUrl(firstBase) + "/",
  };

  if (last.base !== SLAYER_DIRECT_BASE) {
    const dbBase = await getDbRelayBase();
    if (normalizeRelayUrl(dbBase) + "/" !== last.base) {
      const second = await tryBase(dbBase);
      if (second) {
        if (second.resolution.url) return second;
        last = second;
      }
    }
  }

  if (last.base !== SLAYER_DIRECT_BASE) {
    const direct = await tryBase(SLAYER_DIRECT_BASE);
    if (direct) {
      if (direct.resolution.url || direct.resolution.definitive) return direct;
      last = direct;
    }
  }

  return last;
}

// Mappings discovered by the sync script are stored in `app_settings` instead of
// animeSlayerMap.json, so a newly airing show can start playing immediately
// without waiting for a redeploy. Cache for a minute like the relay URL.
const RUNTIME_MAP_KEY = "slayer_anime_map";
let runtimeMapCache: { map: Record<string, string>; at: number } | null = null;

async function getRuntimeSlayerMap(): Promise<Record<string, string>> {
  const now = Date.now();
  if (runtimeMapCache && now - runtimeMapCache.at < 60_000) return runtimeMapCache.map;

  let map: Record<string, string> = runtimeMapCache?.map || {};
  try {
    const rows = await client`SELECT value FROM app_settings WHERE key = ${RUNTIME_MAP_KEY}`;
    if (rows?.[0]?.value) {
      const parsed = JSON.parse(String(rows[0].value));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        map = parsed as Record<string, string>;
      }
    }
  } catch {
    // app_settings may not exist yet; the bundled map still works.
  }

  runtimeMapCache = { map, at: now };
  return map;
}

const SLAYER_HEADERS = {
  "Client-Id": SLAYER_CLIENT_ID,
  "Client-Secret": SLAYER_CLIENT_SECRET,
  "Accept": "application/json",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
};

// Complete Slayer ID Mapping for all 174 animes (Original Japanese Audio + Arabic Hardsubs)
const SLAYER_ANIME_MAP: Record<string, string> = {
  ...(animeSlayerMap as Record<string, string>),
};

// Entries that Anime Slayer does not carry. Search would otherwise return a
// different title (a spin-off, a recap or another season), so these are never
// resolved through search. Keys are bare slugs (trailing provider id removed).
const SLAYER_BLOCKED = new Set<string>([
  "glass-no-kamen-desu-ga-to-z",
  "mahou-shoujo-ikusei-keikaku-restart",
  "meitantei-conan-30-gou-satsujin-jiken",
  "kaijuu-8-gou-narumi-no-heijitsu",
  "dungeon-ni-deai-wo-motomeru-no-wa-machigatteiru-darou-ka-vi",
  "kidou-senshi-gundam-senkou-no-hathaway-circe-no-majo",
  "tensei-shitara-slime-datta-ken-movie-2-soukai-no-namida-hen",
  // The provider only lists these as part of another entry, so resolving them
  // would play a different episode: the Bleach "movie" is the TV arc and the
  // DanMachi "episode 0" is a recap that is not in the season's episode list.
  "bleach-sennen-kessen-hen-kashin-tan-movie",
  "dungeon-ni-deai-wo-motomeru-no-wa-machigatteiru-darou-ka-iv-episode-0",
  // Gundam entries the provider does not carry at all. Searching their title
  // only surfaced "Gundam 00", which played a different series.
  "mobile-suit-gundam",
  "mobile-suit-gundam-zz",
  "mobile-suit-gundam-thunderbolt",
  "mobile-suit-gundam-thunderbolt-bandit-flower",
  "mobile-suit-gundam-thunderbolt-december-sky",
  "kidou-senshi-gundam-narrative",
  "mobile-suit-gundam-f91",
  "mobile-suit-gundam-i",
  "mobile-suit-gundam-ii-soldiers-of-sorrow",
  "mobile-suit-gundam-iii-encounters-in-space",
  "mobile-suit-gundam-0080-war-in-the-pocket",
  "mobile-suit-gundam-0083-stardust-memory",
  "mobile-suit-gundam-0083-the-afterglow-of-zeon",
  "mobile-suit-gundam-the-08th-ms-team",
  "mobile-suit-gundam-the-08th-ms-team-millers-report",
  "mobile-suit-gundam-the-origin",
  "mobile-suit-gundam-unicorn",
  "mobile-suit-gundam-wing-endless-waltz",
  "mobile-suit-zeta-gundam-a-new-translation-heir-to-the-stars",
  "mobile-suit-zeta-gundam-a-new-translation-ii-lovers",
  "mobile-suit-zeta-gundam-a-new-translation-iii-love-is-the-pulse-of-the-stars",
  "mobile-fighter-g-gundam",
  "turn-a-gundam",
  "gundam-g-no-reconguista",
  "sd-gundam-world-sangoku-souketsuden",
  "ultra-b-6099",
  // Specials/OVAs that the provider only lists as part of the parent series;
  // playing the parent's episode one would be the wrong video.
  "kyoukai-no-kanata-shinonome",
  "kyoukai-no-kanata-idol-saiban-mayoi-nagara-mo-kimi-wo-sabaku-tami",
  "kyoukai-no-kanata-mini-theater",
  "k-on-live-house",
  "one-punch-man-specials",
  "high-school-dxd-ova",
  "high-school-dxd-new-oppai-tsutsumimasu",
  "high-school-dxd-born-yomigaeranai-fushichou",
  "high-school-dxd-born-ishibumi-ichiei-kanzen-kanshuu-mousou-bakuyou-kaijo-original-video",
  "zero-no-tsukaima-princesses-no-rondo-picture-drama",
  "wolfs-rain-ova",
  "cross-road",
  "sword-art-online-sword-art-offline",
  "sword-art-online-ii-debriefing",
  "boku-no-hero-academia-2nd-season-hero-note",
  "boku-no-hero-academia-all-might-rising-the-animation",
  "kami-nomi-zo-shiru-sekai-flag-0",
  "tonikaku-kawaii-ova",
  "tensei-shitara-slime-datta-ken-2nd-season-recap",
  "dungeon-ni-deai-wo-motomeru-no-wa-machigatteiru-darou-ka-ii-past-future",
  "5-toubun-no-hanayome",
]);

type TmdbEntry = {
  tmdb?: number;
  season?: number;
  kind?: string;
  imdb?: string;
  player?: string;
  // Some catalogue entries are carried by Anikoto (a Zoro-style provider with
  // Arabic-friendly hardsubbed releases). `anikotoId` is the provider's own show
  // id; the embed URL is resolved per episode at request time.
  anikotoId?: number;
  // Second cour/season entries share one TMDB season with the first part, so
  // the site's episode 1 is TMDB episode 1 + offset. The offset comes from
  // Fribb/anime-lists ("episode_offset").
  offset?: number;
};

function tmdbEntryFor(slug: string): TmdbEntry | null {
  const entry = (animeTmdbMap as Record<string, TmdbEntry>)[slug];
  if (!entry) return null;
  if (entry.kind === "imdb") return entry.imdb ? entry : null;
  if (!Number.isFinite(Number(entry.tmdb))) return null;
  return { ...entry, tmdb: Number(entry.tmdb) };
}

// Movies have a single TMDB id and no season/episode parameters; TV entries
// are addressed as season + episode. Films whose TMDB mapping pointed at the
// parent series use their IMDb id instead.
function multiEmbedUrl(entry: TmdbEntry, ep: number): string {
  // A few titles are not carried by MultiEmbed. Their mapping can name another
  // public TMDB player; VidFast is used for shows it streams in HD.
  const tmdbEp = ep + (Number(entry.offset) || 0);
  if (entry.player === "vidfast") {
    if (entry.kind === "movie") return `https://vidfast.pro/movie/${entry.tmdb}`;
    return `https://vidfast.pro/tv/${entry.tmdb}/${entry.season ?? 1}/${tmdbEp}`;
  }
  if (entry.kind === "imdb") {
    return `https://multiembed.mov/?video_id=${entry.imdb}`;
  }
  if (entry.kind === "movie") {
    return `https://multiembed.mov/?video_id=${entry.tmdb}&tmdb=1`;
  }
  return `https://multiembed.mov/?video_id=${entry.tmdb}&tmdb=1&s=${entry.season}&e=${tmdbEp}`;
}

function vidSrcUrl(entry: TmdbEntry, ep: number): string | null {
  if (entry.kind === "imdb") return null;
  const tmdbEp = ep + (Number(entry.offset) || 0);
  if (entry.kind === "movie") {
    return `https://vidsrc.pm/embed/movie/${entry.tmdb}`;
  }
  return `https://vidsrc.pm/embed/tv/${entry.tmdb}/${entry.season}-${tmdbEp}`;
}

// ── Anikoto ──────────────────────────────────────────────────────────────────
// Anikoto publishes the same shows as the Zoro/aniwatch family. Its API hands
// out a provider episode id, a server link id and finally an embeddable
// MegaPlay URL. Titles that MultiEmbed/VidFast do not carry (for example
// "Aoki Denshou: Welsh & Shedar") are streamed through it.
const ANIKOTO_BASE = "https://anikoto.cz";
const ANIKOTO_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36";
const ANIKOTO_CACHE_TTL = 1000 * 60 * 30;
const anikotoCache = new Map<string, { url: string; time: number }>();

function anikotoHeaders(slug: string) {
  return {
    "User-Agent": ANIKOTO_UA,
    Accept: "application/json, text/javascript, */*; q=0.01",
    "X-Requested-With": "XMLHttpRequest",
    Referer: `${ANIKOTO_BASE}/watch/${slug}/ep-1`,
  };
}

// Episode list → the encrypted `data-ids` payload of the requested episode.
async function anikotoEpisodeIds(animeId: number, ep: number, slug: string): Promise<string | null> {
  const res = await fetch(`${ANIKOTO_BASE}/ajax/episode/list/${animeId}`, {
    headers: anikotoHeaders(slug),
    signal: AbortSignal.timeout(20000),
    cache: "no-store",
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { result?: string };
  const html = String(json?.result || "");
  const episodes = [...html.matchAll(/data-id="\d+"[^>]*?data-num="(\d+)"[^>]*?data-ids="([^"]+)"/g)];
  // Match the provider's own episode number only. Falling back to a positional
  // guess could play a different episode when the list has gaps.
  const direct = episodes.find((match) => Number(match[1]) === ep);
  return direct ? direct[2] : null;
}

async function anikotoStreamUrl(animeId: number, ep: number, slug: string): Promise<string | null> {
  const key = `${animeId}_${ep}`;
  const cached = anikotoCache.get(key);
  if (cached && Date.now() - cached.time < ANIKOTO_CACHE_TTL) return cached.url;

  try {
    const ids = await anikotoEpisodeIds(animeId, ep, slug);
    if (!ids) return null;

    const listRes = await fetch(
      `${ANIKOTO_BASE}/ajax/server/list?servers=${encodeURIComponent(ids)}`,
      { headers: anikotoHeaders(slug), signal: AbortSignal.timeout(20000), cache: "no-store" }
    );
    if (!listRes.ok) return null;
    const listJson = (await listRes.json()) as { result?: string };
    const listHtml = String(listJson?.result || "");
    // Prefer a subtitled server. Only the sub block is considered so an Arabic
    // or English dub is never mixed into the subbed episode list by accident.
    const subStart = listHtml.indexOf('data-type="sub"');
    const dubStart = listHtml.indexOf('data-type="dub"');
    const subHtml =
      subStart >= 0 ? listHtml.slice(subStart, dubStart > subStart ? dubStart : undefined) : listHtml;
    const linkId = /data-link-id="([^"]+)"/.exec(subHtml)?.[1];
    if (!linkId) return null;

    const srcRes = await fetch(`${ANIKOTO_BASE}/ajax/server?get=${encodeURIComponent(linkId)}`, {
      headers: anikotoHeaders(slug),
      signal: AbortSignal.timeout(20000),
      cache: "no-store",
    });
    if (!srcRes.ok) return null;
    const srcJson = (await srcRes.json()) as { result?: { url?: string } };
    let url = String(srcJson?.result?.url || "");
    if (!url) return null;
    // MegaPlay serves an embeddable player under /videojs/stream/. The bare
    // /stream/ path answers "file not found" in a browser.
    if (/megaplay\./i.test(url) && !url.includes("/videojs/stream/")) {
      url = url.replace("/stream/", "/videojs/stream/");
    }
    anikotoCache.set(key, { url, time: Date.now() });
    return url;
  } catch {
    return null;
  }
}

function pkcs7Pad(buf: Buffer, blockSize: number): Buffer {
  const padLen = blockSize - (buf.length % blockSize);
  const padBuf = Buffer.alloc(padLen, padLen);
  return Buffer.concat([buf, padBuf]);
}

function pkcs7Unpad(buf: Buffer): Buffer {
  const padLen = buf[buf.length - 1];
  return buf.subarray(0, buf.length - padLen);
}

// Words that say nothing about which show a title is. Season markers are
// handled separately by seasonKey().
const SLAYER_STOPWORDS = new Set([
  "the", "a", "an", "of", "and", "to", "in", "no", "ni", "wa", "ga", "wo", "movie",
  "film", "season", "final", "part", "tv", "special", "ova", "ona", "shin",
  "hen", "chapter", "arc", "ban", "dai", "1st", "2nd", "3rd", "4th", "5th",
  "first", "second", "third", "fourth", "fifth",
]);

function titleTokens(value: unknown): string[] {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((word) => word.length > 1 && !SLAYER_STOPWORDS.has(word));
}

// "…-2nd-season", "…-season-3-part-2" and "…-the-final-season" must only ever
// match the same season on Anime Slayer, otherwise a season page silently
// plays the first season of the show.
function seasonKey(value: unknown): string {
  const text = String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const ordinals: Record<string, string> = {
    first: "1",
    second: "2",
    third: "3",
    fourth: "4",
    fifth: "5",
  };
  const romans: Record<string, string> = {
    ii: "2",
    iii: "3",
    iv: "4",
    v: "5",
    vi: "6",
    vii: "7",
    viii: "8",
    ix: "9",
  };
  let key = "";
  if (/\bfinal\b/.test(text) && /\bseason\b/.test(text)) {
    key = "final";
  } else {
    const match = text.match(
      /(?:season\s+(\d+)|(\d+)(?:st|nd|rd|th)?\s+season|(first|second|third|fourth|fifth)\s+season)/
    );
    if (match) key = match[1] || match[2] || ordinals[match[3] || ""] || "";
    // Many sequels are numbered with roman numerals ("… IV", "… V"). Without
    // this, season five matched season four. "x" is never a season marker
    // ("Hunter x Hunter").
    if (!key) {
      const roman = text.match(/(?:^|\s)(ii|iii|iv|v|vi|vii|viii|ix)(?=\s|$)/);
      if (roman) key = romans[roman[1]] || "";
    }
  }
  const part = text.match(/part\s+(\d+)/);
  if (part) key += `p${part[1]}`;
  // A second cour restarts the episode count, so it must not play the first
  // cour's episode one.
  const cour = text.match(/cour\s+(\d+)/);
  if (cour && Number(cour[1]) > 1) key += `c${cour[1]}`;
  // Database slugs usually spell seasons out ("…-2nd-season"), but some keep
  // the short form ("boku-no-hero-academia-4"). Without this, season 4 matched
  // the season-less "Boku no Hero Academia" entry and replayed season 1.
  // A single trailing digit is only a season marker when it stands alone; a
  // provider row id ("…-45959") or a title like "86" is left untouched.
  if (!key) {
    const trailing = text.match(/(?:^|\s)([2-9])$/);
    if (trailing) key = trailing[1];
  }
  return key;
}

// How much of `slug` the Slayer title actually covers. Generic shared words are
// not enough: "sabaku-no-kaizoku-captain-kuppa" only shared "sabaku" and
// "kaizoku" with a One Piece movie and played the wrong film.
function titleMatchScore(slug: string, name: string): { shared: number; bySlug: number; byName: number } {
  const left = titleTokens(slug.replace(/-\d{3,}$/, ""));
  const right = titleTokens(name);
  if (!left.length || !right.length) return { shared: 0, bySlug: 0, byName: 0 };
  let shared = 0;
  for (const x of left) {
    if (right.some((y) => y === x || (x.length >= 5 && y.length >= 5 && x.slice(0, 5) === y.slice(0, 5)))) {
      shared += 1;
    }
  }
  return { shared, bySlug: shared / left.length, byName: shared / right.length };
}

function isSameShow(slug: string, name: string): boolean {
  const { shared, bySlug } = titleMatchScore(slug, name);
  if (!shared) return false;
  const left = titleTokens(slug.replace(/-\d{3,}$/, ""));
  const right = titleTokens(name);
  // A one-word title ("Another", "Hundred", "Shiki") matches any longer title
  // that merely contains that word, which used to play unrelated shows. For
  // those, the word must lead the provider title ("Kanon 2006", "K Project").
  if (left.length === 1) {
    return right[0] === left[0] && right.length <= 2;
  }
  // Either nearly all of the slug is in the title ("boku-no-hero-academia") or
  // at least four distinctive words line up. A title that merely *is contained*
  // in a longer slug is not enough: that is how an OVA ("…-sukue-kyuujo-kunren")
  // used to replay episode 1 of the main series, and how a sequel film
  // ("…-circe-no-majo") used to replay the previous film.
  return bySlug >= 0.75 || (shared >= 4 && bySlug >= 0.6);
}

// OVAs, specials and films are separate entries on Anime Slayer. Never let a
// TV entry stand in for one of them (or the other way round).
function kindKey(value: unknown): string {
  const text = String(value || "").toLowerCase();
  if (/\b(ova|oav)\b/.test(text)) return "ova";
  if (/\bona\b/.test(text)) return "ona";
  if (/\b(movie|film)\b/.test(text)) return "movie";
  if (/\bspecials?\b/.test(text)) return "special";
  return "";
}

// The database knows whether a title is a TV series, a film or an OVA, which
// is more reliable than guessing from the slug. Series (TV/ONA) are treated as
// one format because providers label the same show both ways.
function formatOfType(value: unknown): string {
  const text = String(value || "").toLowerCase();
  if (text === "movie") return "movie";
  if (text === "ova") return "ova";
  if (text === "ona") return "ona";
  if (text === "special") return "special";
  if (text === "tv") return "tv";
  return "";
}

function wantedFormat(typeHint: string, slug: string): string {
  const explicit = formatOfType(typeHint);
  if (explicit === "movie" || explicit === "ova" || explicit === "special") return explicit;
  const fromSlug = kindKey(slug);
  if (fromSlug === "movie" || fromSlug === "ova" || fromSlug === "special") return fromSlug;
  return "tv";
}

function providerFormat(providerType: unknown, name: string): string {
  return formatOfType(providerType) || kindKey(name) || "tv";
}

function formatsCompatible(wanted: string, got: string): boolean {
  if (wanted === "movie" || got === "movie") return wanted === got;
  if (wanted === "ova") return got === "ova";
  if (wanted === "special") return got === "special" || got === "ova";
  return got === "tv" || got === "ona";
}

function mapLookup(slug: string, extra?: Record<string, string>): string | undefined {
  // "wo" and "o" are the same Japanese particle, and database slugs switch
  // between them ("…deai-o-motomeru…" vs "…deai-wo-motomeru…").
  for (const key of [slug, slug.replace(/-wo-/g, "-o-"), slug.replace(/-o-/g, "-wo-")]) {
    const id = extra?.[key] || SLAYER_ANIME_MAP[key];
    if (id) return id;
  }
  return undefined;
}

// Resolve real hardsubbed MP4 video stream from Anime Slayer CDN.
// `definitive` is false for transient failures (network error, provider 403/429,
// an encoding that is not ready yet). Callers must not remember those as
// "episode missing", otherwise a single hiccup hides the real stream.
type SlayerResolution = { url: string | null; definitive: boolean };

async function resolveSlayerStream(
  slug: string,
  epNum: number,
  baseOverride?: string,
  titleHint = "",
  realNum = epNum,
  typeHint = "",
  yearHint = 0
): Promise<SlayerResolution> {
  const cacheKey = `slayer_${slug}_${epNum}_${realNum}`;
  const cached = streamCache.get(cacheKey);
  if (cached && Date.now() - cached.time < CACHE_TTL) {
    console.log(`[Slayer] Cache HIT for ${slug} ep${epNum}`);
    return { url: cached.url, definitive: true };
  }
  const dbCached = await readDbStreamCache(cacheKey);
  if (dbCached) {
    console.log(`[Slayer] DB Cache HIT for ${slug} ep${epNum}`);
    return { url: dbCached, definitive: true };
  }

  const base = baseOverride || (await getSlayerBase());
  // Database slugs sometimes carry the provider's numeric id as a suffix
  // ("…-houjou-no-megami-hen-48216"). The mapping is keyed by the bare slug,
  // so retry without that suffix before falling back to search.
  const baseSlug = slug.replace(/-\d{4,6}$/, "");
  // Slug suffixes are not always four digits ("…-zz-65", "…-i-975"), so the
  // blocked list is matched against the raw slug and against the slug with any
  // numeric suffix removed.
  const blockedBase = baseSlug.replace(/-\d+$/, "");
  if (
    SLAYER_BLOCKED.has(slug) ||
    SLAYER_BLOCKED.has(baseSlug) ||
    SLAYER_BLOCKED.has(blockedBase)
  ) {
    console.log(`[Slayer] No matching Arabic entry for ${slug}`);
    return { url: null, definitive: true };
  }
  console.log(`[Slayer] Starting resolution: slug=${slug} ep=${epNum} base=${base}`);

  try {
    const runtimeMap = await getRuntimeSlayerMap();
    let slayerAnimeId =
      mapLookup(slug, runtimeMap) ||
      (baseSlug !== slug ? mapLookup(baseSlug, runtimeMap) : undefined);
    let foundDynamically = false;
    let relaxedAccept = false;
    console.log(`[Slayer] Direct map lookup: slayerAnimeId=${slayerAnimeId ?? "NOT FOUND"}`);

    // The database title is the cleanest search string, but only trust it when
    // it describes the same title as the slug: a stale database title (or a
    // crafted URL) must never route a different show into the cache.
    const hint = titleHint
      .replace(/\s*\((?:TV|ONA|OVA|Special|Movie|Film)\)\s*$/i, "")
      .replace(/\s*\((?:19|20)\d{2}\)\s*$/, "")
      .trim();
    const usableHint = hint && (isSameShow(baseSlug, hint) || isSameShow(hint, baseSlug)) ? hint : "";
    // Anime Slayer lists shows under their romaji title, while the database
    // often stores the English one ("Kaiju No. 8" vs "Kaijuu 8-gou"). The MAL
    // id tells us the romaji title, so search and match with it as well.
    const romajiHint = String(
      (animeRomajiMap as Record<string, string>)[slug] ||
        (animeRomajiMap as Record<string, string>)[baseSlug] ||
        ""
    ).trim();
    // Franchise entries such as "demon-slayer-mugen-train-movie" often have no
    // MAL id of their own. Fall back to the longest parent slug we know
    // ("demon-slayer" -> "Kimetsu no Yaiba"), but keep the leftover words and
    // the release year in the match so the right film/season is chosen.
    let franchiseParent = "";
    let franchiseHint = "";
    if (!romajiHint && yearHint) {
      const parts = baseSlug.split("-");
      for (let i = parts.length - 1; i >= 2; i -= 1) {
        const parent = parts.slice(0, i).join("-");
        const parentRomaji = String(
          (animeRomajiMap as Record<string, string>)[parent] || ""
        ).trim();
        if (parentRomaji) {
          franchiseParent = parent;
          franchiseHint = parentRomaji;
          break;
        }
      }
    }
    const franchiseRemainder = franchiseParent
      ? baseSlug.slice(franchiseParent.length).replace(/-/g, " ").trim()
      : "";
    const sharesToken = (left: string, right: string): boolean => {
      const a = titleTokens(left);
      const b = titleTokens(right);
      return a.some((w) =>
        b.some((y) => y === w || (w.length >= 5 && y.length >= 5 && w.slice(0, 5) === y.slice(0, 5)))
      );
    };
    // The romaji title comes from the same MAL id, so its season marker is
    // authoritative. Prefer it over the slug: a numeric title like
    // "Kaiju No. 8" must not be read as "season 8".
    const romajiSeason = romajiHint ? seasonKey(romajiHint) : null;
    const wantedSeason = romajiSeason !== null ? romajiSeason : seasonKey(baseSlug);
    const matchesTitle = (name: string): boolean =>
      isSameShow(baseSlug, name) ||
      (!!usableHint && isSameShow(usableHint, name)) ||
      (!!romajiHint && isSameShow(romajiHint, name)) ||
      (!!franchiseHint && isSameShow(franchiseHint, name));
    // A provider may name a season by its subtitle ("Koubou-sen") with no
    // number. Accept that only when the release year pins the season.
    const seasonCompatible = (name: string, year: number): boolean => {
      const got = seasonKey(name);
      if (got === wantedSeason) return true;
      // Some providers keep one entry for the whole season ("… Second Season")
      // while the catalogue names a specific cour ("…-second-season-cour-2").
      // Accept that only when the season number matches and the provider has no
      // cour marker; two different cour markers still mean different entries.
      const baseOf = (key: string) => key.replace(/c\d+$/, "");
      if (
        /c\d+$/.test(wantedSeason) &&
        !/c\d+$/.test(got) &&
        baseOf(got) !== "" &&
        baseOf(got) === baseOf(wantedSeason)
      ) {
        return true;
      }
      return (
        got === "" &&
        wantedSeason !== "" &&
        !!yearHint &&
        Number.isFinite(year) &&
        Math.abs(year - yearHint) <= 1
      );
    };

    // A failed search request (403/429/timeout) is not proof that the show is
    // absent, so it must not be cached as a definitive miss.
    let providerSearchFailed = false;

    if (!slayerAnimeId) {
      // Smart Multi-Strategy Dynamic Search. The database title comes first,
      // the slug is the fallback for legacy links that have no database row.
      const strippedYear = baseSlug.replace(/-(?:19|20)\d{2}.*$/, "");
      const words = strippedYear.split("-").filter((w) => w.length > 1);
      const searchCandidates = [
        romajiHint,
        franchiseHint,
        usableHint,
        baseSlug.replace(/-/g, " "),
        words.slice(0, 3).join(" "),
      ].filter(
        (c, i, all) =>
          c && c.length >= 2 && all.findIndex((x) => x.toLowerCase() === c.toLowerCase()) === i
      );

      console.log(`[Slayer] Dynamic search candidates:`, searchCandidates);

      for (const cand of searchCandidates) {
        if (!cand || cand.length < 2) continue;
        const searchPayload = JSON.stringify({ list_type: "anime_list", anime_name: cand, limit: 10 });
        const searchRes = await fetch(
          `${base}animes/get-published-animes?json=${encodeURIComponent(searchPayload)}`,
          { headers: SLAYER_HEADERS, signal: AbortSignal.timeout(6000) }
        );
        console.log(`[Slayer] Search "${cand}" => status=${searchRes.status}`);
        if (!searchRes.ok) providerSearchFailed = true;
        if (searchRes.ok) {
          const json = await searchRes.json();
          const hits = json.response?.data || [];
          console.log(`[Slayer] Search "${cand}" => hits=${hits.length}`);
          // Never play the wrong show/season: a hit has to share a real title
          // token with the slug/romaji, and its season marker must match.
          // This stops "…-the-final-season" from resolving to season one.
          const hitYear = (h: any) => Number(h.anime_release_year);
          // A franchise fallback knows the parent title only, so the leftover
          // words (and the year) must identify the exact entry.
          const franchiseOk = (name: string, year: number): boolean => {
            if (!franchiseHint || cand !== franchiseHint) return true;
            if (!Number.isFinite(year) || Math.abs(year - yearHint) > 1) return false;
            return !!franchiseRemainder && sharesToken(franchiseRemainder, name);
          };
          const match = hits.find((h: any) => {
            const name = String(h.anime_name || "");
            if (!seasonCompatible(name, hitYear(h))) return false;
            if (!franchiseOk(name, hitYear(h))) return false;
            if (
              !formatsCompatible(
                wantedFormat(typeHint, baseSlug),
                providerFormat(h.anime_type, name)
              )
            ) {
              return false;
            }
            return matchesTitle(name);
          });
          if (match) {
            slayerAnimeId = match.anime_id;
            foundDynamically = true;
            console.log(`[Slayer] Dynamic match: "${match.anime_name}" => id=${slayerAnimeId}`);
            break;
          }
          // Some shows are only listed under their Japanese name ("Tower of
          // God" -> "Kami no Tou"), so the token check cannot pass. When the
          // provider searched by the exact database title, accept a hit that
          // matches season, format and release era. The era window is what
          // stops a sequel (2024) from standing in for the original (2020).
          if ((cand === usableHint || cand === romajiHint) && yearHint) {
            const wanted = wantedFormat(typeHint, baseSlug);
            const pool = hits
              .filter((h: any) => {
                const year = Number(h.anime_release_year);
                const name = String(h.anime_name || "");
                if (!seasonCompatible(name, year)) return false;
                if (!formatsCompatible(wanted, providerFormat(h.anime_type, name))) return false;
                return Number.isFinite(year) && Math.abs(year - yearHint) <= 1;
              })
              .sort((a: any, b: any) => Number(a.anime_release_year) - Number(b.anime_release_year));
            if (pool.length) {
              // If several same-era, same-format shows come back, only accept
              // one whose name shares a real token with the title we know.
              // Otherwise picking the first row is a guess and could stream an
              // unrelated series that happens to have the same year.
              const scored = pool
                .map((h: any) => ({
                  hit: h,
                  shared: Math.max(
                    ...[romajiHint, usableHint, franchiseHint, baseSlug]
                      .filter(Boolean)
                      .map((hint) => titleMatchScore(hint, String(h.anime_name || "")).shared)
                  ),
                }))
                .sort(
                  (a: any, b: any) =>
                    b.shared - a.shared ||
                    Number(a.hit.anime_release_year) - Number(b.hit.anime_release_year)
                );
              // A single unrelated hit must never be accepted just because it
              // happens to share the release year ("Hundred" once played
              // "Mob Psycho 100"). The title has to line up as well.
              if (scored[0] && scored[0].shared > 0) {
                const pick = scored[0].hit;
                slayerAnimeId = pick.anime_id;
                foundDynamically = true;
                relaxedAccept = true;
                console.log(`[Slayer] Era match: "${pick.anime_name}" (${pick.anime_release_year}) => id=${slayerAnimeId}`);
                break;
              }
              console.log(`[Slayer] Ambiguous era hits for "${cand}" (${pool.length}), skipping`);
            }
          }
          console.log(`[Slayer] No season-safe hit for "${cand}"`);
        }
        // Space out provider calls: bursts are what trigger its rate limit.
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }

    if (!slayerAnimeId) {
      console.log(`[Slayer] FAILED: No anime ID found for slug=${slug}`);
      return { url: null, definitive: !providerSearchFailed };
    }

    // Fetch episodes for this anime
    console.log(`[Slayer] Fetching details for animeId=${slayerAnimeId}...`);
    const detailsRes = await fetch(
      `${base}anime/get-anime-details?anime_id=${slayerAnimeId}&fetch_episodes=Yes&more_info=No`,
      { headers: SLAYER_HEADERS, signal: AbortSignal.timeout(8000) }
    );
    console.log(`[Slayer] detailsRes status=${detailsRes.status}`);
    if (!detailsRes.ok) {
      const errBody = await detailsRes.text().catch(() => "");
      console.log(
        `[Slayer] detailsRes headers server=${detailsRes.headers.get("server")} cf-ray=${detailsRes.headers.get("cf-ray")} type=${detailsRes.headers.get("content-type")} body=${errBody.slice(0, 220)}`
      );
      console.log(`[Slayer] FAILED: details fetch not ok`);
      return { url: null, definitive: false };
    }
    const detailsJson = await detailsRes.json();
    const detailsName = String(detailsJson.response?.anime_name || "");
    const detailsYear = Number(detailsJson.response?.anime_release_year);
    const detailsFormatOk = formatsCompatible(
      wantedFormat(typeHint, baseSlug),
      providerFormat(detailsJson.response?.anime_type, detailsName)
    );
    if (foundDynamically) {
      // The search hit name was safe, but the provider id could still point at
      // an unrelated entry. Verify the entry we are about to stream.
      const detailsOk = relaxedAccept
        ? seasonCompatible(detailsName, detailsYear) &&
          detailsFormatOk &&
          (!yearHint || !Number.isFinite(detailsYear) || Math.abs(detailsYear - yearHint) <= 1)
        : seasonCompatible(detailsName, detailsYear) &&
          detailsFormatOk &&
          matchesTitle(detailsName);
      if (!detailsOk) {
        console.log(`[Slayer] REJECTED id=${slayerAnimeId} "${detailsName}" for slug=${slug}`);
        return { url: null, definitive: true };
      }
    } else if (wantedSeason && !seasonCompatible(detailsName, detailsYear)) {
      // Curated ids are normally right, but a stale entry can point at another
      // season of the same show. Never stream a season the URL did not ask for.
      console.log(`[Slayer] REJECTED id=${slayerAnimeId} "${detailsName}" (season) for slug=${slug}`);
      return { url: null, definitive: true };
    }
    const eps = detailsJson.response?.episodes?.data || detailsJson.response?.episodes || [];
    console.log(`[Slayer] Episodes count=${eps.length}`);

    // `episode_number` is the provider index (it skips gaps, e.g. Conan's
    // real 1218 is index 1192). The real number also appears in
    // `episode_name` ("الحلقة : 1218" or "الحلقة : 527 - فلر"). Match the real
    // number first: provider indexes drift when episodes are inserted, and
    // matching the index first played Conan 527 when 500 was requested.
    const realNumberOf = (name: unknown): number | null => {
      const all = String(name || "").match(/(\d{1,5}(?:\.\d+)?)(?!.*\d)/);
      return all ? Number(all[1]) : null;
    };
    const targetEp =
      eps.find((e: any) => realNumberOf(e.episode_name) === Number(realNum)) ||
      eps.find((e: any) => String(e.episode_number) === String(epNum)) ||
      eps.find((e: any) => realNumberOf(e.episode_name) === Number(epNum));
    if (!targetEp) {
      console.log(`[Slayer] FAILED: ep ${epNum} not found in episodes list`);
      return { url: null, definitive: true };
    }
    console.log(`[Slayer] Target ep found: ep_id=${targetEp.episode_id}`);

    const cdnUrl = targetEp.episode_urls?.find((u: any) => u.episode_server_name === "cdn")?.episode_url;
    if (!cdnUrl) {
      console.log(`[Slayer] FAILED: no cdn URL in ep urls:`, JSON.stringify(targetEp.episode_urls?.map((u:any)=>u.episode_server_name)));
      return { url: null, definitive: false };
    }
    console.log(`[Slayer] CDN URL found: ${cdnUrl.substring(0, 80)}...`);

    const parsed = new URL(cdnUrl);
    const fVal = parsed.searchParams.get("f");
    const eVal = parsed.searchParams.get("e");
    if (!fVal || !eVal) {
      console.log(`[Slayer] FAILED: missing f/e params in CDN URL`);
      return { url: null, definitive: false };
    }

    // 1. Fetch dynamic google.php seed
    console.log(`[Slayer] Fetching google.php seed...`);
    const seedRes = await fetch(`${base}google.php`, {
      headers: SLAYER_HEADERS,
      signal: AbortSignal.timeout(6000),
    });
    console.log(`[Slayer] google.php status=${seedRes.status}`);
    if (!seedRes.ok) {
      console.log(`[Slayer] FAILED: google.php not ok`);
      return { url: null, definitive: false };
    }
    const seed = (await seedRes.text()).trim();
    console.log(`[Slayer] seed="${seed}" len=${seed.length}`);

    // 2. Derive AES Key
    const keyStr = (seed.slice(0, 10) + SLAYER_APK_CERT.slice(0, 22)).slice(0, 16);
    const keyBytes = Buffer.from(keyStr, "utf-8");
    console.log(`[Slayer] AES key derived (len=${keyStr.length})`);

    // 3. Encrypt compact native payload
    const nativeJson = JSON.stringify({
      uhy: "com.anslayer",
      dma: 47,
      mvd: "1.5.10",
      vko: SLAYER_APK_CERT,
    });
    const padded = pkcs7Pad(Buffer.from(nativeJson, "utf-8"), 16);
    const cipher = crypto.createCipheriv("aes-128-ecb", keyBytes, null);
    cipher.setAutoPadding(false);
    const encrypted = Buffer.concat([cipher.update(padded), cipher.final()]);
    const b64Enc = encrypted.toString("base64");
    const infStr = JSON.stringify({ a: b64Enc, b: seed });

    // 4. POST to v-qs.php
    console.log(`[Slayer] Posting to v-qs.php...`);
    const body = new URLSearchParams({ f: fVal, e: eVal, inf: infStr });
    const vqsRes = await fetch(`${base}v-qs.php`, {
      method: "POST",
      headers: { ...SLAYER_HEADERS, "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(8000),
    });

    console.log(`[Slayer] v-qs.php status=${vqsRes.status}`);
    if (!vqsRes.ok) {
      console.log(`[Slayer] FAILED: v-qs.php not ok`);
      return { url: null, definitive: false };
    }
    const rawB64 = (await vqsRes.text()).trim();
    console.log(`[Slayer] rawB64 length=${rawB64.length} preview=${rawB64.substring(0,30)}`);
    if (!rawB64) {
      console.log(`[Slayer] FAILED: empty v-qs response`);
      return { url: null, definitive: false };
    }

    // 5. Decrypt RNCryptor v3 envelope
    const envelope = Buffer.from(rawB64, "base64");
    console.log(`[Slayer] envelope length=${envelope.length}`);
    if (envelope.length <= 66) {
      console.log(`[Slayer] FAILED: envelope too short`);
      return { url: null, definitive: false };
    }

    const encSalt = envelope.subarray(2, 10);
    const iv = envelope.subarray(18, 34);
    const ciphertext = envelope.subarray(34, envelope.length - 32);

    const encKey = crypto.pbkdf2Sync(SLAYER_RNC_PASSWORD, encSalt, 10000, 32, "sha1");
    const decipher = crypto.createDecipheriv("aes-256-cbc", encKey, iv);
    decipher.setAutoPadding(false);
    const decryptedPadded = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const decrypted = pkcs7Unpad(decryptedPadded);
    const streamList = JSON.parse(decrypted.toString("utf-8"));

    console.log(`[Slayer] Decrypted streamList count=${Array.isArray(streamList) ? streamList.length : "NOT ARRAY"}`);

    if (Array.isArray(streamList) && streamList.length > 0) {
      // Pick highest quality (last item or h.mp4)
      const highStream = streamList.find((s: any) => s.file && s.file.includes("/h.mp4")) || streamList[streamList.length - 1];
      if (highStream?.file) {
        console.log(`[Slayer] SUCCESS: stream URL=${highStream.file.substring(0,60)}...`);
        streamCache.set(cacheKey, { url: highStream.file, time: Date.now() });
        writeDbStreamCache(cacheKey, highStream.file);
        return { url: highStream.file, definitive: true };
      }
    }

    console.log(`[Slayer] FAILED: no valid file in streamList`);
  } catch (err: any) {
    console.error(`[Slayer] EXCEPTION slug=${slug} ep=${epNum}:`, err?.message);
  }

  return { url: null, definitive: false };
}

// Fallback: extract direct working video mirror from megamax if available
async function resolveMegamax(hashId: string): Promise<string | null> {
  const cached = streamCache.get(`mega_${hashId}`);
  if (cached && Date.now() - cached.time < CACHE_TTL) {
    return cached.url;
  }

  try {
    const pageRes = await fetch(`https://megamax.me/iframe/${hashId}`, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
      signal: AbortSignal.timeout(3000),
    });
    const t = await pageRes.text();
    const start = t.indexOf('type="application/json">{');
    if (start === -1) return null;
    const end = t.indexOf('</script>', start);
    const jsonStr = t.substring(start + 'type="application/json">'.length, end);
    const data = JSON.parse(jsonStr);
    const version = data.version;

    const res = await fetch(`https://megamax.me/iframe/${hashId}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "X-Inertia": "true",
        "X-Inertia-Version": version,
        "X-Inertia-Partial-Component": "files/mirror/video",
        "X-Inertia-Partial-Data": "streams",
        "X-Requested-With": "XMLHttpRequest",
        Referer: `https://megamax.me/iframe/${hashId}`,
      },
      signal: AbortSignal.timeout(3000),
    });
    const json = await res.json();
    const streams = json.props?.streams?.data;
    if (!streams || !streams.length) return null;

    const mirrors = streams[0].mirrors || [];
    const priority = ["lulustream", "streamhg", "vidmoly", "mp4upload"];
    for (const p of priority) {
      const match = mirrors.find((m: any) => m.driver === p);
      if (match && match.link) {
        let link = match.link;
        if (link.startsWith("//")) link = "https:" + link;
        streamCache.set(`mega_${hashId}`, { url: link, time: Date.now() });
        return link;
      }
    }
  } catch (e: any) {
    console.error("Megamax extract error:", e?.message);
  }
  return null;
}

export async function GET(req: NextRequest) {
  const searchParams = req.nextUrl.searchParams;
  const hash = searchParams.get("hash");
  const slug = searchParams.get("slug") || "";
  // The database title is passed by the watch page. It is the cleanest search
  // string when the slug is an old romanisation the provider never used.
  const titleHint = searchParams.get("t") || "";
  // The database also knows the format (TV/Movie/OVA) and the release year.
  // They let a cross-language title ("Tower of God" -> "Kami no Tou") resolve
  // without ever accepting a different season or a different era.
  const typeHint = searchParams.get("ty") || "";
  const yearHint = Number(searchParams.get("y") || "") || 0;
  const ep = Number.parseFloat(searchParams.get("ep") || "1") || 1;
  // `real` is the episode number shown to the user; `ep` may be a provider
  // index that skips gaps (Anime Slayer). TMDB/IMDb players need the real one.
  const realEp = Number.parseFloat(searchParams.get("real") || "") || ep;
  const rawMal = searchParams.get("mal");
  const srv = searchParams.get("srv");

  // Allow checking Slayer debug logs directly via ?debug=1
  const debug = searchParams.get("debug");
  if (debug === "1" && slug) {
    const logs: string[] = [];
    const origLog = console.log;
    const origErr = console.error;
    console.log = (...args) => { logs.push(args.join(" ")); origLog(...args); };
    console.error = (...args) => { logs.push("[ERR] " + args.join(" ")); origErr(...args); };
    try {
      const relayBase = await getSlayerBase();
      const { resolution: res, base: usedBase } = await resolveSlayerWithFallback(
        slug,
        ep,
        relayBase,
        titleHint,
        realEp,
        typeHint,
        yearHint
      );
      return NextResponse.json({
        success: !!res.url,
        result: res.url,
        definitive: res.definitive,
        base: usedBase,
        logs,
      });
    } finally {
      console.log = origLog;
      console.error = origErr;
    }
  }

  let streamUrl = "";
  let isDirectVideo = false;

  // If specific server index requested:
  if (srv === "2") {
    // MultiEmbed (Fast, high-uptime multi-source player with Japanese/Arabic/English)
    const tmdbEntry = tmdbEntryFor(slug);
    if (tmdbEntry?.player === "anikoto" && tmdbEntry.anikotoId) {
      streamUrl =
        (await anikotoStreamUrl(tmdbEntry.anikotoId, realEp, slug)) ||
        multiEmbedUrl({ ...tmdbEntry, player: "vidfast" }, realEp);
    } else if (tmdbEntry) {
      streamUrl = multiEmbedUrl(tmdbEntry, realEp);
    } else {
      let malId: number | undefined = rawMal ? Number(rawMal) : undefined;
      if (!malId && slug) malId = (animeMalMap as Record<string, number>)[slug];
      if (malId) {
        streamUrl = `https://www.2embed.cc/embed/anime/${malId}/${realEp}`;
      }
    }
  } else if (srv === "3") {
    // 2Embed / VidSrc alternative
    const tmdbEntry = tmdbEntryFor(slug);
    let malId: number | undefined = rawMal ? Number(rawMal) : undefined;
    if (!malId && slug) malId = (animeMalMap as Record<string, number>)[slug];
    if (tmdbEntry?.kind === "imdb") {
      // The 2embed anime endpoint is unreliable; IMDb ids only work on MultiEmbed.
      streamUrl = multiEmbedUrl(tmdbEntry, realEp);
    } else if (malId) {
      streamUrl = `https://www.2embed.cc/embed/anime/${malId}/${realEp}`;
    } else if (tmdbEntry) {
      streamUrl = multiEmbedUrl(tmdbEntry, realEp);
    }
  } else if (srv === "4") {
    // VidSrc.pm — reliable fallback with high uptime
    const tmdbEntry = tmdbEntryFor(slug);
    if (tmdbEntry?.kind === "imdb") {
      streamUrl = multiEmbedUrl(tmdbEntry, realEp);
    } else {
      const vidsrc = tmdbEntry ? vidSrcUrl(tmdbEntry, realEp) : null;
      if (vidsrc) {
        streamUrl = vidsrc;
      } else {
        let malId: number | undefined = rawMal ? Number(rawMal) : undefined;
        if (!malId && slug) malId = (animeMalMap as Record<string, number>)[slug];
        if (malId) {
          streamUrl = `https://vidsrc.pm/embed/anime/${malId}/${realEp}`;
        }
      }
    }
  }

  // Shows that are only carried by Anikoto skip the Anime Slayer search: the
  // provider has no entry for them, so every search is a guaranteed slow miss.
  const earlyTmdbEntry = tmdbEntryFor(slug);
  const anikotoOnly = earlyTmdbEntry?.player === "anikoto";

  // 1. Try real Arabic Anime Slayer stream first (Exact, 1080p, Hardsubbed Arabic, Real Episode)
  if (!streamUrl && slug && !anikotoOnly) {
    // A previously resolved URL always wins over a stale miss flag: one
    // transient failure must never hide a stream that is known to work.
    const cacheKey = `slayer_${slug}_${ep}_${realEp}`;
    const cachedStream = streamCache.get(cacheKey);
    if (cachedStream && Date.now() - cachedStream.time < CACHE_TTL) {
      streamUrl = cachedStream.url;
      isDirectVideo = true;
    } else {
      const missKey = `${slug}_${realEp}`;
      const missedAt = slayerMiss.get(missKey);
      const recentlyMissed = missedAt && Date.now() - missedAt < SLAYER_MISS_TTL;
      if (!recentlyMissed) {
        const relayBase = await getSlayerBase();
        const { resolution } = await resolveSlayerWithFallback(
          slug,
          ep,
          relayBase,
          titleHint,
          realEp,
          typeHint,
          yearHint
        );
        if (resolution.url) {
          streamUrl = resolution.url;
          isDirectVideo = true;
          slayerMiss.delete(missKey);
        } else if (resolution.definitive) {
          // Only remember a real negative (wrong season, episode not in the
          // provider's list). Network errors and 403/429 stay retryable.
          slayerMiss.set(missKey, Date.now());
        }
      }
    }
  }

  // 2. If Slayer fails or hash exists, try resolving direct working mirror (Lulustream / MegaMax)
  if (!streamUrl && hash) {
    const direct = await resolveMegamax(hash);
    if (direct) {
      streamUrl = direct;
    } else {
      streamUrl = `https://megamax.me/iframe/${hash}`;
    }
  }

  // 3. Fallback: MultiEmbed with the TMDB id rebuilt from Fribb/anime-lists
  //    (correct show and season). The 2embed anime endpoint is dead — it
  //    redirects to a bogus movie id — so it is only used without a TMDB id.
  if (!streamUrl) {
    const tmdbEntry = tmdbEntryFor(slug);

    let malId: number | undefined = rawMal ? Number(rawMal) : undefined;
    if (!malId && slug) {
      const mappedMal = (animeMalMap as Record<string, number>)[slug];
      if (mappedMal) malId = mappedMal;
    }

    if (tmdbEntry?.player === "anikoto" && tmdbEntry.anikotoId) {
      const anikoto = await anikotoStreamUrl(tmdbEntry.anikotoId, realEp, slug);
      streamUrl = anikoto || multiEmbedUrl({ ...tmdbEntry, player: "vidfast" }, realEp);
    } else if (tmdbEntry) {
      streamUrl = multiEmbedUrl(tmdbEntry, realEp);
    } else if (malId) {
      streamUrl = `https://www.2embed.cc/embed/anime/${malId}/${realEp}`;
    } else {
      const cleanTitle = slug.replace(/-(?:19|20)\d{2}.*$/, "").replace(/-/g, " ");
      streamUrl = `https://multiembed.mov/?video_id=${encodeURIComponent(cleanTitle)}&tmdb=1&s=1&e=${realEp}`;
    }
  }

  // If it's a direct MP4 video, render high-performance Plyr/HTML5 video player with Arabic UI & full audio control
  if (isDirectVideo) {
    const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <title>راست أنمي - مشغل الفيديو المباشر (FHD)</title>
  <link rel="stylesheet" href="https://cdn.plyr.io/3.7.8/plyr.css" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%;
      height: 100%;
      background: #000;
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .plyr--video {
      width: 100% !important;
      height: 100% !important;
      max-height: 100vh;
    }
    .plyr__video-wrapper {
      width: 100% !important;
      height: 100% !important;
    }
    video {
      width: 100% !important;
      height: 100% !important;
      object-fit: contain;
    }
    :root {
      --plyr-color-main: #a855f7;
      --plyr-video-control-color: #ffffff;
      --plyr-video-control-color-hover: #e9d5ff;
    }
  </style>
</head>
<body>
  <video id="player" playsinline controls preload="auto">
    <source src="${streamUrl}" type="video/mp4" size="1080" />
    متصفحك لا يدعم تشغيل هذا الفيديو.
  </video>

  <script src="https://cdn.plyr.io/3.7.8/plyr.polyfilled.js"></script>
  <script>
    document.addEventListener('DOMContentLoaded', () => {
      const player = new Plyr('#player', {
        controls: [
          'play-large',
          'play',
          'progress',
          'current-time',
          'duration',
          'mute',
          'volume',
          'settings',
          'pip',
          'airplay',
          'fullscreen'
        ],
        i18n: {
          restart: 'إعادة التشغيل',
          rewind: 'ترجيع {seektime} ثانية',
          play: 'تشغيل',
          pause: 'إيقاف مؤقت',
          fastForward: 'تقديم {seektime} ثانية',
          seek: 'تقديم/ترجيع',
          played: 'تم التشغيل',
          buffered: 'تم التحميل',
          currentTime: 'الوقت الحالي',
          duration: 'المدة الإجمالية',
          volume: 'مستوى الصوت',
          mute: 'كتم الصوت',
          unmute: 'إلغاء الكتم',
          enableCaptions: 'تفعيل الترجمة',
          disableCaptions: 'إيقاف الترجمة',
          enterFullscreen: 'ملء الشاشة',
          exitFullscreen: 'الخروج من ملء الشاشة',
          settings: 'الإعدادات',
          speed: 'السرعة',
          normal: 'عادي',
          quality: 'الجودة',
          loop: 'تكرار'
        },
        keyboard: { focused: true, global: true },
        tooltips: { controls: true, seek: true },
        autoplay: false,
      });

      // Ensure full volume by default
      player.volume = 1;
      player.muted = false;

      // Clean loading spinner while buffering/opening the stream
      const spinner = document.createElement('div');
      spinner.style.cssText = 'position:fixed;inset:0;z-index:9997;display:flex;align-items:center;justify-content:center;pointer-events:none;background:rgba(0,0,0,0.35);transition:opacity .25s;';
      spinner.innerHTML = '<div style="width:44px;height:44px;border-radius:999px;border:3px solid rgba(168,85,247,0.25);border-top-color:#a855f7;animation:rustSpin .75s linear infinite;"></div>';
      const spinStyle = document.createElement('style');
      spinStyle.textContent = '@keyframes rustSpin{to{transform:rotate(360deg)}}';
      document.head.appendChild(spinStyle);
      document.body.appendChild(spinner);
      const hideSpinner = () => { spinner.style.opacity = '0'; spinner.style.display = 'none'; };
      const showSpinner = () => { spinner.style.display = 'flex'; spinner.style.opacity = '1'; };
      player.on('canplay', hideSpinner);
      player.on('playing', hideSpinner);
      player.on('waiting', showSpinner);
      player.on('error', hideSpinner);

      // Visual toast notification helper for player actions/shortcuts
      let toastTimer = null;
      const actionToast = document.createElement('div');
      actionToast.style.cssText = 'position:fixed;top:20px;left:50%;transform:translateX(-50%) translateY(-8px);z-index:9999;padding:7px 14px;border-radius:999px;background:rgba(15,15,20,0.86);border:1px solid rgba(168,85,247,0.5);color:#f3e8ff;font-size:12px;font-weight:700;pointer-events:none;opacity:0;backdrop-filter:blur(6px);transition:opacity .2s,transform .2s;direction:rtl;';
      document.body.appendChild(actionToast);
      const showToast = (text) => {
        try {
          actionToast.textContent = text;
          actionToast.style.opacity = '1';
          actionToast.style.transform = 'translateX(-50%) translateY(0)';
          if (toastTimer) clearTimeout(toastTimer);
          toastTimer = setTimeout(() => {
            actionToast.style.opacity = '0';
            actionToast.style.transform = 'translateX(-50%) translateY(-8px)';
          }, 1200);
        } catch (e) {}
      };
      player.on('volumechange', () => {
        showToast(player.muted ? 'تم كتم الصوت 🔇' : 'الصوت: ' + Math.round((player.volume || 0) * 100) + '% 🔊');
      });
      player.on('enterfullscreen', () => showToast('ملء الشاشة ⛶'));

      // Safe auto-retry + manual Retry button on actual stream error
      let retriedOnce = false;
      const retryBox = document.createElement('div');
      retryBox.style.cssText = 'position:fixed;inset:0;z-index:9999;display:none;align-items:center;justify-content:center;flex-direction:column;gap:12px;background:rgba(10,10,16,0.82);backdrop-filter:blur(4px);direction:rtl;';
      retryBox.innerHTML = '<div style="color:#f4f4f5;font-size:14px;font-weight:700;">تعذّر تحميل الفيديو مؤقتاً</div>';
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.textContent = 'إعادة المحاولة ↻';
      retryBtn.style.cssText = 'padding:9px 18px;border-radius:10px;border:1px solid rgba(168,85,247,0.6);background:#a855f7;color:#fff;font-size:13px;font-weight:800;cursor:pointer;';
      retryBtn.addEventListener('click', () => {
        retryBox.style.display = 'none';
        try { window.location.reload(); } catch (e) {}
      });
      retryBox.appendChild(retryBtn);
      document.body.appendChild(retryBox);

      player.on('playing', () => { retryBox.style.display = 'none'; });
      player.on('error', () => {
        if (!retriedOnce) {
          retriedOnce = true;
          showToast('جاري إعادة الاتصال بالسيرفر...');
          setTimeout(() => {
            try {
              const v = document.getElementById('player');
              if (v && typeof v.load === 'function') {
                v.load();
                const p = v.play();
                if (p && typeof p.catch === 'function') p.catch(() => {});
              }
            } catch (e) {}
          }, 1200);
        } else {
          retryBox.style.display = 'flex';
        }
      });

      // RustAnime branded badge + quick speed toggle + keyboard shortcuts helper
      const badge = document.createElement('div');
      badge.textContent = 'RUSTANIME · FHD';
      badge.style.cssText = 'position:fixed;top:16px;left:18px;z-index:9998;padding:4px 10px;border-radius:8px;background:rgba(15,15,20,0.65);border:1px solid rgba(168,85,247,0.45);color:#e9d5ff;font-size:11px;font-weight:800;letter-spacing:0.6px;pointer-events:none;backdrop-filter:blur(4px);opacity:0.9;';
      document.body.appendChild(badge);

      // Quick Quality Selector (1080p / 720p / 480p) without regex, with safe fallback
      const videoEl = document.getElementById('player');
      const sourceEl = videoEl ? videoEl.querySelector('source') : null;
      const primarySrc = sourceEl ? sourceEl.getAttribute('src') || '' : '';
      if (primarySrc && primarySrc.includes('/h.mp4')) {
        const qualities = [
          { label: '1080p', url: primarySrc },
          { label: '720p', url: primarySrc.replace('/h.mp4', '/m.mp4') },
          { label: '480p', url: primarySrc.replace('/h.mp4', '/l.mp4') },
        ];
        let qIdx = 0;
        const qBtn = document.createElement('button');
        qBtn.type = 'button';
        qBtn.textContent = '1080p';
        qBtn.title = 'تغيير الجودة';
        qBtn.style.cssText = 'position:fixed;top:16px;left:200px;z-index:9998;padding:4px 10px;border-radius:8px;background:rgba(15,15,20,0.65);border:1px solid rgba(168,85,247,0.45);color:#e9d5ff;font-size:11px;font-weight:800;cursor:pointer;backdrop-filter:blur(4px);';
        qBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const prevIdx = qIdx;
          const prevTime = player.currentTime || 0;
          const wasPlaying = !player.paused;
          qIdx = (qIdx + 1) % qualities.length;
          const target = qualities[qIdx];
          qBtn.textContent = target.label;
          showToast('الجودة: ' + target.label);
          const onFail = () => {
            videoEl.removeEventListener('error', onFail);
            qIdx = prevIdx;
            qBtn.textContent = qualities[prevIdx].label;
            videoEl.src = qualities[prevIdx].url;
            videoEl.load();
            videoEl.currentTime = prevTime;
            if (wasPlaying) {
              const p = videoEl.play();
              if (p && p.catch) p.catch(() => {});
            }
            showToast('الجودة غير متوفرة، تم الرجوع إلى ' + qualities[prevIdx].label);
          };
          videoEl.addEventListener('error', onFail, { once: true });
          videoEl.src = target.url;
          videoEl.load();
          videoEl.addEventListener('loadedmetadata', () => {
            videoEl.removeEventListener('error', onFail);
            videoEl.currentTime = prevTime;
            if (wasPlaying) {
              const p = videoEl.play();
              if (p && p.catch) p.catch(() => {});
            }
          }, { once: true });
        });
        document.body.appendChild(qBtn);
      }

      // Quick Speed Toggle (1x -> 1.25x -> 1.5x -> 2x)
      const speeds = [1, 1.25, 1.5, 2];
      let speedIdx = 0;
      const speedBtn = document.createElement('button');
      speedBtn.type = 'button';
      speedBtn.textContent = '1x';
      speedBtn.title = 'تغيير سرعة التشغيل';
      speedBtn.style.cssText = 'position:fixed;top:16px;left:148px;z-index:9998;padding:4px 10px;border-radius:8px;background:rgba(15,15,20,0.65);border:1px solid rgba(255,255,255,0.2);color:#fff;font-size:11px;font-weight:800;cursor:pointer;backdrop-filter:blur(4px);transition:background .15s;';
      speedBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        speedIdx = (speedIdx + 1) % speeds.length;
        const s = speeds[speedIdx];
        player.speed = s;
        speedBtn.textContent = s + 'x';
        speedBtn.style.borderColor = s === 1 ? 'rgba(255,255,255,0.2)' : 'rgba(168,85,247,0.7)';
        showToast('السرعة: ' + s + 'x');
      });
      document.body.appendChild(speedBtn);

      // Double-tap / double-click ±10s like YouTube
      const showSeekToast = (label, side) => {
        const el = document.createElement('div');
        el.textContent = label;
        el.style.cssText = 'position:fixed;top:50%;' + (side === 'right' ? 'right:12%;' : 'left:12%;') + 'transform:translateY(-50%) scale(0.95);z-index:9999;padding:12px 18px;border-radius:999px;background:rgba(15,15,20,0.78);border:1px solid rgba(168,85,247,0.55);color:#fff;font-size:15px;font-weight:900;pointer-events:none;backdrop-filter:blur(6px);transition:opacity .35s,transform .35s;';
        document.body.appendChild(el);
        requestAnimationFrame(() => { el.style.transform = 'translateY(-50%) scale(1.06)'; });
        setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 360); }, 420);
      };
      document.addEventListener('dblclick', (ev) => {
        if (ev.target && (ev.target.tagName === 'BUTTON' || ev.target.closest('.plyr__controls'))) return;
        const dur = Number.isFinite(player.duration) ? player.duration : 99999;
        if (ev.clientX >= window.innerWidth / 2) {
          player.currentTime = Math.min(dur, (player.currentTime || 0) + 10);
          showSeekToast('+10s ⏭', 'right');
        } else {
          player.currentTime = Math.max(0, (player.currentTime || 0) - 10);
          showSeekToast('⏮ -10s', 'left');
        }
      });

      const helpBtn = document.createElement('button');
      helpBtn.type = 'button';
      helpBtn.textContent = '?';
      helpBtn.title = 'اختصارات الكيبورد';
      helpBtn.style.cssText = 'position:fixed;top:16px;right:18px;z-index:9998;width:28px;height:28px;border-radius:999px;background:rgba(15,15,20,0.65);border:1px solid rgba(255,255,255,0.2);color:#fff;font-size:13px;font-weight:800;cursor:pointer;backdrop-filter:blur(4px);';
      const helpBox = document.createElement('div');
      helpBox.style.cssText = 'position:fixed;top:50px;right:18px;z-index:9999;padding:12px 14px;border-radius:12px;background:rgba(15,15,20,0.92);border:1px solid rgba(168,85,247,0.45);color:#e4e4e7;font-size:12px;line-height:1.9;display:none;backdrop-filter:blur(8px);direction:rtl;text-align:right;';
      helpBox.innerHTML = '<div><b>Space</b> : تشغيل / إيقاف</div><div><b>S</b> : تخطي المقدمة / النهاية</div><div><b>F</b> : ملء الشاشة</div><div><b>M</b> : كتم / تشغيل الصوت</div><div><b>← / →</b> : تقديم / ترجيع</div>';
      helpBtn.addEventListener('click', () => {
        helpBox.style.display = helpBox.style.display === 'none' ? 'block' : 'none';
      });
      document.body.appendChild(helpBtn);
      document.body.appendChild(helpBox);

      // Prefetch next episode stream in background so it opens instantly
      let prefetchedNext = false;
      player.on('timeupdate', () => {
        if (!prefetchedNext && qSlug && Number.isFinite(Number(qEp))) {
          const t = player.currentTime || 0;
          if (t >= 30) {
            prefetchedNext = true;
            const nextEp = Number(qEp) + 1;
            fetch('/api/player?slug=' + encodeURIComponent(qSlug) + '&episode=' + encodeURIComponent(String(nextEp)), { priority: 'low' }).catch(() => {});
            fetch('/api/skip-times?slug=' + encodeURIComponent(qSlug) + '&episode=' + encodeURIComponent(String(nextEp)), { priority: 'low' }).catch(() => {});
          }
        }
      });

      // Resume playback from last saved second for this episode
      const resumeParams = new URLSearchParams(window.location.search);
      const resumeSlug = resumeParams.get('slug') || '';
      const resumeEp = resumeParams.get('episode') || '1';
      const resumeKey = resumeSlug ? 'rust_resume_' + resumeSlug + '_' + resumeEp : '';
      let lastSavedAt = 0;

      player.on('loadedmetadata', () => {
        if (!resumeKey) return;
        try {
          const saved = Number(localStorage.getItem(resumeKey) || 0);
          const dur = Number.isFinite(player.duration) ? player.duration : 0;
          if (saved >= 15 && (!dur || saved < dur - 30)) {
            player.currentTime = saved;
            const mm = String(Math.floor(saved / 60)).padStart(2, '0');
            const ss = String(Math.floor(saved % 60)).padStart(2, '0');
            const toast = document.createElement('div');
            toast.textContent = 'تم الاستئناف من ' + mm + ':' + ss;
            toast.style.cssText = 'position:fixed;bottom:76px;left:24px;z-index:9999;padding:8px 14px;border-radius:10px;background:rgba(15,15,20,0.88);border:1px solid rgba(168,85,247,0.5);color:#e9d5ff;font-size:12px;font-weight:700;backdrop-filter:blur(6px);transition:opacity .3s;';
            document.body.appendChild(toast);
            setTimeout(() => { toast.style.opacity = '0'; setTimeout(() => toast.remove(), 350); }, 3000);
          }
        } catch (e) {}
      });

      player.on('timeupdate', () => {
        if (!resumeKey) return;
        const now = Date.now();
        if (now - lastSavedAt < 5000) return;
        lastSavedAt = now;
        try {
          const t = Math.floor(player.currentTime || 0);
          if (t >= 10) localStorage.setItem(resumeKey, String(t));
        } catch (e) {}
      });

      // Notify parent WatchPlayer when the episode finishes (for Auto-Next)
      player.on('ended', () => {
        if (resumeKey) {
          try { localStorage.removeItem(resumeKey); } catch (e) {}
        }
        try { window.parent.postMessage({ type: 'rust_episode_ended' }, '*'); } catch (e) {}
      });

      // Exact Skip Intro/Outro powered by AniSkip (fallback: +85s)
      const skipBtn = document.createElement('button');
      skipBtn.type = 'button';
      skipBtn.textContent = 'تخطي المقدمة ⏭';
      skipBtn.style.cssText = 'position:fixed;bottom:76px;right:24px;z-index:9999;padding:10px 18px;border-radius:10px;border:1px solid rgba(255,255,255,0.25);background:rgba(15,15,20,0.88);color:#fff;font-size:13px;font-weight:700;cursor:pointer;backdrop-filter:blur(6px);transition:opacity .2s,transform .15s;display:none;';
      skipBtn.onmouseenter = () => { skipBtn.style.background = '#10b981'; skipBtn.style.color = '#000'; };
      skipBtn.onmouseleave = () => { skipBtn.style.background = 'rgba(15,15,20,0.88)'; skipBtn.style.color = '#fff'; };
      document.body.appendChild(skipBtn);

      let skipData = { op: null, ed: null };
      let activeTarget = null;
      let activeKind = null;
      let opSkipped = false;
      let edSkipped = false;

      const drawMarkers = () => {
        const bar = document.querySelector('.plyr__progress');
        const dur = Number.isFinite(player.duration) && player.duration > 0 ? player.duration : 0;
        if (!bar || !dur) return;
        bar.querySelectorAll('.rust-skip-marker').forEach((el) => el.remove());
        const addMark = (start, end, color) => {
          const left = Math.max(0, Math.min(100, (start / dur) * 100));
          const width = Math.max(0.5, Math.min(100 - left, ((end - start) / dur) * 100));
          const m = document.createElement('div');
          m.className = 'rust-skip-marker';
          m.style.cssText = 'position:absolute;top:50%;transform:translateY(-50%);height:6px;border-radius:3px;pointer-events:none;z-index:2;opacity:0.85;background:' + color + ';left:' + left + '%;width:' + width + '%;';
          bar.appendChild(m);
        };
        if (skipData.op) addMark(skipData.op.start, skipData.op.end, '#a855f7');
        else addMark(0, 85, '#a855f7');
        if (skipData.ed) addMark(skipData.ed.start, skipData.ed.end, '#a855f7');
        else if (dur > 180) addMark(Math.max(0, dur - 90), dur, '#a855f7');
      };

      player.on('loadedmetadata', drawMarkers);
      player.on('durationchange', drawMarkers);

      const params = new URLSearchParams(window.location.search);
      const qSlug = params.get('slug') || '';
      const qEp = params.get('episode') || '1';
      if (qSlug) {
        fetch('/api/skip-times?slug=' + encodeURIComponent(qSlug) + '&episode=' + encodeURIComponent(qEp))
          .then((r) => r.json())
          .then((d) => { if (d) { skipData = d; drawMarkers(); } })
          .catch(() => {});
      }

      const doSkipIntro = () => {
        const dur = Number.isFinite(player.duration) ? player.duration : 99999;
        if (activeKind === 'op') opSkipped = true;
        if (activeKind === 'ed') edSkipped = true;
        if (activeTarget !== null) {
          player.currentTime = Math.min(dur, activeTarget);
        } else {
          player.currentTime = Math.min(dur, 85);
          opSkipped = true;
        }
        skipBtn.style.display = 'none';
      };
      skipBtn.addEventListener('click', doSkipIntro);

      player.on('timeupdate', () => {
        const t = player.currentTime || 0;
        if (skipData.op && !opSkipped && t >= skipData.op.start && t < skipData.op.end) {
          activeTarget = skipData.op.end;
          activeKind = 'op';
          skipBtn.textContent = 'تخطي المقدمة ⏭';
          skipBtn.style.display = 'block';
        } else if (skipData.ed && !edSkipped && t >= skipData.ed.start && t < skipData.ed.end) {
          activeTarget = skipData.ed.end;
          activeKind = 'ed';
          skipBtn.textContent = 'تخطي النهاية ⏭';
          skipBtn.style.display = 'block';
        } else if (!skipData.ed && !edSkipped && Number.isFinite(player.duration) && player.duration > 180 && t >= player.duration - 90 && t < player.duration) {
          activeTarget = player.duration;
          activeKind = 'ed';
          skipBtn.textContent = 'تخطي النهاية ⏭';
          skipBtn.style.display = 'block';
        } else if (!skipData.op && !opSkipped && t >= 0 && t < 85) {
          activeTarget = null;
          activeKind = 'op';
          skipBtn.textContent = 'تخطي المقدمة ⏭';
          skipBtn.style.display = 'block';
        } else {
          skipBtn.style.display = 'none';
        }
      });
      document.addEventListener('keydown', (ev) => {
        if ((ev.key === 's' || ev.key === 'S') && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
          if (skipBtn.style.display !== 'none') doSkipIntro();
        }
      });
    });
  </script>
</body>
</html>`;

    return new NextResponse(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Frame-Options": "ALLOWALL",
        "Cache-Control": "no-store",
      },
    });
  }

  // Otherwise, render clean iframe with fallback handling
  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>راست أنمي - مشغل الفيديو المباشر</title>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background: #000;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    #player-frame {
      width: 100%;
      height: 100%;
      border: 0;
      outline: none;
    }
    .fallback-box {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: 24px;
      color: #a1a1aa;
    }
    .fallback-title {
      font-size: 16px;
      font-weight: 700;
      color: #ffffff;
      margin-bottom: 8px;
    }
    .fallback-desc {
      font-size: 13px;
      line-height: 1.6;
      max-width: 420px;
      margin-bottom: 16px;
    }
    .fallback-btn {
      background: #e11d48;
      color: #fff;
      border: 0;
      padding: 8px 18px;
      border-radius: 8px;
      font-weight: 700;
      font-size: 13px;
      cursor: pointer;
      text-decoration: none;
      transition: background 0.2s;
    }
    .fallback-btn:hover {
      background: #be123c;
    }
  </style>
</head>
<body>
  ${
    streamUrl
      ? `<iframe
          id="player-frame"
          src="${streamUrl}"
          allowfullscreen
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        ></iframe>`
      : `<div class="fallback-box">
          <div style="font-size: 36px; margin-bottom: 12px;">⏳</div>
          <div class="fallback-title">هذه الحلقة قيد التجهيز والبث</div>
          <div class="fallback-desc">لم تتوفر مصادر البث المباشر لهذه الحلقة بعد في خوادم المشاهدة. يرجى تجربة السيرفرات البديلة بالأسفل أو العودة لاحقاً.</div>
          <button class="fallback-btn" onclick="window.location.reload()">إعادة المحاولة ⟳</button>
        </div>`
  }
</body>
</html>`;

  return new NextResponse(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Frame-Options": "ALLOWALL",
      "Cache-Control": "public, no-store, no-cache, must-revalidate",
    },
  });
}
