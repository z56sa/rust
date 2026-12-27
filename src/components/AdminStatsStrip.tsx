"use client";

import { useEffect, useState } from "react";

interface AdminStats {
  animes: number;
  episodes: number;
  users: number;
  comments: number;
  newReports: number;
}

export function AdminStatsStrip() {
  const [stats, setStats] = useState<AdminStats | null>(null);

  useEffect(() => {
    fetch("/api/admin/stats")
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && d.stats) setStats(d.stats);
      })
      .catch(() => {});
  }, []);

  if (!stats) return null;

  const cards = [
    { label: "إجمالي الأنميات", value: stats.animes.toLocaleString("en-US"), color: "text-white" },
    { label: "إجمالي الحلقات", value: stats.episodes.toLocaleString("en-US"), color: "text-emerald-400" },
    { label: "المستخدمون", value: stats.users.toLocaleString("en-US"), color: "text-purple-300" },
    { label: "التعليقات", value: stats.comments.toLocaleString("en-US"), color: "text-sky-300" },
    { label: "بلاغات جديدة", value: stats.newReports.toLocaleString("en-US"), color: "text-rose-400" },
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
      {cards.map((c) => (
        <div
          key={c.label}
          className="bg-[#121522] border border-zinc-800/90 hover:border-purple-500/40 rounded-2xl p-4 text-center space-y-1 transition shadow-sm"
        >
          <p className={`text-2xl font-black tracking-tight ${c.color}`}>{c.value}</p>
          <p className="text-[11px] font-medium text-zinc-400">{c.label}</p>
        </div>
      ))}
    </div>
  );
}
