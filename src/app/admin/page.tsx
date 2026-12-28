"use client";

import React, { useState, useEffect } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PlusCircle, Film, Tv, Video, CheckCircle2, AlertCircle, RefreshCw, ShieldAlert, Sparkles, DownloadCloud, Play, MessageSquare } from "lucide-react";
import { AdminStatsStrip } from "@/components/AdminStatsStrip";
import { QuickAnimeImport } from "@/components/QuickAnimeImport";

interface AnimeItem {
  id: string;
  slug: string;
  title: string;
  poster: string;
  rating: number;
  status: string;
  type: string;
}

interface ReportItem {
  id: string;
  name: string | null;
  email: string | null;
  type: string;
  animeSlug: string | null;
  episodeNumber: string | null;
  message: string;
  status: string;
  createdAt: string | null;
}

interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: string;
  avatar?: string;
}

const REPORT_TYPE_LABELS: Record<string, string> = {
  "broken-video": "مشكلة في التشغيل",
  "missing-episode": "حلقة مفقودة",
  "wrong-anime": "أنمي/حلقة خاطئة",
  suggestion: "اقتراح",
  other: "أخرى",
};

const REPORT_STATUS_LABELS: Record<string, string> = {
  new: "جديد",
  in_progress: "قيد المعالجة",
  resolved: "تم الحل",
};

function formatReportDate(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("ar-EG");
}

export default function AdminDashboardPage() {
  const router = useRouter();
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);
  const [bootstrap, setBootstrap] = useState<{
    hasAdmin: boolean;
    canClaim: boolean;
    error?: string;
  } | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [activeTab, setActiveTab] = useState<"animes" | "add-anime" | "add-episode" | "auto-scraper" | "reports">("animes");
  const [scraperForm, setScraperForm] = useState({
    animeId: "",
    sourceUrl: "",
    startEp: 1,
    endEp: 24,
  });
  const [scraping, setScraping] = useState(false);
  const [pullingEpisodes, setPullingEpisodes] = useState(false);
  const [animesList, setAnimesList] = useState<AnimeItem[]>([]);
  const [animeSearch, setAnimeSearch] = useState("");
  const [visibleAnimes, setVisibleAnimes] = useState(60);
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const meRes = await fetch("/api/auth/me", { cache: "no-store" });
        const me = await meRes.json();
        if (!active) return;
        const user = (me?.user || null) as SessionUser | null;
        setSessionUser(user);
        const admin = user?.role === "admin";
        setIsAdmin(admin);
        if (admin) return;

        const bootRes = await fetch("/api/admin/bootstrap", { cache: "no-store" });
        const boot = await bootRes.json().catch(() => ({}));
        if (!active) return;
        setBootstrap({
          hasAdmin: Boolean(boot.hasAdmin),
          canClaim: Boolean(boot.canClaim),
          error: bootRes.ok ? undefined : boot.error || "تعذر الاتصال بقاعدة البيانات",
        });
      } catch {
        if (active) {
          setIsAdmin(false);
          setBootstrap({ hasAdmin: false, canClaim: false, error: "تعذر الاتصال بالخادم" });
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const claimAdmin = async () => {
    setClaiming(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/bootstrap", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setMsg({ type: "error", text: data.error || "تعذر تفعيل حساب المشرف" });
        return;
      }
      setSessionUser(data.user);
      setIsAdmin(true);
      setBootstrap(null);
      setMsg({ type: "success", text: "تم تفعيل حسابك كمشرف الموقع بنجاح." });
      fetchAnimes();
    } catch {
      setMsg({ type: "error", text: "تعذر الاتصال بالخادم" });
    } finally {
      setClaiming(false);
    }
  };

  const fetchReports = async () => {
    setReportsLoading(true);
    try {
      const res = await fetch("/api/reports", { cache: "no-store" });
      const data = await res.json();
      if (data.success) setReports(data.reports || []);
      else setMsg({ type: "error", text: data.error || "تعذر جلب البلاغات" });
    } catch {
      setMsg({ type: "error", text: "تعذر جلب البلاغات" });
    } finally {
      setReportsLoading(false);
    }
  };

  const updateReportStatus = async (id: string, status: string) => {
    try {
      const res = await fetch("/api/reports", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status }),
      });
      const data = await res.json();
      if (data.success) {
        setReports((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
      } else {
        setMsg({ type: "error", text: data.error || "تعذر تحديث حالة البلاغ" });
      }
    } catch {
      setMsg({ type: "error", text: "تعذر تحديث حالة البلاغ" });
    }
  };

  // Form: New Anime
  const [animeForm, setAnimeForm] = useState({
    title: "",
    slug: "",
    japaneseTitle: "",
    synopsis: "",
    poster: "",
    banner: "",
    rating: "8.5",
    genres: "أكشن, مغامرات, خارق للطبيعة",
    status: "مستمر",
    type: "TV",
    season: "خريف 2024",
    releaseYear: "2024",
    totalEpisodes: "12",
    studio: "MAPPA",
  });

  // Form: New Episode
  const [episodeForm, setEpisodeForm] = useState({
    animeId: "",
    number: "1",
    title: "بداية الرحلة",
    thumbnail: "",
    duration: "24 دقيقة",
    servers: [
      { name: "Risto Cloud HD", url: "https://www.youtube.com/embed/dQw4w9WgXcQ", quality: "1080p" },
      { name: "Vidmoly", url: "https://www.youtube.com/embed/dQw4w9WgXcQ", quality: "720p" },
    ],
    downloads: [
      { name: "Mega.nz (1080p)", url: "https://mega.nz", quality: "1080p" },
    ],
  });

  const fetchAnimes = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/animes", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && Array.isArray(data.animes)) {
        setAnimesList(data.animes);
        if (data.animes.length > 0 && !episodeForm.animeId) {
          setEpisodeForm((prev) => ({ ...prev, animeId: data.animes[0].id }));
        }
      } else {
        setMsg({
          type: "error",
          text: data.error || "تعذر جلب الأنميات من قاعدة البيانات",
        });
      }
    } catch {
      setMsg({ type: "error", text: "تعذر جلب الأنميات من قاعدة البيانات" });
    } finally {
      setLoading(false);
    }
  };

  const pullEpisodes = async () => {
    if (!scraperForm.animeId) {
      setMsg({ type: "error", text: "اختر الأنمي أولاً" });
      return;
    }
    setPullingEpisodes(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/pull-episodes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ animeId: scraperForm.animeId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setMsg({
          type: "success",
          text:
            data.message ||
            `تم سحب الحلقات: أُضيفت ${data.inserted ?? 0} حلقة إلى قاعدة البيانات.`,
        });
      } else {
        setMsg({
          type: "error",
          text: data.error || "تعذر سحب الحلقات من Anime Slayer",
        });
      }
    } catch {
      setMsg({ type: "error", text: "تعذر الاتصال بالخادم لسحب الحلقات" });
    } finally {
      setPullingEpisodes(false);
    }
  };

  const filteredAnimes = animeSearch.trim()
    ? animesList.filter((a) => {
        const q = animeSearch.trim().toLowerCase();
        return (
          String(a.title || "").toLowerCase().includes(q) ||
          String(a.slug || "").toLowerCase().includes(q)
        );
      })
    : animesList;

  useEffect(() => {
    if (isAdmin) fetchAnimes();
  }, [isAdmin]);

  useEffect(() => {
    if (isAdmin && activeTab === "reports") fetchReports();
  }, [isAdmin, activeTab]);

  // Submit Anime
  const handleCreateAnime = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setMsg(null);

    try {
      const res = await fetch("/api/admin/animes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(animeForm),
      });
      const data = await res.json();
      if (data.success) {
        setMsg({ type: "success", text: "تمت إضافة الأنمي بنجاح إلى قاعدة البيانات!" });
        fetchAnimes();
        setActiveTab("animes");
      } else {
        setMsg({ type: "error", text: data.error || "حدث خطأ أثناء الإضافة" });
      }
    } catch {
      setMsg({ type: "error", text: "خطأ في الاتصال بالخادم" });
    } finally {
      setLoading(false);
    }
  };

  // Submit Episode
  const handleCreateEpisode = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setMsg(null);

    try {
      const res = await fetch("/api/admin/episodes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(episodeForm),
      });
      const data = await res.json();
      if (data.success) {
        setMsg({ type: "success", text: `تم رفع الحلقة ${episodeForm.number} وسيرفرات البث بنجاح!` });
        setEpisodeForm((prev) => ({
          ...prev,
          number: (parseInt(prev.number, 10) + 1).toString(),
        }));
      } else {
        setMsg({ type: "error", text: data.error || "فشل إضافة الحلقة" });
      }
    } catch {
      setMsg({ type: "error", text: "خطأ أثناء إرسال البيانات" });
    } finally {
      setLoading(false);
    }
  };

  if (isAdmin === null || (isAdmin === false && bootstrap === null)) {
    return (
      <div className="min-h-[50vh] flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-white/20 border-t-white animate-spin" />
      </div>
    );
  }

  if (isAdmin === false) {
    const dbError = bootstrap?.error;
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center text-center p-6 space-y-4">
        <div className="w-16 h-16 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-500">
          <ShieldAlert className="w-8 h-8" />
        </div>
        {msg && (
          <div
            className={`max-w-md w-full p-3 rounded-xl border text-xs ${
              msg.type === "success"
                ? "bg-emerald-950/60 border-emerald-600/50 text-emerald-300"
                : "bg-rose-950/60 border-rose-600/50 text-rose-300"
            }`}
          >
            {msg.text}
          </div>
        )}
        {dbError ? (
          <>
            <h1 className="text-2xl font-black text-white">تعذر فتح لوحة الإدارة</h1>
            <p className="text-xs text-neutral-400 max-w-md leading-6">
              {dbError}. تأكد من اتصال قاعدة البيانات (Prisma Postgres) ثم أعد المحاولة.
            </p>
            <button
              onClick={() => router.refresh()}
              className="px-6 py-2 rounded-xl bg-white text-black font-bold text-xs hover:bg-neutral-200 transition-all cursor-pointer"
            >
              إعادة المحاولة
            </button>
          </>
        ) : !sessionUser ? (
          <>
            <h1 className="text-2xl font-black text-white">لوحة الإدارة</h1>
            <p className="text-xs text-neutral-400 max-w-md leading-6">
              سجّل الدخول بحسابك للدخول إلى لوحة الإدارة. إذا لم يكن هناك أي حساب بعد، فأول حساب يتم إنشاؤه يصبح مشرف الموقع تلقائياً.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                onClick={() => router.push("/login")}
                className="px-6 py-2 rounded-xl bg-white text-black font-bold text-xs hover:bg-neutral-200 transition-all cursor-pointer"
              >
                تسجيل الدخول
              </button>
              <button
                onClick={() => router.push("/register")}
                className="px-6 py-2 rounded-xl bg-rose-600 text-white font-bold text-xs hover:bg-rose-500 transition-all cursor-pointer"
              >
                إنشاء أول حساب
              </button>
              <button
                onClick={() => router.push("/")}
                className="px-6 py-2 rounded-xl bg-zinc-800 text-zinc-200 font-bold text-xs hover:bg-zinc-700 transition-all cursor-pointer"
              >
                العودة للرئيسية
              </button>
            </div>
          </>
        ) : bootstrap?.canClaim ? (
          <>
            <h1 className="text-2xl font-black text-white">تفعيل حساب المشرف الأول</h1>
            <p className="text-xs text-neutral-400 max-w-md leading-6">
              لا يوجد حساب مشرف على الموقع حالياً، وحسابك <span className="font-mono text-zinc-200">{sessionUser.email}</span> هو أقدم حساب مسجل. اضغط الزر لتفعيله كمشرف الموقع.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                onClick={claimAdmin}
                disabled={claiming}
                className="px-6 py-2.5 rounded-xl bg-emerald-500 text-black font-black text-xs hover:bg-emerald-400 disabled:opacity-50 transition-all cursor-pointer"
              >
                {claiming ? "جاري التفعيل..." : "تفعيل حسابي كمشرف"}
              </button>
              <button
                onClick={() => router.push("/")}
                className="px-6 py-2.5 rounded-xl bg-zinc-800 text-zinc-200 font-bold text-xs hover:bg-zinc-700 transition-all cursor-pointer"
              >
                العودة للرئيسية
              </button>
            </div>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-black text-white">غير مصرح بالدخول</h1>
            <p className="text-xs text-neutral-400 max-w-md leading-6">
              حسابك <span className="font-mono text-zinc-200">{sessionUser.email}</span> لا يملك صلاحية الإدارة.{" "}
              {bootstrap?.hasAdmin
                ? "سجّل الدخول بحساب المشرف."
                : "يوجد حساب أقدم من حسابك؛ سجّل الدخول به لتفعيله كمشرف."}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                onClick={() => router.push("/login")}
                className="px-6 py-2 rounded-xl bg-white text-black font-bold text-xs hover:bg-neutral-200 transition-all cursor-pointer"
              >
                تسجيل الدخول بحساب آخر
              </button>
              <button
                onClick={() => router.push("/")}
                className="px-6 py-2 rounded-xl bg-zinc-800 text-zinc-200 font-bold text-xs hover:bg-zinc-700 transition-all cursor-pointer"
              >
                العودة للرئيسية
              </button>
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto py-6 px-2 sm:px-0">
      {/* Admin Header */}
      <div className="bg-gradient-to-br from-purple-950/40 via-[#121522] to-[#0f1320] border border-zinc-800/90 rounded-3xl p-6 sm:p-7 space-y-5 shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-white flex items-center gap-2.5">
              <span className="w-3 h-3 rounded-full bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.7)] animate-pulse" />
              لوحة تحكم Rust Anime
            </h1>
            <p className="text-xs text-zinc-400 mt-1.5">
              إدارة الأنميات، الحلقات، السيرفرات، البلاغات، والتعليقات — متصل بـ{" "}
              <span className="text-emerald-400 font-bold">Supabase</span> و{" "}
              <span className="text-purple-300 font-bold">Prisma Postgres</span>
            </p>
          </div>
        </div>

        {/* Clean Tab Bar */}
        <div className="flex flex-wrap gap-2 border-t border-zinc-800/80 pt-4">
          <button
            onClick={() => { setActiveTab("animes"); setMsg(null); }}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeTab === "animes" ? "bg-white text-black shadow-sm" : "bg-zinc-900/80 text-zinc-300 hover:bg-zinc-800 border border-zinc-800"
            }`}
          >
            الأنميات الحالية
          </button>
          <button
            onClick={() => { setActiveTab("add-anime"); setMsg(null); }}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
              activeTab === "add-anime" ? "bg-white text-black shadow-sm" : "bg-zinc-900/80 text-zinc-300 hover:bg-zinc-800 border border-zinc-800"
            }`}
          >
            <PlusCircle className="w-4 h-4" />
            إضافة أنمي جديد
          </button>
          <button
            onClick={() => { setActiveTab("add-episode"); setMsg(null); }}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
              activeTab === "add-episode" ? "bg-white text-black shadow-sm" : "bg-zinc-900/80 text-zinc-300 hover:bg-zinc-800 border border-zinc-800"
            }`}
          >
            <Video className="w-4 h-4" />
            إضافة حلقة يدوياً
          </button>
          <button
            onClick={() => { setActiveTab("auto-scraper"); setMsg(null); }}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
              activeTab === "auto-scraper" ? "bg-gradient-to-r from-amber-500 to-rose-600 text-white shadow-lg shadow-rose-600/20" : "bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 border border-amber-500/30"
            }`}
          >
            <Sparkles className="w-4 h-4" />
            جالب الحلقات التلقائي
          </button>
          <button
            onClick={() => { setActiveTab("reports"); setMsg(null); }}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
              activeTab === "reports" ? "bg-rose-600 text-white shadow-lg shadow-rose-600/20" : "bg-zinc-900/80 text-zinc-300 hover:bg-zinc-800 border border-zinc-800"
            }`}
          >
            <AlertCircle className="w-4 h-4" />
            بلاغات الزوار
          </button>
          <Link
            href="/admin/comments"
            className="px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition bg-purple-600/20 text-purple-200 hover:bg-purple-600/30 border border-purple-500/40"
          >
            <MessageSquare className="w-4 h-4" />
            إدارة التعليقات
          </Link>
          <Link
            href="/admin/users"
            className="px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition bg-emerald-600/20 text-emerald-200 hover:bg-emerald-600/30 border border-emerald-500/40"
          >
            إدارة الأعضاء
          </Link>
          <Link
            href="/admin/status"
            className="px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition bg-sky-600/20 text-sky-200 hover:bg-sky-600/30 border border-sky-500/40"
          >
            حالة النظام
          </Link>
        </div>
      </div>

      <AdminStatsStrip />

      {/* Notifications */}
      {msg && (
        <div
          className={`p-4 rounded-xl border flex items-center gap-2 text-sm ${
            msg.type === "success"
              ? "bg-emerald-950/60 border-emerald-600/50 text-emerald-300"
              : "bg-rose-950/60 border-rose-600/50 text-rose-300"
          }`}
        >
          {msg.type === "success" ? <CheckCircle2 className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
          {msg.text}
        </div>
      )}

      {/* TAB 1: Animes List */}
      {activeTab === "animes" && (
        <div className="bg-[#121522] border border-gray-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-gray-800 pb-3">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Film className="w-5 h-5 text-rose-500" />
              الأنميات المحفوظة في قاعدة البيانات ({animeSearch.trim() ? `${filteredAnimes.length}/${animesList.length}` : animesList.length})
            </h2>
            <button
              onClick={fetchAnimes}
              className="text-xs text-gray-400 hover:text-white flex items-center gap-1 bg-gray-800/60 px-3 py-1.5 rounded-lg"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              تحديث
            </button>
          </div>

          <input
            type="search"
            value={animeSearch}
            onChange={(e) => {
              setAnimeSearch(e.target.value);
              setVisibleAnimes(60);
            }}
            placeholder="ابحث باسم الأنمي أو الـ slug..."
            className="w-full bg-[#181d2e] border border-gray-700/70 rounded-lg px-3 py-2.5 text-sm text-white placeholder:text-gray-500"
          />

          {loading && animesList.length === 0 ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-gray-400">
              <RefreshCw className="w-4 h-4 animate-spin" />
              جاري تحميل الأنميات...
            </div>
          ) : filteredAnimes.length === 0 ? (
            <div className="py-12 text-center text-sm text-gray-400">
              {animesList.length === 0 ? "لا توجد أنميات محفوظة بعد." : "لا توجد نتائج مطابقة للبحث."}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                {filteredAnimes.slice(0, visibleAnimes).map((a) => (
                  <div key={a.id} className="bg-[#171b2b] border border-gray-800 p-3 rounded-xl flex gap-3 items-center">
                    <div className="relative w-14 h-18 rounded-lg overflow-hidden bg-gray-900 flex-shrink-0">
                      <Image referrerPolicy="no-referrer" src={a.poster} alt={a.title} fill className="object-cover" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="font-bold text-xs text-white truncate">{a.title}</h3>
                      <div className="flex items-center gap-2 text-[11px] text-gray-400 mt-1">
                        <span className="text-white">★ {a.rating}</span>
                        <span>•</span>
                        <span>{a.status}</span>
                        <span>•</span>
                        <span className="text-rose-400">{a.type}</span>
                      </div>
                      <span className="text-[10px] text-gray-500 font-mono block mt-1">/{a.slug}</span>
                    </div>
                  </div>
                ))}
              </div>
              {filteredAnimes.length > visibleAnimes && (
                <div className="flex justify-center pt-2">
                  <button
                    onClick={() => setVisibleAnimes((v) => v + 60)}
                    className="text-xs bg-gray-800/70 hover:bg-gray-700 text-gray-200 px-4 py-2 rounded-lg"
                  >
                    عرض المزيد ({filteredAnimes.length - visibleAnimes} متبقي)
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 2: Add New Anime Form */}
      {activeTab === "add-anime" && (
        <form onSubmit={handleCreateAnime} className="bg-[#121522] border border-gray-800 rounded-2xl p-6 space-y-5">
          <h2 className="text-base font-bold text-white border-b border-gray-800 pb-3 flex items-center gap-2">
            <Tv className="w-5 h-5 text-rose-500" />
            بيانات الأنمي الجديد
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block text-gray-300 mb-1">اسم الأنمي بالعربي *</label>
              <input
                type="text"
                required
                value={animeForm.title}
                onChange={(e) => setAnimeForm({ ...animeForm, title: e.target.value })}
                placeholder="مثال: هجوم العمالقة"
                className="w-full bg-[#181d2e] border border-gray-700/70 rounded-lg p-2.5 text-white"
              />
            </div>

            <div>
              <label className="block text-gray-300 mb-1">الرابط المخصص (Slug) بالإنجليزية *</label>
              <input
                type="text"
                required
                value={animeForm.slug}
                onChange={(e) => setAnimeForm({ ...animeForm, slug: e.target.value })}
                placeholder="attack-on-titan"
                className="w-full bg-[#181d2e] border border-gray-700/70 rounded-lg p-2.5 text-white font-mono"
              />
            </div>

            <div>
              <label className="block text-gray-300 mb-1">الاسم بالياباني أو الإنجليزي</label>
              <input
                type="text"
                value={animeForm.japaneseTitle}
                onChange={(e) => setAnimeForm({ ...animeForm, japaneseTitle: e.target.value })}
                placeholder="Shingeki no Kyojin"
                className="w-full bg-[#181d2e] border border-gray-700/70 rounded-lg p-2.5 text-white"
              />
            </div>

            <div>
              <label className="block text-gray-300 mb-1">الاستوديو</label>
              <input
                type="text"
                value={animeForm.studio}
                onChange={(e) => setAnimeForm({ ...animeForm, studio: e.target.value })}
                placeholder="WIT Studio / MAPPA"
                className="w-full bg-[#181d2e] border border-gray-700/70 rounded-lg p-2.5 text-white"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-gray-300 mb-1">قصة الأنمي (Synopsis)</label>
              <textarea
                rows={3}
                value={animeForm.synopsis}
                onChange={(e) => setAnimeForm({ ...animeForm, synopsis: e.target.value })}
                placeholder="اكتب نبذة عن قصة الأنمي هنا..."
                className="w-full bg-[#181d2e] border border-gray-700/70 rounded-lg p-2.5 text-white"
              />
            </div>

            <div>
              <label className="block text-gray-300 mb-1">رابط صورة البوستر (Poster URL) *</label>
              <input
                type="url"
                required
                value={animeForm.poster}
                onChange={(e) => setAnimeForm({ ...animeForm, poster: e.target.value })}
                placeholder="https://..."
                className="w-full bg-[#181d2e] border border-gray-700/70 rounded-lg p-2.5 text-white"
              />
            </div>

            <div>
              <label className="block text-gray-300 mb-1">رابط صورة البنر العريض (Banner URL) *</label>
              <input
                type="url"
                required
                value={animeForm.banner}
                onChange={(e) => setAnimeForm({ ...animeForm, banner: e.target.value })}
                placeholder="https://..."
                className="w-full bg-[#181d2e] border border-gray-700/70 rounded-lg p-2.5 text-white"
              />
            </div>

            <div>
              <label className="block text-gray-300 mb-1">التصنيفات (مفصولة بفاصلة)</label>
              <input
                type="text"
                value={animeForm.genres}
                onChange={(e) => setAnimeForm({ ...animeForm, genres: e.target.value })}
                placeholder="أكشن, شونين, دراما"
                className="w-full bg-[#181d2e] border border-gray-700/70 rounded-lg p-2.5 text-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-gray-300 mb-1">الحالة</label>
                <select
                  value={animeForm.status}
                  onChange={(e) => setAnimeForm({ ...animeForm, status: e.target.value })}
                  className="w-full bg-[#181d2e] border border-gray-700/70 rounded-lg p-2.5 text-white"
                >
                  <option value="مستمر">مستمر</option>
                  <option value="مكتمل">مكتمل</option>
                </select>
              </div>
              <div>
                <label className="block text-gray-300 mb-1">التقييم</label>
                <input
                  type="number"
                  step="0.1"
                  value={animeForm.rating}
                  onChange={(e) => setAnimeForm({ ...animeForm, rating: e.target.value })}
                  className="w-full bg-[#181d2e] border border-gray-700/70 rounded-lg p-2.5 text-white"
                />
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-rose-600 hover:bg-rose-700 text-white font-bold py-3 rounded-xl transition-all shadow-lg shadow-rose-600/30 text-sm"
          >
            {loading ? "جاري الحفظ في قاعدة البيانات..." : "حفظ الأنمي في قاعدة البيانات"}
          </button>
        </form>
      )}

      {/* TAB 3: Add Episode & Stream Servers */}
      {activeTab === "add-episode" && (
        <form onSubmit={handleCreateEpisode} className="bg-[#121522] border border-gray-800 rounded-2xl p-6 space-y-5">
          <h2 className="text-base font-bold text-white border-b border-gray-800 pb-3 flex items-center gap-2">
            <Video className="w-5 h-5 text-rose-500" />
            إضافة حلقة جديدة وسيرفرات المشاهدة
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block text-gray-300 mb-1">اختر الأنمي *</label>
              <select
                value={episodeForm.animeId}
                onChange={(e) => setEpisodeForm({ ...episodeForm, animeId: e.target.value })}
                className="w-full bg-[#181d2e] border border-gray-700/70 rounded-lg p-2.5 text-white"
              >
                {animesList.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-gray-300 mb-1">رقم الحلقة *</label>
              <input
                type="number"
                required
                value={episodeForm.number}
                onChange={(e) => setEpisodeForm({ ...episodeForm, number: e.target.value })}
                className="w-full bg-[#181d2e] border border-gray-700/70 rounded-lg p-2.5 text-white"
              />
            </div>

            <div>
              <label className="block text-gray-300 mb-1">عنوان الحلقة</label>
              <input
                type="text"
                value={episodeForm.title}
                onChange={(e) => setEpisodeForm({ ...episodeForm, title: e.target.value })}
                placeholder="عنوان الحلقة (اختياري)"
                className="w-full bg-[#181d2e] border border-gray-700/70 rounded-lg p-2.5 text-white"
              />
            </div>
          </div>

          {/* Servers list */}
          <div className="space-y-3 pt-2">
            <h3 className="text-xs font-bold text-gray-200">سيرفرات المشاهدة (Embed Players):</h3>
            {episodeForm.servers.map((srv, idx) => (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-[#181d2e] p-3 rounded-lg border border-gray-700/50 text-xs">
                <input
                  type="text"
                  placeholder="اسم السيرفر (مثال: Vidmoly / Risto Server)"
                  value={srv.name}
                  onChange={(e) => {
                    const next = [...episodeForm.servers];
                    next[idx].name = e.target.value;
                    setEpisodeForm({ ...episodeForm, servers: next });
                  }}
                  className="bg-[#121522] border border-gray-700 rounded p-2 text-white"
                />
                <input
                  type="url"
                  placeholder="رابط التضمين (Embed URL)"
                  value={srv.url}
                  onChange={(e) => {
                    const next = [...episodeForm.servers];
                    next[idx].url = e.target.value;
                    setEpisodeForm({ ...episodeForm, servers: next });
                  }}
                  className="bg-[#121522] border border-gray-700 rounded p-2 text-white font-mono text-[11px]"
                />
                <input
                  type="text"
                  placeholder="الجودة (1080p, 720p...)"
                  value={srv.quality}
                  onChange={(e) => {
                    const next = [...episodeForm.servers];
                    next[idx].quality = e.target.value;
                    setEpisodeForm({ ...episodeForm, servers: next });
                  }}
                  className="bg-[#121522] border border-gray-700 rounded p-2 text-white"
                />
              </div>
            ))}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-rose-600 hover:bg-rose-700 text-white font-bold py-3 rounded-xl transition-all shadow-lg shadow-rose-600/30 text-sm"
          >
            {loading ? "جاري الإضافة إلى قاعدة البيانات..." : "إضافة الحلقة وسيرفرات البث"}
          </button>
        </form>
      )}

      {/* TAB 4: REA Auto Scraper Tool */}
      {activeTab === "auto-scraper" && (
        <div className="bg-[#121522] border border-neutral-800 rounded-3xl p-6 sm:p-8 space-y-6">
          <div className="border-b border-neutral-800 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-black text-white flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-amber-400" />
                أداة جلب واستخراج الحلقات الحقيقية التلقائية (REA Auto-Extractor)
              </h2>
              <p className="text-xs text-neutral-400 mt-1">
                المزامنة التلقائية مفعّلة عبر GitHub Actions وتعمل كل 10 دقائق لسحب أحدث الحلقات من WitAnime و Anime4up و AnimeNest و Anime Slayer تلقائياً.
              </p>
            </div>
            <button
              type="button"
              disabled={scraping}
              onClick={async () => {
                setScraping(true);
                setMsg(null);
                try {
                  const res = await fetch("/api/admin/auto-sync", { method: "POST" });
                  const data = await res.json();
                  if (data.success) {
                    setMsg({
                      type: "success",
                      text: `تمت المزامنة التلقائية: فُحصت ${data.latest} حلقة، أُضيفت ${data.inserted} جديدة (${data.existing} موجودة مسبقاً).`,
                    });
                  } else {
                    setMsg({ type: "error", text: data.error || "فشلت المزامنة التلقائية" });
                  }
                } catch {
                  setMsg({ type: "error", text: "حدث خطأ أثناء الاتصال بالمزامنة التلقائية" });
                } finally {
                  setScraping(false);
                }
              }}
              className="shrink-0 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-black font-black text-sm transition cursor-pointer"
            >
              {scraping ? "جاري المزامنة..." : "مزامنة تلقائية فورية الآن"}
            </button>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!scraperForm.sourceUrl.trim()) {
                await pullEpisodes();
                return;
              }
              setScraping(true);
              setMsg(null);
              try {
                const res = await fetch("/api/admin/scraper", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(scraperForm),
                });
                const data = await res.json();
                if (data.success) {
                  setMsg({ type: "success", text: data.message });
                } else {
                  setMsg({ type: "error", text: data.error || "فشل الجلب التلقائي" });
                }
              } catch {
                setMsg({ type: "error", text: "حدث خطأ أثناء الاتصال بالأداة" });
              } finally {
                setScraping(false);
              }
            }}
            className="space-y-4 max-w-2xl"
          >
            <div className="space-y-2">
              <label className="block text-xs font-bold text-gray-300">
                اختر أو اكتب اسم الأنمي المستهدف:
              </label>
              <input
                type="text"
                list="rea-anime-datalist"
                placeholder="اكتب اسم الأنمي هنا (مثل: One Piece أو Dragon Ball)..."
                onChange={(e) => {
                  const val = e.target.value.trim().toLowerCase();
                  if (!val) {
                    setScraperForm({ ...scraperForm, animeId: "" });
                    return;
                  }
                  const match = animesList.find(
                    (a) =>
                      a.title.toLowerCase() === val ||
                      a.slug.toLowerCase() === val ||
                      `${a.title} (${a.slug})`.toLowerCase() === val ||
                      a.title.toLowerCase().includes(val) ||
                      a.slug.toLowerCase().includes(val)
                  );
                  if (match) {
                    setScraperForm({ ...scraperForm, animeId: match.id });
                  }
                }}
                className="w-full bg-[#181d2e] border border-gray-700 focus:border-purple-500 rounded-xl p-3 text-white text-xs focus:outline-none"
              />
              <datalist id="rea-anime-datalist">
                {animesList.map((a) => (
                  <option key={a.id} value={`${a.title} (${a.slug})`} />
                ))}
              </datalist>
              <QuickAnimeImport
                onImported={(a) => {
                  setAnimesList((prev) => [
                    { id: a.id, slug: a.slug, title: a.title, poster: "", rating: 0, status: "مستمر", type: "TV" },
                    ...prev,
                  ]);
                  setScraperForm((prev) => ({ ...prev, animeId: a.id }));
                  setMsg({ type: "success", text: `تم استيراد "${a.title}" وتحديده تلقائياً في القائمة!` });
                }}
              />
              <select
                value={scraperForm.animeId}
                onChange={(e) => setScraperForm({ ...scraperForm, animeId: e.target.value })}
                required
                className="w-full bg-[#181d2e] border border-gray-700 rounded-xl p-2.5 text-zinc-300 text-xs"
              >
                <option value="">-- أو اختر من القائمة --</option>
                {animesList.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title} ({a.slug})
                  </option>
                ))}
              </select>
            </div>

            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3.5 space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-emerald-300">
                    سحب الحلقات الناقصة من Anime Slayer
                  </p>
                  <p className="text-[11px] text-neutral-400 mt-0.5">
                    يجلب قائمة الحلقات كاملةً من المصدر ويملأ الفجوات مباشرة في قاعدة البيانات.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={pullingEpisodes || !scraperForm.animeId}
                  onClick={pullEpisodes}
                  className="shrink-0 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {pullingEpisodes ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      جاري سحب الحلقات...
                    </>
                  ) : (
                    "سحب الحلقات من Anime Slayer"
                  )}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-300 mb-1">
                رابط المصدر الخارجي (اختياري — WitAnime / Anime4up):
              </label>
              <input
                type="url"
                placeholder="اتركه فارغاً للسحب المباشر من Anime Slayer"
                value={scraperForm.sourceUrl}
                onChange={(e) => setScraperForm({ ...scraperForm, sourceUrl: e.target.value })}
                className="w-full bg-[#181d2e] border border-gray-700 rounded-xl p-3 text-white text-xs font-mono"
              />
              <span className="text-[11px] text-neutral-500 mt-1 block">
                اترك الرابط فارغاً واضغط زر البدء لسحب الحلقات الناقصة من Anime Slayer، أو ضع رابط صفحة الأنمي لاستخراج الحلقات والسيرفرات من المصدر.
              </span>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-gray-300 mb-1">من الحلقة رقم:</label>
                <input
                  type="number"
                  min="1"
                  value={scraperForm.startEp}
                  onChange={(e) => setScraperForm({ ...scraperForm, startEp: parseInt(e.target.value) || 1 })}
                  className="w-full bg-[#181d2e] border border-gray-700 rounded-xl p-3 text-white text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-300 mb-1">إلى الحلقة رقم:</label>
                <input
                  type="number"
                  min="1"
                  value={scraperForm.endEp}
                  onChange={(e) => setScraperForm({ ...scraperForm, endEp: parseInt(e.target.value) || 12 })}
                  className="w-full bg-[#181d2e] border border-gray-700 rounded-xl p-3 text-white text-xs"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={scraping || pullingEpisodes}
              className="w-full bg-gradient-to-r from-amber-500 to-rose-600 hover:from-amber-600 hover:to-rose-700 text-white font-extrabold py-3.5 rounded-xl shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer text-sm"
            >
              {scraping || pullingEpisodes ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>جاري استخراج الحلقات والسيرفرات الحقيقية ورفعها إلى قاعدة البيانات...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>بدء الاستخراج والمزامنة التلقائية الآن</span>
                </>
              )}
            </button>
          </form>
        </div>
      )}

      {/* TAB 5: Visitor reports / contact messages */}
      {activeTab === "reports" && (
        <div className="bg-[#121522] border border-gray-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-gray-800 pb-3">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <AlertCircle className="w-5 h-5 text-rose-500" />
              بلاغات الزوار والرسائل ({reports.length})
            </h2>
            <button
              onClick={fetchReports}
              className="text-xs text-gray-400 hover:text-white flex items-center gap-1 bg-gray-800/60 px-3 py-1.5 rounded-lg"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${reportsLoading ? "animate-spin" : ""}`} />
              تحديث
            </button>
          </div>
          {reportsLoading ? (
            <p className="text-xs text-zinc-400 py-8 text-center">جاري جلب البلاغات...</p>
          ) : reports.length === 0 ? (
            <p className="text-xs text-zinc-400 py-8 text-center">لا توجد بلاغات أو رسائل حتى الآن.</p>
          ) : (
            <div className="space-y-3">
              {reports.map((report) => (
                <div key={report.id} className="bg-[#171b2b] border border-gray-800 rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          report.status === "resolved"
                            ? "bg-emerald-500/15 text-emerald-400"
                            : report.status === "in_progress"
                              ? "bg-amber-500/15 text-amber-400"
                              : "bg-rose-500/15 text-rose-400"
                        }`}
                      >
                        {REPORT_STATUS_LABELS[report.status] || report.status}
                      </span>
                      <span className="text-xs font-bold text-white">
                        {REPORT_TYPE_LABELS[report.type] || report.type}
                      </span>
                    </div>
                    <span className="text-[10px] text-zinc-500">{formatReportDate(report.createdAt)}</span>
                  </div>

                  <div className="text-[11px] text-zinc-400 flex flex-wrap gap-x-4 gap-y-1">
                    {(report.name || report.email) && (
                      <span>
                        المرسل: <span className="text-zinc-200">{report.name || "زائر"}</span>
                        {report.email ? (
                          <>
                            {" "}
                            (<a href={`mailto:${report.email}`} dir="ltr" className="text-cyan-400 hover:underline">{report.email}</a>)
                          </>
                        ) : null}
                      </span>
                    )}
                    {report.animeSlug && (
                      <span>
                        الأنمي:{" "}
                        <a
                          href={`/anime/${report.animeSlug}${report.episodeNumber ? `/watch/${encodeURIComponent(report.episodeNumber)}` : ""}`}
                          className="text-cyan-400 hover:underline font-mono"
                          dir="ltr"
                        >
                          {report.animeSlug}{report.episodeNumber ? ` #${report.episodeNumber}` : ""}
                        </a>
                      </span>
                    )}
                  </div>

                  <p className="text-sm text-zinc-200 leading-7 whitespace-pre-wrap break-words">{report.message}</p>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-800/70">
                    <select
                      value={report.status}
                      onChange={(e) => updateReportStatus(report.id, e.target.value)}
                      className="bg-[#121522] border border-gray-700 rounded-lg px-2.5 py-1.5 text-[11px] text-white"
                    >
                      <option value="new">جديد</option>
                      <option value="in_progress">قيد المعالجة</option>
                      <option value="resolved">تم الحل</option>
                    </select>
                    <span className="text-[10px] text-zinc-500 font-mono" dir="ltr">{report.id}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
