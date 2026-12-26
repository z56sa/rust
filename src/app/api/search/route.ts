import { NextRequest, NextResponse } from "next/server";
import { readDb as db } from "@/db";
import { animes } from "@/db/schema";
import { like, or, and, notInArray, sql } from "drizzle-orm";
import { posterFor } from "@/lib/animeService";
import { BLOCKED_SLUGS } from "@/lib/contentBlocklist";

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q")?.trim() || "";
  if (!q) {
    return NextResponse.json({ results: [] });
  }

  try {
    const list = await db
      .select({
        id: animes.id,
        slug: animes.slug,
        title: animes.title,
        japaneseTitle: animes.japaneseTitle,
        poster: animes.poster,
        rating: animes.rating,
        status: animes.status,
        type: animes.type,
        releaseYear: animes.releaseYear
      })
      .from(animes)
      .where(
        and(
          or(
            like(animes.title, `%${q}%`),
            like(animes.slug, `%${q}%`),
            like(animes.japaneseTitle, `%${q}%`)
          ),
          notInArray(animes.slug, BLOCKED_SLUGS),
          sql`exists (select 1 from episodes e where e.anime_id = animes.id)`
        )
      )
      .limit(60);

    const ql = q.toLowerCase();
    const relevance = (item: (typeof list)[number]) => {
      const title = String(item.title || "").toLowerCase();
      const jp = String(item.japaneseTitle || "").toLowerCase();
      const slug = String(item.slug || "").toLowerCase();
      if (title === ql) return 0;
      if (title.startsWith(ql)) return 1;
      if (title.includes(ql)) return 2;
      if (jp.includes(ql)) return 3;
      if (slug.includes(ql)) return 4;
      return 5;
    };

    // Show every matching season/part (a franchise can have 20+ entries)
    // instead of cutting the suggestions off at 10, most relevant first and
    // then in release order so "Attack on Titan" lists all its seasons.
    const sorted = [...list].sort(
      (a, b) =>
        relevance(a) - relevance(b) ||
        (a.releaseYear ?? 9999) - (b.releaseYear ?? 9999) ||
        String(a.title || "").localeCompare(String(b.title || ""))
    );

    return NextResponse.json({
      results: sorted.slice(0, 40).map((item) => ({
        ...item,
        poster: posterFor(item.slug, item.poster),
      })),
    });
  } catch (err: any) {
    return NextResponse.json({ results: [], error: err.message }, { status: 500 });
  }
}
