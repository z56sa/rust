#!/usr/bin/env node
/**
 * Create the full RustAnime schema on a new Postgres/Neon database and copy
 * the rows from the last reachable snapshot (PRISMA_DATABASE_URL in .env).
 *
 * Usage:
 *   1. Put the new database connection string in .env as:
 *        TARGET_DATABASE_URL=postgresql://...
 *   2. Preview:
 *        node scripts/migrate-db.mjs --dry-run
 *   3. Copy:
 *        node scripts/migrate-db.mjs
 *
 * Source defaults to PRISMA_DATABASE_URL (old Prisma Postgres snapshot from
 * 2026-11-26). You can override with SOURCE_DATABASE_URL.
 *
 * The script is idempotent: tables use CREATE TABLE IF NOT EXISTS and rows use
 * ON CONFLICT DO NOTHING. Duplicate anime slugs in the source (legacy WitAnime
 * copies) are merged into the canonical row (the one with episodes) so the new
 * database can enforce the unique slug constraint from src/db/schema.ts.
 */
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");

function readEnv() {
  const env = {};
  const envPath = path.join(process.cwd(), ".env");
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const i = trimmed.indexOf("=");
      if (i <= 0) continue;
      let value = trimmed.slice(i + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      env[trimmed.slice(0, i).trim()] = value;
    }
  }
  return env;
}

const env = readEnv();
const sourceUrl =
  process.env.SOURCE_DATABASE_URL || env.SOURCE_DATABASE_URL || env.PRISMA_DATABASE_URL;
const targetUrl =
  process.env.TARGET_DATABASE_URL || env.TARGET_DATABASE_URL || env.NEW_DATABASE_URL;

if (!sourceUrl || !/^postgres(ql)?:\/\//.test(sourceUrl)) {
  console.error("Missing source database URL (PRISMA_DATABASE_URL / SOURCE_DATABASE_URL).");
  process.exit(1);
}
if (!targetUrl || !/^postgres(ql)?:\/\//.test(targetUrl)) {
  console.error(
    "Missing target database URL. Add TARGET_DATABASE_URL=postgresql://... to .env first."
  );
  process.exit(1);
}

function endpointKey(url) {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.pathname}`.toLowerCase();
  } catch {
    return url;
  }
}
if (endpointKey(sourceUrl) === endpointKey(targetUrl)) {
  console.error("Source and target point to the same database. Refusing to run.");
  process.exit(1);
}

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function makeClient(url) {
  const local =
    /@(localhost|127\.0\.0\.1)[:/]/.test(url) || /[?&]sslmode=disable(&|$)/.test(url);
  return new Client({
    connectionString: url,
    ssl: local ? false : { rejectUnauthorized: false },
    connectionTimeoutMillis: 20000,
  });
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS animes (
  id text PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  japanese_title text,
  synopsis text,
  poster text NOT NULL,
  banner text NOT NULL,
  rating double precision DEFAULT 0,
  genres text NOT NULL,
  status text NOT NULL DEFAULT 'مستمر',
  type text NOT NULL DEFAULT 'TV',
  season text,
  release_year integer,
  total_episodes text DEFAULT '?',
  studio text,
  trailer_url text,
  views integer DEFAULT 0,
  created_at text DEFAULT now()::text
);

CREATE TABLE IF NOT EXISTS episodes (
  id text PRIMARY KEY,
  anime_id text NOT NULL REFERENCES animes(id) ON DELETE CASCADE,
  number double precision NOT NULL,
  title text NOT NULL,
  thumbnail text,
  release_date text,
  duration text DEFAULT '24 دقيقة',
  is_filler integer DEFAULT 0,
  created_at text DEFAULT now()::text
);
CREATE INDEX IF NOT EXISTS episodes_anime_id_idx ON episodes (anime_id);
CREATE INDEX IF NOT EXISTS episodes_anime_number_idx ON episodes (anime_id, number);

CREATE TABLE IF NOT EXISTS episode_servers (
  id text PRIMARY KEY,
  episode_id text NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  name text NOT NULL,
  url text NOT NULL,
  quality text DEFAULT '1080p'
);
CREATE INDEX IF NOT EXISTS episode_servers_episode_id_idx ON episode_servers (episode_id);

CREATE TABLE IF NOT EXISTS download_links (
  id text PRIMARY KEY,
  episode_id text NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  name text NOT NULL,
  url text NOT NULL,
  quality text DEFAULT '1080p'
);
CREATE INDEX IF NOT EXISTS download_links_episode_id_idx ON download_links (episode_id);

CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  name text NOT NULL,
  role text NOT NULL DEFAULT 'user',
  avatar text,
  created_at text DEFAULT now()::text
);

CREATE TABLE IF NOT EXISTS user_lists (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  anime_id text NOT NULL,
  status text NOT NULL,
  created_at text DEFAULT now()::text
);
CREATE INDEX IF NOT EXISTS user_lists_user_idx ON user_lists (user_id);

CREATE TABLE IF NOT EXISTS reports (
  id text PRIMARY KEY,
  name text,
  email text,
  type text NOT NULL DEFAULT 'other',
  anime_slug text,
  episode_number text,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'new',
  created_at text NOT NULL DEFAULT now()::text
);

CREATE TABLE IF NOT EXISTS app_settings (
  key text PRIMARY KEY,
  value text NOT NULL
);
`;

const ANIME_COLUMNS = [
  "id",
  "slug",
  "title",
  "japanese_title",
  "synopsis",
  "poster",
  "banner",
  "rating",
  "genres",
  "status",
  "type",
  "season",
  "release_year",
  "total_episodes",
  "studio",
  "trailer_url",
  "views",
  "created_at",
];
const EPISODE_COLUMNS = [
  "id",
  "anime_id",
  "number",
  "title",
  "thumbnail",
  "release_date",
  "duration",
  "is_filler",
  "created_at",
];
const TABLE_ORDER = [
  "animes",
  "episodes",
  "episode_servers",
  "download_links",
  "users",
  "user_lists",
  "reports",
  "app_settings",
];

async function tableExists(client, table) {
  const r = await client.query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1`,
    [table]
  );
  return r.rows.length > 0;
}

async function tableColumns(client, table) {
  const r = await client.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
     ORDER BY ordinal_position`,
    [table]
  );
  return r.rows.map((row) => row.column_name);
}

async function fetchRows(client, table, columns) {
  const cols = columns.map(quoteIdent).join(", ");
  const res = await client.query(`SELECT ${cols} FROM ${quoteIdent(table)}`);
  return res.rows;
}

async function insertBatches(client, table, columns, rows, conflictClause) {
  if (!rows.length) return 0;
  const colSql = columns.map(quoteIdent).join(", ");
  const chunkSize = Math.min(500, Math.max(1, Math.floor(60000 / columns.length)));
  let inserted = 0;
  for (let offset = 0; offset < rows.length; offset += chunkSize) {
    const chunk = rows.slice(offset, offset + chunkSize);
    const values = [];
    const placeholders = chunk.map((row, rowIndex) => {
      const cells = columns.map((column, columnIndex) => {
        values.push(row[column] ?? null);
        return `$${rowIndex * columns.length + columnIndex + 1}`;
      });
      return `(${cells.join(", ")})`;
    });
    const res = await client.query(
      `INSERT INTO ${quoteIdent(table)} (${colSql}) VALUES ${placeholders.join(", ")} ${conflictClause}`,
      values
    );
    inserted += res.rowCount;
  }
  return inserted;
}

const source = makeClient(sourceUrl);
await source.connect();
let target = null;

try {
  console.log("Reading source snapshot...");
  const sourceHasEpisodes = await tableExists(source, "episodes");
  const sourceHasAnimes = await tableExists(source, "animes");
  if (!sourceHasAnimes) throw new Error("Source database has no animes table.");

  const animeRowsRaw = await fetchRows(source, "animes", ANIME_COLUMNS);
  const episodeCounts = new Map();
  if (sourceHasEpisodes) {
    const counts = await source.query(
      "SELECT anime_id, count(*)::int AS c FROM episodes GROUP BY anime_id"
    );
    for (const row of counts.rows) episodeCounts.set(row.anime_id, row.c);
  }

  // Merge duplicate slugs (legacy WitAnime copies) into the best row.
  const groups = new Map();
  for (const row of animeRowsRaw) {
    if (!groups.has(row.slug)) groups.set(row.slug, []);
    groups.get(row.slug).push(row);
  }
  const animeRows = [];
  const animeIdRemap = new Map();
  for (const [slug, list] of groups) {
    list.sort((a, b) => {
      const epsDiff = (episodeCounts.get(b.id) || 0) - (episodeCounts.get(a.id) || 0);
      if (epsDiff) return epsDiff;
      const dateDiff = String(a.created_at || "").localeCompare(String(b.created_at || ""));
      if (dateDiff) return dateDiff;
      return String(a.id).localeCompare(String(b.id));
    });
    const keeper = list[0];
    animeRows.push(keeper);
    for (const other of list.slice(1)) {
      animeIdRemap.set(other.id, keeper.id);
      console.log(
        `[dedupe] ${slug}: keep ${keeper.id} (${episodeCounts.get(keeper.id) || 0} eps), merge ${other.id} (${episodeCounts.get(other.id) || 0} eps)`
      );
    }
  }
  const keptAnimeIds = new Set(animeRows.map((row) => row.id));

  let episodeRows = [];
  if (sourceHasEpisodes) {
    const epCols = await tableColumns(source, "episodes");
    const cols = EPISODE_COLUMNS.filter((c) => epCols.includes(c));
    const raw = await fetchRows(source, "episodes", cols);
    episodeRows = raw
      .map((row) => ({
        ...row,
        anime_id: animeIdRemap.get(row.anime_id) || row.anime_id,
      }))
      .filter((row) => keptAnimeIds.has(row.anime_id));
  }
  const keptEpisodeIds = new Set(episodeRows.map((row) => row.id));

  const plan = [
    ["animes", animeRows],
    ["episodes", episodeRows],
  ];
  for (const table of ["episode_servers", "download_links", "users", "user_lists", "reports", "app_settings"]) {
    if (!(await tableExists(source, table))) continue;
    const cols = await tableColumns(source, table);
    let rows = await fetchRows(source, table, cols);
    if (table === "episode_servers" || table === "download_links") {
      rows = rows.filter((row) => keptEpisodeIds.has(row.episode_id));
    }
    plan.push([table, rows]);
  }

  console.log("Source row counts:");
  for (const [table, rows] of plan) console.log(`  ${table}: ${rows.length}`);

  if (dryRun) {
    console.log("Dry-run only. No changes were written to the target database.");
  } else {
    target = makeClient(targetUrl);
    await target.connect();
    console.log("Connected to target. Creating schema and copying...");
    await target.query("BEGIN");
    try {
      await target.query(SCHEMA_SQL);

      let total = 0;
      for (const table of TABLE_ORDER) {
        const entry = plan.find(([name]) => name === table);
        if (!entry) {
          console.log(`  [skip] ${table}: table absent in source`);
          continue;
        }
        const rows = entry[1];
        if (!rows.length) {
          console.log(`  [copy] ${table}: 0 rows`);
          continue;
        }
        const conflict = table === "app_settings" ? "ON CONFLICT (key) DO NOTHING" : "ON CONFLICT (id) DO NOTHING";
        const columns =
          table === "animes"
            ? ANIME_COLUMNS
            : table === "episodes"
              ? EPISODE_COLUMNS
              : Object.keys(rows[0]);
        // Intersect source columns with target columns (handles renamed/extra legacy columns).
        const targetCols = new Set(await tableColumns(target, table));
        const usableCols = columns.filter((c) => targetCols.has(c));
        const normalized = rows.map((row) => {
          const out = {};
          for (const c of usableCols) out[c] = row[c] ?? null;
          return out;
        });
        const inserted = await insertBatches(target, table, usableCols, normalized, conflict);
        total += inserted;
        console.log(`  [copy] ${table}: ${inserted}/${rows.length} inserted`);
      }
      await target.query("COMMIT");
      console.log(`Migration committed. Total inserted rows: ${total}`);

      const summary = await target.query(`
        SELECT 'animes' AS table, count(*)::int AS rows FROM animes
        UNION ALL SELECT 'episodes', count(*)::int FROM episodes
        UNION ALL SELECT 'episode_servers', count(*)::int FROM episode_servers
        UNION ALL SELECT 'download_links', count(*)::int FROM download_links
        UNION ALL SELECT 'users', count(*)::int FROM users
        UNION ALL SELECT 'user_lists', count(*)::int FROM user_lists
        UNION ALL SELECT 'reports', count(*)::int FROM reports
        UNION ALL SELECT 'app_settings', count(*)::int FROM app_settings
        ORDER BY 1
      `);
      console.log("Target row counts:");
      for (const row of summary.rows) console.log(`  ${row.table}: ${row.rows}`);
    } catch (error) {
      await target.query("ROLLBACK").catch(() => {});
      throw error;
    }
  }
} finally {
  await source.end().catch(() => {});
  if (target) await target.end().catch(() => {});
}
