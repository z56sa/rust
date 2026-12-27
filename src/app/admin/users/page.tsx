"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Users, ArrowRight, Shield, User } from "lucide-react";

interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: string;
  avatar: string | null;
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/admin/users")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d?.users)) setUsers(d.users);
      })
      .finally(() => setLoading(false));
  }, []);

  async function toggleRole(u: AdminUser) {
    const nextRole = u.role === "admin" ? "user" : "admin";
    const res = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: u.id, role: nextRole }),
    });
    const data = await res.json();
    if (data.success) {
      setUsers((prev) => prev.map((x) => (x.id === u.id ? { ...x, role: nextRole } : x)));
    }
  }

  return (
    <div className="max-w-5xl mx-auto px-4 py-10 space-y-6">
      <div className="flex items-center gap-3">
        <Link
          href="/admin"
          className="p-2 rounded-xl bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-300"
        >
          <ArrowRight className="w-4 h-4" />
        </Link>
        <div>
          <h1 className="text-xl font-black text-white flex items-center gap-2">
            <Users className="w-5 h-5 text-emerald-400" />
            إدارة الأعضاء ({users.length})
          </h1>
          <p className="text-xs text-zinc-400">عرض الأعضاء المسجلين وإدارة صلاحياتهم</p>
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-zinc-400 text-center py-10">جاري تحميل الأعضاء...</p>
      ) : (
        <div className="space-y-3">
          {users.map((u) => (
            <div
              key={u.id}
              className="bg-[#121522] border border-zinc-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <Link href={`/u/${encodeURIComponent(u.id)}`} className="flex items-center gap-3 group min-w-0">
                {u.avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={u.avatar} alt={u.name} className="w-10 h-10 rounded-full object-cover border border-zinc-700" />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-purple-600/30 border border-purple-500/40 text-purple-200 font-bold flex items-center justify-center">
                    {(u.name || "?").slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white group-hover:text-emerald-400 truncate">{u.name}</p>
                  <p className="text-xs text-zinc-400 font-mono truncate" dir="ltr">{u.email}</p>
                </div>
              </Link>
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold flex items-center gap-1 ${
                    u.role === "admin"
                      ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                      : "bg-zinc-800 text-zinc-300"
                  }`}
                >
                  {u.role === "admin" ? <Shield className="w-3 h-3" /> : <User className="w-3 h-3" />}
                  {u.role === "admin" ? "أدمن" : "عضو"}
                </span>
                <button
                  type="button"
                  onClick={() => toggleRole(u)}
                  className="px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-700 hover:border-purple-500/50 text-xs font-bold text-zinc-200 cursor-pointer transition"
                >
                  {u.role === "admin" ? "إرجاع لعضو" : "ترقية لأدمن"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
