import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { getSessionFromRequest } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

let ready = false;
async function ensureTable() {
  if (ready) return;
  await client`
    CREATE TABLE IF NOT EXISTS episode_comments (
      id text PRIMARY KEY,
      anime_slug text NOT NULL,
      episode_number double precision NOT NULL,
      user_id text,
      author_name text NOT NULL,
      content text NOT NULL,
      is_spoiler boolean NOT NULL DEFAULT false,
      created_at bigint NOT NULL
    )
  `;
  ready = true;
}

export async function GET(req: NextRequest) {
  await ensureTable();
  const slug = req.nextUrl.searchParams.get("slug")?.trim() || "";
  const ep = Number(req.nextUrl.searchParams.get("episode") || 1);
  if (!slug) return NextResponse.json({ comments: [] });
  const rows = await client<{
    id: string;
    author_name: string;
    content: string;
    is_spoiler: boolean;
    created_at: string;
  }>`
    SELECT id, author_name, content, is_spoiler, created_at
    FROM episode_comments
    WHERE anime_slug = ${slug} AND episode_number = ${ep}
    ORDER BY created_at DESC
    LIMIT 50
  `;
  return NextResponse.json({
    comments: rows.map((r) => ({
      id: r.id,
      authorName: r.author_name,
      content: r.content,
      isSpoiler: Boolean(r.is_spoiler),
      createdAt: Number(r.created_at),
    })),
  });
}

export async function POST(req: NextRequest) {
  await ensureTable();
  const session = await getSessionFromRequest(req);
  const body = await req.json().catch(() => ({}));
  const slug = String(body.slug || "").trim();
  const ep = Number(body.episode || 1);
  const content = String(body.content || "").trim().slice(0, 1000);
  const isSpoiler = Boolean(body.isSpoiler);
  const authorName = (session?.name || String(body.authorName || "").trim() || "زائر").slice(0, 40);

  if (!slug || !content) {
    return NextResponse.json({ ok: false, error: "اكتب تعليقك أولاً" }, { status: 400 });
  }
  const id = `cmt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const now = Date.now();
  await client`
    INSERT INTO episode_comments (id, anime_slug, episode_number, user_id, author_name, content, is_spoiler, created_at)
    VALUES (${id}, ${slug}, ${ep}, ${session?.id || null}, ${authorName}, ${content}, ${isSpoiler}, ${now})
  `;
  return NextResponse.json({
    ok: true,
    comment: { id, authorName, content, isSpoiler, createdAt: now },
  });
}
