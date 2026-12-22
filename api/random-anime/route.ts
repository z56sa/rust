import { NextRequest, NextResponse } from "next/server";
import { getRandomAnime } from "@/lib/animeService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// GET /api/random-anime?exclude=<slug>
// Returns a fresh random anime on every call. `exclude` prevents returning the
// one currently shown so consecutive clicks always land somewhere new.
export async function GET(req: NextRequest) {
  const exclude = req.nextUrl.searchParams.get("exclude") || undefined;
  const anime = await getRandomAnime(exclude);
  if (!anime) {
    return NextResponse.json(
      { success: false, error: "No anime available" },
      { status: 404 }
    );
  }
  return NextResponse.json(
    { success: true, ...anime },
    { headers: { "Cache-Control": "no-store" } }
  );
}
