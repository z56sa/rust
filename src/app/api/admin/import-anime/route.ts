import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { animes } from "@/db/schema";
import { authorizeAdmin } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function toSlug(s: string) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// GET /api/admin/import-anime?q=Spirit+Circle
// Searches AniList for anime not yet added to our database.
export async function GET(req: NextRequest) {
  const auth = await authorizeAdmin(req);
  if (auth.response) return auth.response;

  const q = req.nextUrl.searchParams.get("q")?.trim() || "";
  if (!q) return NextResponse.json({ results: [] });

  const query = `
    query ($search: String) {
      Page(page: 1, perPage: 8) {
        media(type: ANIME, search: $search, isAdult: false) {
          id
          title { romaji english native }
          description(asHtml: false)
          coverImage { large extraLarge }
          bannerImage
          averageScore
          seasonYear
          episodes
          status
          format
          genres
          studios(isMain: true) { nodes { name } }
        }
      }
    }
  `;

  try {
    const res = await fetch("https://graphql.anilist.co", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables: { search: q } }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return NextResponse.json({ results: [] });
    const data = await res.json();
    const media = Array.isArray(data?.data?.Page?.media) ? data.data.Page.media : [];
    const results = media.map((m: any) => ({
      anilistId: m.id,
      title: m.title?.english || m.title?.romaji || "Unknown",
      japaneseTitle: m.title?.romaji || m.title?.native || "",
      slug: toSlug(m.title?.romaji || m.title?.english || `anime-${m.id}`),
      poster: m.coverImage?.extraLarge || m.coverImage?.large || "",
      banner: m.bannerImage || m.coverImage?.extraLarge || m.coverImage?.large || "",
      synopsis: String(m.description || "").replace(/<[^>]+>/g, "").trim().slice(0, 600),
      rating: m.averageScore ? Number((m.averageScore / 10).toFixed(1)) : 7.5,
      releaseYear: m.seasonYear || null,
      totalEpisodes: m.episodes ? String(m.episodes) : "?",
      status: m.status === "RELEASING" ? "مستمر" : "مكتمل",
      type: m.format || "TV",
      genres: Array.isArray(m.genres) ? m.genres.join(", ") : "",
      studio: m.studios?.nodes?.[0]?.name || "",
    }));
    return NextResponse.json({ results });
  } catch {
    return NextResponse.json({ results: [] });
  }
}

// POST /api/admin/import-anime
// Inserts the selected AniList anime directly into the database in one click.
export async function POST(req: NextRequest) {
  const auth = await authorizeAdmin(req);
  if (auth.response) return auth.response;

  const body = await req.json().catch(() => ({}));
  const slug = toSlug(body.slug || body.title || "");
  if (!slug || !body.title || !body.poster) {
    return NextResponse.json({ success: false, error: "بيانات الأنمي ناقصة" }, { status: 400 });
  }

  const id = `ani_${body.anilistId || Date.now()}`;
  await db
    .insert(animes)
    .values({
      id,
      slug,
      title: String(body.title).trim(),
      japaneseTitle: String(body.japaneseTitle || body.title).trim(),
      synopsis: String(body.synopsis || "").trim(),
      poster: String(body.poster).trim(),
      banner: String(body.banner || body.poster).trim(),
      rating: Number(body.rating) || 7.5,
      genres: JSON.stringify(
        String(body.genres || "")
          .split(",")
          .map((g) => g.trim())
          .filter(Boolean)
      ),
      status: body.status === "مستمر" ? "مستمر" : "مكتمل",
      type: String(body.type || "TV"),
      releaseYear: body.releaseYear ? Number(body.releaseYear) : null,
      totalEpisodes: String(body.totalEpisodes || "?"),
      studio: String(body.studio || "").trim() || null,
    })
    .onConflictDoNothing();

  return NextResponse.json({ success: true, anime: { id, slug, title: body.title } });
}
