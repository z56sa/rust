"use client";

import { useState } from "react";
import { Search, Plus, Check, Loader2 } from "lucide-react";

interface AniResult {
  anilistId: number;
  title: string;
  japaneseTitle: string;
  slug: string;
  poster: string;
  banner: string;
  synopsis: string;
  rating: number;
  releaseYear: number | null;
  totalEpisodes: string;
  status: string;
  type: string;
  genres: string;
  studio: string;
}

export function QuickAnimeImport({ onImported }: { onImported?: (a: { id: string; slug: string; title: string }) => void }) {
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<AniResult[]>([]);
  const [addingId, setAddingId] = useState<number | null>(null);
  const [addedIds, setAddedIds] = useState<Record<number, boolean>>({});

  async function search(e?: React.FormEvent | React.MouseEvent | React.KeyboardEvent) {
    e?.preventDefault?.();
    if (!q.trim()) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/import-anime?q=${encodeURIComponent(q.trim())}`);
      const data = await res.json();
      setResults(Array.isArray(data?.results) ? data.results : []);
    } finally {
      setLoading(false);
    }
  }

  async function addAnime(item: AniResult) {
    setAddingId(item.anilistId);
    try {
      const res = await fetch("/api/admin/import-anime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(item),
      });
      const data = await res.json();
      if (data?.success && data.anime) {
        setAddedIds((p) => ({ ...p, [item.anilistId]: true }));
        onImported?.(data.anime);
      }
    } finally {
      setAddingId(null);
    }
  }

  return (
    <div className="rounded-2xl border border-purple-500/30 bg-purple-950/20 p-4 space-y-3">
      <div>
        <p className="text-xs font-black text-purple-200">استيراد سريع بضغطة واحدة (من AniList)</p>
        <p className="text-[11px] text-zinc-400 mt-0.5">
          اكتب اسم أي أنمي (مثل <span className="text-zinc-200 font-mono">Spirit Circle</span>) ليُضاف تلقائياً مع البوستر والبنر والقصة والتقييم.
        </p>
      </div>
      <div className="flex gap-2">
        <input
          type="text"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              search(e);
            }
          }}
          placeholder="ابحث باسم الأنمي لإضافته فوراً..."
          className="flex-1 bg-zinc-950/80 border border-zinc-700 focus:border-purple-500 rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none"
        />
        <button
          type="button"
          onClick={search}
          disabled={loading}
          className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
          بحث
        </button>
      </div>
      {results.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pt-1">
          {results.map((r) => (
            <div key={r.anilistId} className="flex items-center gap-3 bg-zinc-950/70 border border-zinc-800 rounded-xl p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={r.poster} alt={r.title} className="w-10 h-14 rounded-lg object-cover shrink-0" />
              <div className="min-w-0 flex-1 text-right">
                <p className="text-xs font-bold text-white truncate">{r.title}</p>
                <p className="text-[10px] text-zinc-400">
                  {r.releaseYear || "—"} · {r.type} · {r.status} · ★ {r.rating}
                </p>
              </div>
              <button
                type="button"
                disabled={addingId === r.anilistId || addedIds[r.anilistId]}
                onClick={() => addAnime(r)}
                className={`shrink-0 px-3 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer transition ${
                  addedIds[r.anilistId]
                    ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                    : "bg-white text-black hover:bg-zinc-200"
                }`}
              >
                {addedIds[r.anilistId] ? (
                  <>
                    <Check className="w-3 h-3" /> تمت
                  </>
                ) : addingId === r.anilistId ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <>
                    <Plus className="w-3 h-3" /> إضافة
                  </>
                )}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
