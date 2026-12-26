import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const { Pool } = pg;

const DB_ENV_KEYS = [
  "PRISMA_DATABASE_URL",
  "DATABASE_URL",
  "NEON_DATABASE_URL",
  "PRISMA_DATABASE_URI",
];

export function loadEnvFile(cwd = process.cwd()) {
  const env = {};
  const envPath = path.join(cwd, ".env");
  if (!fs.existsSync(envPath)) return env;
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
  return env;
}

export function resolveDatabaseUrl(localEnv = loadEnvFile()) {
  const candidates = [
    ...DB_ENV_KEYS.map((key) => process.env[key]),
    ...DB_ENV_KEYS.map((key) => localEnv[key]),
  ];
  return (
    candidates.find(
      (url) => typeof url === "string" && /^postgres(ql)?:\/\//.test(url)
    ) || ""
  );
}

export function createSql(dbUrl) {
  const local =
    /@(localhost|127\.0\.0\.1)[:/]/.test(dbUrl) ||
    /[?&]sslmode=disable(&|$)/.test(dbUrl);
  const pool = new Pool({
    connectionString: dbUrl,
    ssl: local ? undefined : { rejectUnauthorized: false },
    max: Number(process.env.PG_POOL_MAX || 3),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 20_000,
    allowExitOnIdle: true,
  });
  pool.on("error", (error) => {
    console.error("[DB] idle client error:", error.message);
  });

  const sql = async (strings, ...values) => {
    let text = "";
    const params = [];
    for (let i = 0; i < strings.length; i += 1) {
      text += strings[i];
      if (i < values.length) {
        params.push(values[i]);
        text += `$${params.length}`;
      }
    }
    const result = await pool.query(text, params);
    return result.rows;
  };
  sql.end = () => pool.end();
  return sql;
}
