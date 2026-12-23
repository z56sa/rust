import { NextRequest, NextResponse } from "next/server";
import { isMaintenanceAuthorized } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// GET /api/admin/relay-test?key=...&animeId=2051
// Diagnostic: checks the configured relay from the Render runtime and reports
// exactly what the relay/upstream answers.
export async function GET(request: NextRequest) {
  if (!isMaintenanceAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const animeId = request.nextUrl.searchParams.get("animeId") || "2051";
  const envBase = String(process.env.SLAYER_PROXY_URL || process.env.RELAY_URL || "").trim();
  const base = (envBase || "https://rust-anime.hi423179.workers.dev").replace(/\/+$/, "");
  const out: Record<string, unknown> = { base };
  for (const [name, path] of [
    ["health", "/health"],
    ["details", `/anime/get-anime-details?anime_id=${encodeURIComponent(animeId)}&fetch_episodes=Yes&more_info=No`],
    ["seed", "/google.php"],
  ] as const) {
    try {
      const res = await fetch(`${base}${path}`, {
        headers: {
          "Client-Id": "android-app2",
          "Client-Secret": "7befba6263cc14c90d2f1d6da2c5cf9b251bfbbd",
          Accept: "application/json",
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        },
        signal: AbortSignal.timeout(15000),
      });
      const body = await res.text();
      out[name] = {
        status: res.status,
        server: res.headers.get("server"),
        cfRay: res.headers.get("cf-ray"),
        type: res.headers.get("content-type"),
        body: body.replace(/\s+/g, " ").slice(0, 600),
      };
    } catch (error) {
      out[name] = { error: String(error) };
    }
  }
  return NextResponse.json(out);
}
