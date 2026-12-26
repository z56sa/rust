#!/usr/bin/env node
/**
 * Import missing episodes from Anime Slayer into the PostgreSQL database.
 *
 * Anime Slayer numbers episodes sequentially (1..N) while the site shows the
 * real episode number taken from `episodes.title`. The importer therefore keeps
 * the existing offset: new episodes continue after the last stored episode.
 *
 * Usage:
 *   node scripts/import-episodes.mjs --slug=one-piece            # dry-run
 *   node scripts/import-episodes.mjs --slug=one-piece --apply
 *   node scripts/import-episodes.mjs --all --limit=50 --apply
 *
 * Environment:
 *   PRISMA_DATABASE_URL=postgres://...
 */

import { config } from "dotenv";
config({ path: ".env.local" });
config({ path: ".env" });

import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const { Client } = pg;

const SLAYER_CLIENT_ID = "android-app2";
const SLAYER_CLIENT_SECRET = "7befba6263cc14c90d2f1d6da2c5cf9b251bfbbd";
const SLAYER_BASE_URL = "https://anslayer.com/anime/public/";
const SLAYER_HEADERS = {
  "Client-Id": SLAYER_CLIENT_ID,
  "Client-Secret": SLAYER_CLIENT_SECRET,
  Accept: "application/json",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
};

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const all = args.includes("--all");
const slugArg = args.find((arg) => arg.startsWith("--slug="))?.slice("--slug=".length);
const limitArg = Number(args.find((arg) => arg.startsWith("--limit="))?.slice("--limit=".length) || 0);

const connectionString =
  process.env.PRISMA_DATABASE_URL ||
  process.env.DATABASE_URL ||
  process.env.NEON_DATABASE_URL ||
  process.env.PRISMA_DATABASE_URI;

if (!connectionString) {
  console.error("Missing PRISMA_DATABASE_URL (or DATABASE_URL) environment variable.");
  process.exit(1);
}

if (!/^postgres(ql)?:\/\//.test(connectionString)) {
  console.error("The database URL must start with postgres:// or postgresql://");
  process.exit(1);
}

if (!slugArg && !all) {
  console.error("Pass --slug=<slug> or --all.");
  process.exit(1);
}

const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const EXTENDED_ARABIC_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

function normalizeDigits(value) {
  return value
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_INDIC_DIGITS.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String(EXTENDED_ARABIC_DIGITS.indexOf(digit)));
}

function parseEpisodeNumber(title, fallback) {
  if (!title) return fallback;

  const text = normalizeDigits(String(title));
  const patterns = [
    /(?:الحلقة|الحلقات|حلقة)\s*(?:رقم)?\s*[:\-–—]?\s*(\d+(?:\.\d+)?)/i,
    /(?:episode|ep\.?)\s*(?:number|no\.?)?\s*[:\-–—]?\s*(\d+(?:\.\d+)?)/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match) continue;

    const raw = match[1];
    const value = Number(raw);
    const digitCount = raw.replace(/\D/g, "").length;

    if (!Number.isFinite(value) || value <= 0) continue;
    if (digitCount > 5 || value > 20000) continue;

    return value;
  }

  return fallback;
}

async function fetchSlayerEpisodes(animeId) {
  const res = await fetch(
    `${SLAYER_BASE_URL}anime/get-anime-details?anime_id=${animeId}&fetch_episodes=Yes&more_info=No`,
    { headers: SLAYER_HEADERS, signal: AbortSignal.timeout(30000) }
  );

  if (!res.ok) {
    throw new Error(`Anime Slayer returned ${res.status} for anime_id=${animeId}`);
  }

  const json = await res.json();
  const episodes = json.response?.episodes?.data || json.response?.episodes || [];

  return episodes
    .map((episode) => ({
      index: Number(episode.episode_number),
      slayerId: episode.episode_id,
    }))
    .filter((episode) => Number.isFinite(episode.index) && episode.index > 0)
    .sort((a, b) => a.index - b.index);
}

const slayerMap = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "src/data/animeSlayerMap.json"), "utf8")
);

function slugToAnimeId(slug) {
  return slayerMap[slug];
}

async function main() {
  const needsSsl = /neon\.tech|sslmode=require/i.test(connectionString);
  const client = new Client({
    connectionString,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
  });
  await client.connect();

  try {
    const animeQuery = slugArg
      ? "SELECT id, slug, title, poster FROM animes WHERE slug = $1"
      : "SELECT id, slug, title, poster FROM animes ORDER BY title";
    let animeRows = (await client.query(animeQuery, slugArg ? [slugArg] : [])).rows;

    if (animeRows.length === 0) {
      console.log(slugArg ? `No anime found with slug "${slugArg}".` : "No anime found.");
      return;
    }

    if (limitArg > 0) animeRows = animeRows.slice(0, limitArg);

    console.log(
      `${apply ? "APPLY" : "DRY-RUN"} mode | ${animeRows.length} anime to check`
    );

    let totalInserted = 0;
    let totalSkipped = 0;

    for (const anime of animeRows) {
      const slayerId = slugToAnimeId(anime.slug);
      if (!slayerId) {
        continue;
      }

      const stored = (
        await client.query(
          `SELECT number, title FROM episodes WHERE anime_id = $1 ORDER BY number ASC`,
          [anime.id]
        )
      ).rows;

      const maxStored = stored.length
        ? stored[stored.length - 1]
        : null;
      const maxStoredNumber = maxStored ? Number(maxStored.number) : 0;
      const maxRealNumber = maxStored
        ? parseEpisodeNumber(maxStored.title, maxStoredNumber)
        : 0;
      const offset = maxStored ? maxRealNumber - maxStoredNumber : 0;

      let slayerEpisodes;
      try {
        slayerEpisodes = await fetchSlayerEpisodes(slayerId);
      } catch (error) {
        console.log(`\n${anime.title} (${anime.slug}): skipped — ${error.message}`);
        continue;
      }

      const missing = slayerEpisodes.filter((episode) => episode.index > maxStoredNumber);
      if (missing.length === 0) {
        continue;
      }

      console.log(
        `\n${anime.title} (${anime.slug}): ${missing.length} new episode(s) ` +
          `(stored max ${maxStoredNumber}, slayer max ${slayerEpisodes[slayerEpisodes.length - 1].index})`
      );

      const existingNumbers = new Set(stored.map((row) => Number(row.number)));

      for (const episode of missing) {
        const realNumber = episode.index + offset;
        if (existingNumbers.has(episode.index)) {
          totalSkipped += 1;
          continue;
        }

        const id = `${anime.id}_slayer_${episode.index}`;
        const title = `الحلقة ${realNumber}`;

        if (missing.length <= 5) {
          console.log(`  + #${realNumber} (slayer index ${episode.index})`);
        }

        if (apply) {
          await client.query(
            `INSERT INTO episodes (id, anime_id, number, title, thumbnail, release_date, duration)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (id) DO UPDATE
               SET number = EXCLUDED.number,
                   title = EXCLUDED.title,
                   thumbnail = EXCLUDED.thumbnail`,
            [
              id,
              anime.id,
              // `number` stays the provider's sequential index; the real
              // episode number lives in the title and is shown by the UI.
              episode.index,
              title,
              anime.poster,
              new Date().toISOString().split("T")[0],
              "24 دقيقة",
            ]
          );
        }

        totalInserted += 1;
      }

      if (missing.length > 5) {
        console.log(`  ... ${missing.length - 5} more`);
      }

      await new Promise((resolve) => setTimeout(resolve, 300));
    }

    console.log("\n=== Summary ===");
    console.log(`Episodes ${apply ? "inserted" : "to insert"}: ${totalInserted}`);
    console.log(`Already present:       ${totalSkipped}`);
    if (!apply) console.log("\nDry-run only. Re-run with --apply to write the changes.");
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error("\nImport failed:", error);
  process.exit(1);
});
