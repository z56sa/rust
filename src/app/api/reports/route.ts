import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { authorizeAdmin } from "@/lib/session";
import { ensureReportsTable } from "@/lib/reports";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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

    await ensureReportsTable();
    const createdAt = new Date().toISOString();
    await client`
      INSERT INTO reports (id, name, email, type, anime_slug, episode_number, message, created_at)
      VALUES (${id}, ${name}, ${email || null}, ${type}, ${animeSlug}, ${episodeNumber}, ${message}, ${createdAt})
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
    await ensureReportsTable();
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

const ALLOWED_STATUSES = new Set(["new", "in_progress", "resolved"]);

export async function PATCH(req: NextRequest) {
  const auth = await authorizeAdmin(req);
  if (auth.response) return auth.response;
  try {
    const body = await req.json();
    const id = String(body.id || "").trim();
    const status = String(body.status || "").trim();
    if (!id || !ALLOWED_STATUSES.has(status)) {
      return NextResponse.json({ error: "بيانات البلاغ غير صالحة" }, { status: 400 });
    }
    await ensureReportsTable();
    const rows = await client`
      UPDATE reports SET status = ${status}
      WHERE id = ${id}
      RETURNING id, status
    `;
    if (!rows.length) {
      return NextResponse.json({ error: "البلاغ غير موجود" }, { status: 404 });
    }
    return NextResponse.json({ success: true, report: rows[0] });
  } catch (error) {
    console.error("Report PATCH error:", error);
    return NextResponse.json({ error: "تعذر تحديث حالة البلاغ" }, { status: 500 });
  }
}
