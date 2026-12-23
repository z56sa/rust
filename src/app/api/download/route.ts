import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Download endpoint for an episode. Resolves the same Anime Slayer stream as
 * the player (via the internal debug resolver) and proxies the media with an
 * `attachment` header so the browser saves the file instead of opening it.
 * Range requests are forwarded, so download managers and resume work.
 */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const slug = (p.get("slug") || "").trim();
  const ep = (p.get("ep") || "1").trim();
  const real = (p.get("real") || ep).trim();
  if (!slug || !/^[a-z0-9-]{1,200}$/i.test(slug)) {
    return NextResponse.json({ error: "رابط غير صالح" }, { status: 400 });
  }

  let streamUrl = "";
  try {
    const resolver = new URL("/api/player", req.nextUrl.origin);
    for (const key of ["slug", "ep", "real", "t", "ty", "y"]) {
      const value = p.get(key);
      if (value) resolver.searchParams.set(key, value);
    }
    resolver.searchParams.set("debug", "1");
    const res = await fetch(resolver, {
      cache: "no-store",
      headers: { cookie: req.headers.get("cookie") || "" },
      signal: AbortSignal.timeout(45000),
    });
    const data = await res.json().catch(() => ({}));
    if (data?.success && typeof data.result === "string" && /^https?:\/\//.test(data.result)) {
      streamUrl = data.result;
    }
  } catch (error) {
    console.error("Download resolve error:", error);
  }

  if (!streamUrl) {
    return NextResponse.json({ error: "لا يتوفر رابط تحميل مباشر لهذه الحلقة حالياً" }, { status: 404 });
  }

  const headers: Record<string, string> = {};
  const range = req.headers.get("range");
  if (range) headers.Range = range;

  try {
    const upstream = await fetch(streamUrl, { headers, cache: "no-store" });
    if (!upstream.ok && upstream.status !== 206) {
      return NextResponse.json({ error: "تعذر جلب ملف الحلقة من المصدر" }, { status: 502 });
    }
    const safeName = `${slug}-ep${real}`.replace(/[^a-z0-9._-]/gi, "_");
    const out = new Headers();
    out.set("Content-Type", upstream.headers.get("content-type") || "video/mp4");
    out.set("Content-Disposition", `attachment; filename="${safeName}.mp4"`);
    out.set("Accept-Ranges", "bytes");
    out.set("Cache-Control", "private, no-store");
    for (const name of ["content-length", "content-range"]) {
      const value = upstream.headers.get(name);
      if (value) out.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers: out });
  } catch (error) {
    console.error("Download proxy error:", error);
    return NextResponse.json({ error: "تعذر تحميل الملف حالياً" }, { status: 502 });
  }
}
