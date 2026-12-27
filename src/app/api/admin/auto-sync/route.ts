import { NextResponse } from "next/server";
import { db } from "@/db";
import { animes, episodes, episodeServers } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { authorizeAdmin } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
  "Accept-Language": "ar,en;q=0.9",
};

function norm(value: string | null | undefined) {
  return String(value || "")
    .replace(/&#0*38;|&amp;/g, "and")
    .replace(/&#\d+;/g, " ")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function parseLatestEpisodes(html: string) {
  const seen = new Set<string>();
  const items: Array<{ title: string; normTitle: string; epNum: number; url: string }> = [];
  const re =
    /<a[^>]+href=["'](https?:\/\/[^"']+\/episode\/[^"']+)["'][^>]+class=["']overlay["'][^>]+aria-label=["']([^"']+)["']/gi;
  for (const m of html.matchAll(re)) {
    const url = m[1];
    const label = m[2];
    const epMatch = label.match(/الحلقة\s+(\d+(?:\.\d+)?)/);
    if (!epMatch) continue;
    const epNum = Number(epMatch[1]);
    const title = label
      .replace(/^انمي\s+/i, "")
      .replace(/\s*الحلقة\s+\d+(?:\.\d+)?.*$/i, "")
      .replace(/&#0*38;|&amp;/g, "&")
      .trim();
    if (!title || !Number.isFinite(epNum)) continue;
    const normTitle = norm(title);
    const key = `${normTitle}::${epNum}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ title, normTitle, epNum, url });
  }
  return items;
}

function parseWitAnimeEpisodes(html: string) {
  const seen = new Set<string>();
  const items: Array<{ title: string; normTitle: string; epNum: number; url: string }> = [];
  const re = /href=["'](https?:\/\/witanime\.site\/watch\/([^"'/]+)\/(\d+(?:\.\d+)?))["']/gi;
  for (const m of html.matchAll(re)) {
    const url = m[1];
    const slug = m[2];
    const epNum = Number(m[3]);
    if (!slug || !Number.isFinite(epNum)) continue;
    const normTitle = norm(slug);
    const key = `${normTitle}::${epNum}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ title: slug, normTitle, epNum, url });
  }
  return items;
}

// POST /api/admin/auto-sync
// Automatically fetches latest Arabic-subbed episodes from WitAnime & Anime4up.
export async function POST(req: Request) {
  const auth = await authorizeAdmin(req);
  if (auth.response) return auth.response;

  try {
    const witUrl = (process.env.WITANIME_URL || "https://witanime.site/").replace(/\/+$/, "") + "/";
    const baseUrl = (process.env.ANIME4UP_URL || "https://4x.xnvnex4.shop/").replace(/\/+$/, "") + "/";
    const latest: Array<{ title: string; normTitle: string; epNum: number; url: string }> = [];

    try {
      const witRes = await fetch(witUrl, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
      if (witRes.ok) latest.push(...parseWitAnimeEpisodes(await witRes.text()));
    } catch {}

    try {
      const res = await fetch(baseUrl, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
      if (res.ok) latest.push(...parseLatestEpisodes(await res.text()));
    } catch {}

    const allAnimes = await db
      .select({
        id: animes.id,
        slug: animes.slug,
        title: animes.title,
        japaneseTitle: animes.japaneseTitle,
      })
      .from(animes);

    const byNorm = new Map<string, (typeof allAnimes)[number]>();
    for (const a of allAnimes) {
      for (const k of [a.slug, a.title, a.japaneseTitle]) {
        const n = norm(k);
        if (n && !byNorm.has(n)) byNorm.set(n, a);
      }
    }

    let matched = 0;
    let existing = 0;
    let unmatched = 0;
    let serversSaved = 0;
    const added: string[] = [];

    for (const item of latest) {
      const anime = byNorm.get(item.normTitle);
      if (!anime) {
        unmatched++;
        continue;
      }
      matched++;

      const found = await db
        .select({ id: episodes.id })
        .from(episodes)
        .where(and(eq(episodes.animeId, anime.id), eq(episodes.number, item.epNum)))
        .limit(1);

      const targetEpId = found.length > 0 ? found[0].id : `${anime.id}_ep_${item.epNum}`;
      if (found.length > 0) {
        existing++;
      } else {
        await db
          .insert(episodes)
          .values({
            id: targetEpId,
            animeId: anime.id,
            number: item.epNum,
            title: `الحلقة ${item.epNum}`,
            duration: "24 دقيقة",
            isFiller: 0,
          })
          .onConflictDoNothing();
        added.push(`${anime.title} #${item.epNum}`);
      }

      if (item.url) {
        const hasSrv = await db
          .select({ id: episodeServers.id })
          .from(episodeServers)
          .where(eq(episodeServers.episodeId, targetEpId))
          .limit(1);
        if (hasSrv.length === 0) {
          try {
            const epRes = await fetch(item.url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
            if (epRes.ok) {
              const epHtml = await epRes.text();
              const megaMatch = epHtml.match(/href=["'](https?:\/\/(?:www\.)?megamax\.me\/[^"']+)["']/i);
              if (megaMatch?.[1]) {
                await db
                  .insert(episodeServers)
                  .values({
                    id: `${targetEpId}_megamax`,
                    episodeId: targetEpId,
                    name: "MegaMax (FHD)",
                    url: megaMatch[1],
                    quality: "1080p",
                  })
                  .onConflictDoNothing();
                serversSaved++;
              }
            }
          } catch {}
        }
      }
    }

    return NextResponse.json({
      success: true,
      source: baseUrl,
      latest: latest.length,
      matched,
      unmatched,
      existing,
      inserted: added.length,
      serversSaved,
      added,
    });
  } catch (error) {
    console.error("auto-sync error:", error);
    return NextResponse.json(
      { success: false, error: "حدث خطأ أثناء المزامنة التلقائية" },
      { status: 500 }
    );
  }
}
