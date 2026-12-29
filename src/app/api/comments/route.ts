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
  await client`ALTER TABLE episode_comments ADD COLUMN IF NOT EXISTS likes integer NOT NULL DEFAULT 0`;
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
    author_avatar: string | null;
    content: string;
    is_spoiler: boolean;
    likes: number;
    created_at: string;
  }>`
    SELECT c.id, c.user_id, c.parent_id, c.author_name, u.avatar AS author_avatar, c.content, c.is_spoiler, c.likes, c.created_at
    FROM episode_comments c
    LEFT JOIN users u ON u.id = c.user_id
    WHERE c.anime_slug = ${slug} AND c.episode_number = ${ep}
    ORDER BY c.created_at DESC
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
      authorAvatar: r.author_avatar || null,
      content: r.content,
      isSpoiler: Boolean(r.is_spoiler),
      likes: Number(r.likes || 0),
      createdAt: Number(r.created_at),
      canDelete: Boolean(session && (session.role === "admin" || (r.user_id && r.user_id === session.id))),
    })),
  });
}

const SPOILER_RE =
  /(مات|ماتت|يموت|تموت|يموتون|قتل|تقتل|يقتل|انقتل|قتلوا|الخائن|خائن|خيانة|النهاية|في النهاية|حرق|المانجا|يخون|تخون|\bdies\b|\bdied\b|\bdead\b|\bdeath\b|\bkilled\b|\bkills\b|\bbetrays\b|\bbetrayal\b|\bspoiler\b|\bmanga\b|\bending\b)/i;

async function detectSpoilerWithGemini(slug: string, episode: number, content: string): Promise<boolean> {
  if (SPOILER_RE.test(content)) return true;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return false;
  try {
    const prompt = `You are an anime spoiler detector. Does this comment contain a plot spoiler, twist, death, betrayal, ending, or future event for anime "${slug}" episode ${episode}? Answer strictly YES or NO.\nComment: ${content}`;
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(4000),
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0, maxOutputTokens: 5 },
        }),
      }
    );
    if (!res.ok) return false;
    const data = await res.json();
    const answer = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || "").trim().toUpperCase();
    return answer.startsWith("YES");
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  await ensureTable();
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ ok: false, error: "يجب تسجيل الدخول أولاً لإضافة تعليق" }, { status: 401 });
  }
  const body = await req.json().catch(() => ({}));
  const slug = String(body.slug || "").trim();
  const ep = Number(body.episode || 1);
  const parentId = body.parentId ? String(body.parentId).trim() : null;
  const content = String(body.content || "").trim().slice(0, 1000);
  const isSpoiler = Boolean(body.isSpoiler) || (await detectSpoilerWithGemini(slug, ep, content));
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
  let authorAvatar: string | null = null;
  if (session?.id) {
    const uRows = await client<{ avatar: string | null }>`SELECT avatar FROM users WHERE id = ${session.id} LIMIT 1`;
    authorAvatar = uRows[0]?.avatar || null;
  }

  return NextResponse.json({
    ok: true,
    comment: {
      id,
      userId: session?.id || null,
      parentId,
      authorName,
      authorAvatar,
      content,
      isSpoiler,
      likes: 0,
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

export async function PATCH(req: NextRequest) {
  await ensureTable();
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ ok: false, error: "يجب تسجيل الدخول أولاً" }, { status: 401 });
  }
  const body = await req.json().catch(() => ({}));
  const id = String(body.id || "").trim();
  const action = String(body.action || "spoiler");
  if (!id) return NextResponse.json({ ok: false, error: "Missing id" }, { status: 400 });
  if (action === "like") {
    const rows = await client<{ likes: number }>`
      UPDATE episode_comments SET likes = likes + 1 WHERE id = ${id} RETURNING likes
    `;
    return NextResponse.json({ ok: true, likes: Number(rows[0]?.likes || 0) });
  }
  await client`UPDATE episode_comments SET is_spoiler = true WHERE id = ${id}`;
  return NextResponse.json({ ok: true });
}
