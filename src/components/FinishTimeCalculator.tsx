"use client";

import { useState } from "react";
import { Clock } from "lucide-react";

export function FinishTimeCalculator({ totalEpisodes }: { totalEpisodes: number }) {
  const [perDay, setPerDay] = useState(3);
  if (!totalEpisodes || totalEpisodes <= 1) return null;

  const totalMinutes = totalEpisodes * 24;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const days = Math.ceil(totalEpisodes / perDay);

  return (
    <div className="mt-4 bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 text-sm">
        <Clock className="w-4 h-4 text-purple-400 shrink-0" />
        <div className="text-zinc-300">
          <span className="font-bold text-white">وش باقي؟ </span>
          <span>
            إجمالي المدة{" "}
            <strong className="text-purple-300">
              {hours} ساعة{mins > 0 ? ` و${mins} دقيقة` : ""}
            </strong>{" "}
            — تخلّصه خلال{" "}
            <strong className="text-emerald-400">
              {days} {days === 1 ? "يوم" : days === 2 ? "يومين" : days <= 10 ? "أيام" : "يوم"}
            </strong>
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2 text-xs text-zinc-400 shrink-0">
        <span>بمعدل</span>
        <select
          value={perDay}
          onChange={(e) => setPerDay(Number(e.target.value))}
          className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-white font-bold focus:outline-none focus:border-purple-500 cursor-pointer"
        >
          {[1, 2, 3, 4, 5, 6, 8, 10, 12].map((n) => (
            <option key={n} value={n}>
              {n} حلقات/يوم
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
