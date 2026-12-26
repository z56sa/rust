import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { getSession, setSessionCookie } from "@/lib/session";
import { hashPassword } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PATCH(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ ok: false, error: "يجب تسجيل الدخول أولاً" }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const newName = typeof body.name === "string" ? body.name.trim().slice(0, 40) : "";
  const newPassword = typeof body.password === "string" ? body.password : "";

  if (!newName && !newPassword) {
    return NextResponse.json({ ok: false, error: "أدخل اسماً جديداً أو كلمة مرور جديدة" }, { status: 400 });
  }
  if (newPassword && newPassword.length < 8) {
    return NextResponse.json({ ok: false, error: "كلمة المرور يجب أن تكون 8 أحرف على الأقل" }, { status: 400 });
  }

  const updatedName = newName || session.name;
  if (newPassword) {
    const hash = hashPassword(newPassword);
    await client`UPDATE users SET name = ${updatedName}, password_hash = ${hash} WHERE id = ${session.id}`;
  } else {
    await client`UPDATE users SET name = ${updatedName} WHERE id = ${session.id}`;
  }

  const nextSession = { ...session, name: updatedName };
  const res = NextResponse.json({ ok: true, user: nextSession, message: "تم حفظ الإعدادات بنجاح" });
  setSessionCookie(res, nextSession, Boolean(session.remember));
  return res;
}
