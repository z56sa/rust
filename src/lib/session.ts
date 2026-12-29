import crypto from "crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export const SESSION_COOKIE = "rust_session";
export const LEGACY_SESSION_COOKIE = "user_session";
export const MAINTENANCE_KEY = process.env.ADMIN_MAINTENANCE_KEY || "";

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  role: string;
  avatar?: string;
  remember?: boolean;
};

function secret(): Buffer {
  const value =
    process.env.SESSION_SECRET ||
    process.env.PRISMA_DATABASE_URL ||
    process.env.NEON_DATABASE_URL ||
    process.env.DATABASE_URL ||
    "rust-anime-session-fallback-change-me";
  return crypto.createHash("sha256").update(value).digest();
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function createSessionToken(user: SessionUser): string {
  const payload = Buffer.from(
    JSON.stringify({
      ...user,
      iat: Math.floor(Date.now() / 1000),
    }),
    "utf8"
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function verifySessionToken(token: string | undefined | null): SessionUser | null {
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = sign(payload);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!parsed || typeof parsed.id !== "string" || typeof parsed.email !== "string") return null;
    return {
      id: parsed.id,
      email: parsed.email,
      name: typeof parsed.name === "string" ? parsed.name : "مستخدم",
      role: parsed.role === "admin" ? "admin" : "user",
      avatar: typeof parsed.avatar === "string" ? parsed.avatar : undefined,
      remember: Boolean(parsed.remember),
    };
  } catch {
    return null;
  }
}

export async function getSession(): Promise<SessionUser | null> {
  try {
    const store = await cookies();
    return verifySessionToken(store.get(SESSION_COOKIE)?.value);
  } catch {
    return null;
  }
}

export function setSessionCookie(response: NextResponse, user: SessionUser, remember = true) {
  const token = createSessionToken(user);
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    ...(remember ? { maxAge: 60 * 60 * 24 * 365 } : {}),
  });
  // Remove the old forgeable JSON cookie left by older builds.
  response.cookies.set(LEGACY_SESSION_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export function clearSessionCookie(response: NextResponse) {
  const options = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: 0,
  };
  response.cookies.set(SESSION_COOKIE, "", options);
  response.cookies.set(LEGACY_SESSION_COOKIE, "", options);
}

export function isMaintenanceAuthorized(req: Request): boolean {
  try {
    const url = new URL(req.url);
    const key =
      url.searchParams.get("key") ||
      req.headers.get("x-admin-key") ||
      req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
      "";
    if (!key || !MAINTENANCE_KEY) return false;
    const a = Buffer.from(key);
    const b = Buffer.from(MAINTENANCE_KEY);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export async function authorizeAdmin(req?: Request): Promise<{
  user?: SessionUser;
  response?: NextResponse;
}> {
  const session = await getSession();
  if (session?.role === "admin") return { user: session };
  if (req && isMaintenanceAuthorized(req)) {
    return {
      user: { id: "maintenance", email: "", name: "Maintenance", role: "admin" },
    };
  }
  return {
    response: NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 }),
  };
}
