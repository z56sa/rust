"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Shuffle, Loader2 } from "lucide-react";

type Pick = { slug: string; title: string };

const LAST_KEY = "lastRandomAnime";

// A button labelled "أنمي عشوائي". Pressing it fetches a random show and opens
// it immediately. The last opened slug is remembered (localStorage) and sent as
// `exclude`, so pressing it again always lands on a different anime.
const GENRES = ["أكشن", "مغامرة", "كوميديا", "دراما", "فانتازيا", "رومانسي", "غموض", "رعب", "رياضة", "خيال علمي"];

export function RandomAnimeButton({ initial }: { initial: Pick | null }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [genre, setGenre] = useState("");

  async function openRandom() {
    if (loading) return;
    setLoading(true);
    try {
      let exclude = "";
      try {
        exclude = window.localStorage.getItem(LAST_KEY) || "";
      } catch {
        // localStorage can be blocked; random still works without exclusion.
      }

      const params = new URLSearchParams({ t: String(Date.now()) });
      if (exclude) params.set("exclude", exclude);
      if (genre) params.set("genre", genre);

      const res = await fetch(`/api/random-anime?${params.toString()}`, {
        cache: "no-store",
      });
      const data = (await res.json()) as Pick & { success?: boolean };
      if (data?.slug) {
        try {
          window.localStorage.setItem(LAST_KEY, data.slug);
        } catch {
          // Ignore storage errors.
        }
        router.push(`/anime/${data.slug}`);
        return;
      }
    } catch {
      // Fall back to the server-rendered pick below.
    }
    if (initial?.slug) {
      router.push(`/anime/${initial.slug}`);
      return;
    }
    setLoading(false);
  }

  return (
    <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5">
      <span className="text-xs sm:text-sm text-zinc-400 font-medium">
        لا تعرف ماذا تشاهد؟ جرّب:
      </span>
      <div className="inline-flex items-center rounded-full bg-[#121522] border border-zinc-800 p-1 shadow-lg">
        <select
          value={genre}
          onChange={(e) => setGenre(e.target.value)}
          aria-label="اختيار تصنيف"
          className="bg-transparent text-zinc-200 text-xs sm:text-sm font-semibold px-3.5 py-1.5 rounded-full focus:outline-none cursor-pointer"
        >
          <option value="" className="bg-[#121522] text-white">كل التصنيفات</option>
          {GENRES.map((g) => (
            <option key={g} value={g} className="bg-[#121522] text-white">{g}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={openRandom}
          disabled={loading}
          aria-busy={loading}
          className="group inline-flex items-center gap-2 bg-gradient-to-l from-rose-600 to-rose-500 hover:from-rose-500 hover:to-rose-400 disabled:opacity-70 text-white px-5 py-2 rounded-full font-bold text-xs sm:text-sm shadow-md shadow-rose-900/30 transition-all active:scale-95 cursor-pointer"
          title="افتح أنميًا عشوائيًا"
        >
          {loading ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
          ) : (
            <Shuffle className="w-4 h-4 shrink-0 transition-transform group-hover:rotate-180" />
          )}
          <span>أنمي عشوائي</span>
        </button>
      </div>
    </div>
  );
}
