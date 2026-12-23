import type { MetadataRoute } from "next";
import { db } from "@/db";
import { animes, episodes } from "@/db/schema";
import { and, desc, eq, notInArray, sql } from "drizzle-orm";
import { BLOCKED_SLUGS } from "@/lib/contentBlocklist";

export const dynamic = "force-dynamic";

const BASE_URL = "https://rust-anime-53zy.onrender.com";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${BASE_URL}/`, changeFrequency: "daily", priority: 1.0 },
    { url: `${BASE_URL}/anime`, changeFrequency: "daily", priority: 0.9 },
    { url: `${BASE_URL}/movies`, changeFrequency: "daily", priority: 0.9 },
    { url: `${BASE_URL}/seasonal`, changeFrequency: "daily", priority: 0.8 },
    { url: `${BASE_URL}/schedule`, changeFrequency: "daily", priority: 0.8 },
    { url: `${BASE_URL}/genres`, changeFrequency: "weekly", priority: 0.7 },
    { url: `${BASE_URL}/contact`, changeFrequency: "monthly", priority: 0.4 },
    { url: `${BASE_URL}/privacy`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${BASE_URL}/terms`, changeFrequency: "yearly", priority: 0.2 },
  ];

  try {
    const animeRows = await db
      .select({
        slug: animes.slug,
      })
      .from(animes)
      .where(
        and(
          notInArray(animes.slug, BLOCKED_SLUGS),
          sql`exists (select 1 from episodes e where e.anime_id = animes.id)`
        )
      )
      .orderBy(desc(animes.views));

    const animeRoutes: MetadataRoute.Sitemap = animeRows.map((a) => ({
      url: `${BASE_URL}/anime/${a.slug}`,
      changeFrequency: "weekly",
      priority: 0.8,
    }));

    // Include recent/popular episodes up to 40,000 to stay within the 50,000 URL sitemap limit
    const episodeRows = await db
      .select({
        slug: animes.slug,
        number: episodes.number,
      })
      .from(episodes)
      .innerJoin(animes, eq(episodes.animeId, animes.id))
      .where(notInArray(animes.slug, BLOCKED_SLUGS))
      .orderBy(desc(episodes.createdAt))
      .limit(40000);

    const episodeRoutes: MetadataRoute.Sitemap = episodeRows.map((ep) => ({
      url: `${BASE_URL}/anime/${ep.slug}/watch/${ep.number}`,
      changeFrequency: "monthly",
      priority: 0.6,
    }));

    return [...staticRoutes, ...animeRoutes, ...episodeRoutes];
  } catch (error) {
    console.error("Failed to generate dynamic sitemap:", error);
    return staticRoutes;
  }
}
