import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const malIdCache = new Map<string, number | null>();

async function resolveMalId(slug: string): Promise<number | null> {
  if (malIdCache.has(slug)) return malIdCache.get(slug) ?? null;
  const title = slug.replace(/-\d{4,6}$/, "").replace(/-/g, " ").trim();
  if (!title) return null;
  try {
    const res = await fetch(
      `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(title)}&limit=1`,
      { signal: AbortSignal.timeout(4000) }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const id = Number(data?.data?.[0]?.mal_id) || null;
    malIdCache.set(slug, id);
    return id;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const slug = req.nextUrl.searchParams.get("slug")?.trim() || "";
  const episode = Number(req.nextUrl.searchParams.get("episode") || 1);
  if (!slug || !Number.isFinite(episode)) {
    return NextResponse.json({ op: null, ed: null });
  }

  const malId = await resolveMalId(slug);
  if (!malId) return NextResponse.json({ op: null, ed: null });

  try {
    const res = await fetch(
      `https://api.aniskip.com/v2/skip-times/${malId}/${Math.floor(episode)}?types=op&types=ed&episodeLength=0`,
      { signal: AbortSignal.timeout(4000) }
    );
    if (!res.ok) return NextResponse.json({ op: null, ed: null });
    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    const op = results.find((r: any) => r.skipType === "op")?.interval;
    const ed = results.find((r: any) => r.skipType === "ed")?.interval;
    return NextResponse.json(
      {
        malId,
        op: op ? { start: op.startTime, end: op.endTime } : null,
        ed: ed ? { start: ed.startTime, end: ed.endTime } : null,
      },
      { headers: { "Cache-Control": "public, max-age=86400" } }
    );
  } catch {
    return NextResponse.json({ op: null, ed: null });
  }
}
