import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { authorizeAdmin } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Contact / broken-episode reports. Created lazily so the first report on a
// fresh database works without a manual migration.
let tableReady = false;
async function ensureTable() {
  if (tableReady) return;
  await client`
    CREATE TABLE IF NOT EXISTS reports (
      id text PRIMARY KEY,
      name text,
      email text,
      type text NOT NULL DEFAULT 'other',
      anime_slug text,
      episode_number text,
      message text NOT NULL,
      status text NOT NULL DEFAULT 'new',
      created_at text NOT NULL DEFAULT 'CURRENT_TIMESTAMP'
    )
  `;
  tableReady = true;
}

const ALLOWED_TYPES = new Set(["broken-video", "missing-episode", "wrong-anime", "suggestion", "other"]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const message = String(body.message || "").trim().slice(0, 4000);
    if (message.length < 5) {
      return NextResponse.json({ error: "الرجاء كتابة رسالة واضحة (5 أحرف على الأقل)" }, { status: 400 });
    }
    const email = String(body.email || "").trim().slice(0, 200);
    if (email && !EMAIL_RE.test(email)) {
      return NextResponse.json({ error: "البريد الإلكتروني غير صالح" }, { status: 400 });
    }
    const type = ALLOWED_TYPES.has(String(body.type)) ? String(body.type) : "other";
    const name = String(body.name || "").trim().slice(0, 120) || null;
    const animeSlug = String(body.animeSlug || "").trim().slice(0, 200) || null;
    const episodeNumber = String(body.episodeNumber ?? "").trim().slice(0, 20) || null;
    const id = `report_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    await ensureTable();
    await client`
      INSERT INTO reports (id, name, email, type, anime_slug, episode_number, message)
      VALUES (${id}, ${name}, ${email || null}, ${type}, ${animeSlug}, ${episodeNumber}, ${message})
    `;

    return NextResponse.json({ success: true, id, message: "تم إرسال البلاغ/الرسالة بنجاح، شكراً لك" });
  } catch (error) {
    console.error("Report POST error:", error);
    return NextResponse.json({ error: "تعذر إرسال الرسالة حالياً، حاول لاحقاً" }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const auth = await authorizeAdmin(req);
  if (auth.response) return auth.response;
  try {
    await ensureTable();
    const rows = await client`
      SELECT id, name, email, type, anime_slug AS "animeSlug", episode_number AS "episodeNumber",
             message, status, created_at AS "createdAt"
      FROM reports
      ORDER BY created_at DESC
      LIMIT 500
    `;
    return NextResponse.json({ success: true, reports: rows });
  } catch (error) {
    console.error("Report GET error:", error);
    return NextResponse.json({ error: "تعذر جلب البلاغات" }, { status: 500 });
  }
}
