import { NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { hashPassword } from "@/lib/auth";
import { setSessionCookie } from "@/lib/session";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: Request) {
  try {
    const { name, email, password } = await req.json();

    if (!email || !password) {
      return NextResponse.json({ error: "الرجاء إدخال البريد الإلكتروني وكلمة المرور" }, { status: 400 });
    }

    const trimmedEmail = String(email).trim().toLowerCase();
    if (!EMAIL_RE.test(trimmedEmail)) {
      return NextResponse.json({ error: "البريد الإلكتروني غير صالح" }, { status: 400 });
    }
    if (String(password).length < 8) {
      return NextResponse.json({ error: "كلمة المرور يجب أن تكون 8 أحرف على الأقل" }, { status: 400 });
    }

    const existing = await db.select().from(users).where(eq(users.email, trimmedEmail)).limit(1);
    if (existing.length > 0) {
      return NextResponse.json({ error: "البريد الإلكتروني مسجل بالفعل" }, { status: 400 });
    }

    const id = "user_" + Date.now();
    const passwordHash = hashPassword(String(password));
    // The very first registered account bootstraps the site owner as admin.
    // Every later self-registration is a normal user; existing normal accounts
    // are promoted deliberately from the admin screen (oldest account when no
    // admin exists) or with scripts/promote-admin.mjs.
    const anyUser = await db.select({ id: users.id }).from(users).limit(1);
    const role = anyUser.length === 0 ? "admin" : "user";
    const userName = String(name || "").trim() || "مستخدم جديد";

    await db.insert(users).values({
      id,
      email: trimmedEmail,
      passwordHash,
      name: userName,
      role,
    });

    const sessionData = {
      id,
      email: trimmedEmail,
      name: userName,
      role,
      remember: true,
    };

    const response = NextResponse.json({
      success: true,
      user: sessionData,
      message: role === "admin" ? "تم إنشاء الحساب كأول مشرف للموقع" : "تم إنشاء الحساب بنجاح",
    });

    setSessionCookie(response, sessionData, true);
    return response;
  } catch (error: any) {
    console.error("Register error:", error);
    return NextResponse.json({ error: "حدث خطأ أثناء إنشاء الحساب" }, { status: 500 });
  }
}
