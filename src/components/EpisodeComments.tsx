"use client";

import { useEffect, useState } from "react";
import { MessageSquare, Eye, EyeOff, Send } from "lucide-react";

interface CommentItem {
  id: string;
  authorName: string;
  content: string;
  isSpoiler: boolean;
  createdAt: number;
}

export function EpisodeComments({
  animeSlug,
  episodeNumber,
}: {
  animeSlug: string;
  episodeNumber: number;
}) {
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [content, setContent] = useState("");
  const [authorName, setAuthorName] = useState("");
  const [isSpoiler, setIsSpoiler] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/comments?slug=${encodeURIComponent(animeSlug)}&episode=${episodeNumber}`)
      .then((r) => r.json())
      .then((d) => {
        if (active && Array.isArray(d.comments)) setComments(d.comments);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [animeSlug, episodeNumber]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!content.trim() || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: animeSlug,
          episode: episodeNumber,
          content: content.trim(),
          authorName: authorName.trim(),
          isSpoiler,
        }),
      });
      const data = await res.json();
      if (data.ok && data.comment) {
        setComments((prev) => [data.comment, ...prev]);
        setContent("");
        setIsSpoiler(false);
      } else {
        setError(data.error || "تعذر إرسال التعليق");
      }
    } catch {
      setError("حدث خطأ أثناء إرسال التعليق");
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="mt-8 bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-5 sm:p-6 space-y-5">
      <div className="flex items-center gap-2 text-white font-bold text-base">
        <MessageSquare className="w-5 h-5 text-emerald-400" />
        <span>التعليقات ({comments.length})</span>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        <input
          type="text"
          value={authorName}
          onChange={(e) => setAuthorName(e.target.value)}
          placeholder="اسمك (اختياري إذا لم تسجل الدخول)"
          className="w-full sm:w-64 px-3 py-2 rounded-xl bg-zinc-950/70 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500"
        />
        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={3}
          placeholder="شارك رأيك حول الحلقة..."
          className="w-full px-3 py-2.5 rounded-xl bg-zinc-950/70 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500"
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setIsSpoiler((s) => !s)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${
              isSpoiler
                ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                : "bg-zinc-800 text-zinc-400 hover:text-white border border-transparent"
            }`}
          >
            {isSpoiler ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {isSpoiler ? "يحتوي على حرق أحداث (مفعّل)" : "تحديد كحرق أحداث (Spoiler)"}
          </button>
          <button
            type="submit"
            disabled={sending || !content.trim()}
            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-black font-bold text-xs flex items-center gap-1.5 transition cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            {sending ? "جاري الإرسال..." : "إرسال التعليق"}
          </button>
        </div>
        {error && <p className="text-xs text-rose-400">{error}</p>}
      </form>

      <div className="space-y-3 pt-2">
        {comments.length === 0 ? (
          <p className="text-xs text-zinc-500 text-center py-4">لا توجد تعليقات بعد. كن أول من يعلّق!</p>
        ) : (
          comments.map((c) => {
            const hidden = c.isSpoiler && !revealed[c.id];
            return (
              <div key={c.id} className="bg-zinc-950/60 border border-zinc-800/70 rounded-xl p-3.5 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-zinc-200">{c.authorName}</span>
                  <span className="text-zinc-500">
                    {new Date(c.createdAt).toLocaleDateString("ar-SA")}
                  </span>
                </div>
                {hidden ? (
                  <button
                    type="button"
                    onClick={() => setRevealed((r) => ({ ...r, [c.id]: true }))}
                    className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-1.5 hover:bg-amber-500/20 transition cursor-pointer"
                  >
                    ⚠️ حرق أحداث — اضغط لإظهار التعليق
                  </button>
                ) : (
                  <p className="text-sm text-zinc-300 whitespace-pre-wrap leading-relaxed">{c.content}</p>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
