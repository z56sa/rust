import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { getSession } from "@/lib/session";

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
      parent_id text,
      author_name text NOT NULL,
      content text NOT NULL,
      is_spoiler boolean NOT NULL DEFAULT false,
      created_at bigint NOT NULL
    )
  `;
  await client`ALTER TABLE episode_comments ADD COLUMN IF NOT EXISTS parent_id text`;
  ready = true;
}

export async function GET(req: NextRequest) {
  await ensureTable();
  const session = await getSession();
  const slug = req.nextUrl.searchParams.get("slug")?.trim() || "";
  const ep = Number(req.nextUrl.searchParams.get("episode") || 1);
  if (!slug) return NextResponse.json({ comments: [], currentUserId: session?.id || null, isAdmin: session?.role === "admin" });
  const rows = await client<{
    id: string;
    user_id: string | null;
    parent_id: string | null;
    author_name: string;
    content: string;
    is_spoiler: boolean;
    created_at: string;
  }>`
    SELECT id, user_id, parent_id, author_name, content, is_spoiler, created_at
    FROM episode_comments
    WHERE anime_slug = ${slug} AND episode_number = ${ep}
    ORDER BY created_at DESC
    LIMIT 100
  `;
  return NextResponse.json({
    currentUserId: session?.id || null,
    isAdmin: session?.role === "admin",
    comments: rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      parentId: r.parent_id,
      authorName: r.author_name,
      content: r.content,
      isSpoiler: Boolean(r.is_spoiler),
      createdAt: Number(r.created_at),
      canDelete: Boolean(session && (session.role === "admin" || (r.user_id && r.user_id === session.id))),
    })),
  });
}

export async function POST(req: NextRequest) {
  await ensureTable();
  const session = await getSession();
  const body = await req.json().catch(() => ({}));
  const slug = String(body.slug || "").trim();
  const ep = Number(body.episode || 1);
  const parentId = body.parentId ? String(body.parentId).trim() : null;
  const content = String(body.content || "").trim().slice(0, 1000);
  const isSpoiler = Boolean(body.isSpoiler);
  const authorName = (session?.name || String(body.authorName || "").trim() || "زائر").slice(0, 40);

  if (!slug || !content) {
    return NextResponse.json({ ok: false, error: "اكتب تعليقك أولاً" }, { status: 400 });
  }
  const id = `cmt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const now = Date.now();
  await client`
    INSERT INTO episode_comments (id, anime_slug, episode_number, user_id, parent_id, author_name, content, is_spoiler, created_at)
    VALUES (${id}, ${slug}, ${ep}, ${session?.id || null}, ${parentId}, ${authorName}, ${content}, ${isSpoiler}, ${now})
  `;
  return NextResponse.json({
    ok: true,
    comment: {
      id,
      userId: session?.id || null,
      parentId,
      authorName,
      content,
      isSpoiler,
      createdAt: now,
      canDelete: Boolean(session),
    },
  });
}

export async function DELETE(req: NextRequest) {
  await ensureTable();
  const session = await getSession();
  if (!session) return NextResponse.json({ ok: false, error: "سجّل الدخول لحذف التعليق" }, { status: 401 });
  const id = req.nextUrl.searchParams.get("id")?.trim() || "";
  if (!id) return NextResponse.json({ ok: false, error: "Missing id" }, { status: 400 });

  const existing = await client<{ user_id: string | null }>`
    SELECT user_id FROM episode_comments WHERE id = ${id} LIMIT 1
  `;
  if (!existing.length) return NextResponse.json({ ok: false, error: "التعليق غير موجود" }, { status: 404 });
  if (session.role !== "admin" && existing[0].user_id !== session.id) {
    return NextResponse.json({ ok: false, error: "لا تملك صلاحية حذف هذا التعليق" }, { status: 403 });
  }

  await client`DELETE FROM episode_comments WHERE id = ${id} OR parent_id = ${id}`;
  return NextResponse.json({ ok: true });
}
