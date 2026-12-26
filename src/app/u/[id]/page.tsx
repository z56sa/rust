import Link from "next/link";
import { notFound } from "next/navigation";
import { client } from "@/db";
import { AnimeStatsCard } from "@/components/AnimeStatsCard";
import { computeBadges } from "@/lib/badges";

export const dynamic = "force-dynamic";

export default async function PublicProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const userRows = await client<{
    id: string;
    name: string;
    avatar: string | null;
    role: string;
  }>`
    SELECT id, name, avatar, role FROM users WHERE id = ${id} LIMIT 1
  `;

  if (!userRows.length) return notFound();
  const user = userRows[0];

  const listRows = await client<{
    anime_slug: string;
    anime_title: string;
    poster: string;
    status: string;
  }>`
    SELECT a.slug AS anime_slug, a.title AS anime_title, a.poster, ul.status
    FROM user_lists ul
    JOIN animes a ON a.id = ul.anime_id OR a.slug = ul.anime_id
    WHERE ul.user_id = ${user.id}
    LIMIT 40
  `;

  let historyRows: { anime_slug: string; anime_title: string; episode_number: number; thumbnail: string | null }[] = [];
  try {
    historyRows = await client`
      SELECT anime_slug, anime_title, episode_number, thumbnail
      FROM watch_history
      WHERE user_id = ${user.id}
      ORDER BY updated_at DESC
      LIMIT 12
    `;
  } catch {}

  let commentRows: {
    id: string;
    anime_slug: string;
    episode_number: number;
    content: string;
    is_spoiler: boolean;
    likes: number;
    created_at: string;
  }[] = [];
  try {
    commentRows = await client`
      SELECT id, anime_slug, episode_number, content, is_spoiler, likes, created_at
      FROM episode_comments
      WHERE user_id = ${user.id}
      ORDER BY created_at DESC
      LIMIT 15
    `;
  } catch {}

  const totalLikes = commentRows.reduce((s, c) => s + Number(c.likes || 0), 0);
  const totalEpisodesWatched = historyRows.reduce((s, h) => s + Number(h.episode_number || 1), 0);
  const badges = computeBadges({
    role: user.role,
    episodesWatched: totalEpisodesWatched,
    commentsCount: commentRows.length,
    likesReceived: totalLikes,
    listCount: listRows.length,
  });

  const statusLabel: Record<string, string> = {
    watching: "أشاهده حالياً",
    completed: "أكملته",
    favorite: "مفضل",
    plan: "أخطط لمشاهدته",
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-10 space-y-8">
      <div className="bg-gradient-to-br from-purple-950/50 via-[#121522] to-zinc-900 border border-zinc-800 rounded-3xl p-6 space-y-6">
        <div className="flex items-center gap-5">
          {user.avatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={user.avatar}
              alt={user.name}
              className="w-20 h-20 rounded-full object-cover border-2 border-purple-500/60"
            />
          ) : (
            <div className="w-20 h-20 rounded-full bg-purple-600/30 border-2 border-purple-500/50 text-white font-black text-3xl flex items-center justify-center">
              {(user.name || "?").slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="space-y-1.5">
            <h1 className="text-2xl font-black text-white">{user.name}</h1>
            <div className="flex flex-wrap gap-1.5">
              {badges.map((b) => (
                <span
                  key={b.id}
                  className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${b.color}`}
                >
                  {b.label}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-black/30 border border-white/10 rounded-2xl p-3.5 text-center">
            <p className="text-xl font-black text-white">{listRows.length}</p>
            <p className="text-[11px] text-zinc-400">في القائمة</p>
          </div>
          <div className="bg-black/30 border border-white/10 rounded-2xl p-3.5 text-center">
            <p className="text-xl font-black text-emerald-400">{totalEpisodesWatched}</p>
            <p className="text-[11px] text-zinc-400">حلقات مشاهدة</p>
          </div>
          <div className="bg-black/30 border border-white/10 rounded-2xl p-3.5 text-center">
            <p className="text-xl font-black text-purple-300">{commentRows.length}</p>
            <p className="text-[11px] text-zinc-400">التعليقات</p>
          </div>
          <div className="bg-black/30 border border-white/10 rounded-2xl p-3.5 text-center">
            <p className="text-xl font-black text-amber-300">{totalLikes}</p>
            <p className="text-[11px] text-zinc-400">إعجابات</p>
          </div>
        </div>
      </div>

      <AnimeStatsCard />

      {historyRows.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-black text-white">آخر ما شاهده</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {historyRows.map((h) => (
              <Link
                key={h.anime_slug}
                href={`/anime/${h.anime_slug}/watch/${h.episode_number}`}
                className="bg-zinc-900/60 border border-zinc-800 rounded-xl overflow-hidden hover:border-purple-500/50 transition"
              >
                {h.thumbnail && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={h.thumbnail} alt={h.anime_title} className="w-full h-36 object-cover" />
                )}
                <div className="p-2.5 text-right">
                  <p className="text-xs font-bold text-white truncate">{h.anime_title}</p>
                  <p className="text-[11px] text-emerald-400 mt-0.5">الحلقة {h.episode_number}</p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-black text-white">آخر التعليقات ({commentRows.length})</h2>
        {commentRows.length === 0 ? (
          <p className="text-sm text-zinc-500 bg-zinc-900/40 border border-zinc-800 rounded-2xl p-5 text-center">
            لا توجد تعليقات بعد.
          </p>
        ) : (
          <div className="space-y-2.5">
            {commentRows.map((c) => (
              <Link
                key={c.id}
                href={`/anime/${c.anime_slug}/watch/${c.episode_number}`}
                className="block bg-zinc-900/60 border border-zinc-800 rounded-2xl p-4 hover:border-purple-500/40 transition space-y-1.5"
              >
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span className="font-bold text-purple-300">
                    {c.anime_slug} · الحلقة {c.episode_number}
                  </span>
                  <span>
                    {new Date(Number(c.created_at)).toLocaleDateString("ar-SA")} · 👍 {c.likes || 0}
                  </span>
                </div>
                <p className="text-sm text-zinc-200">
                  {c.is_spoiler ? "⚠️ تعليق يحتوي على حرق أحداث" : c.content}
                </p>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-black text-white">قائمة الأنمي ({listRows.length})</h2>
        {listRows.length === 0 ? (
          <p className="text-sm text-zinc-500 bg-zinc-900/40 border border-zinc-800 rounded-2xl p-6 text-center">
            لم يضف هذا المستخدم أي أنميات إلى قائمته بعد.
          </p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-4">
            {listRows.map((item) => (
              <Link
                key={`${item.anime_slug}-${item.status}`}
                href={`/anime/${item.anime_slug}`}
                className="bg-zinc-900/60 border border-zinc-800 rounded-xl overflow-hidden hover:border-emerald-500/50 transition"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={item.poster} alt={item.anime_title} className="w-full h-48 object-cover" />
                <div className="p-2.5 text-right">
                  <p className="text-xs font-bold text-white truncate">{item.anime_title}</p>
                  <p className="text-[10px] text-purple-300 mt-0.5">
                    {statusLabel[item.status] || item.status}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
