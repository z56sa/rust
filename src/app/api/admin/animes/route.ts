import { NextResponse } from "next/server";
import { db } from "@/db";
import { animes, episodes, episodeServers, downloadLinks } from "@/db/schema";
import { desc } from "drizzle-orm";
import { isBlockedSlug } from "@/lib/contentBlocklist";
import { authorizeAdmin } from "@/lib/session";

// GET /api/admin/animes - Fetch all animes with basic info
export async function GET(req: Request) {
  const auth = await authorizeAdmin(req);
  if (auth.response) return auth.response;
  try {
    const list = await db
      .select({
        id: animes.id,
        slug: animes.slug,
        title: animes.title,
        poster: animes.poster,
        rating: animes.rating,
        status: animes.status,
        type: animes.type,
      })
      .from(animes)
      .orderBy(desc(animes.createdAt));
    return NextResponse.json({ success: true, animes: list });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// POST /api/admin/animes - Create a new anime
export async function POST(req: Request) {
  const auth = await authorizeAdmin(req);
  if (auth.response) return auth.response;
  try {
    const body = await req.json();
    const {
      title,
      slug,
      japaneseTitle,
      synopsis,
      poster,
      banner,
      rating,
      genres,
      status,
      type,
      season,
      releaseYear,
      totalEpisodes,
      studio,
    } = body;

    if (!title || !slug || !poster || !banner) {
      return NextResponse.json(
        { success: false, error: "العنوان، الرابط التعريفي (Slug)، البوستر والبنر حقول مطلوبة" },
        { status: 400 }
      );
    }

    const normalizedSlug = slug.trim().toLowerCase().replace(/\s+/g, "-");
    if (isBlockedSlug(normalizedSlug)) {
      return NextResponse.json(
        { success: false, error: "هذا العنوان محظور ولا يمكن إضافته" },
        { status: 403 }
      );
    }

    const newAnimeId = `anime_${Date.now()}`;
    const genresArray = Array.isArray(genres)
      ? genres
      : typeof genres === "string"
      ? genres.split(",").map((g: string) => g.trim())
      : [];

    await db.insert(animes).values({
      id: newAnimeId,
      slug: normalizedSlug,
      title,
      japaneseTitle: japaneseTitle || null,
      synopsis: synopsis || null,
      poster,
      banner,
      rating: parseFloat(rating) || 0,
      genres: JSON.stringify(genresArray),
      status: status || "مستمر",
      type: type || "TV",
      season: season || null,
      releaseYear: releaseYear ? parseInt(releaseYear, 10) : new Date().getFullYear(),
      totalEpisodes: totalEpisodes || "?",
      studio: studio || null,
      views: 0,
    });

    return NextResponse.json({ success: true, id: newAnimeId });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
