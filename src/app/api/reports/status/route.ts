import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { ensureReportsTable } from "@/lib/reports";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Public report status lookup by report ID.
// The ID is returned to the visitor when they submit a report. We only expose
// non-sensitive tracking fields (never name/email/message).
const ID_RE = /^report_[A-Za-z0-9_]{6,80}$/;

export async function GET(req: NextRequest) {
  const id = String(req.nextUrl.searchParams.get("id") || "").trim();
  if (!id || !ID_RE.test(id)) {
    return NextResponse.json({ success: false, error: "رقم البلاغ غير صالح" }, { status: 400 });
  }
  try {
    await ensureReportsTable();
    const rows = await client`
      SELECT id, type, status, anime_slug AS "animeSlug",
             episode_number AS "episodeNumber", created_at AS "createdAt"
      FROM reports
      WHERE id = ${id}
      LIMIT 1
    `;
    if (!rows.length) {
      return NextResponse.json({ success: false, error: "لم يتم العثور على بلاغ بهذا الرقم" }, { status: 404 });
    }
    return NextResponse.json({ success: true, report: rows[0] });
  } catch (error) {
    console.error("Report status GET error:", error);
    return NextResponse.json(
      { success: false, error: "تعذر جلب حالة البلاغ حالياً، حاول لاحقاً" },
      { status: 500 }
    );
  }
}
