import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { animes, episodes } from "@/db/schema";
import { and, eq, like, sql } from "drizzle-orm";
import { parseEpisodeNumber } from "@/lib/episodeNumber";
import { isBlockedSlug } from "@/lib/contentBlocklist";

// Anime Slayer reports timestamps as "2026-12-05  21:28:12" (two spaces), which
// Date.parse does not accept verbatim. Normalise before comparing.
function parseSlayerTime(value: string): number {
  const trimmed = String(value || "").trim();
  if (!trimmed) return 0;
  const parsed = Date.parse(trimmed.replace(/\s+/g, "T"));
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseStoredTime(value: unknown): number {
  if (!value) return 0;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Same maintenance key used by /api/admin/fix-db. These endpoints are only
// called by local maintenance scripts, never from the public UI.
function isAuthorized(req: NextRequest) {
  const key =
    req.nextUrl.searchParams.get("key") ||
    req.headers.get("x-admin-key") ||
    "";
  const expected = process.env.ADMIN_MAINTENANCE_KEY || "rust-fix-2026";
  return key.length === expected.length && key === expected;
}

type StoredRow = {
  animeId: string;
  maxNumber: number | null;
};

// GET /api/admin/import-episodes?key=...
// Returns the highest stored episode per anime so the local script can skip
// anime that are already up to date.
export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const rows = await db
      .select({
        animeId: episodes.animeId,
        maxNumber: sql<number>`max(${episodes.number})::double precision`,
      })
      .from(episodes)
      .groupBy(episodes.animeId);

    const map: Record<string, { maxNumber: number }> = {};
    for (const row of rows as StoredRow[]) {
      if (row.maxNumber === null) continue;
      map[row.animeId] = { maxNumber: Number(row.maxNumber) };
    }

    return NextResponse.json({ success: true, animes: map });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

// DELETE /api/admin/import-episodes?key=...&animeId=...
// Removes every episode added by this importer for the given anime.
export async function DELETE(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const animeId = req.nextUrl.searchParams.get("animeId") || "";
  if (!animeId) {
    return NextResponse.json(
      { success: false, error: "animeId is required" },
      { status: 400 }
    );
  }

  try {
    const deleted = await db
      .delete(episodes)
      .where(
        and(
          eq(episodes.animeId, animeId),
          like(episodes.id, `${animeId}_slayer_%`)
        )
      )
      .returning({ id: episodes.id });

    return NextResponse.json({ success: true, deleted: deleted.length });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

// POST /api/admin/import-episodes?key=...
// Body: { animeId: string, indexes: number[], updatedAt?: string }
// Inserts the Anime Slayer episodes that are newer than the stored ones. When
// `updatedAt` (the provider's own "anime updated at" timestamp) is sent, the
// newest episode row is refreshed if it was seeded before the episode actually
// aired, so the homepage "latest episodes" feed can show it.
export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const animeId = String(body?.animeId || "");
    const updatedAt = typeof body?.updatedAt === "string" ? body.updatedAt : "";
    // Backfilling a known gap: insert numbers below the current maximum too,
    // but date them historically so they never appear as "latest episodes".
    const fillGaps = body?.fillGaps === true;
    const indexes: number[] = Array.isArray(body?.indexes)
      ? body.indexes.map((value: unknown) => Number(value)).filter((value: number) => Number.isFinite(value) && value > 0)
      : [];

    if (!animeId || indexes.length === 0) {
      return NextResponse.json(
        { success: false, error: "animeId and indexes are required" },
        { status: 400 }
      );
    }

    if (indexes.length > 5000) {
      return NextResponse.json(
        { success: false, error: "Too many episodes in one request" },
        { status: 400 }
      );
    }

    const animeRows = await db
      .select({ id: animes.id, slug: animes.slug, poster: animes.poster })
      .from(animes)
      .where(eq(animes.id, animeId))
      .limit(1);

    if (animeRows.length === 0) {
      return NextResponse.json(
        { success: false, error: "Anime not found" },
        { status: 404 }
      );
    }

    const anime = animeRows[0];
    if (isBlockedSlug(anime.slug)) {
      return NextResponse.json(
        { success: false, error: "هذا العنوان محظور ولا يمكن استيراد حلقاته" },
        { status: 403 }
      );
    }

    const stored = await db
      .select({ number: episodes.number, title: episodes.title })
      .from(episodes)
      .where(eq(episodes.animeId, animeId))
      .orderBy(sql`${episodes.number} desc`)
      .limit(1);

    const maxStored = stored.length ? Number(stored[0].number) : 0;
    const maxReal = stored.length
      ? parseEpisodeNumber(stored[0].title, maxStored)
      : 0;
    const offset = stored.length ? maxReal - maxStored : 0;

    const newIndexes = [...new Set(indexes)]
      .filter((index) => index > 0 && (fillGaps || index > maxStored))
      .sort((a, b) => a - b);

    const today = new Date().toISOString().split("T")[0];
    const nowIso = new Date().toISOString();
    let inserted = 0;

    for (let start = 0; start < newIndexes.length; start += 500) {
      const chunk = newIndexes.slice(start, start + 500);
      const values = chunk.map((index) => ({
        id: `${anime.id}_slayer_${index}`,
        animeId: anime.id,
        number: index,
        title: `الحلقة ${index + offset}`,
        thumbnail: anime.poster,
        releaseDate: today,
        duration: "24 دقيقة",
        // New rows must sort above older imports in the "latest episodes"
        // section, which orders by created_at. Backfilled gap rows are old
        // episodes, so date them in the past instead.
        createdAt: index > maxStored ? nowIso : "2020-01-01T00:00:00.000Z",
      }));

      const result = await db
        .insert(episodes)
        .values(values)
        .onConflictDoNothing({ target: episodes.id })
        .returning({ id: episodes.id });

      inserted += result.length;
    }

    // Older catalogue imports seeded rows up to the planned episode count. Once
    // such an episode really airs, the provider bumps `anime_updated_at`, but the
    // stored row still carries its old creation date, so it never appears in the
    // "latest episodes" feed. Refresh just that newest row.
    const providerMax = Math.max(...indexes);
    const providerUpdated = parseSlayerTime(updatedAt);
    let refreshed = false;

    if (providerUpdated > 0) {
      const newest = await db
        .select({ id: episodes.id, createdAt: episodes.createdAt })
        .from(episodes)
        .where(
          and(eq(episodes.animeId, animeId), eq(episodes.number, providerMax))
        )
        .limit(1);

      if (
        newest.length > 0 &&
        parseStoredTime(newest[0].createdAt) < providerUpdated
      ) {
        await db
          .update(episodes)
          .set({ createdAt: nowIso, releaseDate: today })
          .where(eq(episodes.id, newest[0].id));
        refreshed = true;
      }
    }

    return NextResponse.json({
      success: true,
      anime: anime.slug,
      inserted,
      skipped: indexes.length - inserted,
      refreshed,
      maxStored,
      offset,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
