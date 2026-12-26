"use client";

import { useEffect, useState } from "react";
import { Sparkles, Tv, Clock, Flame } from "lucide-react";

interface HistoryEntry {
  animeSlug: string;
  animeTitle: string;
  episodeNumber: number;
}

export function AnimeStatsCard() {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("rust_watch_history_v3");
      const local: HistoryEntry[] = raw ? JSON.parse(raw) : [];
      if (Array.isArray(local)) setEntries(local);
    } catch {}

    fetch("/api/user/history")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d?.history) && d.history.length > 0) {
          setEntries(d.history);
        }
      })
      .catch(() => {});
  }, []);

  const totalAnimes = entries.length;
  const totalEpisodes = entries.reduce((sum, e) => sum + (Number(e.episodeNumber) || 1), 0);
  const totalHours = Math.round((totalEpisodes * 24) / 60);
  const topAnime = entries[0]?.animeTitle || "لم تبدأ بعد";

  return (
    <div className="bg-gradient-to-br from-purple-950/60 via-[#121522] to-emerald-950/40 border border-purple-500/30 rounded-3xl p-6 space-y-5">
      <div className="flex items-center gap-2 text-white font-black text-lg">
        <Sparkles className="w-5 h-5 text-purple-400" />
        <span>تقرير الأنمي الخاص بالمستخدم</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-black/30 border border-white/10 rounded-2xl p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-zinc-400">
            <Tv className="w-4 h-4 text-purple-400" />
            <span>الأنميات المتابعة</span>
          </div>
          <p className="text-2xl font-black text-white">{totalAnimes}</p>
        </div>

        <div className="bg-black/30 border border-white/10 rounded-2xl p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-zinc-400">
            <Flame className="w-4 h-4 text-amber-400" />
            <span>إجمالي الحلقات</span>
          </div>
          <p className="text-2xl font-black text-white">{totalEpisodes}</p>
        </div>

        <div className="bg-black/30 border border-white/10 rounded-2xl p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-zinc-400">
            <Clock className="w-4 h-4 text-emerald-400" />
            <span>ساعات المشاهدة</span>
          </div>
          <p className="text-2xl font-black text-white">{totalHours} ساعة</p>
        </div>
      </div>

      <p className="text-xs text-zinc-400">
        آخر أنمي شاهده: <strong className="text-white">{topAnime}</strong>
      </p>
    </div>
  );
}
