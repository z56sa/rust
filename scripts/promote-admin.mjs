#!/usr/bin/env node
/**
 * Promote an existing registered account to admin (or demote to user).
 * Admin rights are never granted automatically by email; run this deliberately.
 *
 * Usage:
 *   node scripts/promote-admin.mjs user@example.com          # promote
 *   node scripts/promote-admin.mjs user@example.com --user   # demote
 */

import fs from "node:fs";
import path from "node:path";
import { resolveDatabaseUrl, createSql } from "./pg-client.mjs";

const email = (process.argv[2] || "").trim().toLowerCase();
if (!email) {
  console.error("Usage: node scripts/promote-admin.mjs <email> [--user]");
  process.exit(1);
}
const role = process.argv.includes("--user") ? "user" : "admin";

const env = {};
for (const line of fs.readFileSync(path.join(process.cwd(), ".env"), "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i > 0) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
}
const dbUrl = resolveDatabaseUrl(env);
if (!dbUrl) throw new Error("PRISMA_DATABASE_URL / DATABASE_URL not found in .env");

const sql = createSql(dbUrl);
const rows = await sql`UPDATE users SET role = ${role} WHERE lower(email) = ${email} RETURNING id, email, name, role`;
if (!rows.length) {
  console.log(`No account found for ${email}. Register on the site first.`);
  await sql.end();
  process.exit(1);
}
console.log(`${rows[0].email} -> role=${rows[0].role}`);
await sql.end();
