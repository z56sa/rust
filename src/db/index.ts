import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

// PostgreSQL connection (Prisma Postgres / any standard Postgres server).
// The app used to import the Neon HTTP driver, which only works with Neon URLs.
// Prisma Postgres is reached over the standard wire protocol, so `pg` is used.
const candidates = [
  process.env.SUPABASE_DATABASE_URL,
  process.env.PRISMA_DATABASE_URL,
  process.env.DATABASE_URL,
  process.env.NEON_DATABASE_URL,
  process.env.PRISMA_DATABASE_URI,
].filter(Boolean) as string[];

const dbUrl = candidates.find(
  (url) => url.startsWith("postgres://") || url.startsWith("postgresql://")
);

if (!dbUrl) {
  throw new Error(
    "[DB] No PostgreSQL URL found! Set PRISMA_DATABASE_URL or DATABASE_URL (postgres://...) in environment variables."
  );
}

let host = "postgres";
try {
  host = new URL(dbUrl).hostname;
} catch {
  // keep generic label
}
console.log("[DB] Connecting to Postgres via:", host);

const isLocal =
  /@(localhost|127\.0\.0\.1)[:/]/.test(dbUrl) || /[?&]sslmode=disable(&|$)/.test(dbUrl);

type GlobalWithPool = typeof globalThis & { __rustAnimePgPool?: Pool };
const globalForPool = globalThis as GlobalWithPool;

const pool =
  globalForPool.__rustAnimePgPool ??
  new Pool({
    connectionString: dbUrl,
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
    max: Number(process.env.PG_POOL_MAX || 5),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
    allowExitOnIdle: true,
  });

if (!globalForPool.__rustAnimePgPool) {
  pool.on("error", (error) => {
    console.error("[DB] idle client error:", error.message);
  });
  globalForPool.__rustAnimePgPool = pool;
}

export const db = drizzle(pool, { schema });

// Optional read-split pool (Prisma Postgres handles heavy public reads when set,
// while Supabase stays primary for writes, auth, reports, settings, and sync).
const readUrl =
  process.env.PRISMA_DATABASE_URL && process.env.PRISMA_DATABASE_URL !== dbUrl
    ? process.env.PRISMA_DATABASE_URL
    : undefined;

const readPool =
  readUrl && (readUrl.startsWith("postgres://") || readUrl.startsWith("postgresql://"))
    ? new Pool({
        connectionString: readUrl,
        ssl: { rejectUnauthorized: false },
        max: Number(process.env.PG_READ_POOL_MAX || 4),
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 15_000,
        allowExitOnIdle: true,
      })
    : pool;

export const readDb = readPool === pool ? db : drizzle(readPool, { schema });

// Neon's `sql` export was a tagged template that returned rows directly.
// This compatible wrapper keeps existing raw queries working on `pg`.
export async function client<T = any>(
  strings: TemplateStringsArray,
  ...values: unknown[]
): Promise<T[]> {
  let text = "";
  const params: unknown[] = [];
  for (let i = 0; i < strings.length; i += 1) {
    text += strings[i];
    if (i < values.length) {
      params.push(values[i]);
      text += `$${params.length}`;
    }
  }
  const result = await pool.query(text, params);
  return result.rows as T[];
}

export { pool };
