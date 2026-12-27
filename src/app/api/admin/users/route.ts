import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { authorizeAdmin } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const auth = await authorizeAdmin(req);
  if (auth.response) return auth.response;

  const rows = await client<{
    id: string;
    name: string;
    email: string;
    role: string;
    avatar: string | null;
    created_at: string | null;
  }>`
    SELECT id, name, email, role, avatar, created_at
    FROM users
    ORDER BY created_at DESC NULLS LAST
    LIMIT 200
  `;
  return NextResponse.json({ success: true, users: rows });
}

export async function PATCH(req: NextRequest) {
  const auth = await authorizeAdmin(req);
  if (auth.response) return auth.response;

  const body = await req.json().catch(() => ({}));
  const id = String(body.id || "").trim();
  const role = body.role === "admin" ? "admin" : "user";
  if (!id) return NextResponse.json({ success: false, error: "Missing id" }, { status: 400 });

  await client`UPDATE users SET role = ${role} WHERE id = ${id}`;
  return NextResponse.json({ success: true, id, role });
}
