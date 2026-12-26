// Backfill official anime posters.
//
// It walks the animes table, and for every row whose poster is missing or is a
// local placeholder it looks the title up on AniList first (GraphQL, by name)
// and then MyAnimeList through Jikan. Both APIs are rate-limited, so requests
// are spaced out and retried with a cooldown.
//
// Usage:
//   PRISMA_DATABASE_URL=postgres://... node scripts/update-posters.mjs
//   PRISMA_DATABASE_URL=... node scripts/update-posters.mjs --dry
//   PRISMA_DATABASE_URL=... node scripts/update-posters.mjs --all
//
// --dry  only report what would change (no DB writes)
// --all  re-resolve every row, not only placeholders
//
// Successful lookups are also written to src/data/animeExtraPosters.json so the
// site keeps the artwork even when the database is not reachable at build time.

import fs from "fs";
import path from "path";
import { resolveDatabaseUrl, createSql } from "./pg-client.mjs";

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has("--dry");
const ALL = args.has("--all");

const dbUrl = resolveDatabaseUrl();
if (!dbUrl) {
  console.error("Error: set PRISMA_DATABASE_URL (postgres://...) first.");
  process.exit(1);
}

const sql = createSql(dbUrl);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const EXTRA_PATH = path.join(process.cwd(), "src/data/animeExtraPosters.json");
const extraPosters = fs.existsSync(EXTRA_PATH)
  ? JSON.parse(fs.readFileSync(EXTRA_PATH, "utf8"))
  : {};

const isPlaceholder = (poster) => {
  const value = String(poster || "").trim();
  return (
    !value ||
    value.startsWith("/posters/") ||
    value.includes("logo.png") ||
    value.includes("undefined") ||
    value.includes("null")
  );
};

async function retry(fn, label, attempts = 3) {
  for (let i = 0; i < attempts; i++) {
    try {
      const result = await fn();
      if (result) return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (i === attempts - 1) console.error(`  ${label}: ${message}`);
    }
    await sleep(1500 * (i + 1));
  }
  return null;
}

async function searchAniList(title) {
  const query = `query ($search: String) {
    Page(perPage: 3) {
      media(search: $search, type: ANIME) {
        title { romaji english }
        coverImage { extraLarge large }
        seasonYear
      }
    }
  }`;
  return retry(async () => {
    const res = await fetch("https://graphql.anilist.co", {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "RustAnime/1.0" },
      body: JSON.stringify({ query, variables: { search: title } }),
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 429) throw new Error("AniList rate limit");
    if (!res.ok) throw new Error(`AniList HTTP ${res.status}`);
    const data = await res.json();
    const media = data?.data?.Page?.media?.[0];
    return media?.coverImage?.extraLarge || media?.coverImage?.large || null;
  }, `AniList "${title}"`);
}

async function searchJikan(title) {
  return retry(async () => {
    const res = await fetch(
      `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(title)}&limit=1`,
      {
        headers: { "User-Agent": "RustAnime/1.0" },
        signal: AbortSignal.timeout(20000),
      }
    );
    if (res.status === 429) throw new Error("Jikan rate limit");
    if (!res.ok) throw new Error(`Jikan HTTP ${res.status}`);
    const data = await res.json();
    const item = data?.data?.[0];
    return item?.images?.jpg?.large_image_url || item?.images?.jpg?.image_url || null;
  }, `Jikan "${title}"`);
}

async function main() {
  const rows = await sql`SELECT id, slug, title, poster FROM animes`;
  console.log(`Found ${rows.length} anime rows`);

  let checked = 0;
  let updated = 0;
  let skipped = 0;
  let unresolved = 0;

  for (const anime of rows) {
    if (!ALL && !isPlaceholder(anime.poster)) {
      skipped++;
      continue;
    }
    checked++;

    let poster = extraPosters[anime.slug] || null;
    let source = "extra map";

    if (!poster) {
      poster = await searchAniList(anime.title);
      source = "AniList";
      await sleep(800);
    }
    if (!poster) {
      poster = await searchJikan(anime.title);
      source = "Jikan";
      await sleep(1200);
    }

    if (!poster) {
      unresolved++;
      console.log(`[?] ${anime.title} (${anime.slug})`);
      continue;
    }

    if (poster === anime.poster) {
      skipped++;
      continue;
    }

    if (DRY_RUN) {
      console.log(`[dry] ${anime.title} (${anime.slug}) <- ${source}`);
    } else {
      await sql`UPDATE animes SET poster = ${poster} WHERE id = ${anime.id}`;
      console.log(`[+] ${anime.title} (${anime.slug}) <- ${source}`);
    }

    if (!poster.startsWith("http")) {
      // Local files are already shipped with the site.
    } else {
      extraPosters[anime.slug] = poster;
    }
    updated++;

    if (updated % 50 === 0) {
      fs.writeFileSync(EXTRA_PATH, JSON.stringify(extraPosters, null, 2) + "\n");
    }
  }

  fs.writeFileSync(EXTRA_PATH, JSON.stringify(extraPosters, null, 2) + "\n");

  console.log("\n=== Summary ===");
  console.log(`Checked: ${checked}`);
  console.log(`Updated: ${updated}`);
  console.log(`Skipped: ${skipped}`);
  console.log(`No poster found: ${unresolved}`);
  if (DRY_RUN) console.log("Dry run: database was not modified.");
}

main()
  .catch((error) => {
    console.error("Fatal error:", error);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
