import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Same maintenance key used by the other admin endpoints.
const SECRET_KEY = "rust-fix-2026";
const RELAY_KEY = "slayer_relay_url";

let tableReady = false;

async function ensureTable() {
  if (tableReady) return;
  await client`CREATE TABLE IF NOT EXISTS app_settings (key text PRIMARY KEY, value text NOT NULL)`;
  tableReady = true;
}

// GET /api/admin/relay
// Returns the current Anime Slayer relay URL (public information).
export async function GET() {
  try {
    await ensureTable();
    const rows = await client`SELECT value FROM app_settings WHERE key = ${RELAY_KEY}`;
    return NextResponse.json({ url: rows?.[0]?.value || null });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ url: null, error: message });
  }
}

// POST /api/admin/relay?key=rust-fix-2026  { "url": "https://...trycloudflare.com" }
// The local relay script calls this whenever its tunnel URL changes so the
// deployed player keeps using a reachable egress without a redeploy.
export async function POST(req: NextRequest) {
  if (req.nextUrl.searchParams.get("key") !== SECRET_KEY) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { url?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const url = typeof body.url === "string" ? body.url.trim().replace(/\/+$/, "") : "";
  if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(url)) {
    return NextResponse.json({ error: "A valid https URL is required" }, { status: 400 });
  }

  try {
    await ensureTable();
    await client`INSERT INTO app_settings (key, value) VALUES (${RELAY_KEY}, ${url}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
    return NextResponse.json({ ok: true, url });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
