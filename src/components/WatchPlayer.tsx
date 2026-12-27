'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ExternalLink, Check, Server, Eye, Calendar, Film, Bookmark, Heart, Star, Play, ChevronLeft, ChevronRight, Download, Flag, Share2 } from 'lucide-react';
import { AnimeActionButtons } from '@/components/AnimeActionButtons';
import { EpisodeComments } from '@/components/EpisodeComments';
import { FinishTimeCalculator } from '@/components/FinishTimeCalculator';
import { isEpisodeNumberOnly } from '@/lib/episodeNumber';

interface ServerOption {
  name: string;
  url: string;
  quality: string;
}

interface EpisodeInfo {
  number: number;
  title: string;
  thumbnail?: string;
  duration?: string;
}

interface RecommendedAnime {
  id: string | number;
  slug: string;
  title: string;
  poster: string;
  rating?: string;
  type?: string;
}

interface SeasonLink {
  slug: string;
  title: string;
  type?: string;
  releaseYear?: number | null;
  isCurrent: boolean;
}

interface WatchPlayerProps {
  animeSlug: string;
  animeTitle: string;
  animeTitleJapanese?: string;
  animePoster?: string;
  animeSynopsis?: string;
  animeType?: string;
  animeStatus?: string;
  animeYear?: number;
  animeRating?: string;
  animeGenres?: string[];
  currentEpisode: number;
  totalEpisodes: number;
  firstEpisodeNumber?: number;
  servers: ServerOption[];
  downloadUrl?: string;
  reportUrl?: string;
  episodesList: EpisodeInfo[];
  seasons?: SeasonLink[];
  recommendedAnimes?: RecommendedAnime[];
  animeId?: string | number;
}

export default function WatchPlayer({
  animeSlug,
  animeTitle,
  animeTitleJapanese,
  animePoster,
  animeSynopsis,
  animeType = 'TV',
  animeStatus = 'مستمر',
  animeYear = 2024,
  animeRating = '8.5',
  animeGenres = [],
  currentEpisode,
  totalEpisodes,
  firstEpisodeNumber = 1,
  servers,
  downloadUrl,
  reportUrl,
  episodesList = [],
  seasons = [],
  recommendedAnimes = [],
  animeId = 1,
}: WatchPlayerProps) {
  const [selectedServerIndex, setSelectedServerIndex] = useState(0);
  const [autoNext, setAutoNext] = useState(true);
  const [cinemaMode, setCinemaMode] = useState(false);
  const [nextCountdown, setNextCountdown] = useState<number | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);
  const activeServer = servers[selectedServerIndex] || servers[0];
  const isMovie = animeType === 'Movie';

  useEffect(() => {
    try {
      const saved = localStorage.getItem("rust_auto_next");
      if (saved === "0") setAutoNext(false);
    } catch {}
  }, []);

  const toggleAutoNext = () => {
    setAutoNext((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("rust_auto_next", next ? "1" : "0");
      } catch {}
      return next;
    });
  };

  // Record this viewing in "تابع المشاهدة". One entry per anime: watching a
  // newer episode moves that show to the top instead of adding duplicates.
  useEffect(() => {
    try {
      const key = "rust_watch_history_v3";
      const raw = localStorage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : [];
      const list = Array.isArray(parsed) ? parsed : [];
      const entry = {
        animeSlug,
        animeTitle,
        episodeNumber: currentEpisode,
        thumbnail: animePoster || "",
        timestamp: Date.now(),
      };
      const updated = [
        entry,
        ...list.filter((item) => item?.animeSlug !== animeSlug),
      ].slice(0, 12);
      localStorage.setItem(key, JSON.stringify(updated));
    } catch {
      // localStorage may be unavailable; playback must never be affected.
    }
  }, [animeSlug, animeTitle, currentEpisode, animePoster]);

  // Navigate through the real list of episode numbers instead of ±1 so gaps
  // (specials, merged episodes, missing imports) do not break navigation.
  const sortedNumbers = Array.from(
    new Set(episodesList.map((ep) => ep.number))
  ).sort((a, b) => a - b);
  const currentIndex = sortedNumbers.indexOf(currentEpisode);
  const hasList = sortedNumbers.length > 0;

  const prevEpisode =
    currentIndex > 0
      ? sortedNumbers[currentIndex - 1]
      : !hasList && currentEpisode > 1
        ? currentEpisode - 1
        : null;
  const nextEpisode =
    currentIndex >= 0 && currentIndex < sortedNumbers.length - 1
      ? sortedNumbers[currentIndex + 1]
      : !hasList && currentEpisode < totalEpisodes
        ? currentEpisode + 1
        : null;

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.data?.type === "rust_episode_ended" && autoNext && nextEpisode) {
        setNextCountdown(5);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [autoNext, nextEpisode]);

  useEffect(() => {
    if (nextCountdown === null || !nextEpisode) return;
    if (nextCountdown <= 0) {
      window.location.href = `/anime/${animeSlug}/watch/${nextEpisode}`;
      return;
    }
    const timer = setTimeout(() => setNextCountdown((c) => (c === null ? null : c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [nextCountdown, nextEpisode, animeSlug]);

  return (
    <div className="space-y-10 relative">
      {cinemaMode && (
        <div
          onClick={() => setCinemaMode(false)}
          className="fixed inset-0 bg-black/85 backdrop-blur-sm z-20 transition-opacity"
        />
      )}
      {/* Upper Section: Video Player + Episode Sidebar (WitAnime Layout) */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 items-start">
        
        {/* Player & Controls (Takes 3 columns on desktop, 4 in Cinema Mode) */}
        <div className={`${cinemaMode ? 'lg:col-span-4 relative z-30' : 'lg:col-span-3'} space-y-4 transition-all`}>
          {/* Episode Top Navigation Bar */}
          <div className="flex items-center justify-between bg-zinc-900/80 border border-zinc-800/80 px-4 py-2.5 rounded-xl text-sm">
            <div className="flex items-center gap-2">
              <span className="text-zinc-400 text-xs">تشاهد الآن:</span>
              <span className="font-bold text-white text-xs sm:text-sm">{animeTitle}{isMovie ? '' : ` - الحلقة ${currentEpisode}`}</span>
            </div>
            
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setCinemaMode((v) => !v)}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                  cinemaMode
                    ? 'bg-purple-600 text-white shadow-lg shadow-purple-600/30'
                    : 'bg-zinc-800 text-zinc-300 hover:text-white hover:bg-zinc-700'
                }`}
              >
                {cinemaMode ? 'إلغاء السينما' : 'وضع السينما'}
              </button>
              {prevEpisode && (
                <Link
                  href={`/anime/${animeSlug}/watch/${prevEpisode}`}
                  className="px-3 py-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white rounded-lg text-xs font-medium flex items-center gap-1 transition"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                  السابقة
                </Link>
              )}
              {nextEpisode && (
                <>
                  <button
                    type="button"
                    onClick={toggleAutoNext}
                    className={`px-3 py-1 rounded-lg text-xs font-medium transition cursor-pointer ${
                      autoNext
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        : 'bg-zinc-800 text-zinc-400 hover:text-white border border-transparent'
                    }`}
                  >
                    {autoNext ? 'تشغيل تلقائي: مفعّل' : 'تشغيل تلقائي: متوقف'}
                  </button>
                  <Link
                    href={`/anime/${animeSlug}/watch/${nextEpisode}`}
                    className="px-3 py-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white rounded-lg text-xs font-medium flex items-center gap-1 transition"
                  >
                    التالية
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </Link>
                </>
              )}
            </div>
          </div>

          {/* Video Iframe Container */}
          <div
            className={`relative aspect-video w-full rounded-2xl overflow-hidden bg-black border transition-all duration-300 ${
              cinemaMode
                ? 'border-purple-500/50 shadow-[0_0_90px_rgba(168,85,247,0.32)]'
                : 'border-zinc-800/80 shadow-2xl'
            }`}
          >
            {nextCountdown !== null && nextEpisode && (
              <div className="absolute bottom-20 right-5 z-30 bg-[#121522]/95 border border-purple-500/50 rounded-2xl p-4 shadow-2xl backdrop-blur-md flex flex-col gap-2.5 min-w-[230px]">
                <p className="text-xs font-bold text-white">
                  الحلقة {nextEpisode} ستبدأ خلال{" "}
                  <span className="text-purple-300 font-black">{nextCountdown}</span> ثوانٍ
                </p>
                <div className="flex items-center gap-2">
                  <Link
                    href={`/anime/${animeSlug}/watch/${nextEpisode}`}
                    className="flex-1 text-center px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold transition"
                  >
                    تشغيل الآن
                  </Link>
                  <button
                    type="button"
                    onClick={() => setNextCountdown(null)}
                    className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold transition cursor-pointer"
                  >
                    إلغاء
                  </button>
                </div>
              </div>
            )}
            {activeServer ? (
              <iframe
                src={activeServer.url}
                className="w-full h-full border-0"
                allowFullScreen
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                title={isMovie ? animeTitle : `الحلقة ${currentEpisode}`}
              />
            ) : (
              <div className="flex flex-col items-center justify-center h-full text-zinc-500 gap-3">
                <Film className="w-12 h-12 text-zinc-700" />
                <p>لا يتوفر سيرفر تشغيل لهذه الحلقة حالياً</p>
              </div>
            )}
          </div>

          {/* Servers Bar */}
          <div className="bg-zinc-900/80 border border-zinc-800/80 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-2 text-zinc-400 text-xs font-bold">
                <Server className="w-4 h-4 text-white" />
                <span>سيرفرات المشاهدة المتوفرة:</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {servers.map((srv, idx) => (
                  <button
                    key={idx}
                    onClick={() => setSelectedServerIndex(idx)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                      selectedServerIndex === idx
                        ? 'bg-white text-black shadow-md'
                        : 'bg-zinc-800/90 text-zinc-300 hover:bg-zinc-700 hover:text-white'
                    }`}
                  >
                    {srv.name}
                    {selectedServerIndex === idx && <Check className="w-3 h-3" />}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {downloadUrl && (
                <a
                  href={downloadUrl}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-rose-600/90 hover:bg-rose-500 text-white rounded-lg text-xs font-bold transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  تحميل الحلقة
                </a>
              )}
              {reportUrl && (
                <Link
                  href={reportUrl}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 hover:text-white rounded-lg text-xs transition"
                >
                  <Flag className="w-3.5 h-3.5" />
                  إبلاغ عن مشكلة
                </Link>
              )}
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(window.location.href);
                  } catch {}
                  setCopiedShare(true);
                  setTimeout(() => setCopiedShare(false), 2000);
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-purple-600/20 hover:bg-purple-600/35 border border-purple-500/40 text-purple-200 rounded-lg text-xs font-bold transition cursor-pointer"
              >
                {copiedShare ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Share2 className="w-3.5 h-3.5" />}
                {copiedShare ? 'تم النسخ ✅' : 'مشاركة الحلقة'}
              </button>
              {activeServer && (
                <a
                  href={activeServer.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 hover:text-white rounded-lg text-xs transition"
                >
                  <span>فتح السيرفر في نافذة خارجية</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        </div>

        {/* Right Sidebar: Episodes List with thumbnails */}
        <div className="lg:col-span-1 bg-zinc-900/80 border border-zinc-800/80 rounded-2xl overflow-hidden flex flex-col h-[560px]">
          <div className="p-3.5 border-b border-zinc-800 flex items-center justify-between bg-zinc-950/60">
            <div className="flex items-center gap-2">
              <Film className="w-4 h-4 text-white" />
              <span className="font-bold text-white text-sm">{isMovie ? 'الفيلم' : 'قائمة الحلقات'}</span>
            </div>
            <span className="text-xs text-zinc-400 bg-zinc-800/80 px-2 py-0.5 rounded-md font-mono">
              {isMovie ? 'فيلم' : `${episodesList.length || totalEpisodes} حلقة`}
            </span>
          </div>

          <div className="overflow-y-auto flex-1 p-2 space-y-1.5 custom-scrollbar">
            {(episodesList.length > 0 ? episodesList : Array.from({ length: totalEpisodes }, (_, i) => ({
              number: i + 1,
              title: isMovie ? 'الفيلم' : `الحلقة ${i + 1}`,
              thumbnail: animePoster
            }))).map((ep) => {
              const isActive = ep.number === currentEpisode;
              const epThumb = ep.thumbnail || animePoster || '/logo.svg';

              return (
                <Link
                  key={ep.number}
                  href={`/anime/${animeSlug}/watch/${ep.number}`}
                  className={`flex items-center gap-3 p-2 rounded-xl transition group relative overflow-hidden ${
                    isActive
                      ? 'bg-zinc-800 border border-white/20 shadow-md'
                      : 'hover:bg-zinc-800/60 border border-transparent'
                  }`}
                >
                  {/* Thumbnail */}
                  <div className="relative w-20 h-12 rounded-lg overflow-hidden shrink-0 bg-zinc-950 border border-zinc-800">
                    <img
                      src={epThumb}
                      alt={isMovie ? animeTitle : `الحلقة ${ep.number}`}
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                      loading="lazy"
                    />
                    <div className="absolute inset-0 bg-black/30 flex items-center justify-center opacity-0 group-hover:opacity-100 transition">
                      <Play className="w-4 h-4 text-white fill-white" />
                    </div>
                    {isActive && (
                      <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                        <div className="w-2 h-2 rounded-full bg-white animate-ping" />
                      </div>
                    )}
                  </div>

                  {/* Title & Info */}
                  <div className="flex-1 min-w-0 text-right">
                    <p className={`text-xs font-bold truncate ${isActive ? 'text-white' : 'text-zinc-200 group-hover:text-white'}`}>
                      {isMovie ? 'مشاهدة الفيلم' : `الحلقة ${ep.number}`}
                    </p>
                    <p className="text-[10px] text-zinc-500 truncate mt-0.5">
                      {isEpisodeNumberOnly(ep.title, ep.number)
                        ? animeTitle
                        : ep.title}
                    </p>
                  </div>

                  {isActive && (
                    <span className="text-[10px] bg-white text-black font-bold px-1.5 py-0.5 rounded shrink-0">
                      الآن
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        </div>

      </div>

      {/* Middle Section: Anime Details (تفاصيل الأنمي) */}
      <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-6 sm:p-8 backdrop-blur-sm">
        <div className="flex flex-col md:flex-row gap-6 md:gap-8 items-start">
          {/* Poster */}
          {animePoster && (
            <div className="w-36 sm:w-44 shrink-0 rounded-2xl overflow-hidden border border-zinc-800 shadow-xl bg-zinc-950 relative aspect-[2/3] mx-auto md:mx-0">
              <img
                src={animePoster}
                alt={animeTitle}
                className="w-full h-full object-cover"
              />
            </div>
          )}

          {/* Content & Metadata */}
          <div className="flex-1 space-y-4 text-right w-full">
            <div>
              <h2 className="text-2xl sm:text-3xl font-black text-white">{animeTitle}</h2>
              {animeTitleJapanese && (
                <p className="text-sm text-zinc-400 mt-1 font-sans">{animeTitleJapanese}</p>
              )}
            </div>

            {/* Quick Stats Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-zinc-950/60 border border-zinc-800/60 p-3.5 rounded-xl text-xs">
              <div>
                <span className="text-zinc-500 block">النوع</span>
                <span className="font-bold text-zinc-200">{animeType}</span>
              </div>
              <div>
                <span className="text-zinc-500 block">الحالة</span>
                <span className="font-bold text-zinc-200">{animeStatus}</span>
              </div>
              <div>
                <span className="text-zinc-500 block">سنة الإنتاج</span>
                <span className="font-bold text-zinc-200">{animeYear}</span>
              </div>
              <div>
                <span className="text-zinc-500 block">التقييم</span>
                <span className="font-bold text-white flex items-center justify-end gap-1">
                  <Star className="w-3.5 h-3.5 fill-white text-white" />
                  {animeRating}
                </span>
              </div>
            </div>

            {/* Genres */}
            {animeGenres.length > 0 && (
              <div className="flex flex-wrap gap-1.5 justify-end">
                {animeGenres.map((g, idx) => (
                  <span
                    key={idx}
                    className="px-2.5 py-1 bg-zinc-800/80 hover:bg-zinc-700/80 text-zinc-300 rounded-lg text-xs transition border border-zinc-700/50"
                  >
                    {g}
                  </span>
                ))}
              </div>
            )}

            {/* All seasons / parts of this franchise */}
            {seasons.length > 1 && (
              <div>
                <h3 className="text-xs font-bold text-zinc-400 mb-1.5">المواسم والأجزاء:</h3>
                <div className="flex flex-wrap gap-2 justify-end">
                  {seasons.map((season) => (
                    <Link
                      key={season.slug}
                      href={`/anime/${season.slug}`}
                      aria-current={season.isCurrent ? "page" : undefined}
                      title={season.title}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition border max-w-[240px] truncate ${
                        season.isCurrent
                          ? 'bg-rose-600 text-white border-rose-500'
                          : 'bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 hover:text-white border-zinc-700/50'
                      }`}
                    >
                      {season.title}
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {/* Synopsis */}
            {animeSynopsis && (
              <div>
                <h3 className="text-xs font-bold text-zinc-400 mb-1.5">قصة الأنمي:</h3>
                <p className="text-sm text-zinc-300 leading-relaxed max-w-4xl">
                  {animeSynopsis}
                </p>
              </div>
            )}

            {/* Action Buttons */}
            <div className="pt-2 flex flex-wrap gap-3 items-center justify-end">
              <AnimeActionButtons
                animeId={String(animeId)}
                slug={animeSlug}
                title={animeTitle}
                firstEpisodeNumber={firstEpisodeNumber}
              />
              <Link
                href={`/anime/${animeSlug}`}
                className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-white rounded-xl text-xs font-bold transition"
              >
                صفحة الأنمي الكاملة
              </Link>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Section: You May Also Like (قد يعجبك أيضًا) */}
      {recommendedAnimes && recommendedAnimes.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
            <div className="flex items-center gap-2">
              <div className="w-1.5 h-5 bg-white rounded-full" />
              <h3 className="text-lg sm:text-xl font-bold text-white">قد يعجبك أيضًا</h3>
            </div>
            <Link
              href="/anime"
              className="text-xs text-zinc-400 hover:text-white transition flex items-center gap-1"
            >
              عرض المزيد
              <ChevronLeft className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3.5">
            {recommendedAnimes.slice(0, 6).map((rec) => (
              <Link
                key={rec.id}
                href={`/anime/${rec.slug}`}
                className="group flex flex-col bg-zinc-900/50 border border-zinc-800/80 hover:border-zinc-700 rounded-xl overflow-hidden transition"
              >
                <div className="relative aspect-[2/3] w-full overflow-hidden bg-zinc-950">
                  <img
                    src={rec.poster || '/logo.svg'}
                    alt={rec.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                    loading="lazy"
                  />
                  {rec.rating && (
                    <div className="absolute top-2 right-2 bg-black/80 backdrop-blur-md px-1.5 py-0.5 rounded text-[10px] font-bold text-white flex items-center gap-0.5">
                      <Star className="w-2.5 h-2.5 fill-white text-white" />
                      {rec.rating}
                    </div>
                  )}
                  {rec.type && (
                    <div className="absolute top-2 left-2 bg-zinc-900/80 backdrop-blur-md px-1.5 py-0.5 rounded text-[10px] font-bold text-zinc-300">
                      {rec.type}
                    </div>
                  )}
                </div>
                <div className="p-2.5 text-right">
                  <h4 className="text-xs font-bold text-zinc-200 group-hover:text-white truncate">
                    {rec.title}
                  </h4>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}

      <FinishTimeCalculator totalEpisodes={episodesList.length || totalEpisodes} />
      <EpisodeComments animeSlug={animeSlug} episodeNumber={currentEpisode} />

    </div>
  );
}
