import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { isBlockedSlug } from "@/lib/contentBlocklist";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Same maintenance key used by the other admin endpoints.
const SECRET_KEY = "rust-fix-2026";
const SLIDES_KEY = "hero_slides";
const MAX_SLIDES = 10;

let tableReady = false;

async function ensureTable() {
  if (tableReady) return;
  await client`CREATE TABLE IF NOT EXISTS app_settings (key text PRIMARY KEY, value text NOT NULL)`;
  tableReady = true;
}

type Slide = {
  index?: number;
  title?: unknown;
  fullTitle?: unknown;
  slug?: unknown;
  banner?: unknown;
  type?: unknown;
  rating?: unknown;
  year?: unknown;
  episodes?: unknown;
  status?: unknown;
  genres?: unknown;
  synopsis?: unknown;
};

function isHttp(value: unknown) {
  return typeof value === "string" && /^https:\/\//.test(value);
}

function sanitize(input: unknown): Slide[] | null {
  if (!Array.isArray(input)) return null;
  const slides: Slide[] = [];
  for (const raw of input.slice(0, MAX_SLIDES)) {
    const slide = raw as Slide;
    const slug = typeof slide.slug === "string" ? slide.slug.trim() : "";
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug) || slug.length > 200) continue;
    if (isBlockedSlug(slug)) continue;
    if (typeof slide.title !== "string" || !slide.title.trim()) continue;
    if (!isHttp(slide.banner)) continue;
    slides.push({
      index: slides.length + 1,
      title: slide.title.trim(),
      fullTitle:
        typeof slide.fullTitle === "string" ? slide.fullTitle.trim() : slide.title.trim(),
      slug,
      banner: slide.banner,
      type: typeof slide.type === "string" ? slide.type : "TV",
      rating: Number(slide.rating) || 0,
      year: Number(slide.year) || 0,
      episodes: typeof slide.episodes === "string" ? slide.episodes : null,
      status: typeof slide.status === "string" ? slide.status : "مستمر",
      genres: typeof slide.genres === "string" ? slide.genres : "",
      synopsis: typeof slide.synopsis === "string" ? slide.synopsis : "",
    });
  }
  return slides.length > 0 ? slides : null;
}

async function readSlides(): Promise<Slide[]> {
  try {
    const rows = await client`SELECT value FROM app_settings WHERE key = ${SLIDES_KEY}`;
    if (!rows?.[0]?.value) return [];
    return sanitize(JSON.parse(String(rows[0].value))) || [];
  } catch {
    return [];
  }
}

// GET /api/admin/hero-slides
// Returns the slides the relay last published for the homepage hero.
export async function GET() {
  try {
    await ensureTable();
    const slides = await readSlides();
    return NextResponse.json({ success: true, count: slides.length, slides });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

// POST /api/admin/hero-slides?key=rust-fix-2026
// Body: { slides: [{ title, slug, banner, ... }] }
// The relay publishes the top currently-airing shows here every 30 minutes so
// the homepage never shows a finished series in the hero strip.
export async function POST(req: NextRequest) {
  if (req.nextUrl.searchParams.get("key") !== SECRET_KEY) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { slides?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const slides = sanitize(body?.slides);
  if (!slides) {
    return NextResponse.json(
      { success: false, error: "At least one valid slide is required" },
      { status: 400 }
    );
  }

  try {
    await ensureTable();
    const value = JSON.stringify(slides);
    await client`
      INSERT INTO app_settings (key, value) VALUES (${SLIDES_KEY}, ${value})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
    `;
    return NextResponse.json({ success: true, count: slides.length, slides });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
