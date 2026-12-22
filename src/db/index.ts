import { drizzle } from "drizzle-orm/neon-http";
import { neon } from "@neondatabase/serverless";
import * as schema from "./schema";

// v2: Neon PostgreSQL (migrated from Turso - 2026-11-28)
// Only accept PostgreSQL URLs. A leftover Turso/libsql DATABASE_URL used to be
// picked up here and crashed the Neon driver with a confusing error.
const candidates = [
  process.env.NEON_DATABASE_URL,
  process.env.DATABASE_URL,
  process.env.PRISMA_DATABASE_URI,
].filter(Boolean) as string[];

const dbUrl = candidates.find((url) =>
  url.startsWith("postgres://") || url.startsWith("postgresql://")
);

if (!dbUrl) {
  throw new Error(
    "[DB] No PostgreSQL URL found! Set NEON_DATABASE_URL (postgres://...) in environment variables."
  );
}

const safeDbUrl = dbUrl.replace(/:\/\/([^@]+)@/, "://***@");
console.log("[DB] Connecting to Neon via:", safeDbUrl.substring(0, 60) + "...");

const sql = neon(dbUrl);
export const db = drizzle(sql, { schema });
export { sql as client };
