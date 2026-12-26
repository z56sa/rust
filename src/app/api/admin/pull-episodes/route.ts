import { NextRequest, NextResponse } from "next/server";
import { db, client } from "@/db";
import { animes, episodes } from "@/db/schema";
import { eq } from "drizzle-orm";
import { parseEpisodeNumber } from "@/lib/episodeNumber";
import { isBlockedSlug } from "@/lib/contentBlocklist";
import { authorizeAdmin } from "@/lib/session";
import animeSlayerMap from "@/data/animeSlayerMap.json";
import slayerRelay from "@/data/slayerRelay.json";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SLAYER_DIRECT_BASE = "https://anslayer.com/anime/public/";
const SLAYER_HEADERS = {
  "Client-Id": "android-app2",
  "Client-Secret": "7befba6263cc14c90d2f1d6da2c5cf9b251bfbbd",
  Accept: "application/json",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
};
const SLAYER_MAP = animeSlayerMap as Record<string, string>;
const STOP_WORDS = new Set([
  "the", "a", "an", "of", "no", "to", "in", "on", "wa", "ga", "wo", "ni",
  "de", "mo", "vs", "and", "or", "movie", "special", "ova", "ona", "season",
  "part", "arc", "tv", "hen", "series", "2nd", "3rd", "4th", "final",
]);

function normalizeBase(raw: unknown): string {
  const value = String(raw || "").trim();
  if (!value) return "";
  const match = value.match(/https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[^\s]*)?/i);
  if (!match) return "";
  return match[0].replace(/\/+$/, "") + "/";
}

function normalizePhrase(value: unknown): string {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokensOf(value: unknown): string[] {
  return normalizePhrase(value)
    .split(" ")
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
}

function baseSlugOf(slug: string): string {
  return slug.replace(/-\d{3,6}$/, "");
}

function qualifiersOf(value: unknown): Set<string> {
  const tokens = normalizePhrase(value).split(" ").filter(Boolean);
  const out = new Set<string>();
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

function titleMatches(
  anime: { slug: string; title: string },
  providerName: string
): boolean {
  const slug = baseSlugOf(anime.slug);
  const slugPhrase = normalizePhrase(slug.replace(/-/g, " "));
  const namePhrase = normalizePhrase(providerName);
  if (!slugPhrase || !namePhrase) return false;

  // A year in the title/slug identifies a specific movie or special. Never
  // match another year's entry (a 2018 special must not map to the 2016 one).
  const yearsOf = (value: string) =>
    new Set(String(value || "").match(/\b(?:19|20)\d{2}\b/g) || []);
  const wantedYears = yearsOf(`${anime.title} ${slug}`);
  const providerYears = yearsOf(providerName);
  if (
    wantedYears.size > 0 &&
    providerYears.size > 0 &&
    ![...wantedYears].some((year) => providerYears.has(year))
  ) {
    return false;
  }

  // Season/cour/part/final/movie/special qualifiers must match on both sides.
  const nameQualifiers = qualifiersOf(providerName);
  for (const qualifier of qualifiersOf(slug)) {
    if (!nameQualifiers.has(qualifier)) return false;
  }

  if (namePhrase === slugPhrase) return true;
  if (
    namePhrase.startsWith(slugPhrase + " ") ||
    slugPhrase.startsWith(namePhrase + " ")
  ) {
    return true;
  }

  const slugTokens = tokensOf(slug);
  const nameTokens = new Set(tokensOf(providerName));
  if (slugTokens.length === 0 || nameTokens.size === 0) return false;
  let overlap = 0;
  for (const token of slugTokens) {
    if (
      nameTokens.has(token) ||
      [...nameTokens].some(
        (other) =>
          token.length >= 5 &&
          other.length >= 5 &&
          token.slice(0, 5) === other.slice(0, 5)
      )
    ) {
      overlap += 1;
    }
  }
  return overlap >= 2 && overlap / slugTokens.length >= 0.5;
}

async function readSetting(key: string): Promise<string> {
  try {
    const rows = await client`SELECT value FROM app_settings WHERE key = ${key}`;
    return rows?.[0]?.value ? String(rows[0].value) : "";
  } catch {
    return "";
  }
}

async function getSlayerBases(): Promise<string[]> {
  const bases: string[] = [];
  const add = (value: unknown) => {
    const base = normalizeBase(value);
    if (base && !bases.includes(base)) bases.push(base);
  };
  add(process.env.SLAYER_PROXY_URL || process.env.RELAY_URL);
  add(await readSetting("slayer_relay_url"));
  add((slayerRelay as { url?: string }).url);
  add(SLAYER_DIRECT_BASE);
  return bases;
}

async function readRuntimeMap(): Promise<Record<string, string>> {
  const raw = await readSetting("slayer_anime_map");
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {
    // ignore malformed runtime map
  }
  return {};
}

async function fetchSlayerJson(
  url: string,
  timeoutMs = 15000
): Promise<{ ok: boolean; status: number; json: any }> {
  try {
    const res = await fetch(url, {
      headers: SLAYER_HEADERS,
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (!res.ok) return { ok: false, status: res.status, json: null };
    const json = await res.json().catch(() => null);
    return { ok: Boolean(json), status: res.status, json };
  } catch {
    return { ok: false, status: 0, json: null };
  }
}

type SlayerDetails = {
  id: string;
  name: string;
  indexes: number[];
  updatedAt: string;
  base: string;
};

async function fetchDetails(
  id: string,
  bases: string[]
): Promise<SlayerDetails | null> {
  for (const base of bases) {
    const { ok, json } = await fetchSlayerJson(
      `${base}anime/get-anime-details?anime_id=${encodeURIComponent(id)}&fetch_episodes=Yes&more_info=No`
    );
    if (!ok || !json?.response) continue;
    const list = json.response?.episodes?.data || json.response?.episodes || [];
    const indexes = [
      ...new Set(
        (Array.isArray(list) ? list : [])
          .map((episode: any) => Number(episode?.episode_number))
          .filter((value) => Number.isFinite(value) && value > 0)
      ),
    ].sort((a, b) => a - b) as number[];
    return {
      id,
      name: String(json.response?.anime_name || ""),
      indexes,
      updatedAt: String(json.response?.anime_updated_at || ""),
      base,
    };
  }
  return null;
}

async function searchSlayer(
  anime: { slug: string; title: string },
  bases: string[]
): Promise<SlayerDetails | null> {
  const words = baseSlugOf(anime.slug)
    .split("-")
    .filter((word) => word.length > 1 && !/^\d+$/.test(word));
  const candidates = [
    anime.title,
    words.join(" "),
    words.slice(0, 3).join(" "),
    words.slice(0, 2).join(" "),
  ].filter(
    (value, index, all) =>
      value &&
      value.length >= 2 &&
      all.findIndex((other) => other.toLowerCase() === value.toLowerCase()) === index
  );

  for (const base of bases) {
    for (const candidate of candidates) {
      const payload = JSON.stringify({
        list_type: "anime_list",
        anime_name: candidate,
        limit: 10,
      });
      const { ok, json } = await fetchSlayerJson(
        `${base}animes/get-published-animes?json=${encodeURIComponent(payload)}`
      );
      if (!ok) continue;
      const hits = json?.response?.data || [];
      if (!Array.isArray(hits) || hits.length === 0) continue;

      const ranked = hits
        .map((hit: any) => ({
          id: String(hit?.anime_id || ""),
          name: String(hit?.anime_name || ""),
        }))
        .filter((hit: { id: string; name: string }) => {
          if (!/^\d+$/.test(hit.id) || !hit.name) return false;
          return titleMatches(anime, hit.name);
        })
        .sort(
          (a: { name: string }, b: { name: string }) =>
            normalizePhrase(b.name).length - normalizePhrase(a.name).length
        );
      if (ranked.length === 0) continue;

      const details = await fetchDetails(ranked[0].id, [base, ...bases.filter((b) => b !== base)]);
      if (details && details.indexes.length > 0 && titleMatches(anime, details.name)) {
        return details;
      }
    }
  }
  return null;
}

// POST /api/admin/pull-episodes
// Body: { animeId: string, fillGaps?: boolean }
// Pulls the full episode list for one anime directly from Anime Slayer (via
// the configured relay) and inserts every missing episode into the database.
// Gaps below the stored maximum are backfilled with historical timestamps so
// they do not flood the "latest episodes" feed.
export async function POST(req: NextRequest) {
  const auth = await authorizeAdmin(req);
  if (auth.response) return auth.response;

  let body: { animeId?: unknown; fillGaps?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "طلب غير صالح" },
      { status: 400 }
    );
  }

  const animeId = String(body?.animeId || "").trim();
  if (!animeId) {
    return NextResponse.json(
      { success: false, error: "اختر الأنمي أولاً" },
      { status: 400 }
    );
  }

  try {
    const animeRows = await db
      .select({
        id: animes.id,
        slug: animes.slug,
        title: animes.title,
        poster: animes.poster,
      })
      .from(animes)
      .where(eq(animes.id, animeId))
      .limit(1);

    if (animeRows.length === 0) {
      return NextResponse.json(
        { success: false, error: "الأنمي غير موجود في قاعدة البيانات" },
        { status: 404 }
      );
    }

    const anime = animeRows[0];
    if (isBlockedSlug(anime.slug)) {
      return NextResponse.json(
        { success: false, error: "هذا الأنمي محجوب ولا يمكن سحب حلقاته" },
        { status: 403 }
      );
    }

    const bases = await getSlayerBases();
    const runtimeMap = await readRuntimeMap();
    const bareSlug = baseSlugOf(anime.slug);
    const mappedId =
      runtimeMap[anime.slug] ||
      runtimeMap[bareSlug] ||
      SLAYER_MAP[anime.slug] ||
      SLAYER_MAP[bareSlug] ||
      "";

    let details: SlayerDetails | null = null;
    if (mappedId) {
      details = await fetchDetails(String(mappedId), bases);
    }
    if (!details || details.indexes.length === 0) {
      details = await searchSlayer(anime, bases);
    }

    if (!details) {
      return NextResponse.json(
        {
          success: false,
          error: "لم يتم العثور على حلقة مطابقة لهذا الأنمي في Anime Slayer",
        },
        { status: 404 }
      );
    }

    if (details.indexes.length === 0) {
      return NextResponse.json(
        {
          success: false,
          error: "Anime Slayer لا يحتوي على حلقات لهذا الأنمي حالياً",
        },
        { status: 404 }
      );
    }

    const storedRows = await db
      .select({ number: episodes.number, title: episodes.title })
      .from(episodes)
      .where(eq(episodes.animeId, anime.id));

    const present = new Set(
      storedRows
        .map((row) => Number(row.number))
        .filter((value) => Number.isFinite(value) && value > 0)
    );
    const maxStored = present.size ? Math.max(...present) : 0;
    const newestRow = [...storedRows].sort(
      (a, b) => Number(b.number) - Number(a.number)
    )[0];
    const maxReal = newestRow
      ? parseEpisodeNumber(newestRow.title, Number(newestRow.number))
      : 0;
    const offset = newestRow ? maxReal - maxStored : 0;
    const fillGaps = body?.fillGaps !== false;

    const missing = details.indexes.filter(
      (index) =>
        !present.has(index) && (fillGaps || index > maxStored)
    );
    const gapsFilled = missing.filter((index) => index <= maxStored).length;
    const newEpisodes = missing.filter((index) => index > maxStored).length;

    if (missing.length === 0) {
      return NextResponse.json({
        success: true,
        anime: anime.slug,
        title: anime.title,
        providerName: details.name,
        slayerId: details.id,
        inserted: 0,
        total: details.indexes.length,
        stored: present.size,
        maxStored,
        slayerMax: details.indexes[details.indexes.length - 1],
        gapsFilled: 0,
        newEpisodes: 0,
        message: "كل حلقات Anime Slayer محفوظة مسبقاً في قاعدة البيانات.",
      });
    }

    const today = new Date().toISOString().split("T")[0];
    const nowIso = new Date().toISOString();
    let inserted = 0;

    for (let start = 0; start < missing.length; start += 500) {
      const chunk = missing.slice(start, start + 500);
      const values = chunk.map((index) => ({
        id: `${anime.id}_slayer_${index}`,
        animeId: anime.id,
        number: index,
        title: `الحلقة ${index + offset}`,
        thumbnail: anime.poster,
        releaseDate: today,
        duration: "24 دقيقة",
        // Backfilled gaps are old episodes and must not appear as "latest".
        createdAt: index > maxStored ? nowIso : "2020-01-01T00:00:00.000Z",
      }));

      const result = await db
        .insert(episodes)
        .values(values)
        .onConflictDoNothing({ target: episodes.id })
        .returning({ id: episodes.id });

      inserted += result.length;
    }

    const slayerMax = details.indexes[details.indexes.length - 1];
    return NextResponse.json({
      success: true,
      anime: anime.slug,
      title: anime.title,
      providerName: details.name,
      slayerId: details.id,
      inserted,
      total: details.indexes.length,
      stored: present.size + inserted,
      maxStored,
      slayerMax,
      gapsFilled,
      newEpisodes,
      message: `تم سحب حلقات ${anime.title} من Anime Slayer: أُضيفت ${inserted} حلقة (${newEpisodes} جديدة${gapsFilled ? ` و${gapsFilled} فجوة` : ""}).`,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      { success: false, error: `تعذر سحب الحلقات: ${message}` },
      { status: 500 }
    );
  }
}
