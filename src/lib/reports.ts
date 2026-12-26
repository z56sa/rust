import { client } from "@/db";

let tableReady = false;

// Lazily create the reports table so the first report/status request works on
// a fresh database without running a manual migration.
export async function ensureReportsTable() {
  if (tableReady) return;
  await client`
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
    )
  `;
  await client`ALTER TABLE reports ALTER COLUMN created_at SET DEFAULT now()::text`;
  tableReady = true;
}
