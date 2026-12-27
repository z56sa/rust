import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { authorizeAdmin } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const auth = await authorizeAdmin(req);
  if (auth.response) return auth.response;

  const safeCount = async (fn: () => Promise<{ count: number }[]>) => {
    try {
      const r = await fn();
      return Number(r[0]?.count || 0);
    } catch {
      return 0;
    }
  };

  const [animes, episodes, users, comments, reports] = await Promise.all([
    safeCount(() => client`SELECT count(*)::int AS count FROM animes`),
    safeCount(() => client`SELECT count(*)::int AS count FROM episodes`),
    safeCount(() => client`SELECT count(*)::int AS count FROM users`),
    safeCount(() => client`SELECT count(*)::int AS count FROM episode_comments`),
    safeCount(() => client`SELECT count(*)::int AS count FROM reports WHERE status = 'new'`),
  ]);

  return NextResponse.json({
    success: true,
    stats: { animes, episodes, users, comments, newReports: reports },
  });
}
