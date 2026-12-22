import fs from "node:fs";
import path from "node:path";
import { neon } from "@neondatabase/serverless";

const ROOT = process.cwd();
const CONFIRM = process.argv.includes("--confirm");

function loadEnvLocal() {
  const envPath = path.join(ROOT, ".env.local");
  if (!fs.existsSync(envPath)) return;
  for (const raw of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

loadEnvLocal();
const DATABASE_URL = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("خطأ: لم يتم العثور على NEON_DATABASE_URL في متغيرات البيئة أو .env.local");
  process.exit(1);
}
if (!/^postgres(?:ql)?:\/\//.test(DATABASE_URL)) {
  console.error("خطأ: رابط قاعدة البيانات غير صالح");
  process.exit(1);
}

const sql = neon(DATABASE_URL);

const idFromUrl = (url) => {
  const match = String(url || "").match(/(?:bx|b)(\d+)/);
  return match ? Number(match[1]) : null;
};

const rows = await sql`
  SELECT id, slug, title, poster, banner
  FROM animes
`;

const idToAnime = new Map();
for (const anime of rows) {
  for (const url of [anime.poster, anime.banner]) {
    const id = idFromUrl(url);
    if (id) idToAnime.set(id, anime);
  }
}

const ids = [...idToAnime.keys()];
const media = new Map();
const query = `query($ids:[Int]){Page(page:1,perPage:50){media(id_in:$ids,type:ANIME){id title{romaji english} genres popularity isAdult}}}`;

for (let i = 0; i < ids.length; i += 50) {
  const chunk = ids.slice(i, i + 50);
  let success = false;

  for (let attempt = 1; attempt <= 5 && !success; attempt++) {
    try {
      const response = await fetch("https://graphql.anilist.co", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "RUST-ANIME-Romance-Cleanup/1.0",
        },
        body: JSON.stringify({ query, variables: { ids: chunk } }),
      });

      if (!response.ok) throw new Error(`AniList HTTP ${response.status}`);
      const json = await response.json();
      if (json.errors) throw new Error(json.errors.map((error) => error.message).join(" | "));

      for (const item of json?.data?.Page?.media || []) media.set(item.id, item);
      success = true;
    } catch (error) {
      if (attempt === 5) {
        console.error(`فشل جلب دفعة AniList في المدى ${i + 1}-${i + chunk.length}: ${error.message}`);
      } else {
        await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
      }
    }
  }
}

const candidates = [];
for (const [anilistId, item] of media) {
  const isRomance = (item.genres || []).includes("Romance");
  if (!isRomance) continue;

  const popularity = Number(item.popularity);
  if (!Number.isFinite(popularity) || popularity >= 100000) continue;

  const anime = idToAnime.get(anilistId);
  if (!anime) continue;

  candidates.push({
    id: anime.id,
    slug: anime.slug,
    title: item.title?.romaji || item.title?.english || anime.title,
    anilistId,
    popularity,
  });
}

candidates.sort((a, b) => b.popularity - a.popularity || a.title.localeCompare(b.title));

console.log(`\n=== معاينة تنظيف الأعمال الرومانسية ===`);
console.log(`إجمالي أعمال الكتالوج: ${rows.length}`);
console.log(`أعمال Romace مرشحة للحذف: ${candidates.length}`);
console.log(`التنفيذ: ${CONFIRM ? "حذف فعلي --confirm" : "معاينة فقط (لن يحذف شيء)"}`);

for (const item of candidates) {
  console.log(`- ${item.title} | ${item.slug} | شُعبية: ${item.popularity} | AniList: ${item.anilistId}`);
}

if (!CONFIRM) {
  console.log("\nلم يتم حذف أي شيء.");
  console.log("للتنفيذ الفعلي: node .\\romance-cleanup.mjs --confirm");
  process.exit(0);
}

if (candidates.length === 0) {
  console.log("\nلا توجد أعمال مطابقة للحذف.");
  process.exit(0);
}

let deletedAnimes = 0;
let deletedEpisodes = 0;
let deletedEpisodeServers = 0;
let deletedDownloadLinks = 0;

for (const item of candidates) {
  const episodeIds = await sql`
    SELECT id FROM episodes WHERE anime_id = ${item.id}
  `;

  if (episodeIds.length) {
    const ids = episodeIds.map((episode) => episode.id);

    const serverResult = await sql`
      DELETE FROM episode_servers
      WHERE episode_id = ANY(${ids}::text[])
    `;
    deletedEpisodeServers += serverResult?.count || 0;

    const downloadResult = await sql`
      DELETE FROM download_links
      WHERE episode_id = ANY(${ids}::text[])
    `;
    deletedDownloadLinks += downloadResult?.count || 0;
  }

  const episodeResult = await sql`
    DELETE FROM episodes WHERE anime_id = ${item.id}
  `;
  deletedEpisodes += episodeResult?.count || 0;

  await sql`DELETE FROM user_lists WHERE anime_id = ${item.id}`;

  const animeResult = await sql`
    DELETE FROM animes WHERE id = ${item.id}
  `;
  deletedAnimes += animeResult?.count || 0;

  console.log(`تم حذف: ${item.title} | ${item.slug}`);
}

const remaining = await sql`SELECT count(*)::int AS count FROM animes`;

console.log("\n=== ملخص الحذف ===");
console.log(`الأعمال المحذوفة: ${deletedAnimes}`);
console.log(`الحلقات المحذوفة: ${deletedEpisodes}`);
console.log(`سيرفرات الحلقات المحذوفة: ${deletedEpisodeServers}`);
console.log(`روابط التحميل المحذوفة: ${deletedDownloadLinks}`);
console.log(`إجمالي أعمال الكتالوج بعد الحذف: ${remaining[0].count}`);
