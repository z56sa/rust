"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import Image from "next/image";
import { User, Bookmark, LogOut, Check, Sparkles } from "lucide-react";
import { AnimeStatsCard } from "@/components/AnimeStatsCard";
import { computeBadges } from "@/lib/badges";

export default function ProfilePage() {
  const [user, setUser] = useState<{ id?: string; email: string; name: string; role: string } | null>(null);
  const [activeTab, setActiveTab] = useState<"overview" | "settings">("overview");
  const [editName, setEditName] = useState("");
  const [editPassword, setEditPassword] = useState("");
  const [autoNextPref, setAutoNextPref] = useState(true);
  const [hideSpoilersPref, setHideSpoilersPref] = useState(true);
  const [saving, setSaving] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [listCounts, setListCounts] = useState({
    favorite: 0,
    watching: 0,
    completed: 0,
    plan: 0,
  });

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me")
      .then((res) => res.json())
      .then((data) => {
        if (!active) return;
        if (data?.user?.id) {
          setUser(data.user);
          setEditName(data.user.name || "");
          try {
            setAutoNextPref(localStorage.getItem("rust_auto_next") !== "0");
            setHideSpoilersPref(localStorage.getItem("rust_hide_spoilers") !== "0");
          } catch {}
          return;
        }
        setUser(null);
      })
      .catch(() => {});

    // Lists are only returned for a signed-in session.
    fetch("/api/user/list")
      .then((res) => res.json())
      .then((data) => {
        if (!active) return;
        if (data.list && Array.isArray(data.list)) {
          const fav = data.list.filter((x: any) => x.status === "favorite").length;
          const w = data.list.filter((x: any) => x.status === "watching").length;
          const c = data.list.filter((x: any) => x.status === "completed").length;
          const p = data.list.filter((x: any) => x.status === "plan").length;
          setListCounts({ favorite: fav, watching: w, completed: c, plan: p });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/";
  };

  const userName = user?.name || "زائر";
  const userEmail = user?.email || "";

  return (
    <div className="max-w-4xl mx-auto py-10 px-4 space-y-8">
      {/* Profile Card matching WitAnime */}
      <div className="bg-[#121522] border border-neutral-800 rounded-3xl p-8 flex flex-col items-center text-center relative overflow-hidden">
        {/* Avatar */}
        <div className="relative w-24 h-24 rounded-full overflow-hidden border-2 border-white/20 mb-4 bg-neutral-800 shadow-xl">
          <Image referrerPolicy="no-referrer"
            src={user && (user as any).avatar && (user as any).avatar.startsWith("/avatars/") ? (user as any).avatar : "/avatars/edward.png"}
            alt={userName}
            fill
            className="object-cover"
          />
        </div>

        <h1 className="text-xl sm:text-2xl font-black text-white">{userName}</h1>
        <p className="text-xs text-neutral-400 mt-1 font-mono" dir="ltr">{userEmail}</p>
        <span className="text-[11px] text-neutral-500 mt-1">انضم في نوفمبر 2026</span>

        <div className="flex flex-wrap justify-center gap-1.5 mt-3">
          {computeBadges({
            role: user?.role,
            episodesWatched: (() => {
              try {
                const raw = typeof window !== "undefined" ? localStorage.getItem("rust_watch_history_v3") : null;
                const arr = raw ? JSON.parse(raw) : [];
                return Array.isArray(arr) ? arr.reduce((s: number, e: any) => s + (Number(e.episodeNumber) || 1), 0) : 0;
              } catch {
                return 0;
              }
            })(),
            commentsCount: 0,
            likesReceived: 0,
            listCount: listCounts.favorite + listCounts.watching + listCounts.completed + listCounts.plan,
          }).map((b) => (
            <span
              key={b.id}
              className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${b.color}`}
            >
              {b.label}
            </span>
          ))}
        </div>

        {/* Counter Badges Grid matching WitAnime */}
        <div className="grid grid-cols-4 gap-3 w-full max-w-lg mt-8">
          <div className="bg-[#181d2e] p-3 rounded-2xl border border-neutral-800/80 text-center">
            <span className="text-lg font-black text-white block">{listCounts.favorite}</span>
            <span className="text-[11px] text-neutral-400">المفضلة</span>
          </div>
          <div className="bg-[#181d2e] p-3 rounded-2xl border border-neutral-800/80 text-center">
            <span className="text-lg font-black text-white block">{listCounts.watching}</span>
            <span className="text-[11px] text-neutral-400">أشاهده</span>
          </div>
          <div className="bg-[#181d2e] p-3 rounded-2xl border border-neutral-800/80 text-center">
            <span className="text-lg font-black text-white block">{listCounts.completed}</span>
            <span className="text-[11px] text-neutral-400">أكملته</span>
          </div>
          <div className="bg-[#181d2e] p-3 rounded-2xl border border-neutral-800/80 text-center">
            <span className="text-lg font-black text-white block">{listCounts.plan}</span>
            <span className="text-[11px] text-neutral-400">أنوي مشاهدته</span>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-neutral-800 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab("overview")}
          className={`px-5 py-2 rounded-xl text-xs transition cursor-pointer ${
            activeTab === "overview"
              ? "bg-white text-black font-extrabold shadow-sm"
              : "text-neutral-400 hover:text-white font-semibold"
          }`}
        >
          نظرة عامة
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("settings")}
          className={`px-5 py-2 rounded-xl text-xs transition cursor-pointer ${
            activeTab === "settings"
              ? "bg-white text-black font-extrabold shadow-sm"
              : "text-neutral-400 hover:text-white font-semibold"
          }`}
        >
          إعدادات الحساب
        </button>
      </div>

      {activeTab === "settings" && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            setSettingsMsg(null);
            try {
              const res = await fetch("/api/user/settings", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  name: editName.trim(),
                  password: editPassword || undefined,
                }),
              });
              const data = await res.json();
              if (data.ok && data.user) {
                setUser(data.user);
                setEditPassword("");
                setSettingsMsg({ type: "ok", text: data.message || "تم حفظ الإعدادات بنجاح" });
              } else {
                setSettingsMsg({ type: "err", text: data.error || "تعذر حفظ الإعدادات" });
              }
            } catch {
              setSettingsMsg({ type: "err", text: "حدث خطأ أثناء الاتصال بالخادم" });
            } finally {
              setSaving(false);
            }
          }}
          className="bg-[#141724] border border-neutral-800 rounded-3xl p-6 sm:p-8 space-y-6 w-full"
        >
          <div className="border-b border-neutral-800 pb-4">
            <h2 className="text-lg font-black text-white">إعدادات الحساب</h2>
            <p className="text-xs text-neutral-400 mt-1">حدّث اسم العرض أو غيّر كلمة المرور الخاصة بحسابك.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-neutral-300 block">اسم العرض</label>
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-zinc-950/80 border border-neutral-800 text-sm text-white focus:outline-none focus:border-purple-500 transition"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-neutral-300 block">كلمة مرور جديدة (اختياري)</label>
              <input
                type="password"
                value={editPassword}
                onChange={(e) => setEditPassword(e.target.value)}
                placeholder="اتركه فارغاً إن لم ترغب بتغييرها"
                className="w-full px-4 py-3 rounded-xl bg-zinc-950/80 border border-neutral-800 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-purple-500 transition"
              />
            </div>
          </div>
          <div className="border-t border-neutral-800 pt-5 space-y-4">
            <h3 className="text-sm font-black text-white">تفضيلات المشاهدة</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  const next = !autoNextPref;
                  setAutoNextPref(next);
                  try { localStorage.setItem("rust_auto_next", next ? "1" : "0"); } catch {}
                }}
                className="flex items-center justify-between px-4 py-3 rounded-xl bg-zinc-950/70 border border-neutral-800 hover:border-neutral-600 transition cursor-pointer"
              >
                <span className="text-xs font-bold text-neutral-200">تشغيل تلقائي للحلقة التالية</span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${autoNextPref ? "bg-emerald-500/20 text-emerald-300" : "bg-zinc-800 text-zinc-400"}`}>
                  {autoNextPref ? "مفعّل" : "متوقف"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = !hideSpoilersPref;
                  setHideSpoilersPref(next);
                  try { localStorage.setItem("rust_hide_spoilers", next ? "1" : "0"); } catch {}
                }}
                className="flex items-center justify-between px-4 py-3 rounded-xl bg-zinc-950/70 border border-neutral-800 hover:border-neutral-600 transition cursor-pointer"
              >
                <span className="text-xs font-bold text-neutral-200">إخفاء تعليقات الحرق تلقائياً</span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${hideSpoilersPref ? "bg-emerald-500/20 text-emerald-300" : "bg-zinc-800 text-zinc-400"}`}>
                  {hideSpoilersPref ? "مفعّل" : "متوقف"}
                </span>
              </button>
            </div>
          </div>

          <div className="border-t border-neutral-800 pt-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {user?.id && (
                <Link
                  href={`/u/${encodeURIComponent(user.id)}`}
                  className="px-4 py-2 rounded-xl bg-zinc-900 border border-neutral-700 hover:border-neutral-500 text-xs font-bold text-white transition"
                >
                  عرض البروفايل العام
                </Link>
              )}
              <Link
                href="/profile/avatar"
                className="px-4 py-2 rounded-xl bg-zinc-900 border border-neutral-700 hover:border-neutral-500 text-xs font-bold text-white transition"
              >
                تغيير الصورة الرمزية
              </Link>
              <button
                type="button"
                onClick={() => {
                  try { localStorage.removeItem("rust_watch_history_v3"); } catch {}
                  setSettingsMsg({ type: "ok", text: "تم مسح سجل المشاهدة المحلي بنجاح" });
                }}
                className="px-4 py-2 rounded-xl bg-rose-950/40 border border-rose-900/60 hover:bg-rose-900/40 text-xs font-bold text-rose-300 transition cursor-pointer"
              >
                مسح سجل المشاهدة
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 pt-2 border-t border-neutral-800">
            <div>
              {settingsMsg && (
                <p className={`text-xs font-bold ${settingsMsg.type === "ok" ? "text-emerald-400" : "text-rose-400"}`}>
                  {settingsMsg.text}
                </p>
              )}
            </div>
            <button
              type="submit"
              disabled={saving}
              className="px-6 py-2.5 rounded-xl bg-white hover:bg-neutral-200 disabled:opacity-50 text-black font-black text-sm transition cursor-pointer"
            >
              {saving ? "جاري الحفظ..." : "حفظ التغييرات"}
            </button>
          </div>
        </form>
      )}

      {activeTab === "overview" && (
        <>

      {/* Menu Actions */}
      <div className="space-y-3">
        <Link
          href="/profile/lists"
          className="flex items-center justify-between p-4 rounded-2xl bg-[#141724] border border-neutral-800 hover:border-neutral-600 transition-all text-right group"
        >
          <div>
            <span className="text-sm font-bold text-white block group-hover:text-neutral-200">قائمتي</span>
            <span className="text-xs text-neutral-400">اعرض مجموعتك من الأنمي والأفلام وأدرها</span>
          </div>
          <Bookmark className="w-5 h-5 text-neutral-400 group-hover:text-white" />
        </Link>

        <Link
          href="/profile/avatar"
          className="flex items-center justify-between p-4 rounded-2xl bg-[#141724] border border-neutral-800 hover:border-neutral-600 transition-all text-right group"
        >
          <div>
            <span className="text-sm font-bold text-white block group-hover:text-neutral-200">تعديل الصورة الرمزية</span>
            <span className="text-xs text-neutral-400">غيّر صورة ملفك الشخصي</span>
          </div>
          <User className="w-5 h-5 text-neutral-400 group-hover:text-white" />
        </Link>

        <button
          onClick={handleLogout}
          className="w-full flex items-center justify-between p-4 rounded-2xl bg-rose-950/20 border border-rose-900/40 hover:bg-rose-900/30 transition-all text-right group"
        >
          <div>
            <span className="text-sm font-bold text-rose-400 block">تسجيل الخروج</span>
            <span className="text-xs text-rose-300/70">الخروج من حسابك</span>
          </div>
          <LogOut className="w-5 h-5 text-rose-400" />
        </button>
      </div>

      <AnimeStatsCard />
        </>
      )}
    </div>
  );
}
