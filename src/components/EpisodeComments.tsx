"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { MessageSquare, Eye, EyeOff, Send, Reply, Trash2, Flag, ThumbsUp } from "lucide-react";

interface CommentItem {
  id: string;
  userId?: string | null;
  parentId?: string | null;
  authorName: string;
  authorAvatar?: string | null;
  content: string;
  isSpoiler: boolean;
  likes?: number;
  createdAt: number;
  canDelete?: boolean;
}

export function EpisodeComments({
  animeSlug,
  episodeNumber,
}: {
  animeSlug: string;
  episodeNumber: number;
}) {
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [authorName, setAuthorName] = useState("");
  const [isSpoiler, setIsSpoiler] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [sortBy, setSortBy] = useState<"newest" | "top">("newest");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/comments?slug=${encodeURIComponent(animeSlug)}&episode=${episodeNumber}`)
      .then((r) => r.json())
      .then((d) => {
        if (!active) return;
        if (Array.isArray(d.comments)) setComments(d.comments);
        setCurrentUserId(d.currentUserId || null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [animeSlug, episodeNumber]);

  async function submitComment(text: string, parentId: string | null = null, spoiler = false) {
    if (!text.trim() || sending) return false;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: animeSlug,
          episode: episodeNumber,
          parentId,
          content: text.trim(),
          authorName: authorName.trim(),
          isSpoiler: spoiler,
        }),
      });
      const data = await res.json();
      if (data.ok && data.comment) {
        setComments((prev) => [data.comment, ...prev]);
        return true;
      }
      setError(data.error || "تعذر إرسال التعليق");
      return false;
    } catch {
      setError("حدث خطأ أثناء إرسال التعليق");
      return false;
    } finally {
      setSending(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const ok = await submitComment(content, null, isSpoiler);
    if (ok) {
      setContent("");
      setIsSpoiler(false);
    }
  }

  async function handleReply(parentId: string) {
    const ok = await submitComment(replyText, parentId, false);
    if (ok) {
      setReplyText("");
      setReplyTo(null);
    }
  }

  async function handleDelete(id: string) {
    const res = await fetch(`/api/comments?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    const data = await res.json();
    if (data.ok) {
      setComments((prev) => prev.filter((c) => c.id !== id && c.parentId !== id));
    } else {
      setError(data.error || "تعذر حذف التعليق");
    }
  }

  async function handleReportSpoiler(id: string) {
    const res = await fetch("/api/comments", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    const data = await res.json();
    if (data.ok) {
      setComments((prev) => prev.map((c) => (c.id === id ? { ...c, isSpoiler: true } : c)));
      setRevealed((r) => ({ ...r, [id]: false }));
    }
  }

  async function handleLike(id: string) {
    const res = await fetch("/api/comments", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action: "like" }),
    });
    const data = await res.json();
    if (data.ok) {
      setComments((prev) =>
        prev.map((c) => (c.id === id ? { ...c, likes: data.likes ?? (c.likes || 0) + 1 } : c))
      );
    }
  }

  const topLevel = comments
    .filter((c) => !c.parentId)
    .slice()
    .sort((a, b) =>
      sortBy === "top" ? (b.likes || 0) - (a.likes || 0) || b.createdAt - a.createdAt : b.createdAt - a.createdAt
    );
  const repliesByParent = new Map<string, CommentItem[]>();
  for (const c of comments) {
    if (!c.parentId) continue;
    const arr = repliesByParent.get(c.parentId) || [];
    arr.push(c);
    repliesByParent.set(c.parentId, arr);
  }

  return (
    <section className="mt-8 bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-5 sm:p-6 space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-white font-bold text-base">
          <MessageSquare className="w-5 h-5 text-emerald-400" />
          <span>التعليقات ({comments.length})</span>
        </div>
        <div className="flex items-center gap-1 bg-zinc-950/70 border border-zinc-800 rounded-lg p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setSortBy("newest")}
            className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
              sortBy === "newest" ? "bg-emerald-500 text-black font-bold" : "text-zinc-400 hover:text-white"
            }`}
          >
            الأحدث
          </button>
          <button
            type="button"
            onClick={() => setSortBy("top")}
            className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
              sortBy === "top" ? "bg-emerald-500 text-black font-bold" : "text-zinc-400 hover:text-white"
            }`}
          >
            الأكثر إعجاباً
          </button>
        </div>
      </div>

      {currentUserId ? (
        <form onSubmit={handleSubmit} className="space-y-3">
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
      ) : (
        <div className="bg-zinc-950/60 border border-zinc-800/80 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-zinc-300">
            سجّل دخولك أو أنشئ حساباً لتتمكن من إضافة تعليق أو الرد أو الإعجاب.
          </p>
          <div className="flex items-center gap-2">
            <Link
              href="/login"
              className="px-3.5 py-1.5 rounded-lg bg-white text-black text-xs font-bold hover:bg-zinc-200 transition"
            >
              تسجيل الدخول
            </Link>
            <Link
              href="/register"
              className="px-3.5 py-1.5 rounded-lg bg-zinc-800 text-white text-xs font-bold hover:bg-zinc-700 transition"
            >
              إنشاء حساب
            </Link>
          </div>
        </div>
      )}

      <div className="space-y-3 pt-2">
        {topLevel.length === 0 ? (
          <p className="text-xs text-zinc-500 text-center py-4">لا توجد تعليقات بعد. كن أول من يعلّق!</p>
        ) : (
          topLevel.map((c) => {
            const hidden = c.isSpoiler && !revealed[c.id];
            const replies = (repliesByParent.get(c.id) || []).slice().reverse();
            return (
              <div key={c.id} className="bg-zinc-950/60 border border-zinc-800/70 rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  {c.userId ? (
                    <Link href={`/u/${encodeURIComponent(c.userId)}`} className="flex items-center gap-2 group">
                      {c.authorAvatar ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={c.authorAvatar} alt={c.authorName} className="w-7 h-7 rounded-full object-cover border border-zinc-700" />
                      ) : (
                        <div className="w-7 h-7 rounded-full bg-purple-600/30 border border-purple-500/40 text-purple-200 font-bold text-xs flex items-center justify-center">
                          {(c.authorName || "?").slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      <span className="font-bold text-zinc-200 group-hover:text-emerald-400 transition">{c.authorName}</span>
                    </Link>
                  ) : (
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-full bg-zinc-800 border border-zinc-700 text-zinc-400 font-bold text-xs flex items-center justify-center">
                        {(c.authorName || "?").slice(0, 1).toUpperCase()}
                      </div>
                      <span className="font-bold text-zinc-200">{c.authorName}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2 text-zinc-500">
                    <span>{new Date(c.createdAt).toLocaleDateString("ar-SA")}</span>
                    <button
                      type="button"
                      onClick={() => handleLike(c.id)}
                      className="text-zinc-400 hover:text-emerald-400 flex items-center gap-1 transition cursor-pointer"
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      <span>{c.likes || 0}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setReplyTo((r) => (r === c.id ? null : c.id))}
                      className="text-zinc-400 hover:text-emerald-400 flex items-center gap-1 transition cursor-pointer"
                    >
                      <Reply className="w-3.5 h-3.5" />
                      رد
                    </button>
                    {!c.isSpoiler && (
                      <button
                        type="button"
                        onClick={() => handleReportSpoiler(c.id)}
                        className="text-zinc-400 hover:text-amber-300 flex items-center gap-1 transition cursor-pointer"
                      >
                        <Flag className="w-3 h-3" />
                        حرق
                      </button>
                    )}
                    {c.canDelete && (
                      <button
                        type="button"
                        onClick={() => handleDelete(c.id)}
                        className="text-zinc-400 hover:text-rose-400 flex items-center gap-1 transition cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        حذف
                      </button>
                    )}
                  </div>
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

                {replyTo === c.id && (
                  <div className="flex gap-2 pt-2">
                    <input
                      type="text"
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="اكتب ردك..."
                      className="flex-1 px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white focus:outline-none focus:border-emerald-500"
                    />
                    <button
                      type="button"
                      disabled={sending || !replyText.trim()}
                      onClick={() => handleReply(c.id)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-black font-bold text-xs cursor-pointer"
                    >
                      إرسال
                    </button>
                  </div>
                )}

                {replies.length > 0 && (
                  <div className="mr-4 mt-2 space-y-2 border-r border-zinc-800 pr-3">
                    {replies.map((r) => (
                      <div key={r.id} className="bg-zinc-900/50 rounded-lg p-2.5 space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-bold text-zinc-300">{r.authorName}</span>
                          <div className="flex items-center gap-2 text-zinc-500">
                            <span>{new Date(r.createdAt).toLocaleDateString("ar-SA")}</span>
                            {r.canDelete && (
                              <button
                                type="button"
                                onClick={() => handleDelete(r.id)}
                                className="text-zinc-400 hover:text-rose-400 transition cursor-pointer"
                              >
                                حذف
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="text-xs text-zinc-300 whitespace-pre-wrap">{r.content}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
