import blocklistData from "@/data/contentBlocklist.json";

// One central list for every layer: reads (pages, search, sitemap, random,
// hero) and writes (sync imports, metadata patches, episode inserts). The
// relay appends the provider id to some slugs, so the bare form is blocked as
// well; otherwise a re-import could slip the same show back under a new slug.
const BLOCKED = new Set(
  (blocklistData as string[]).map((slug) => String(slug).trim().toLowerCase()).filter(Boolean)
);

const stripProviderSuffix = (value: string) => value.replace(/-\d{3,6}$/, "");

export const BLOCKED_SLUGS: string[] = [...BLOCKED];

export function isBlockedSlug(slug?: string | null): boolean {
  if (!slug) return false;
  const value = String(slug).trim().toLowerCase();
  if (!value) return false;
  return BLOCKED.has(value) || BLOCKED.has(stripProviderSuffix(value));
}

export function filterBlocked<T extends { slug?: string | null }>(rows: T[]): T[] {
  return rows.filter((row) => !isBlockedSlug(row.slug));
}
