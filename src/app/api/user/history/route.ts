import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { getSessionFromRequest } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

let ready = false;
async function ensureTable() {
  if (ready) return;
  await client`
    CREATE TABLE IF NOT EXISTS watch_history (
      id text PRIMARY KEY,
      user_id text NOT NULL,
      anime_slug text NOT NULL,
      anime_title text NOT NULL,
      episode_number double precision NOT NULL,
      thumbnail text,
      updated_at bigint NOT NULL
    )
  `;
  await client`CREATE UNIQUE INDEX IF NOT EXISTS watch_history_user_slug_idx ON watch_history (user_id, anime_slug)`;
  ready = true;
}

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ history: [] });
  await ensureTable();
  const rows = await client<{
    anime_slug: string;
    anime_title: string;
    episode_number: number;
    thumbnail: string | null;
    updated_at: string;
  }>`
    SELECT anime_slug, anime_title, episode_number, thumbnail, updated_at
    FROM watch_history
    WHERE user_id = ${session.id}
    ORDER BY updated_at DESC
    LIMIT 12
  `;
  return NextResponse.json({
    history: rows.map((r) => ({
      animeSlug: r.anime_slug,
      animeTitle: r.anime_title,
      episodeNumber: Number(r.episode_number),
      thumbnail: r.thumbnail || "",
      timestamp: Number(r.updated_at),
    })),
  });
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  await ensureTable();
  const body = await req.json().catch(() => ({}));
  const animeSlug = String(body.animeSlug || "").trim();
  const animeTitle = String(body.animeTitle || animeSlug).trim();
  const episodeNumber = Number(body.episodeNumber);
  const thumbnail = String(body.thumbnail || "").trim();
  if (!animeSlug || !Number.isFinite(episodeNumber)) {
    return NextResponse.json({ ok: false, error: "Invalid payload" }, { status: 400 });
  }
  const now = Date.now();
  const id = `${session.id}_${animeSlug}`;
  await client`
    INSERT INTO watch_history (id, user_id, anime_slug, anime_title, episode_number, thumbnail, updated_at)
    VALUES (${id}, ${session.id}, ${animeSlug}, ${animeTitle}, ${episodeNumber}, ${thumbnail}, ${now})
    ON CONFLICT (user_id, anime_slug)
    DO UPDATE SET
      anime_title = EXCLUDED.anime_title,
      episode_number = EXCLUDED.episode_number,
      thumbnail = EXCLUDED.thumbnail,
      updated_at = EXCLUDED.updated_at
  `;
  return NextResponse.json({ ok: true });
}
