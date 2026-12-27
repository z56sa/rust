import { NextRequest, NextResponse } from "next/server";
import { readDb } from "@/db";
import { animes } from "@/db/schema";
import { and, desc, eq, gte, ilike, notInArray, or } from "drizzle-orm";
import { BLOCKED_SLUGS } from "@/lib/contentBlocklist";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const q = sp.get("q")?.trim() || "";
  const genre = sp.get("genre")?.trim() || "";
  const status = sp.get("status")?.trim() || "";
  const type = sp.get("type")?.trim() || "";
  const year = Number(sp.get("year") || 0);
  const minRating = Number(sp.get("minRating") || 0);
  const sort = sp.get("sort") || "rating";

  try {
    const conditions = [];
    if (BLOCKED_SLUGS.length > 0) {
      conditions.push(notInArray(animes.slug, BLOCKED_SLUGS));
    }
    if (q) {
      conditions.push(
        or(
          ilike(animes.title, `%${q}%`),
          ilike(animes.japaneseTitle, `%${q}%`),
          ilike(animes.slug, `%${q}%`)
        )
      );
    }
    if (genre) conditions.push(ilike(animes.genres, `%${genre}%`));
    if (status) conditions.push(eq(animes.status, status));
    if (type) conditions.push(eq(animes.type, type));
    if (Number.isFinite(year) && year > 1950) conditions.push(eq(animes.releaseYear, year));
    if (Number.isFinite(minRating) && minRating > 0) conditions.push(gte(animes.rating, minRating));

    const orderBy =
      sort === "newest"
        ? desc(animes.releaseYear)
        : sort === "views"
          ? desc(animes.views)
          : desc(animes.rating);

    const rows = await readDb
      .select({
        id: animes.id,
        slug: animes.slug,
        title: animes.title,
        poster: animes.poster,
        rating: animes.rating,
        status: animes.status,
        type: animes.type,
        releaseYear: animes.releaseYear,
        totalEpisodes: animes.totalEpisodes,
      })
      .from(animes)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(orderBy)
      .limit(48);

    return NextResponse.json({ success: true, count: rows.length, items: rows });
  } catch (err) {
    console.error("discover error:", err);
    return NextResponse.json({ success: false, count: 0, items: [] }, { status: 500 });
  }
}
