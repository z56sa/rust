/**
 * Episode numbering helpers.
 *
 * The database `episodes.number` column is not always the real episode number:
 * some import scripts stored a sequential index there and kept the real number
 * inside `episodes.title` (e.g. "الحلقة : 1218").  The helpers below recover the
 * real number from the title and de-duplicate rows that end up with the same
 * real number.
 *
 * Keep the parser in sync with `scripts/renumber-episodes.mjs`.
 */

const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const EXTENDED_ARABIC_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

/** Convert Arabic-Indic / Persian digits to ASCII digits. */
export function normalizeDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_INDIC_DIGITS.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String(EXTENDED_ARABIC_DIGITS.indexOf(digit)));
}

/**
 * Extract the real episode number from a title.
 *
 * Examples:
 *   "الحلقة : 1218"        -> 1218
 *   "الحلقة 5"             -> 5
 *   "الحلقة : 381-382"     -> 381
 *   "Episode 12"           -> 12
 *   "الحلقة : 10991125"    -> fallback (concatenated/import glitch)
 *   "الحلقة الخاصة"        -> fallback
 */
export function parseEpisodeNumber(
  title: string | null | undefined,
  fallback: number
): number {
  if (!title) return fallback;

  const text = normalizeDigits(title);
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
    // Reject obviously broken imports such as "10991125" (8 digits).
    if (digitCount > 5 || value > 20000) continue;

    return value;
  }

  return fallback;
}

/**
 * True when the title is just the episode number (e.g. "الحلقة : 1218"),
 * in which case the UI should show the anime title instead.
 */
export function isEpisodeNumberOnly(
  title: string | null | undefined,
  number: number
): boolean {
  if (!title) return true;

  const normalized = normalizeDigits(title).trim();
  const numberText = String(number).replace(/\.0+$/, "");
  const escapedNumber = numberText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  return new RegExp(
    `^(?:الحلقة|الحلقات|حلقة|episode|ep\\.?)\\s*(?:رقم|number|no\\.?)?\\s*[:\\-–—]?\\s*${escapedNumber}\\s*$`,
    "i"
  ).test(normalized);
}

type EpisodeLike = {
  id: string;
  number: number;
  title: string;
  thumbnail?: string | null;
};

export type NormalizedEpisode<T extends EpisodeLike> = T & {
  /** The value that used to live in `episodes.number` (kept for old links). */
  dbNumber: number;
};

function scoreEpisode(episode: NormalizedEpisode<EpisodeLike>): number {
  let score = 0;
  // Prefer the row whose stored number already matches the real number.
  if (episode.dbNumber === episode.number) score += 4;
  if (episode.thumbnail) score += 2;
  // Prefer descriptive titles over the generic "الحلقة 5" placeholder.
  if (episode.title && !/^الحلقة\s*\d+(?:\.\d+)?\s*$/i.test(episode.title.trim())) {
    score += 1;
  }
  return score;
}

/**
 * Replace `number` with the real number parsed from the title and remove
 * duplicate real numbers (keeping the most complete row).
 */
export function applyRealEpisodeNumbers<T extends EpisodeLike>(
  list: T[]
): NormalizedEpisode<T>[] {
  const byNumber = new Map<number, NormalizedEpisode<T>>();

  for (const episode of list) {
    const realNumber = parseEpisodeNumber(episode.title, episode.number);
    const candidate: NormalizedEpisode<T> = {
      ...episode,
      dbNumber: episode.number,
      number: realNumber,
    };

    const existing = byNumber.get(realNumber);
    if (!existing) {
      byNumber.set(realNumber, candidate);
      continue;
    }

    if (scoreEpisode(candidate) > scoreEpisode(existing)) {
      byNumber.set(realNumber, candidate);
    }
  }

  return Array.from(byNumber.values());
}
