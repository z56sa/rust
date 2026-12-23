import { NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { verifyPassword } from "@/lib/auth";
import { setSessionCookie } from "@/lib/session";

export async function POST(req: Request) {
  try {
    const { email, password, rememberMe } = await req.json();

    if (!email || !password) {
      return NextResponse.json({ error: "الرجاء إدخال البريد الإلكتروني وكلمة المرور" }, { status: 400 });
    }

    const trimmedEmail = String(email).trim().toLowerCase();
    const userList = await db.select().from(users).where(eq(users.email, trimmedEmail)).limit(1);

    if (userList.length === 0) {
      return NextResponse.json({ error: "البريد الإلكتروني أو كلمة المرور غير صحيحة" }, { status: 401 });
    }

    const user = userList[0];
    const isValid = verifyPassword(String(password), user.passwordHash);

    if (!isValid) {
      return NextResponse.json({ error: "البريد الإلكتروني أو كلمة المرور غير صحيحة" }, { status: 401 });
    }

    const sessionData = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role === "admin" ? "admin" : "user",
      avatar: user.avatar || "/avatars/02.png",
      remember: Boolean(rememberMe),
    };

    const response = NextResponse.json({
      success: true,
      user: sessionData,
      message: "تم تسجيل الدخول بنجاح",
    });

    setSessionCookie(response, sessionData, Boolean(rememberMe));
    return response;
  } catch (error: any) {
    console.error("Login error:", error);
    return NextResponse.json({ error: "حدث خطأ في الخادم" }, { status: 500 });
  }
}
