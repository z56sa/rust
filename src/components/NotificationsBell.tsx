"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";

interface NotificationItem {
  animeSlug: string;
  animeTitle: string;
  poster: string;
  episodeNumber: number;
  episodeTitle: string;
}

const SEEN_KEY = "rust_seen_notifications_v1";

export function NotificationsBell() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loggedIn, setLoggedIn] = useState(false);
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/notifications")
      .then((r) => r.json())
      .then((data) => {
        if (!active || !data?.loggedIn) return;
        setLoggedIn(true);
        const list: NotificationItem[] = Array.isArray(data.notifications) ? data.notifications : [];
        setItems(list);
        try {
          const seen = new Set<string>(JSON.parse(localStorage.getItem(SEEN_KEY) || "[]"));
          setUnread(list.filter((i) => !seen.has(`${i.animeSlug}:${i.episodeNumber}`)).length);
        } catch {
          setUnread(list.length);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  if (!loggedIn) return null;

  function toggleOpen() {
    setOpen((prev) => {
      const next = !prev;
      if (next && items.length > 0) {
        try {
          const keys = items.map((i) => `${i.animeSlug}:${i.episodeNumber}`);
          localStorage.setItem(SEEN_KEY, JSON.stringify(keys));
        } catch {}
        setUnread(0);
      }
      return next;
    });
  }

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={toggleOpen}
        aria-label="الإشعارات"
        className="relative p-2 rounded-full bg-zinc-900/80 border border-zinc-800 hover:border-zinc-600 text-zinc-300 hover:text-white transition cursor-pointer"
      >
        <Bell className="w-4 h-4" />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute left-0 mt-2 w-72 bg-[#121522] border border-zinc-800 rounded-2xl shadow-2xl z-50 overflow-hidden">
          <div className="px-4 py-2.5 border-b border-zinc-800 text-xs font-bold text-white flex items-center justify-between">
            <span>آخر الحلقات من قائمتك</span>
            <span className="text-zinc-500">{items.length}</span>
          </div>
          <div className="max-h-80 overflow-y-auto divide-y divide-zinc-800/70">
            {items.length === 0 ? (
              <p className="p-4 text-xs text-zinc-400 text-center">
                أضف أنميات إلى قائمتك لتصلك تنبيهات أحدث الحلقات هنا.
              </p>
            ) : (
              items.map((item) => (
                <Link
                  key={`${item.animeSlug}-${item.episodeNumber}`}
                  href={`/anime/${item.animeSlug}/watch/${item.episodeNumber}`}
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-3 p-3 hover:bg-zinc-800/50 transition"
                >
                  <div className="w-9 h-12 rounded-md overflow-hidden bg-zinc-900 shrink-0">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={item.poster} alt={item.animeTitle} className="w-full h-full object-cover" />
                  </div>
                  <div className="min-w-0 flex-1 text-right">
                    <p className="text-xs font-bold text-zinc-100 truncate">{item.animeTitle}</p>
                    <p className="text-[11px] text-emerald-400 mt-0.5">
                      الحلقة {item.episodeNumber} متاحة الآن
                    </p>
                  </div>
                </Link>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
