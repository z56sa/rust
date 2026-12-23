import { NextResponse } from "next/server";
import { db } from "@/db";
import { animes, userLists } from "@/db/schema";
import { and, desc, eq, ne } from "drizzle-orm";
import { posterFor } from "@/lib/animeService";
import { getSession } from "@/lib/session";

const ALLOWED_STATUSES = new Set(["watching", "completed", "plan", "favorite"]);

export async function GET(req: Request) {
  try {
    const session = await getSession();
    if (!session) {
      const { searchParams } = new URL(req.url);
      if (searchParams.get("animeId")) {
        return NextResponse.json({ authenticated: false, status: null, isFavorite: false });
      }
      return NextResponse.json({ authenticated: false, list: [] });
    }

    const { searchParams } = new URL(req.url);
    const animeId = searchParams.get("animeId");
    const userId = session.id;

    if (animeId) {
      const records = await db
        .select()
        .from(userLists)
        .where(
          and(eq(userLists.userId, userId), eq(userLists.animeId, animeId))
        );

      const statusItem = records.find((row) => row.status !== "favorite");
      const isFav = records.some((row) => row.status === "favorite");

      return NextResponse.json({
        authenticated: true,
        status: statusItem?.status || null,
        isFavorite: isFav,
      });
    }

    const rows = await db
      .select({
        listId: userLists.id,
        userId: userLists.userId,
        animeId: userLists.animeId,
        status: userLists.status,
        createdAt: userLists.createdAt,
        aId: animes.id,
        aSlug: animes.slug,
        aTitle: animes.title,
        aPoster: animes.poster,
        aRating: animes.rating,
        aReleaseYear: animes.releaseYear,
        aType: animes.type,
      })
      .from(userLists)
      .innerJoin(animes, eq(userLists.animeId, animes.id))
      .where(eq(userLists.userId, userId))
      .orderBy(desc(userLists.createdAt));

    const listWithAnime = rows.map((row) => ({
      id: row.listId,
      userId: row.userId,
      animeId: row.animeId,
      status: row.status,
      createdAt: row.createdAt,
      anime: {
        id: row.aId,
        slug: row.aSlug,
        title: row.aTitle,
        poster: posterFor(row.aSlug, row.aPoster),
        rating: row.aRating,
        releaseYear: row.aReleaseYear,
        type: row.aType,
      },
    }));

    return NextResponse.json({ authenticated: true, list: listWithAnime });
  } catch (error: any) {
    console.error("List GET error:", error);
    return NextResponse.json({ error: "حدث خطأ في الخادم" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "يجب تسجيل الدخول أولاً" }, { status: 401 });
    }
    const userId = session.id;
    const body = await req.json();
    const { animeId, status, isFavoriteToggle } = body;

    if (!animeId || typeof animeId !== "string") {
      return NextResponse.json({ error: "animeId مطلوب" }, { status: 400 });
    }

    const animeExists = await db
      .select({ id: animes.id })
      .from(animes)
      .where(eq(animes.id, animeId))
      .limit(1);
    if (!animeExists.length) {
      return NextResponse.json({ error: "الأنمي غير موجود" }, { status: 404 });
    }

    if (isFavoriteToggle) {
      const existingFav = await db
        .select({ id: userLists.id })
        .from(userLists)
        .where(
          and(
            eq(userLists.userId, userId),
            eq(userLists.animeId, animeId),
            eq(userLists.status, "favorite")
          )
        )
        .limit(1);

      if (existingFav.length > 0) {
        await db
          .delete(userLists)
          .where(
            and(
              eq(userLists.userId, userId),
              eq(userLists.animeId, animeId),
              eq(userLists.status, "favorite")
            )
          );
        return NextResponse.json({ success: true, isFavorite: false });
      }

      const id = `fav_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      await db.insert(userLists).values({
        id,
        userId,
        animeId,
        status: "favorite",
      });
      return NextResponse.json({ success: true, isFavorite: true });
    }

    if (typeof status === "string") {
      if (status !== "none" && status !== "remove" && !ALLOWED_STATUSES.has(status)) {
        return NextResponse.json({ error: "حالة غير صالحة" }, { status: 400 });
      }
      await db
        .delete(userLists)
        .where(
          and(
            eq(userLists.userId, userId),
            eq(userLists.animeId, animeId),
            ne(userLists.status, "favorite")
          )
        );

      if (status !== "none" && status !== "remove" && status !== "favorite") {
        const id = `list_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        await db.insert(userLists).values({
          id,
          userId,
          animeId,
          status,
        });
      }

      return NextResponse.json({
        success: true,
        status: status === "none" || status === "remove" ? null : status,
      });
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("List POST error:", error);
    return NextResponse.json({ error: "حدث خطأ في الخادم" }, { status: 500 });
  }
}
