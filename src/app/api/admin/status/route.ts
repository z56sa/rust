import { NextRequest, NextResponse } from "next/server";
import { client, readDb } from "@/db";
import { animes } from "@/db/schema";
import { sql } from "drizzle-orm";
import { authorizeAdmin } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function ping(name: string, fn: () => Promise<unknown>) {
  const start = Date.now();
  try {
    await fn();
    return { name, ok: true, ms: Date.now() - start };
  } catch (err) {
    return {
      name,
      ok: false,
      ms: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function GET(req: NextRequest) {
  const auth = await authorizeAdmin(req);
  if (auth.response) return auth.response;

  const [checks, cacheRow] = await Promise.all([
    Promise.all([
      ping("Supabase (Primary DB)", () => client`SELECT 1`),
      ping("Prisma Postgres (readDb)", () => readDb.select({ n: sql`1` }).from(animes).limit(1)),
      ping("Cloudflare Worker", async () => {
        const r = await fetch("https://rust-anime.hi423179.workers.dev/health", {
          signal: AbortSignal.timeout(5000),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
      }),
      ping("AniSkip API", async () => {
        const r = await fetch("https://api.aniskip.com/v2/skip-times/21/1?types=op&episodeLength=0", {
          signal: AbortSignal.timeout(5000),
        });
        if (!r.ok && r.status !== 404) throw new Error(`HTTP ${r.status}`);
      }),
    ]),
    client<{ count: number }>`SELECT count(*)::int AS count FROM stream_cache`.catch(() => [{ count: 0 }]),
  ]);

  return NextResponse.json({
    success: true,
    checks,
    streamCacheCount: Number(cacheRow[0]?.count || 0),
    checkedAt: new Date().toISOString(),
  });
}

export async function DELETE(req: NextRequest) {
  const auth = await authorizeAdmin(req);
  if (auth.response) return auth.response;

  try {
    await client`DELETE FROM stream_cache`;
    return NextResponse.json({ success: true, message: "تم مسح كاش روابط البث بنجاح" });
  } catch {
    return NextResponse.json({ success: false, error: "تعذر مسح الكاش" }, { status: 500 });
  }
}
