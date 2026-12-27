import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { authorizeAdmin } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const auth = await authorizeAdmin(req);
  if (auth.response) return auth.response;

  try {
    const rows = await client<{
      id: string;
      anime_slug: string;
      episode_number: number;
      author_name: string;
      content: string;
      is_spoiler: boolean;
      likes: number;
      created_at: string;
    }>`
      SELECT id, anime_slug, episode_number, author_name, content, is_spoiler, likes, created_at
      FROM episode_comments
      ORDER BY created_at DESC
      LIMIT 100
    `;
    return NextResponse.json({
      success: true,
      comments: rows.map((r) => ({
        id: r.id,
        animeSlug: r.anime_slug,
        episodeNumber: Number(r.episode_number),
        authorName: r.author_name,
        content: r.content,
        isSpoiler: Boolean(r.is_spoiler),
        likes: Number(r.likes || 0),
        createdAt: Number(r.created_at),
      })),
    });
  } catch (error) {
    console.error("admin comments error:", error);
    return NextResponse.json({ success: true, comments: [] });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await authorizeAdmin(req);
  if (auth.response) return auth.response;

  const id = req.nextUrl.searchParams.get("id")?.trim() || "";
  if (!id) return NextResponse.json({ success: false, error: "Missing id" }, { status: 400 });

  await client`DELETE FROM episode_comments WHERE id = ${id} OR parent_id = ${id}`;
  return NextResponse.json({ success: true });
}
