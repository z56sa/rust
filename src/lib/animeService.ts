import { db, client } from "@/db";
import { animes, episodes, episodeServers, downloadLinks } from "@/db/schema";
import { eq, desc, sql, and, or, ne, notInArray } from "drizzle-orm";
import {
  applyRealEpisodeNumbers,
  parseEpisodeNumber,
} from "@/lib/episodeNumber";
import { BLOCKED_SLUGS, filterBlocked, isBlockedSlug } from "@/lib/contentBlocklist";
import episodeCountsData from "@/data/animeEpisodeCounts.json";
import posterMapData from "@/data/animePosterMap.json";
import posterOverridesData from "@/data/animePosterOverrides.json";
import extraPostersData from "@/data/animeExtraPosters.json";
import fallbackHeroSlides from "@/data/witHeroSlides.json";
import animeRomajiMap from "@/data/animeRomajiMap.json";

const ROMAJI_MAP = animeRomajiMap as Record<string, string>;

const POSTER_MAP = posterMapData as Record<string, string>;
const POSTER_OVERRIDES = posterOverridesData as Record<string, string>;
const EXTRA_POSTERS = extraPostersData as Record<string, string>;

// Catalogue pages only list titles that actually have at least one playable
// stored episode. Titles without episodes stay in the DB for imports/admin but
// are hidden from public listings, search and recommendations.
const HAS_EPISODES = sql`exists (select 1 from episodes e where e.anime_id = animes.id)`;

const EPISODE_COUNTS = episodeCountsData as Record<
  string,
  { count: number; kind?: "tv" | "movie"; status?: string | null }
>;

// Anime whose episode rows were never imported (or only one was) still need a
// complete episode list. The offline database knows how many episodes each
// series has, so fill the gaps with numbered placeholders. Playback goes
// through the TMDB mapping, which numbers episodes the same way.
function synthesizeMissingEpisodes(animeItem: {
  id: string;
  slug: string;
  type: string | null;
  poster: string | null;
  createdAt: string | null;
}, existing: { number: number }[]) {
  const isMovie = animeItem.type === "Movie";
  const meta = EPISODE_COUNTS[animeItem.slug];
  const count = isMovie ? 1 : Math.min(Number(meta?.count) || 0, 2000);
  if (!count) return [];

  const present = new Set(
    existing.map((episode) => episode.number).filter((number) => number > 0)
  );

  // Airing or announced series with nothing stored yet: the metadata count is
  // the planned length, not aired episodes, so do not invent them.
  if (!isMovie && present.size === 0 && meta?.status && meta.status !== "FINISHED") {
    return [];
  }

  // If the stored list is already longer than the metadata, trust the stored
  // list (the metadata is stale).
  const highest = present.size ? Math.max(...present) : 0;
  if (!isMovie && highest > count) return [];

  // For a show that is still airing, `count` is the planned length (a 12-episode
  // cour that has only aired 10, for example). Filling up to `count` would
  // invent episodes that do not exist yet and that no provider can stream.
  // Only fill holes up to the last stored episode; finished shows still get
  // their full metadata list.
  const status = String(meta?.status || "").toUpperCase();
  const finished = isMovie || !status || status === "FINISHED";
  const limit = finished ? count : Math.min(count, highest);

  // Start at the lowest stored number so an absolutely-numbered cour is not
  // padded with season-one episodes.
  const lowest = present.size ? Math.max(1, Math.min(...present)) : 1;

  const missing: {
    id: string;
    animeId: string;
    number: number;
    dbNumber: number;
    title: string;
    thumbnail: string | null;
    duration: string;
    createdAt: string;
    synthetic: true;
  }[] = [];

  for (let number = lowest; number <= limit; number += 1) {
    if (present.has(number)) continue;
    missing.push({
      id: `${animeItem.id}_meta_${number}`,
      animeId: animeItem.id,
      number,
      dbNumber: number,
      title: isMovie ? "الفيلم" : `الحلقة ${number}`,
      thumbnail: animeItem.poster,
      duration: isMovie ? "فيلم" : "24 دقيقة",
      createdAt: animeItem.createdAt || new Date(0).toISOString(),
      synthetic: true,
    });
  }

  return missing;
}

// Helper to ensure valid image URL without broken links
export function sanitizeImageUrl(url: string | null | undefined, fallback = "/logo.png"): string {
  if (!url || !url.trim() || url.includes("undefined") || url.includes("null")) return fallback;
  return url;
}

// Some stored "posters" are a frame or a character still rather than the real
// cover. AniList/MAL carries the official artwork for the same title, so prefer
// it whenever we know it and keep the stored image only as a last resort.
// Titles without an entry in AniList/MAL (mostly TV commercials, music videos
// and shorts) are mapped to genuine key art in animeExtraPosters.json.
export function posterFor(slug: string | null | undefined, url: string | null | undefined): string {
  const key = String(slug || "");
  const bare = key.replace(/-\d{4,6}$/, "");
  const override = POSTER_OVERRIDES[key] || POSTER_OVERRIDES[bare];
  if (override) return override;
  const extra = EXTRA_POSTERS[key] || EXTRA_POSTERS[bare];
  if (extra) return extra;
  const known = POSTER_MAP[key] || POSTER_MAP[bare];
  return sanitizeImageUrl(known || url);
}

// Fetch all anime series with Pagination (excluding Movies, 18 items per page)
export async function getAllAnimesPaginated(page = 1, pageSize = 18) {
  try {
    const offset = (page - 1) * pageSize;
    const [list, totalRes] = await Promise.all([
      db
        .select()
        .from(animes)
        .where(and(ne(animes.type, "Movie"), notInArray(animes.slug, BLOCKED_SLUGS), HAS_EPISODES))
        .orderBy(desc(animes.createdAt))
        .limit(pageSize)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)` })
        .from(animes)
        .where(and(ne(animes.type, "Movie"), notInArray(animes.slug, BLOCKED_SLUGS), HAS_EPISODES)),
    ]);

    const totalCount = Number(totalRes[0]?.count || 0);
    const totalPages = Math.ceil(totalCount / pageSize);

    return {
      items: list.map((a) => ({
        ...a,
        poster: posterFor(a.slug, a.poster),
        banner: sanitizeImageUrl(a.banner),
        genres: JSON.parse(a.genres || "[]") as string[],
      })),
      totalCount,
      totalPages,
      currentPage: page,
    };
  } catch (error) {
    console.error("Failed to fetch paginated animes:", error);
    return { items: [], totalCount: 0, totalPages: 1, currentPage: 1 };
  }
}

// Fetch all animes
export async function getAllAnimes(limitCount?: number) {
  try {
    let query = db
      .select()
      .from(animes)
      .where(and(notInArray(animes.slug, BLOCKED_SLUGS), HAS_EPISODES))
      .orderBy(desc(animes.createdAt));
    const list = limitCount ? await query.limit(limitCount) : await query;
    return list.map((a) => ({
      ...a,
      poster: posterFor(a.slug, a.poster),
      banner: sanitizeImageUrl(a.banner),
      genres: JSON.parse(a.genres || "[]") as string[],
    }));
  } catch (error) {
    console.error("Failed to fetch animes:", error);
    return [];
  }
}

// Fetch ongoing animes with Pagination (18 items per page)
export async function getOngoingAnimesPaginated(page = 1, pageSize = 18) {
  try {
    const offset = (page - 1) * pageSize;
    const [list, totalRes] = await Promise.all([
      db
        .select()
        .from(animes)
        .where(and(eq(animes.status, "مستمر"), notInArray(animes.slug, BLOCKED_SLUGS), HAS_EPISODES))
        .orderBy(desc(animes.releaseYear), desc(animes.views), desc(animes.createdAt))
        .limit(pageSize)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)` })
        .from(animes)
        .where(and(eq(animes.status, "مستمر"), notInArray(animes.slug, BLOCKED_SLUGS), HAS_EPISODES)),
    ]);

    const totalCount = Number(totalRes[0]?.count || 0);
    const totalPages = Math.ceil(totalCount / pageSize);

    return {
      items: list.map((a) => ({
        ...a,
        poster: posterFor(a.slug, a.poster),
        banner: sanitizeImageUrl(a.banner),
        genres: JSON.parse(a.genres || "[]") as string[],
      })),
      totalCount,
      totalPages,
      currentPage: page,
    };
  } catch (error) {
    console.error("Failed to fetch paginated ongoing animes:", error);
    return { items: [], totalCount: 0, totalPages: 1, currentPage: 1 };
  }
}

// Fetch ongoing animes
export async function getOngoingAnimes(limitCount?: number) {
  try {
    let query = db
      .select()
      .from(animes)
      .where(and(eq(animes.status, "مستمر"), notInArray(animes.slug, BLOCKED_SLUGS), HAS_EPISODES))
      .orderBy(desc(animes.releaseYear), desc(animes.views), desc(animes.createdAt));
      
    const list = limitCount ? await query.limit(limitCount) : await query;
    return list.map((a) => ({
      ...a,
      poster: posterFor(a.slug, a.poster),
      banner: sanitizeImageUrl(a.banner),
      genres: JSON.parse(a.genres || "[]") as string[],
    }));
  } catch (error) {
    console.error("Failed to fetch ongoing animes:", error);
    return [];
  }
}

// Hero slider data. The relay publishes the current top airing shows to
// `app_settings.hero_slides` every 30 minutes, so a finished series can never
// stay in the strip. When that row is missing the corrected static list is used.
export type HeroSlideData = {
  index: number;
  title: string;
  fullTitle?: string;
  slug: string;
  banner: string;
  // Official cover art. Some AniList "banners" are just a flat sky or a plain
  // colour, which looked like an empty box in the hero, so the slider can fall
  // back to the real key art for those titles.
  poster?: string;
  // Wide visual used by the desktop slider (the banner, or the cover when the
  // banner carries no artwork).
  wideArt?: string;
  wideArtIsCover?: boolean;
  type: string;
  rating: number;
  year: number;
  episodes?: string | null;
  status: string;
  genres: string;
  synopsis: string;
};

export async function getHeroSlides(): Promise<HeroSlideData[]> {
  try {
    const rows = (await client`
      SELECT value FROM app_settings WHERE key = 'hero_slides'
    `) as Array<{ value: string }>;
    if (rows?.[0]?.value) {
      const parsed = JSON.parse(String(rows[0].value));
      if (Array.isArray(parsed)) {
        const slides = parsed.filter(
          (slide): slide is HeroSlideData =>
            Boolean(
              slide &&
                typeof slide.slug === "string" &&
                typeof slide.title === "string" &&
                typeof slide.banner === "string" &&
                slide.banner.startsWith("https://")
            )
        ).filter((slide) => !isBlockedSlug(slide.slug));
        if (slides.length > 0) {
          return decorateHeroSlides(slides);
        }
      }
    }
  } catch {
    // app_settings may not exist on a fresh database.
  }
  return decorateHeroSlides(fallbackHeroSlides as HeroSlideData[]);
}

// AniList gives these titles a banner that is only sky, grass or a colour wash,
// so the desktop slider uses their cover art (cropped wide) instead.
const PLAIN_BANNER_SLUGS = new Set([
  "tensei-shitara-ken-deshita",
  "tensei-shitara-ken-deshita-ii",
]);

function decorateHeroSlides(slides: HeroSlideData[]): HeroSlideData[] {
  return slides
    .filter((slide) => !isBlockedSlug(slide.slug))
    .map((slide, index) => {
      const poster = posterFor(slide.slug, slide.banner);
      const banner = sanitizeImageUrl(slide.banner, poster);
      const wideArtIsCover = PLAIN_BANNER_SLUGS.has(slide.slug);
      return {
        ...slide,
        index: index + 1,
        banner,
        poster,
        wideArt: wideArtIsCover ? poster : banner,
        wideArtIsCover,
      };
    });
}

// Pick a random catalogue entry that actually has at least one stored episode,
// so the homepage "random anime" button always lands on something watchable.
// `excludeSlug` keeps consecutive rolls from repeating the same show.
export async function getRandomAnime(excludeSlug?: string): Promise<{
  slug: string;
  title: string;
} | null> {
  try {
    const rows = (excludeSlug
      ? await client`
          SELECT a.slug, a.title
          FROM animes a
          WHERE a.slug <> ${excludeSlug}
            AND a.type <> 'Movie'
            AND NOT (a.slug = ANY(${BLOCKED_SLUGS}::text[]))
            AND EXISTS (SELECT 1 FROM episodes e WHERE e.anime_id = a.id)
          ORDER BY random()
          LIMIT 1
        `
      : await client`
          SELECT a.slug, a.title
          FROM animes a
          WHERE a.type <> 'Movie'
            AND NOT (a.slug = ANY(${BLOCKED_SLUGS}::text[]))
            AND EXISTS (SELECT 1 FROM episodes e WHERE e.anime_id = a.id)
          ORDER BY random()
          LIMIT 1
        `) as Array<{ slug: string; title: string }>;
    if (rows?.[0]?.slug && rows[0].title) {
      return { slug: rows[0].slug, title: rows[0].title };
    }
  } catch (error) {
    console.error("Failed to pick a random anime:", error);
  }
  return null;
}

// Fetch seasonal popular animes (أشهر أنميات الموسم)
export async function getSeasonalPopularAnimes(limitCount = 20) {
  try {
    const list = await db
      .select()
      .from(animes)
      .where(and(eq(animes.status, "مستمر"), notInArray(animes.slug, BLOCKED_SLUGS), HAS_EPISODES))
      .orderBy(desc(animes.views), desc(animes.rating))
      .limit(limitCount);
      
    return list.map((a) => ({
      ...a,
      poster: posterFor(a.slug, a.poster),
      banner: sanitizeImageUrl(a.banner),
      genres: JSON.parse(a.genres || "[]") as string[],
    }));
  } catch (error) {
    console.error("Failed to fetch seasonal popular animes:", error);
    return [];
  }
}

// Fetch top watched TV anime
export async function getTopWatchedAnimes(limitCount = 10) {
  try {
    const list = await db
      .select()
      .from(animes)
      .where(
        and(
          or(eq(animes.type, "TV"), eq(animes.type, "ONA")),
          notInArray(animes.slug, BLOCKED_SLUGS),
          HAS_EPISODES
        )
      )
      .orderBy(desc(animes.views))
      .limit(limitCount);

    return list.map((a) => ({
      ...a,
      poster: posterFor(a.slug, a.poster),
      banner: sanitizeImageUrl(a.banner),
      genres: JSON.parse(a.genres || "[]") as string[],
    }));
  } catch (error) {
    console.error("Failed to fetch top watched animes:", error);
    return [];
  }
}

// Fetch movies with pagination (18 items per page)
export async function getMoviesPaginated(page = 1, pageSize = 18) {
  try {
    const offset = (page - 1) * pageSize;
    const [list, totalRes] = await Promise.all([
      db
        .select()
        .from(animes)
        .where(and(eq(animes.type, "Movie"), notInArray(animes.slug, BLOCKED_SLUGS), HAS_EPISODES))
        .orderBy(desc(animes.createdAt), desc(animes.releaseYear))
        .limit(pageSize)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)` })
        .from(animes)
        .where(and(eq(animes.type, "Movie"), notInArray(animes.slug, BLOCKED_SLUGS), HAS_EPISODES)),
    ]);

    const totalCount = Number(totalRes[0]?.count || 0);
    const totalPages = Math.ceil(totalCount / pageSize);

    return {
      items: list.map((a) => ({
        ...a,
        poster: posterFor(a.slug, a.poster),
        banner: sanitizeImageUrl(a.banner),
        genres: JSON.parse(a.genres || "[]") as string[],
      })),
      totalCount,
      totalPages,
      currentPage: page,
    };
  } catch (error) {
    console.error("Failed to fetch paginated movies:", error);
    return { items: [], totalCount: 0, totalPages: 1, currentPage: 1 };
  }
}

// Fetch latest movies
export async function getLatestMovies(limitCount = 18) {
  try {
    const list = await db
      .select()
      .from(animes)
      .where(and(eq(animes.type, "Movie"), notInArray(animes.slug, BLOCKED_SLUGS), HAS_EPISODES))
      .orderBy(desc(animes.createdAt), desc(animes.releaseYear))
      .limit(limitCount);

    return list.map((a) => ({
      ...a,
      poster: posterFor(a.slug, a.poster),
      banner: sanitizeImageUrl(a.banner),
      genres: JSON.parse(a.genres || "[]") as string[],
    }));
  } catch (error) {
    console.error("Failed to fetch latest movies:", error);
    return [];
  }
}

// Fetch top watched movies
export async function getTopWatchedMovies(limitCount = 10) {
  try {
    const list = await db
      .select()
      .from(animes)
      .where(and(eq(animes.type, "Movie"), notInArray(animes.slug, BLOCKED_SLUGS), HAS_EPISODES))
      .orderBy(desc(animes.views), desc(animes.rating))
      .limit(limitCount);

    return list.map((a) => ({
      ...a,
      poster: posterFor(a.slug, a.poster),
      banner: sanitizeImageUrl(a.banner),
      genres: JSON.parse(a.genres || "[]") as string[],
    }));
  } catch (error) {
    console.error("Failed to fetch top watched movies:", error);
    return [];
  }
}

// In-memory cache for latest episodes to survive transient DB connection timeouts
let cachedLatestEpisodes: any[] = [];
let lastLatestEpisodesFetch = 0;
const LATEST_EPISODES_CACHE_TTL = 1000 * 60 * 5; // 5 minutes

// Fetch latest released episodes
export async function getLatestEpisodesWithAnime(limitCount = 18) {
  // If cache is fresh, return it immediately
  if (cachedLatestEpisodes.length > 0 && Date.now() - lastLatestEpisodesFetch < LATEST_EPISODES_CACHE_TTL) {
    return cachedLatestEpisodes
      .filter((row) => !isBlockedSlug(row?.anime?.slug))
      .slice(0, limitCount);
  }

  try {
    // Fetch extra rows because duplicate/renumbered episodes are removed below.
    const episodeList = await db
      .select({
        episode: episodes,
        anime: animes,
      })
      .from(episodes)
      .innerJoin(animes, eq(episodes.animeId, animes.id))
      .where(notInArray(animes.slug, BLOCKED_SLUGS))
      .orderBy(desc(episodes.createdAt), desc(episodes.number))
      .limit(limitCount * 6);

    if (episodeList && episodeList.length > 0) {
      const seen = new Set<string>();
      const seenShows = new Set<string>();
      const formatted: any[] = [];

      for (const row of episodeList) {
        if (isBlockedSlug(row.anime.slug)) continue;
        const realNumber = parseEpisodeNumber(row.episode.title, row.episode.number);
        const key = `${row.anime.id}:${realNumber}`;
        if (seen.has(key)) continue;
        seen.add(key);

        // One card per show: a batch import can add a dozen episodes at once,
        // and without this the whole section fills with the same anime.
        if (seenShows.has(row.anime.id)) continue;
        seenShows.add(row.anime.id);

        formatted.push({
          anime: {
            ...row.anime,
            poster: posterFor(row.anime.slug, row.anime.poster),
            banner: sanitizeImageUrl(row.anime.banner),
            genres: JSON.parse(row.anime.genres || "[]") as string[],
          },
          episode: {
            ...row.episode,
            number: realNumber,
            dbNumber: row.episode.number,
            thumbnail: sanitizeImageUrl(
              row.episode.thumbnail,
              posterFor(row.anime.slug, row.anime.poster)
            ),
          },
        });

        if (formatted.length >= limitCount) break;
      }

      if (formatted.length > 0) {
        cachedLatestEpisodes = formatted;
        lastLatestEpisodesFetch = Date.now();
        return formatted;
      }
    }
  } catch (error) {
    console.error("Failed to fetch latest episodes (using cache fallback if available):", error);
  }

  // Fallback to cache if available
  if (cachedLatestEpisodes.length > 0) {
    return cachedLatestEpisodes.slice(0, limitCount);
  }

  return [];
}

// SLUG ALIASES: map newly released/cour-specific or seasonal slugs directly to canonical DB anime
const SLUG_ALIASES: Record<string, string> = {
  "bleach-sennen-kessen-hen-kashin-tan": "bleach-sennen-kessen-hen-soukoku-tan-48015",
  "bleach-sennen-kessen-hen-soukoku-tan": "bleach-sennen-kessen-hen-soukoku-tan-48015",
};

// Fetch single anime by slug
export async function getAnimeBySlug(rawSlug: string) {
  try {
    // One blocklist check here also protects the watch page: it reaches
    // episodes through getEpisodeWithServers -> getAnimeBySlug.
    if (isBlockedSlug(rawSlug)) return null;
    const slug = SLUG_ALIASES[rawSlug] || rawSlug;
    let animeList = await db.select().from(animes).where(eq(animes.slug, slug)).limit(1);
    if (!animeList.length) {
      // Legacy slugs sometimes carry the provider row id as a numeric suffix
      // ("…-45959"). Only that exact variant is accepted. A loose prefix match
      // used to resolve "…-the-final-season" to "…-specials-45959" and played
      // a different show, which is worse than an honest 404.
      const baseSlug = slug.replace(/-[0-9]+$/, "");
      if (baseSlug !== slug) {
        const baseList = await db
          .select()
          .from(animes)
          .where(eq(animes.slug, baseSlug))
          .limit(1);
        if (baseList.length) {
          animeList = baseList;
        }
      }
    }
    if (!animeList.length) return null;

    const animeItem = animeList[0];
    if (isBlockedSlug(animeItem.slug)) return null;
    const episodeList = await db
      .select()
      .from(episodes)
      .where(eq(episodes.animeId, animeItem.id))
      .orderBy(desc(episodes.number));

    // Some imports stored a sequential index in `number` and the real episode
    // number in the title (e.g. "الحلقة : 1218"). Normalize before returning.
    const normalizedEpisodes = applyRealEpisodeNumbers(episodeList).sort(
      (a, b) => b.number - a.number
    );

    // Fill in episodes the importer never stored (e.g. movies, or series whose
    // provider entry only had a single episode).
    const syntheticEpisodes = synthesizeMissingEpisodes(animeItem, normalizedEpisodes);
    const allEpisodes = [...normalizedEpisodes, ...syntheticEpisodes].sort(
      (a, b) => b.number - a.number
    );

    return {
      ...animeItem,
      poster: posterFor(animeItem.slug, animeItem.poster),
      banner: sanitizeImageUrl(animeItem.banner),
      genres: JSON.parse(animeItem.genres || "[]") as string[],
      episodes: allEpisodes.map((e) => ({
        ...e,
        thumbnail: sanitizeImageUrl(
          e.thumbnail,
          posterFor(animeItem.slug, animeItem.poster)
        ),
      })),
    };
  } catch (error) {
    console.error("Failed to fetch anime by slug:", error);
    return null;
  }
}

// Fetch episode with its streaming & download servers
export async function getEpisodeWithServers(slug: string, episodeNumber: number) {
  try {
    const animeData = await getAnimeBySlug(slug);
    if (!animeData) return null;

    // Match the real episode number first, then the legacy DB number so old
    // links keep working. Never fall back to a random episode: showing the
    // wrong episode is worse than a clean 404.
    let episodeItem =
      animeData.episodes.find((ep) => ep.number === episodeNumber) ||
      animeData.episodes.find((ep) => ep.dbNumber === episodeNumber);

    // Old links may point to a duplicate row that was removed during
    // normalization. Look it up directly and use its real number.
    if (!episodeItem) {
      const legacyRows = await db
        .select()
        .from(episodes)
        .where(
          and(
            eq(episodes.animeId, animeData.id),
            eq(episodes.number, episodeNumber)
          )
        )
        .limit(1);

      if (legacyRows.length > 0) {
        const legacy = legacyRows[0];
        episodeItem = {
          ...legacy,
          thumbnail: sanitizeImageUrl(legacy.thumbnail, animeData.poster),
          dbNumber: legacy.number,
          number: parseEpisodeNumber(legacy.title, legacy.number),
        };
      }
    }

    if (!episodeItem) return null;

    const [servers, downloads] = await Promise.all([
      db.select().from(episodeServers).where(eq(episodeServers.episodeId, episodeItem.id)),
      db.select().from(downloadLinks).where(eq(downloadLinks.episodeId, episodeItem.id)),
    ]);

    return {
      anime: animeData,
      episode: {
        ...episodeItem,
        thumbnail: sanitizeImageUrl(episodeItem.thumbnail, animeData.poster),
        servers,
        downloadLinks: downloads,
      },
    };
  } catch (error) {
    console.error("Failed to fetch episode with servers:", error);
    return null;
  }
}

// Fetch all genres with count
export async function getAllGenresWithCount() {
  try {
    const all = await db
      .select({ genres: animes.genres })
      .from(animes)
      .where(and(notInArray(animes.slug, BLOCKED_SLUGS), HAS_EPISODES));
    const map = new Map<string, number>();

    all.forEach((item) => {
      try {
        const parsed = JSON.parse(item.genres || "[]") as string[];
        parsed.forEach((g) => {
          if (g && g.trim()) {
            map.set(g, (map.get(g) || 0) + 1);
          }
        });
      } catch (e) {}
    });

    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);
  } catch (error) {
    console.error("Failed to get genres count:", error);
    return [];
  }
}

// Fetch animes by genre
export async function getAnimesByGenre(genre: string) {
  try {
    const all = await getAllAnimes();
    return all.filter((a) =>
      a.genres.some((g: string) => g.toLowerCase() === genre.toLowerCase())
    );
  } catch (error) {
    console.error("Failed to fetch animes by genre:", error);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Seasons / related parts of the same franchise
// ---------------------------------------------------------------------------

export interface AnimeSeasonLink {
  id: string;
  slug: string;
  title: string;
  poster: string;
  type: string;
  releaseYear: number | null;
  rating: number | null;
  isCurrent: boolean;
}

// Words that describe a season/edition rather than the franchise name, so
// "Attack on Titan: The Final Season" and "Attack on Titan Season 2" share the
// same key ["attack", "titan"] while staying separate from other shows.
const FRANCHISE_STOP_WORDS = new Set([
  "the", "a", "an", "of", "on", "in", "to", "at", "for", "and", "or", "vs",
  "no", "wa", "ga", "wo", "ni", "de", "mo", "tv", "series",
  "season", "seasons", "part", "parts", "final", "chapter", "chapters",
  "movie", "film", "ova", "oad", "ona", "special", "specials",
  "arc", "hen", "cour", "geki", "zenpen", "kouhen", "ban", "last",
  "1st", "2nd", "3rd", "4th", "5th", "first", "second", "third", "fourth", "fifth",
]);

function franchiseTokens(value: string | null | undefined): string[] {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter(
      (token) =>
        token.length > 1 &&
        !FRANCHISE_STOP_WORDS.has(token) &&
        !/^\d+$/.test(token)
    );
}

function franchiseKeys(slug: string, title?: string | null, japaneseTitle?: string | null): string[][] {
  const baseSlug = slug.replace(/-\d{4,6}$/, "");
  const romaji = ROMAJI_MAP[slug] || ROMAJI_MAP[baseSlug] || "";
  const names = [title, romaji, japaneseTitle].filter(Boolean) as string[];
  const keys: string[][] = [];
  const seen = new Set<string>();

  const addKeys = (tokens: string[]) => {
    if (tokens.length === 0) return;
    // Prefix keys: "Attack on Titan: No Regrets" yields ["attack","titan"]
    // (matches every Attack on Titan entry) and the longer prefix too.
    const startLen = Math.min(2, tokens.length);
    for (let len = startLen; len <= tokens.length; len += 1) {
      const key = tokens.slice(0, len);
      const id = key.join(" ");
      if (!seen.has(id)) {
        seen.add(id);
        keys.push(key);
      }
    }
  };

  for (const name of names) addKeys(franchiseTokens(name));
  if (keys.length === 0) {
    addKeys(
      baseSlug
        .split("-")
        .filter((t) => t.length > 1 && !/^\d+$/.test(t))
    );
  }
  return keys;
}

export async function getAnimeSeasons(
  slug: string,
  title?: string | null,
  japaneseTitle?: string | null
): Promise<AnimeSeasonLink[]> {
  try {
    const keys = franchiseKeys(slug, title, japaneseTitle);
    if (keys.length === 0) return [];

    const rows = await db
      .select({
        id: animes.id,
        slug: animes.slug,
        title: animes.title,
        poster: animes.poster,
        type: animes.type,
        releaseYear: animes.releaseYear,
        rating: animes.rating,
      })
      .from(animes)
      .where(and(notInArray(animes.slug, BLOCKED_SLUGS), HAS_EPISODES));

    const matched = rows.filter((row) => {
      if (row.slug === slug) return true;
      const baseSlug = row.slug.replace(/-\d{4,6}$/, "");
      const romaji = ROMAJI_MAP[row.slug] || ROMAJI_MAP[baseSlug] || "";
      const tokens = new Set([
        ...franchiseTokens(row.title),
        ...franchiseTokens(romaji),
        ...franchiseTokens(baseSlug.replace(/-/g, " ")),
      ]);
      return keys.some((key) => key.every((token) => tokens.has(token)));
    });

    return matched
      .map((row) => ({
        id: row.id,
        slug: row.slug,
        title: row.title,
        poster: posterFor(row.slug, row.poster),
        type: row.type || "TV",
        releaseYear: row.releaseYear ?? null,
        rating: row.rating ?? null,
        isCurrent: row.slug === slug,
      }))
      .sort(
        (a, b) =>
          (a.releaseYear ?? 9999) - (b.releaseYear ?? 9999) ||
          a.title.localeCompare(b.title)
      );
  } catch (error) {
    console.error("Failed to fetch anime seasons:", error);
    return [];
  }
}
