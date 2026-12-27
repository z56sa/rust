import { NextRequest, NextResponse } from "next/server";
import { getRandomAnime } from "@/lib/animeService";
import { readDb } from "@/db";
import { animes } from "@/db/schema";
import { and, ilike, ne, notInArray, sql } from "drizzle-orm";
import { BLOCKED_SLUGS } from "@/lib/contentBlocklist";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// GET /api/random-anime?exclude=<slug>&genre=<genre>
// Returns a fresh random anime on every call. `exclude` prevents returning the
// one currently shown so consecutive clicks always land somewhere new.
export async function GET(req: NextRequest) {
  const exclude = req.nextUrl.searchParams.get("exclude") || undefined;
  const genre = req.nextUrl.searchParams.get("genre")?.trim() || "";

  if (genre) {
    try {
      const conditions = [
        ilike(animes.genres, `%${genre}%`),
        sql`EXISTS (SELECT 1 FROM episodes e WHERE e.anime_id = ${animes.id})`,
      ];
      if (exclude) conditions.push(ne(animes.slug, exclude));
      if (BLOCKED_SLUGS.length > 0) conditions.push(notInArray(animes.slug, BLOCKED_SLUGS));
      const rows = await readDb
        .select({ slug: animes.slug, title: animes.title })
        .from(animes)
        .where(and(...conditions))
        .orderBy(sql`RANDOM()`)
        .limit(1);
      if (rows[0]?.slug) {
        return NextResponse.json(
          { success: true, ...rows[0] },
          { headers: { "Cache-Control": "no-store" } }
        );
      }
    } catch {
      // Fall back to default random anime picker below.
    }
  }

  const anime = await getRandomAnime(exclude);
  if (!anime) {
    return NextResponse.json(
      { success: false, error: "No anime available" },
      { status: 404 }
    );
  }
  return NextResponse.json(
    { success: true, ...anime },
    { headers: { "Cache-Control": "no-store" } }
  );
}
