"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { MessageSquare, Trash2, ArrowRight, AlertTriangle } from "lucide-react";

interface AdminComment {
  id: string;
  animeSlug: string;
  episodeNumber: number;
  authorName: string;
  content: string;
  isSpoiler: boolean;
  likes: number;
  createdAt: number;
}

export default function AdminCommentsPage() {
  const [comments, setComments] = useState<AdminComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [onlySpoilers, setOnlySpoilers] = useState(false);

  useEffect(() => {
    fetch("/api/admin/comments")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d?.comments)) setComments(d.comments);
      })
      .finally(() => setLoading(false));
  }, []);

  async function handleDelete(id: string) {
    const res = await fetch(`/api/admin/comments?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    const data = await res.json();
    if (data.success) {
      setComments((prev) => prev.filter((c) => c.id !== id));
    }
  }

  const visible = onlySpoilers ? comments.filter((c) => c.isSpoiler) : comments;

  return (
    <div className="max-w-5xl mx-auto px-4 py-10 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link
            href="/admin"
            className="p-2 rounded-xl bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-300"
          >
            <ArrowRight className="w-4 h-4" />
          </Link>
          <div>
            <h1 className="text-xl font-black text-white flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-purple-400" />
              إدارة التعليقات ({comments.length})
            </h1>
            <p className="text-xs text-zinc-400">مراجعة وحذف التعليقات والحروق المبلّغ عنها</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setOnlySpoilers((v) => !v)}
          className={`px-4 py-2 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center gap-1.5 ${
            onlySpoilers
              ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
              : "bg-zinc-900 text-zinc-300 border-zinc-800 hover:border-zinc-600"
          }`}
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          {onlySpoilers ? "عرض كل التعليقات" : "عرض الحروق فقط"}
        </button>
      </div>

      {loading ? (
        <p className="text-sm text-zinc-400 text-center py-10">جاري تحميل التعليقات...</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-zinc-500 bg-zinc-900/40 border border-zinc-800 rounded-2xl p-8 text-center">
          لا توجد تعليقات مطابقة.
        </p>
      ) : (
        <div className="space-y-3">
          {visible.map((c) => (
            <div
              key={c.id}
              className="bg-[#121522] border border-zinc-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold text-white">{c.authorName}</span>
                  <Link
                    href={`/anime/${c.animeSlug}/watch/${c.episodeNumber}`}
                    className="text-purple-300 hover:underline"
                  >
                    {c.animeSlug} · الحلقة {c.episodeNumber}
                  </Link>
                  {c.isSpoiler && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                      حرق
                    </span>
                  )}
                  <span className="text-zinc-500">
                    {new Date(c.createdAt).toLocaleDateString("ar-SA")} · 👍 {c.likes}
                  </span>
                </div>
                <p className="text-sm text-zinc-200 whitespace-pre-wrap">{c.content}</p>
              </div>
              <button
                type="button"
                onClick={() => handleDelete(c.id)}
                className="shrink-0 px-3 py-2 rounded-xl bg-rose-950/40 border border-rose-900/60 hover:bg-rose-900/40 text-rose-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                حذف
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
