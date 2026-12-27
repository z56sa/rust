"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { SlidersHorizontal, Search, Star, RotateCcw } from "lucide-react";

interface DiscoverItem {
  id: string;
  slug: string;
  title: string;
  poster: string;
  rating: number | null;
  status: string;
  type: string;
  releaseYear: number | null;
  totalEpisodes: string | null;
}

const GENRES = [
  "أكشن",
  "مغامرة",
  "كوميديا",
  "دراما",
  "فانتازيا",
  "رومانسي",
  "خيال علمي",
  "غموض",
  "رعب",
  "رياضة",
  "شرائح من الحياة",
  "نفسي",
];

const YEARS = Array.from({ length: 30 }, (_, i) => 2026 - i);

export default function DiscoverPage() {
  const [q, setQ] = useState("");
  const [genre, setGenre] = useState("");
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [year, setYear] = useState("");
  const [minRating, setMinRating] = useState("");
  const [sort, setSort] = useState("rating");
  const [items, setItems] = useState<DiscoverItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (genre) params.set("genre", genre);
      if (status) params.set("status", status);
      if (type) params.set("type", type);
      if (year) params.set("year", year);
      if (minRating) params.set("minRating", minRating);
      if (sort) params.set("sort", sort);

      fetch(`/api/discover?${params.toString()}`, { signal: controller.signal })
        .then((r) => r.json())
        .then((d) => {
          if (Array.isArray(d?.items)) setItems(d.items);
        })
        .catch(() => {})
        .finally(() => setLoading(false));
    }, 200);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, genre, status, type, year, minRating, sort]);

  function resetFilters() {
    setQ("");
    setGenre("");
    setStatus("");
    setType("");
    setYear("");
    setMinRating("");
    setSort("rating");
  }

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-6">
      <div className="bg-gradient-to-br from-purple-950/40 via-[#121522] to-[#0f1320] border border-zinc-800 rounded-3xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black text-white flex items-center gap-2">
              <SlidersHorizontal className="w-5 h-5 text-purple-400" />
              الاستكشاف والبحث المتقدم
            </h1>
            <p className="text-xs text-zinc-400 mt-1">
              فلتر الأنميات حسب التصنيف، الحالة، السنة، النوع، وأقل تقييم
            </p>
          </div>
          <button
            type="button"
            onClick={resetFilters}
            className="px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 hover:border-purple-500/50 text-xs font-bold text-zinc-200 flex items-center gap-1.5 cursor-pointer transition"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            إعادة تعيين
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-zinc-500 absolute right-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="ابحث باسم الأنمي..."
              className="w-full pr-10 pl-3 py-2.5 rounded-xl bg-zinc-950/80 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-purple-500"
            />
          </div>

          <select
            value={genre}
            onChange={(e) => setGenre(e.target.value)}
            className="px-3 py-2.5 rounded-xl bg-zinc-950/80 border border-zinc-800 text-sm text-white focus:outline-none focus:border-purple-500 cursor-pointer"
          >
            <option value="">كل التصنيفات</option>
            {GENRES.map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>

          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="px-3 py-2.5 rounded-xl bg-zinc-950/80 border border-zinc-800 text-sm text-white focus:outline-none focus:border-purple-500 cursor-pointer"
          >
            <option value="">كل الحالات</option>
            <option value="مستمر">مستمر</option>
            <option value="مكتمل">مكتمل</option>
          </select>

          <select
            value={type}
            onChange={(e) => setType(e.target.value)}
            className="px-3 py-2.5 rounded-xl bg-zinc-950/80 border border-zinc-800 text-sm text-white focus:outline-none focus:border-purple-500 cursor-pointer"
          >
            <option value="">كل الأنواع</option>
            <option value="TV">TV</option>
            <option value="Movie">Movie</option>
            <option value="OVA">OVA</option>
            <option value="ONA">ONA</option>
          </select>

          <select
            value={year}
            onChange={(e) => setYear(e.target.value)}
            className="px-3 py-2.5 rounded-xl bg-zinc-950/80 border border-zinc-800 text-sm text-white focus:outline-none focus:border-purple-500 cursor-pointer"
          >
            <option value="">كل السنوات</option>
            {YEARS.map((y) => (
              <option key={y} value={String(y)}>{y}</option>
            ))}
          </select>

          <select
            value={minRating}
            onChange={(e) => setMinRating(e.target.value)}
            className="px-3 py-2.5 rounded-xl bg-zinc-950/80 border border-zinc-800 text-sm text-white focus:outline-none focus:border-purple-500 cursor-pointer"
          >
            <option value="">أي تقييم</option>
            <option value="9">9+ ممتاز</option>
            <option value="8">8+ رائع</option>
            <option value="7">7+ جيد جداً</option>
            <option value="6">6+ جيد</option>
          </select>

          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="px-3 py-2.5 rounded-xl bg-zinc-950/80 border border-zinc-800 text-sm text-white focus:outline-none focus:border-purple-500 cursor-pointer"
          >
            <option value="rating">الأعلى تقييماً</option>
            <option value="newest">الأحدث إصداراً</option>
            <option value="views">الأكثر مشاهدة</option>
          </select>
        </div>
      </div>

      <div className="flex items-center justify-between text-xs text-zinc-400">
        <span>النتائج: <strong className="text-white">{items.length}</strong> أنمي</span>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className="aspect-[2/3] rounded-2xl bg-zinc-900/70 animate-pulse border border-zinc-800/60" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <p className="text-sm text-zinc-400 bg-zinc-900/40 border border-zinc-800 rounded-2xl p-10 text-center">
          لا توجد أنميات مطابقة للفلاتر المختارة.
        </p>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {items.map((item) => (
            <Link
              key={item.id}
              href={`/anime/${item.slug}`}
              className="group bg-[#121522] border border-zinc-800/80 hover:border-purple-500/50 rounded-2xl overflow-hidden transition"
            >
              <div className="relative aspect-[2/3] bg-zinc-900 overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={item.poster}
                  alt={item.title}
                  loading="lazy"
                  className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                />
                {item.rating ? (
                  <div className="absolute top-2 right-2 bg-black/80 px-1.5 py-0.5 rounded-md text-[10px] font-bold text-white flex items-center gap-0.5">
                    <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                    {Number(item.rating).toFixed(1)}
                  </div>
                ) : null}
                <div className="absolute top-2 left-2 bg-zinc-950/85 px-1.5 py-0.5 rounded-md text-[10px] font-bold text-zinc-200">
                  {item.type}
                </div>
              </div>
              <div className="p-2.5 text-right space-y-0.5">
                <p className="text-xs font-bold text-zinc-100 group-hover:text-purple-300 truncate">{item.title}</p>
                <p className="text-[10px] text-zinc-500">
                  {item.releaseYear || "—"} · {item.status}
                </p>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
