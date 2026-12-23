import { NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getSession, setSessionCookie } from "@/lib/session";

export async function POST(req: Request) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "يجب تسجيل الدخول أولاً" }, { status: 401 });
    }

    const { name, avatar } = await req.json();

    const updateData: { name?: string; avatar?: string } = {};
    if (name && typeof name === "string" && name.trim()) {
      updateData.name = name.trim().slice(0, 80);
    }
    if (avatar && typeof avatar === "string") {
      const value = avatar.trim();
      if (!value.startsWith("/avatars/") && !/^https:\/\//.test(value)) {
        return NextResponse.json({ error: "رابط الصورة غير صالح" }, { status: 400 });
      }
      updateData.avatar = value;
    }

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json({ error: "لا توجد بيانات للتعديل" }, { status: 400 });
    }

    await db.update(users).set(updateData).where(eq(users.id, session.id));

    const updatedSession = {
      ...session,
      ...(updateData.name ? { name: updateData.name } : {}),
      ...(updateData.avatar ? { avatar: updateData.avatar } : {}),
    };

    const response = NextResponse.json({
      success: true,
      user: updatedSession,
      message: "تم تحديث البيانات بنجاح",
    });

    setSessionCookie(response, updatedSession, session.remember !== false);
    return response;
  } catch (error: any) {
    console.error("Profile update error:", error);
    return NextResponse.json({ error: "حدث خطأ في الخادم" }, { status: 500 });
  }
}
