import type { MetadataRoute } from "next";
import { readDb } from "@/db";
import { animes } from "@/db/schema";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://rust-anime-53zy.onrender.com").replace(/\/+$/, "");
  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${baseUrl}/`, changeFrequency: "hourly", priority: 1 },
    { url: `${baseUrl}/anime`, changeFrequency: "daily", priority: 0.9 },
    { url: `${baseUrl}/movies`, changeFrequency: "daily", priority: 0.8 },
    { url: `${baseUrl}/seasonal`, changeFrequency: "daily", priority: 0.9 },
    { url: `${baseUrl}/schedule`, changeFrequency: "daily", priority: 0.8 },
  ];

  try {
    const rows = await readDb.select({ slug: animes.slug }).from(animes).limit(1000);
    const animeRoutes: MetadataRoute.Sitemap = rows.map((r) => ({
      url: `${baseUrl}/anime/${r.slug}`,
      changeFrequency: "weekly",
      priority: 0.7,
    }));
    return [...staticRoutes, ...animeRoutes];
  } catch {
    return staticRoutes;
  }
}
