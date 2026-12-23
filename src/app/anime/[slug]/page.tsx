import { notFound } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { getAnimeBySlug, getAnimeSeasons } from "@/lib/animeService";
import { isEpisodeNumberOnly } from "@/lib/episodeNumber";
import { Star } from "lucide-react";
import { AnimeActionButtons } from "@/components/AnimeActionButtons";
import { EpisodeThumbnail } from "@/components/EpisodeThumbnail";

export const dynamic = "force-dynamic";

export default async function AnimeDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const anime = await getAnimeBySlug(slug);

  if (!anime) {
    notFound();
  }

  const seasons = await getAnimeSeasons(anime.slug, anime.title, anime.japaneseTitle);

  // Episodes are sorted newest-first; the first episode is the last regular
  // (number >= 1) entry. This keeps "شاهد الآن" on episode 1 instead of the
  // latest episode.
  const isMovie = anime.type === "Movie";
  const firstEpisode = [...anime.episodes]
    .reverse()
    .find((episode) => episode.number >= 1);

  return (
    <div className="space-y-8">
      {/* Banner & Overview */}
      <div className="relative rounded-2xl border border-gray-800 bg-[#0f121d] p-6 md:p-8">
        <div className="absolute inset-0 rounded-2xl overflow-hidden pointer-events-none">
          <Image referrerPolicy="no-referrer"
            src={anime.banner}
            alt={anime.title}
            fill
            priority
            className="object-cover opacity-20 filter blur-[2px]"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0b0d14] via-[#0b0d14]/85 to-transparent" />
        </div>

        <div className="relative z-10 flex flex-col md:flex-row gap-6 items-start">
          {/* Poster */}
          <div className="relative w-48 sm:w-56 aspect-[3/4] rounded-xl overflow-hidden shadow-2xl border border-gray-700/60 flex-shrink-0 bg-gray-900">
            <Image referrerPolicy="no-referrer"
              src={anime.poster}
              alt={anime.title}
              fill
              className="object-cover"
            />
          </div>

          {/* Metadata */}
          <div className="space-y-4 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="bg-rose-600 text-white font-bold text-xs px-2.5 py-1 rounded">
                {anime.type}
              </span>
              <span
                className={`text-xs px-2.5 py-1 rounded border font-semibold ${
                  anime.status === "مستمر"
                    ? "bg-emerald-600/30 text-emerald-400 border-emerald-500/30"
                    : "bg-neutral-800 text-neutral-300 border-neutral-700"
                }`}
              >
                {anime.status === "مستمر" ? "مستمر" : "مكتمل"}
              </span>
              <span className="bg-black/60 text-white text-xs font-bold px-2.5 py-1 rounded flex items-center gap-1 border border-white/20">
                <Star className="w-3.5 h-3.5 fill-white" />
                {anime.rating} / 10
              </span>
            </div>

            <div>
              <h1 className="text-2xl sm:text-3xl font-black text-white">{anime.title}</h1>
              <p className="text-sm text-gray-400 mt-1 font-mono">{anime.japaneseTitle}</p>
            </div>

            <p className="text-gray-300 text-sm leading-relaxed max-w-3xl">
              {anime.synopsis}
            </p>

            {/* Info Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[#131622]/90 p-4 rounded-xl border border-gray-800/80 text-xs">
              <div>
                <span className="text-gray-500 block">الاستوديو</span>
                <span className="text-gray-200 font-semibold">{anime.studio || "Madhouse"}</span>
              </div>
              <div>
                <span className="text-gray-500 block">سنة الإنتاج</span>
                <span className="text-gray-200 font-semibold">{anime.releaseYear}</span>
              </div>
              <div>
                <span className="text-gray-500 block">عدد الحلقات</span>
                <span className="text-gray-200 font-semibold">
                  {anime.episodes.length > 0
                    ? anime.episodes.length
                    : anime.totalEpisodes}
                </span>
              </div>
              <div>
                <span className="text-gray-500 block">المشاهدات</span>
                <span className="text-gray-200 font-semibold">{anime.views?.toLocaleString()}</span>
              </div>
            </div>

            {/* Genres */}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {anime.genres.map((genre: string) => (
                <span
                  key={genre}
                  className="bg-gray-800/80 text-gray-300 text-xs px-3 py-1 rounded-full border border-gray-700/50"
                >
                  {genre}
                </span>
              ))}
            </div>

            {/* Action Buttons: شاهد الآن + الإعلان الرسمي + أضف إلى القائمة + المفضلة */}
            <AnimeActionButtons
              animeId={anime.id}
              slug={anime.slug}
              title={anime.title}
              firstEpisodeNumber={firstEpisode?.number ?? 1}
              trailerUrl={(anime as any).trailerUrl}
              hasEpisodes={anime.episodes.length > 0}
            />
          </div>
        </div>
      </div>

      {/* Seasons & Related Parts (all seasons of this franchise) */}
      {seasons.length > 1 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between border-b border-gray-800 pb-3">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-6 bg-rose-600 rounded-full" />
              <h2 className="text-lg font-bold text-white">المواسم والأجزاء</h2>
            </div>
            <span className="text-[11px] text-gray-500 font-mono">
              {seasons.length} أجزاء
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5">
            {seasons.map((item) => (
              <Link
                key={item.id}
                href={`/anime/${item.slug}`}
                aria-current={item.isCurrent ? "page" : undefined}
                className={`group flex flex-col bg-zinc-900/60 border rounded-2xl overflow-hidden transition shadow-lg relative ${
                  item.isCurrent
                    ? "border-rose-500 ring-1 ring-rose-500/50"
                    : "border-zinc-800/80 hover:border-zinc-700"
                }`}
              >
                <div className="relative aspect-[2/3] w-full overflow-hidden bg-zinc-950">
                  <Image
                    referrerPolicy="no-referrer"
                    src={item.poster || "/logo.png"}
                    alt={item.title}
                    fill
                    sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 16vw"
                    className="object-cover group-hover:scale-105 transition duration-300"
                    loading="lazy"
                  />
                  <div className="absolute top-2 left-2 bg-black/80 backdrop-blur-md px-1.5 py-0.5 rounded text-[10px] font-bold text-zinc-300">
                    {item.type || "TV"}
                  </div>
                  {item.isCurrent && (
                    <div className="absolute top-2 right-2 bg-rose-600 px-1.5 py-0.5 rounded text-[10px] font-bold text-white">
                      الحالي
                    </div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black via-black/40 to-transparent" />
                </div>
                <div className="p-2.5 text-right">
                  <h3
                    className={`text-xs font-bold truncate ${
                      item.isCurrent
                        ? "text-white"
                        : "text-zinc-200 group-hover:text-white"
                    }`}
                  >
                    {item.title}
                  </h3>
                  <div className="flex items-center justify-between mt-1 text-[10px] text-zinc-400">
                    <span className="flex items-center gap-1 text-zinc-300 font-mono">
                      <Star className="w-2.5 h-2.5 fill-white text-white" />
                      {item.rating || "—"}
                    </span>
                    <span>{item.releaseYear || "—"}</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Episodes List */}
      <section className="space-y-4">
        <div className="flex items-center gap-2 border-b border-gray-800 pb-3">
          <span className="w-2.5 h-6 bg-rose-600 rounded-full" />
          <h2 className="text-lg font-bold text-white">
            {isMovie ? "الفيلم" : `قائمة الحلقات المتوفرة (${anime.episodes.length})`}
          </h2>
        </div>

        {anime.episodes.length === 0 ? (
          <div className="p-8 text-center text-gray-400 bg-[#121520] rounded-xl border border-gray-800 space-y-2">
            <p className="text-base font-semibold text-white">الأنمي لم يُعرض بعد أو لم تصدر حلقاته رسميًا</p>
            <p className="text-xs text-gray-500">سيتم إضافة الحلقات وتوفير سيرفرات المشاهدة فور صدورها وبثها رسمياً.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {anime.episodes.map((ep) => (
              <Link
                key={ep.id}
                href={`/anime/${anime.slug}/watch/${ep.number}`}
                className="group bg-[#141824] border border-gray-800/80 rounded-xl p-3 hover:border-rose-500/50 hover:bg-[#181d2e] transition-all flex items-center gap-3"
              >
                <div className="relative w-16 h-16 rounded-lg overflow-hidden bg-gray-900 flex-shrink-0">
                  <EpisodeThumbnail
                    src={ep.thumbnail || anime.poster}
                    fallbackSrc={anime.poster}
                    alt={ep.title}
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <span className="text-xs font-bold text-rose-400 block">
                    {isMovie ? "مشاهدة الفيلم" : `الحلقة ${ep.number}`}
                  </span>
                  <h4 className="text-xs text-gray-200 truncate mt-0.5 group-hover:text-white">
                    {isEpisodeNumberOnly(ep.title, ep.number)
                      ? anime.title
                      : ep.title}
                  </h4>
                  <span className="text-[10px] text-gray-500 block mt-1">
                    {ep.duration}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
