import Link from "next/link";
import { notFound } from "next/navigation";
import { client } from "@/db";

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

  const statusLabel: Record<string, string> = {
    watching: "أشاهده حالياً",
    completed: "أكملته",
    favorite: "مفضل",
    plan: "أخطط لمشاهدته",
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-10 space-y-8">
      <div className="bg-[#121522] border border-zinc-800 rounded-3xl p-6 flex items-center gap-5">
        {user.avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={user.avatar}
            alt={user.name}
            className="w-20 h-20 rounded-full object-cover border-2 border-purple-500/50"
          />
        ) : (
          <div className="w-20 h-20 rounded-full bg-purple-600/30 border-2 border-purple-500/50 text-white font-black text-3xl flex items-center justify-center">
            {(user.name || "?").slice(0, 1).toUpperCase()}
          </div>
        )}
        <div className="space-y-1">
          <h1 className="text-2xl font-black text-white">{user.name}</h1>
          <p className="text-xs text-zinc-400">
            {user.role === "admin" ? "إدارة الموقع" : "عضو"} · {listRows.length} أنمي في القائمة
          </p>
        </div>
      </div>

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
        <h2 className="text-lg font-black text-white">قائمة الأنمي</h2>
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
