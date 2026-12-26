#!/usr/bin/env node
/**
 * Catalogue hygiene:
 *  1. Remove duplicate episode rows with the same (anime_id, number), keeping
 *     the newest Arabic-titled row (or the newest row when titles are equal).
 *  2. Reconcile animes.total_episodes with the real number of stored episodes
 *     for titles that have at least one episode.
 *
 * Usage: node scripts/cleanup-catalog.mjs [--apply]
 */

import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";

const apply = process.argv.includes("--apply");
const env = {};
for (const line of fs.readFileSync(path.join(process.cwd(), ".env"), "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i > 0) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
}
const dbUrl = env.PRISMA_DATABASE_URL || env.DATABASE_URL || env.NEON_DATABASE_URL;
if (!dbUrl) throw new Error("PRISMA_DATABASE_URL / DATABASE_URL not found in .env");

const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await client.connect();

try {
  const dupStats = (await client.query(`
    SELECT count(*)::int AS duplicate_groups,
           coalesce(sum(c - 1), 0)::int AS extra_rows
    FROM (
      SELECT anime_id, number, count(*) AS c
      FROM episodes GROUP BY anime_id, number HAVING count(*) > 1
    ) x
  `)).rows[0];
  console.log("Duplicate episode groups:", dupStats.duplicate_groups, "extra rows:", dupStats.extra_rows);

  const mismatch = (await client.query(`
    SELECT count(*)::int AS mismatched
    FROM animes a
    WHERE EXISTS (SELECT 1 FROM episodes e WHERE e.anime_id = a.id)
      AND coalesce(a.total_episodes, '') <> (SELECT count(*)::text FROM episodes e WHERE e.anime_id = a.id)
  `)).rows[0].mismatched;
  console.log("Animes with mismatched total_episodes:", mismatch);

  if (!apply) {
    console.log("Dry-run only. Re-run with --apply to write changes.");
  } else {
    await client.query("BEGIN");
    try {
      const deleted = await client.query(`
        WITH ranked AS (
          SELECT e.id,
                 row_number() OVER (
                   PARTITION BY e.anime_id, e.number
                   ORDER BY (e.title ILIKE 'الحلقة%') DESC,
                            (e.title !~* '^Episode') DESC,
                            (e.thumbnail IS NOT NULL) DESC,
                            (e.release_date IS NOT NULL) DESC,
                            e.created_at DESC NULLS LAST,
                            e.id DESC
                 ) AS rn
          FROM episodes e
        )
        DELETE FROM episodes e
        USING ranked r
        WHERE e.id = r.id AND r.rn > 1
      `);
      console.log("Deleted duplicate episodes:", deleted.rowCount);

      const updated = await client.query(`
        UPDATE animes a
        SET total_episodes = c.cnt::text
        FROM (
          SELECT anime_id, count(*) AS cnt
          FROM episodes GROUP BY anime_id
        ) c
        WHERE c.anime_id = a.id
          AND coalesce(a.total_episodes, '') <> c.cnt::text
      `);
      console.log("Updated total_episodes rows:", updated.rowCount);

      await client.query("COMMIT");
      console.log("Cleanup committed.");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
} finally {
  await client.end();
}
