import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.NEON_DATABASE_URL);
const r = await sql`SELECT count(*)::int AS count FROM animes`;
console.log(r);
