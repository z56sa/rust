import { NextResponse } from "next/server";
import { client } from "@/db";
import { getSession, setSessionCookie } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// First-admin bootstrap.
//
// Self-registration never grants admin by email; the very first registered
// account gets admin in /api/auth/register. If the site already has accounts
// but no admin (the old state), the oldest registered account may claim admin
// after logging in. This avoids needing shell access or a hardcoded email, and
// locks itself forever as soon as an admin exists.
export async function GET() {
  try {
    const admins = await client`SELECT id FROM users WHERE role = 'admin' LIMIT 1`;
    if (admins.length > 0) {
      return NextResponse.json({ success: true, hasAdmin: true, canClaim: false });
    }
    const session = await getSession();
    const oldest = await client`
      SELECT id FROM users ORDER BY created_at ASC, id ASC LIMIT 1
    `;
    const oldestId = oldest[0]?.id || null;
    return NextResponse.json({
      success: true,
      hasAdmin: false,
      hasUsers: Boolean(oldestId),
      canClaim: Boolean(session && oldestId && session.id === oldestId),
    });
  } catch (error) {
    console.error("Admin bootstrap GET error:", error);
    return NextResponse.json(
      { success: false, hasAdmin: false, canClaim: false, error: "تعذر الوصول إلى قاعدة البيانات حالياً (تحقق من اتصال قاعدة البيانات)" },
      { status: 503 }
    );
  }
}

export async function POST() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ success: false, error: "سجّل الدخول أولاً" }, { status: 401 });
  }
  try {
    const admins = await client`SELECT id FROM users WHERE role = 'admin' LIMIT 1`;
    if (admins.length > 0) {
      return NextResponse.json(
        { success: false, error: "يوجد حساب مشرف بالفعل. سجّل الدخول بحساب المشرف." },
        { status: 409 }
      );
    }
    const oldest = await client`
      SELECT id FROM users ORDER BY created_at ASC, id ASC LIMIT 1
    `;
    if (!oldest.length) {
      return NextResponse.json({ success: false, error: "لا يوجد حساب مسجل بعد" }, { status: 404 });
    }
    if (oldest[0].id !== session.id) {
      return NextResponse.json(
        { success: false, error: "هذا الحساب ليس أقدم حساب مسجل. سجّل الدخول بأقدم حساب لتفعيله كمشرف." },
        { status: 403 }
      );
    }
    const rows = await client`
      UPDATE users SET role = 'admin' WHERE id = ${session.id}
      RETURNING id, email, name, role, avatar
    `;
    if (!rows.length) {
      return NextResponse.json({ success: false, error: "الحساب غير موجود" }, { status: 404 });
    }
    const row = rows[0];
    const user = {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name || session.name || ""),
      role: "admin" as const,
      avatar: typeof row.avatar === "string" ? row.avatar : session.avatar,
      remember: session.remember ?? true,
    };
    const response = NextResponse.json({ success: true, user });
    setSessionCookie(response, user, user.remember);
    return response;
  } catch (error) {
    console.error("Admin bootstrap POST error:", error);
    return NextResponse.json(
      { success: false, error: "تعذر الوصول إلى قاعدة البيانات حالياً (تحقق من اتصال قاعدة البيانات)" },
      { status: 503 }
    );
  }
}
