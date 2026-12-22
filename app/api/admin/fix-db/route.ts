import { NextRequest, NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";
import posterMapData from "@/data/animePosterMap.json";
import posterOverridesData from "@/data/animePosterOverrides.json";
import extraPostersData from "@/data/animeExtraPosters.json";
import { isBlockedSlug } from "@/lib/contentBlocklist";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SECRET_KEY = "rust-fix-2026";

const POSTER_MAP = posterMapData as Record<string, string>;
const POSTER_OVERRIDES = posterOverridesData as Record<string, string>;
const EXTRA_POSTERS = extraPostersData as Record<string, string>;

function knownPoster(slug: string): string | null {
  const bare = slug.replace(/-\d{4,6}$/, "");
  return (
    POSTER_OVERRIDES[slug] ||
    POSTER_OVERRIDES[bare] ||
    EXTRA_POSTERS[slug] ||
    EXTRA_POSTERS[bare] ||
    POSTER_MAP[slug] ||
    POSTER_MAP[bare] ||
    null
  );
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const key = searchParams.get("key");
  const action = searchParams.get("action") || "diagnose";

  if (key !== SECRET_KEY) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const NEON_URL = process.env.NEON_DATABASE_URL;
  if (!NEON_URL) {
    return NextResponse.json({ error: "NEON_DATABASE_URL not set" }, { status: 500 });
  }

  const sql = neon(NEON_URL);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const report: Record<string, any> = {};

  try {
    // Reports how many rows still rely on a placeholder instead of real art.
    if (action === "poster-stats") {
      const stats = (await sql`
        SELECT
          COUNT(*)::int AS total,
          SUM(CASE WHEN poster IS NULL OR TRIM(poster) = '' THEN 1 ELSE 0 END)::int AS empty,
          SUM(CASE WHEN poster LIKE '/posters/%' THEN 1 ELSE 0 END)::int AS local_placeholder,
          SUM(CASE WHEN poster LIKE '%logo.png%' THEN 1 ELSE 0 END)::int AS logo,
          SUM(CASE WHEN poster LIKE '%undefined%' OR poster LIKE '%null%' THEN 1 ELSE 0 END)::int AS broken,
          SUM(CASE WHEN poster LIKE '%anilist%' THEN 1 ELSE 0 END)::int AS anilist,
          SUM(CASE WHEN poster LIKE '%myanimelist%' THEN 1 ELSE 0 END)::int AS mal,
          SUM(CASE WHEN poster LIKE '%kitsu%' THEN 1 ELSE 0 END)::int AS kitsu,
          SUM(CASE WHEN poster LIKE '%witanime%' THEN 1 ELSE 0 END)::int AS witanime
        FROM animes
      `) as Array<Record<string, number>>;
      return NextResponse.json({ success: true, action, stats: stats[0] });
    }

    // Points an entry (and its episode thumbnails) at a poster the image
    // optimizer can actually fetch. Used for auto-added shows whose original
    // cover came from a host that rejects datacenter IPs.
    if (action === "set-poster") {
      const slug = (searchParams.get("slug") || "").trim();
      const url = (searchParams.get("url") || "").trim();
      if (!slug || !/^https:\/\//.test(url)) {
        return NextResponse.json(
          { success: false, error: "slug and an https url are required" },
          { status: 400 }
        );
      }
      if (isBlockedSlug(slug)) {
        return NextResponse.json(
          { success: false, error: "هذا العنوان محظور" },
          { status: 403 }
        );
      }

      const rows = (await sql`
        UPDATE animes SET poster = ${url} WHERE slug = ${slug} RETURNING id, slug
      `) as Array<{ id: string; slug: string }>;

      if (rows.length === 0) {
        return NextResponse.json({ success: false, error: "Anime not found" }, { status: 404 });
      }

      // The wide hero banner may come from the same blocked host, so allow it
      // to be repointed in the same call.
      const banner = (searchParams.get("banner") || "").trim();
      if (/^https:\/\//.test(banner)) {
        await sql`UPDATE animes SET banner = ${banner} WHERE id = ${rows[0].id}`;
      }

      const episodes = (await sql`
        UPDATE episodes SET thumbnail = ${url} WHERE anime_id = ${rows[0].id} RETURNING id
      `) as Array<{ id: string }>;

      return NextResponse.json({
        success: true,
        action,
        slug: rows[0].slug,
        poster: url,
        banner: /^https:\/\//.test(banner) ? banner : undefined,
        episodes: episodes.length,
      });
    }

    // Lists the stored episode rows for one show, with server counts, so a bad
    // import can be verified before anything is removed.
    if (action === "episodes-audit") {
      const slug = (searchParams.get("slug") || "").trim();
      if (!slug) {
        return NextResponse.json({ success: false, error: "slug is required" }, { status: 400 });
      }
      const animes = (await sql`
        SELECT id, slug, title, type, status, total_episodes
        FROM animes WHERE slug = ${slug} LIMIT 1
      `) as Array<Record<string, unknown>>;
      if (animes.length === 0) {
        return NextResponse.json({ success: false, error: "Anime not found" }, { status: 404 });
      }
      const rows = (await sql`
        SELECT e.id, e.number, e.title, e.created_at, e.thumbnail,
               (SELECT COUNT(*)::int FROM episode_servers s WHERE s.episode_id = e.id) AS servers
        FROM episodes e
        WHERE e.anime_id = ${animes[0].id as string}
        ORDER BY e.number
      `) as Array<Record<string, unknown>>;
      return NextResponse.json({
        success: true,
        action,
        anime: animes[0],
        count: rows.length,
        episodes: rows,
      });
    }

    // Returns the full stored row for one show so a repair can be written
    // against the real current values instead of guessed ones.
    if (action === "anime-row") {
      const slug = (searchParams.get("slug") || "").trim();
      if (!slug) {
        return NextResponse.json({ success: false, error: "slug is required" }, { status: 400 });
      }
      const rows = (await sql`
        SELECT * FROM animes WHERE slug = ${slug} LIMIT 1
      `) as Array<Record<string, unknown>>;
      if (rows.length === 0) {
        return NextResponse.json({ success: false, error: "Anime not found" }, { status: 404 });
      }
      return NextResponse.json({ success: true, action, anime: rows[0] });
    }

    // Permanently removes one catalogue row and everything that points at it.
    // Used when a title must leave the catalogue entirely (wrong entry, pulled
    // show, or artwork that cannot be shown).
    if (action === "delete-anime") {
      const slug = (searchParams.get("slug") || "").trim().toLowerCase();
      if (!slug) {
        return NextResponse.json({ success: false, error: "slug is required" }, { status: 400 });
      }
      const rows = (await sql`
        SELECT id, slug, title FROM animes WHERE slug = ${slug}
      `) as Array<Record<string, unknown>>;
      if (rows.length === 0) {
        return NextResponse.json({ success: false, error: "Anime not found" }, { status: 404 });
      }
      await sql`
        DELETE FROM episode_servers
        WHERE episode_id IN (
          SELECT e.id FROM episodes e
          JOIN animes a ON a.id = e.anime_id
          WHERE a.slug = ${slug}
        )
      `;
      await sql`
        DELETE FROM download_links
        WHERE episode_id IN (
          SELECT e.id FROM episodes e
          JOIN animes a ON a.id = e.anime_id
          WHERE a.slug = ${slug}
        )
      `;
      const episodes = (await sql`
        DELETE FROM episodes
        WHERE anime_id IN (SELECT id FROM animes WHERE slug = ${slug})
        RETURNING id
      `) as Array<Record<string, unknown>>;
      const removed = (await sql`
        DELETE FROM animes WHERE slug = ${slug} RETURNING id, slug, title
      `) as Array<Record<string, unknown>>;
      return NextResponse.json({
        success: true,
        action,
        removed: removed.length,
        episodes: episodes.length,
        animes: removed,
      });
    }

    // Removes episode rows above the highest episode the provider actually has.
    // Old imports used to create pages for planned-but-unaired episodes, which
    // can never play. Key-protected and limited to one explicit slug.
    if (action === "trim-episodes") {
      const slug = (searchParams.get("slug") || "").trim();
      const animeIdArg = (searchParams.get("animeId") || "").trim();
      const max = Number(searchParams.get("max"));
      if ((!slug && !animeIdArg) || !Number.isFinite(max)) {
        return NextResponse.json(
          { success: false, error: "slug/animeId and a numeric max are required" },
          { status: 400 }
        );
      }
      const animes = (animeIdArg
        ? await sql`SELECT id, slug FROM animes WHERE id = ${animeIdArg} LIMIT 1`
        : await sql`SELECT id, slug FROM animes WHERE slug = ${slug} LIMIT 1`) as Array<{
        id: string;
        slug: string;
      }>;
      if (animes.length === 0) {
        return NextResponse.json({ success: false, error: "Anime not found" }, { status: 404 });
      }
      if (isBlockedSlug(animes[0].slug)) {
        return NextResponse.json(
          { success: false, error: "هذا العنوان محظور" },
          { status: 403 }
        );
      }
      const animeId = animes[0].id;
      const removed = (await sql`
        DELETE FROM episodes
        WHERE anime_id = ${animeId} AND number > ${max}
        RETURNING id, number, title
      `) as Array<Record<string, unknown>>;
      // Older imports sometimes stored the same episode twice (the initial
      // seed plus a later provider import). Keep the newest row per number.
      const duplicates = (await sql`
        DELETE FROM episodes e
        USING episodes newer
        WHERE e.anime_id = ${animeId}
          AND newer.anime_id = e.anime_id
          AND newer.number = e.number
          AND e.number <= ${max}
          AND (
            newer.created_at > e.created_at
            OR (newer.created_at = e.created_at AND newer.id > e.id)
          )
        RETURNING e.id, e.number, e.title
      `) as Array<Record<string, unknown>>;
      // Drop any server/download rows left behind for removed episodes, even
      // if the foreign-key cascade was not created on an older database.
      await sql`
        DELETE FROM episode_servers
        WHERE episode_id NOT IN (SELECT id FROM episodes WHERE anime_id = ${animeId})
      `;
      await sql`
        DELETE FROM download_links
        WHERE episode_id NOT IN (SELECT id FROM episodes WHERE anime_id = ${animeId})
      `;
      return NextResponse.json({
        success: true,
        action,
        slug: animes[0].slug,
        max,
        removed: removed.length,
        duplicates: duplicates.length,
        episodes: removed,
      });
    }

    // Older seeders created a second `animes` row for shows that already
    // existed, so the same slug was stored twice with wildly different episode
    // lists (Attack on Titan had 5 and 25, Black Clover 1 and 170). The site
    // resolves a slug with LIMIT 1 and could serve the sparse copy, which is why
    // whole seasons looked missing. Merge every duplicate into the row with the
    // most episodes, move the episode rows over, then delete the extras.
    if (action === "dedupe-animes") {
      const groups = (await sql`
        SELECT slug FROM animes GROUP BY slug HAVING COUNT(*) > 1
      `) as Array<{ slug: string }>;
      const apply = searchParams.get("apply") === "1";
      const report: Array<Record<string, unknown>> = [];

      for (const group of groups) {
        const rows = (await sql`
          SELECT a.id, a.slug, a.poster, a.banner, a.created_at,
                 (SELECT COUNT(DISTINCT e.number)::int FROM episodes e WHERE e.anime_id = a.id) AS episodes
          FROM animes a
          WHERE a.slug = ${group.slug}
          ORDER BY episodes DESC, a.created_at ASC, a.id ASC
        `) as Array<{
          id: string;
          slug: string;
          poster: string | null;
          banner: string | null;
          created_at: string | null;
          episodes: number;
        }>;

        const canonical = rows[0];
        const extras = rows.slice(1);
        const entry: Record<string, unknown> = {
          slug: group.slug,
          canonical: { id: canonical.id, episodes: canonical.episodes },
          merged: [] as Array<Record<string, unknown>>,
        };

        for (const extra of extras) {
          let moved = 0;
          if (apply) {
            // Keep the canonical copy's own rows and pull in episode numbers it
            // does not have yet. `number` is the identity users navigate by, so
            // matching on it avoids duplicating an episode.
            const movedRows = (await sql`
              UPDATE episodes e
              SET anime_id = ${canonical.id}
              WHERE e.anime_id = ${extra.id}
                AND NOT EXISTS (
                  SELECT 1 FROM episodes x
                  WHERE x.anime_id = ${canonical.id} AND x.number = e.number
                )
              RETURNING e.id
            `) as Array<{ id: string }>;
            moved = movedRows.length;

            await sql`DELETE FROM episodes WHERE anime_id = ${extra.id}`;
            await sql`UPDATE user_lists SET anime_id = ${canonical.id} WHERE anime_id = ${extra.id}`;
            // Prefer a real https cover if the canonical row was seeded with a
            // placeholder and the duplicate has official art.
            await sql`
              UPDATE animes SET
                poster = CASE
                  WHEN (poster IS NULL OR poster = '' OR poster NOT LIKE 'https://%')
                       AND ${extra.poster} LIKE 'https://%' THEN ${extra.poster}
                  ELSE poster END,
                banner = CASE
                  WHEN (banner IS NULL OR banner = '' OR banner NOT LIKE 'https://%')
                       AND ${extra.banner} LIKE 'https://%' THEN ${extra.banner}
                  ELSE banner END,
                total_episodes = CASE
                  WHEN (total_episodes IS NULL OR total_episodes IN ('', '?'))
                       AND ${extra.episodes} > 0 THEN ${String(extra.episodes)}
                  ELSE total_episodes END
              WHERE id = ${canonical.id}
            `;
            await sql`DELETE FROM animes WHERE id = ${extra.id}`;
          }
          (entry.merged as Array<Record<string, unknown>>).push({
            id: extra.id,
            episodes: extra.episodes,
            moved,
          });
        }

        // The merged row can itself contain the same episode twice (the old
        // seeder plus a provider import). Keep the newest row per number so the
        // episode list has one entry per episode.
        if (apply && extras.length > 0) {
          const removedDupes = (await sql`
            DELETE FROM episodes e
            USING episodes newer
            WHERE e.anime_id = ${canonical.id}
              AND newer.anime_id = e.anime_id
              AND newer.number = e.number
              AND (
                newer.created_at > e.created_at
                OR (newer.created_at = e.created_at AND newer.id > e.id)
              )
            RETURNING e.id
          `) as Array<{ id: string }>;
          entry.duplicates_removed = removedDupes.length;
        }

        report.push(entry);
      }

      if (apply) {
        // Removed episode rows can leave server/download links behind when the
        // foreign key was created without ON DELETE CASCADE on the old schema.
        await sql`DELETE FROM episode_servers WHERE episode_id NOT IN (SELECT id FROM episodes)`;
        await sql`DELETE FROM download_links WHERE episode_id NOT IN (SELECT id FROM episodes)`;
        // Enforce one row per slug so a future import cannot recreate the
        // duplicate-row problem this action just cleaned up.
        await sql`CREATE UNIQUE INDEX IF NOT EXISTS animes_slug_uniq ON animes (slug)`;
      }

      return NextResponse.json({
        success: true,
        action,
        apply,
        groups: report.length,
        report,
      });
    }

    // Copies the curated AniList/MAL map into the database so every row stores
    // an official https cover instead of a frame or a placeholder.
    if (action === "sync-poster-map") {
      const limit = Math.min(Number(searchParams.get("limit") || "250"), 500);
      const offset = Number(searchParams.get("offset") || "0");
      const rows = (await sql`
        SELECT slug FROM animes ORDER BY slug LIMIT ${limit} OFFSET ${offset}
      `) as Array<{ slug: string }>;

      let updated = 0;
      let missing = 0;
      for (const row of rows) {
        const poster = knownPoster(row.slug);
        if (!poster || !poster.startsWith("https://")) {
          missing++;
          continue;
        }
        await sql`UPDATE animes SET poster = ${poster} WHERE slug = ${row.slug}`;
        updated++;
      }

      return NextResponse.json({
        success: true,
        action,
        checked: rows.length,
        updated,
        missing,
        nextOffset: offset + rows.length,
        hasMore: rows.length === limit,
      });
    }

    if (action === "fix-posters") {
      const limit = Math.min(Number(searchParams.get("limit") || "25"), 50);
      const offset = Number(searchParams.get("offset") || "0");

      // 1. Target ONLY missing, empty, non-https, or non-AniList/non-MAL posters
      const candidates = (await sql`
        SELECT id, slug, title, poster, release_year, type
        FROM animes
        WHERE poster IS NULL
           OR TRIM(poster) = ''
           OR poster LIKE '%undefined%'
           OR poster LIKE '%null%'
           OR poster NOT LIKE 'https://%'
           OR (poster NOT LIKE '%anilist.co%' AND poster NOT LIKE '%myanimelist.net%')
        ORDER BY views DESC NULLS LAST
        LIMIT ${limit} OFFSET ${offset}
      `) as Array<{
        id: string;
        slug: string;
        title: string;
        poster: string | null;
        release_year: number | null;
        type: string | null;
      }>;

      const updated: Array<{ slug: string; title: string; newPoster: string }> = [];
      const failed: Array<{ slug: string; reason: string }> = [];

      const norm = (s: string | null | undefined) =>
        (s || "").toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, " ").trim();

      const mapFormat = (t: string | null | undefined): string[] => {
        const u = (t || "").toUpperCase();
        if (u === "TV") return ["TV", "TV_SHORT"];
        if (u === "MOVIE") return ["MOVIE"];
        if (u === "OVA") return ["OVA"];
        if (u === "ONA") return ["ONA"];
        if (u === "SPECIAL") return ["SPECIAL"];
        return u ? [u] : [];
      };

      for (const anime of candidates) {
        try {
          // Curated AniList/MAL artwork is already verified for this exact slug.
          const curated = knownPoster(anime.slug);
          if (curated && curated.startsWith("https://")) {
            await sql`UPDATE animes SET poster = ${curated} WHERE id = ${anime.id}`;
            updated.push({ slug: anime.slug, title: anime.title, newPoster: curated });
            continue;
          }

          const gqlQuery = `
            query ($search: String) {
              Media(search: $search, type: ANIME) {
                title {
                  romaji
                  english
                  native
                }
                seasonYear
                startDate {
                  year
                }
                format
                coverImage {
                  extraLarge
                  large
                }
              }
            }
          `;
          const aniRes = await fetch("https://graphql.anilist.co", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify({
              query: gqlQuery,
              variables: { search: anime.title },
            }),
            signal: AbortSignal.timeout(6000),
          });

          if (!aniRes.ok) {
            failed.push({ slug: anime.slug, reason: `AniList HTTP ${aniRes.status}` });
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }

          const aniData = await aniRes.json();
          const media = aniData?.data?.Media;
          if (!media) {
            failed.push({ slug: anime.slug, reason: "No Media found on AniList" });
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }

          // Strict match: Title + Release Year + Type
          const targetTitle = norm(anime.title);
          const candidateTitles = [
            norm(media.title?.romaji),
            norm(media.title?.english),
            norm(media.title?.native),
          ].filter(Boolean);

          const titleMatches = candidateTitles.some(
            (ct) => ct === targetTitle || ct.includes(targetTitle) || targetTitle.includes(ct)
          );
          if (!titleMatches) {
            failed.push({
              slug: anime.slug,
              reason: `Title mismatch: "${anime.title}" vs "${media.title?.romaji || media.title?.english}"`,
            });
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }

          const mediaYear: number | null = media.seasonYear || media.startDate?.year || null;
          if (anime.release_year && mediaYear && anime.release_year !== mediaYear) {
            failed.push({
              slug: anime.slug,
              reason: `Year mismatch: ${anime.release_year} vs ${mediaYear}`,
            });
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }

          const allowedFormats = mapFormat(anime.type);
          if (allowedFormats.length > 0 && media.format && !allowedFormats.includes(media.format)) {
            failed.push({
              slug: anime.slug,
              reason: `Type mismatch: ${anime.type} vs ${media.format}`,
            });
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }

          const newPoster: string | undefined =
            media.coverImage?.extraLarge || media.coverImage?.large;

          if (!newPoster || !newPoster.startsWith("https://")) {
            failed.push({ slug: anime.slug, reason: "No valid https image URL in AniList response" });
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }

          // Actual HEAD verification before saving
          let imgOk = false;
          let imgReason = "";
          try {
            const headRes = await fetch(newPoster, {
              method: "HEAD",
              signal: AbortSignal.timeout(5000),
            });
            const ct = headRes.headers.get("content-type") || "";
            if (headRes.status === 200 && ct.toLowerCase().startsWith("image/")) {
              imgOk = true;
            } else {
              imgReason = `Image check failed: HTTP ${headRes.status}, content-type=${ct}`;
            }
          } catch (imgErr: unknown) {
            imgReason = `Image HEAD error: ${imgErr instanceof Error ? imgErr.message : String(imgErr)}`;
          }

          if (!imgOk) {
            failed.push({ slug: anime.slug, reason: imgReason });
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }

          await sql`
            UPDATE animes
            SET poster = ${newPoster}
            WHERE id = ${anime.id}
          `;
          updated.push({ slug: anime.slug, title: anime.title, newPoster });

          await new Promise((r) => setTimeout(r, 700));
        } catch (e: unknown) {
          failed.push({
            slug: anime.slug,
            reason: e instanceof Error ? e.message : String(e),
          });
        }
      }

      return NextResponse.json({
        success: true,
        action: "fix-posters",
        checked: candidates.length,
        updatedCount: updated.length,
        failedCount: failed.length,
        updated,
        failed,
        nextOffset: offset + limit,
      });
    }
    // Check conan records
    const conanAll = await sql`
      SELECT a.id, a.slug, a.title, 
             COUNT(e.id)::int as ep_count
      FROM animes a
      LEFT JOIN episodes e ON e.anime_id = a.id
      WHERE a.slug ILIKE '%conan%' OR a.slug ILIKE '%meitantei%'
      GROUP BY a.id, a.slug, a.title
      ORDER BY ep_count DESC
    ` as Array<{ id: string; slug: string; title: string; ep_count: number }>;

    report.conan_records = conanAll;

    const detectiveConan = conanAll.find((r) => r.slug === "detective-conan");
    const richConan = conanAll.find((r) => r.ep_count > 100);

    if (detectiveConan && richConan && detectiveConan.slug !== richConan.slug) {
      await sql`
        UPDATE episodes 
        SET anime_id = ${detectiveConan.id}
        WHERE anime_id = ${richConan.id}
      `;
      const afterCount = await sql`
        SELECT COUNT(*)::int as count FROM episodes 
        WHERE anime_id = ${detectiveConan.id}
      ` as Array<{ count: number }>;
      report.conan_fix = {
        action: "moved_episodes",
        from: richConan.slug,
        to: "detective-conan",
        episodes_now: afterCount[0].count,
      };
    } else if (detectiveConan && detectiveConan.ep_count > 100) {
      report.conan_fix = { action: "already_ok", episodes: detectiveConan.ep_count };
    } else {
      report.conan_fix = {
        action: "not_enough_data",
        conan_ep_count: detectiveConan?.ep_count ?? 0,
        all_records: conanAll,
      };
    }

    // Top 15 by episodes
    const top15 = await sql`
      SELECT a.slug, COUNT(e.id)::int as ep_count
      FROM animes a
      LEFT JOIN episodes e ON e.anime_id = a.id
      GROUP BY a.id, a.slug
      ORDER BY ep_count DESC
      LIMIT 15
    `;
    report.top15_by_episodes = top15;

    // Stats
    const stats = await sql`
      SELECT 
        COUNT(DISTINCT a.id)::int as total_animes,
        COUNT(DISTINCT e.id)::int as total_episodes
      FROM animes a
      LEFT JOIN episodes e ON e.anime_id = a.id
    `;
    report.stats = stats[0];

    return NextResponse.json({ success: true, report }, { status: 200 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: msg, report }, { status: 500 });
  }
}

// POST /api/admin/fix-db?key=...
// Body: {
//   slug: string,
//   anime?: { title, japaneseTitle, synopsis, poster, banner, rating, genres,
//             status, type, season, releaseYear, totalEpisodes, studio },
//   episodes?: { max, title, thumbnail, duration }
// }
// Patches one catalogue row in place. When `episodes.max` is given, rows above
// that number are removed and any hole from 1..max is filled, so a show seeded
// with a planned-episode list ends up with exactly the episodes that exist.
export async function POST(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  if (searchParams.get("key") !== SECRET_KEY) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const NEON_URL = process.env.NEON_DATABASE_URL;
  if (!NEON_URL) {
    return NextResponse.json({ error: "NEON_DATABASE_URL not set" }, { status: 500 });
  }

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const sql = neon(NEON_URL);

    // Bulk removal for moderation sweeps. One request deletes the child rows
    // first, then the catalogue rows, so no orphan servers/downloads remain.
    if (searchParams.get("action") === "delete-animes") {
      const raw = Array.isArray(body?.slugs) ? (body.slugs as unknown[]) : [];
      const slugs = [
        ...new Set(
          raw
            .filter((value): value is string => typeof value === "string" && !!value.trim())
            .map((value) => value.trim().toLowerCase())
        ),
      ];
      if (slugs.length === 0) {
        return NextResponse.json({ success: false, error: "slugs is required" }, { status: 400 });
      }
      const found = (await sql`
        SELECT id, slug FROM animes WHERE slug = ANY(${slugs}::text[])
      `) as Array<{ id: string; slug: string }>;
      const ids = found.map((row) => row.id);
      let episodes = 0;
      if (ids.length > 0) {
        await sql`
          DELETE FROM episode_servers
          WHERE episode_id IN (SELECT id FROM episodes WHERE anime_id = ANY(${ids}::text[]))
        `;
        await sql`
          DELETE FROM download_links
          WHERE episode_id IN (SELECT id FROM episodes WHERE anime_id = ANY(${ids}::text[]))
        `;
        const removedEpisodes = (await sql`
          DELETE FROM episodes WHERE anime_id = ANY(${ids}::text[]) RETURNING id
        `) as Array<{ id: string }>;
        episodes = removedEpisodes.length;
        await sql`DELETE FROM user_lists WHERE anime_id = ANY(${ids}::text[])`;
        await sql`DELETE FROM animes WHERE id = ANY(${ids}::text[])`;
      }
      return NextResponse.json({
        success: true,
        action: "delete-animes",
        requested: slugs.length,
        removed: found.length,
        episodes,
        missing: slugs.length - found.length,
        animes: found,
      });
    }

    const slug = String(body?.slug || "").trim().toLowerCase();
    if (!slug) {
      return NextResponse.json({ success: false, error: "slug is required" }, { status: 400 });
    }
    if (isBlockedSlug(slug)) {
      return NextResponse.json(
        { success: false, error: "هذا العنوان محظور ولا يمكن تحديثه" },
        { status: 403 }
      );
    }

    const meta =
      body?.anime && typeof body.anime === "object"
        ? (body.anime as Record<string, unknown>)
        : {};

    const text = (value: unknown) =>
      typeof value === "string" && value.trim() ? value.trim() : null;
    const number = (value: unknown) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    };
    const genres = Array.isArray(meta.genres)
      ? JSON.stringify(meta.genres.map((value) => String(value)).filter(Boolean))
      : typeof meta.genres === "string" && meta.genres.trim()
      ? meta.genres
      : null;

    const rows = (await sql`
      UPDATE animes SET
        title = COALESCE(${text(meta.title)}, title),
        japanese_title = COALESCE(${text(meta.japaneseTitle)}, japanese_title),
        synopsis = COALESCE(${text(meta.synopsis)}, synopsis),
        poster = COALESCE(${text(meta.poster)}, poster),
        banner = COALESCE(${text(meta.banner)}, banner),
        rating = COALESCE(${number(meta.rating)}, rating),
        genres = COALESCE(${genres}, genres),
        status = COALESCE(${text(meta.status)}, status),
        type = COALESCE(${text(meta.type)}, type),
        season = COALESCE(${text(meta.season)}, season),
        release_year = COALESCE(${number(meta.releaseYear)}, release_year),
        total_episodes = COALESCE(${text(meta.totalEpisodes)}, total_episodes),
        studio = COALESCE(${text(meta.studio)}, studio)
      WHERE slug = ${slug}
      RETURNING id, slug, title, type, status, total_episodes, poster
    `) as Array<Record<string, unknown>>;

    if (rows.length === 0) {
      return NextResponse.json({ success: false, error: "Anime not found" }, { status: 404 });
    }

    const animeId = String(rows[0].id);
    const episodeMeta =
      body?.episodes && typeof body.episodes === "object"
        ? (body.episodes as Record<string, unknown>)
        : null;
    let episodeReport: Record<string, unknown> | undefined;

    if (episodeMeta) {
      const max = Math.floor(Number(episodeMeta.max));
      if (!Number.isFinite(max) || max < 1 || max > 5000) {
        return NextResponse.json(
          { success: false, error: "episodes.max must be between 1 and 5000" },
          { status: 400 }
        );
      }

      const removed = (await sql`
        DELETE FROM episodes
        WHERE anime_id = ${animeId} AND number > ${max}
        RETURNING id, number
      `) as Array<Record<string, unknown>>;

      // Legacy imports can contain the same episode twice; keep the newest row
      // per number, exactly like trim-episodes does.
      const duplicates = (await sql`
        DELETE FROM episodes e
        USING episodes newer
        WHERE e.anime_id = ${animeId}
          AND newer.anime_id = e.anime_id
          AND newer.number = e.number
          AND e.number <= ${max}
          AND (
            newer.created_at > e.created_at
            OR (newer.created_at = e.created_at AND newer.id > e.id)
          )
        RETURNING e.id, e.number
      `) as Array<Record<string, unknown>>;

      const titleTemplate = text(episodeMeta.title) || "الحلقة {n}";
      const thumbnail = text(episodeMeta.thumbnail) || text(meta.poster);
      const duration = text(episodeMeta.duration) || "23 دقيقة";

      const stored = (await sql`
        SELECT number FROM episodes WHERE anime_id = ${animeId}
      `) as Array<{ number: number }>;
      const present = new Set(
        stored.map((row) => Number(row.number)).filter((value) => Number.isFinite(value))
      );

      let inserted = 0;
      for (let numberValue = 1; numberValue <= max; numberValue += 1) {
        if (present.has(numberValue)) continue;
        const created = (await sql`
          INSERT INTO episodes (id, anime_id, number, title, thumbnail, duration)
          VALUES (
            ${`ep_${slug}_${numberValue}`},
            ${animeId},
            ${numberValue},
            ${titleTemplate.replace(/\{n\}/g, String(numberValue))},
            ${thumbnail},
            ${duration}
          )
          ON CONFLICT (id) DO NOTHING
          RETURNING id
        `) as Array<Record<string, unknown>>;
        inserted += created.length;
      }

      // Keep every episode card on the same official artwork.
      if (thumbnail) {
        await sql`UPDATE episodes SET thumbnail = ${thumbnail} WHERE anime_id = ${animeId}`;
      }

      await sql`
        DELETE FROM episode_servers
        WHERE episode_id NOT IN (SELECT id FROM episodes WHERE anime_id = ${animeId})
      `;
      await sql`
        DELETE FROM download_links
        WHERE episode_id NOT IN (SELECT id FROM episodes WHERE anime_id = ${animeId})
      `;

      const finalRows = (await sql`
        SELECT number FROM episodes WHERE anime_id = ${animeId} ORDER BY number
      `) as Array<{ number: number }>;

      episodeReport = {
        max,
        removed: removed.length,
        duplicates: duplicates.length,
        inserted,
        count: finalRows.length,
        numbers: finalRows.map((row) => Number(row.number)),
      };
    }

    return NextResponse.json({
      success: true,
      action: "patch-anime",
      anime: rows[0],
      episodes: episodeReport,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
