import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Same maintenance key used by the other admin endpoints.
const SECRET_KEY = "rust-fix-2026";
const MAP_KEY = "slayer_anime_map";

let tableReady = false;

async function ensureTable() {
  if (tableReady) return;
  await client`CREATE TABLE IF NOT EXISTS app_settings (key text PRIMARY KEY, value text NOT NULL)`;
  tableReady = true;
}

async function readMap(): Promise<Record<string, string>> {
  try {
    const rows = await client`SELECT value FROM app_settings WHERE key = ${MAP_KEY}`;
    if (!rows?.[0]?.value) return {};
    const parsed = JSON.parse(String(rows[0].value));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, string>;
  } catch {
    return {};
  }
}

function isSlug(value: string) {
  return /^[a-z0-9][a-z0-9-]*$/.test(value) && value.length <= 200;
}

function isProviderId(value: unknown) {
  return /^\d{1,10}$/.test(String(value ?? ""));
}

// GET /api/admin/slayer-map
// Returns the runtime mappings discovered by the sync script (JSON object).
export async function GET() {
  try {
    await ensureTable();
    const map = await readMap();
    return NextResponse.json({ success: true, count: Object.keys(map).length, map });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

// POST /api/admin/slayer-map?key=rust-fix-2026
// Body: { slug: "aoashi-season-2", id: 13426 }
//    or { entries: { "aoashi-season-2": "13426", ... } }
// The sync script stores every trusted match here so the deployed player can
// resolve the stream without a redeploy or a loose title search.
export async function POST(req: NextRequest) {
  if (req.nextUrl.searchParams.get("key") !== SECRET_KEY) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { slug?: unknown; id?: unknown; entries?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const updates: Record<string, string> = {};

  if (body.entries && typeof body.entries === "object" && !Array.isArray(body.entries)) {
    for (const [slug, id] of Object.entries(body.entries as Record<string, unknown>)) {
      if (isSlug(slug) && isProviderId(id)) updates[slug] = String(id);
    }
  }

  const slug = typeof body.slug === "string" ? body.slug.trim() : "";
  if (slug) {
    if (!isSlug(slug) || !isProviderId(body.id)) {
      return NextResponse.json(
        { success: false, error: "A valid slug and numeric id are required" },
        { status: 400 }
      );
    }
    updates[slug] = String(body.id);
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json(
      { success: false, error: "No valid mapping was provided" },
      { status: 400 }
    );
  }

  try {
    await ensureTable();
    const current = await readMap();
    const merged = { ...current, ...updates };
    const value = JSON.stringify(merged);
    await client`
      INSERT INTO app_settings (key, value) VALUES (${MAP_KEY}, ${value})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
    `;

    return NextResponse.json({
      success: true,
      saved: Object.keys(updates).length,
      count: Object.keys(merged).length,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
