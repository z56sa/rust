import crypto from "crypto";

// Legacy hashes used a static salt. New passwords use scrypt with a random salt.
const LEGACY_SALT = "rust_salt_2026";

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, hash: string): boolean {
  try {
    if (!hash) return false;
    if (hash.startsWith("scrypt$")) {
      const [, salt, expectedHex] = hash.split("$");
      if (!salt || !expectedHex) return false;
      const actual = crypto.scryptSync(password, salt, 64);
      const expected = Buffer.from(expectedHex, "hex");
      return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
    }
    const legacy = crypto.createHash("sha256").update(password + LEGACY_SALT).digest("hex");
    const a = Buffer.from(legacy);
    const b = Buffer.from(hash);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
