import { NextResponse } from "next/server";
import { client } from "@/db";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ loggedIn: false, notifications: [] });

  try {
    const rows = await client<{
      anime_slug: string;
      anime_title: string;
      poster: string;
      latest_ep: number;
      ep_title: string;
    }>`
      SELECT
        a.slug AS anime_slug,
        a.title AS anime_title,
        a.poster AS poster,
        e.number AS latest_ep,
        e.title AS ep_title
      FROM user_lists ul
      JOIN animes a ON a.id = ul.anime_id OR a.slug = ul.anime_id
      JOIN LATERAL (
        SELECT number, title
        FROM episodes
        WHERE anime_id = a.id
        ORDER BY number DESC
        LIMIT 1
      ) e ON true
      WHERE ul.user_id = ${session.id}
      ORDER BY e.number DESC
      LIMIT 12
    `;

    const seen = new Set<string>();
    const uniqueNotifications = [];
    for (const r of rows) {
      const key = `${r.anime_slug}:${r.latest_ep}`;
      if (seen.has(key)) continue;
      seen.add(key);
      uniqueNotifications.push({
        animeSlug: r.anime_slug,
        animeTitle: r.anime_title,
        poster: r.poster,
        episodeNumber: Number(r.latest_ep),
        episodeTitle: r.ep_title,
      });
    }

    return NextResponse.json({
      loggedIn: true,
      notifications: uniqueNotifications,
    });
  } catch (error) {
    console.error("notifications error:", error);
    return NextResponse.json({ loggedIn: true, notifications: [] });
  }
}
