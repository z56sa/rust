import { notFound } from "next/navigation";
import { getEpisodeWithServers, getAllAnimes, getAnimeSeasons } from "@/lib/animeService";
import WatchPlayer from "@/components/WatchPlayer";

export const dynamic = "force-dynamic";

export default async function WatchEpisodePage({
  params,
}: {
  params: Promise<{ slug: string; episodeNumber: string }>;
}) {
  const { slug, episodeNumber } = await params;
  const num = Number.parseFloat(episodeNumber);
  if (!Number.isFinite(num)) {
    notFound();
  }

  const data = await getEpisodeWithServers(slug, num);

  if (!data || !data.anime || !data.episode) {
    notFound();
  }

  // Fetch recommended animes (only 6 items, limited at database query level for speed)
  // and every season/part of the current franchise for the season switcher.
  const [recommendedAnimes, seasons] = await Promise.all([
    getAllAnimes(7).then((list) =>
      list
        .filter((a) => a.slug !== slug)
        .slice(0, 6)
        .map((a) => ({
          id: a.id,
          slug: a.slug,
          title: a.title,
          poster: a.poster,
          rating: a.rating ? a.rating.toString() : "8.5",
          type: a.type || "TV",
        }))
    ),
    getAnimeSeasons(data.anime.slug, data.anime.title, data.anime.japaneseTitle),
  ]);

  const isMovie = data.anime.type === "Movie";

  const episodesList = (data.anime.episodes || []).map((e) => ({
    number: e.number,
    title: isMovie ? "الفيلم" : e.title || `الحلقة ${e.number}`,
    thumbnail: e.thumbnail || data.anime.poster,
    duration: e.duration || (isMovie ? "فيلم" : "24 دقيقة"),
  }));

  const lowestEpisodeNumber = episodesList.reduce(
    (min, episode) =>
      episode.number >= 1 && episode.number < min ? episode.number : min,
    Number.POSITIVE_INFINITY
  );
  const firstEpisodeNumber = Number.isFinite(lowestEpisodeNumber)
    ? lowestEpisodeNumber
    : 1;

  // The displayed/URL episode number is the real one parsed from the title,
  // while the old `number` column is the source index used by Anime Slayer
  // (it numbers episodes sequentially, skipping gaps). Send both: `ep` for the
  // Slayer resolver and `real` for TMDB/IMDb players, which use real numbers.
  // `pv` versions the player document so a cached iframe from an older build
  // cannot keep serving a retired source.
  const playerEpisodeNumber = data.episode.dbNumber ?? data.episode.number;
  const realEpisodeNumber = data.episode.number;
  const playerQuery = `slug=${data.anime.slug}&ep=${playerEpisodeNumber}&real=${realEpisodeNumber}&pv=2&t=${encodeURIComponent(
    data.anime.title || ""
  )}&ty=${encodeURIComponent(data.anime.type || "")}&y=${data.anime.releaseYear ?? ""}`;

  // The Arabic player is the product: it is the default and the only option
  // offered, so nobody can land on an English-only mirror by accident.
  const servers = [
    {
      name: "المشاهدة المباشرة (FHD)",
      url: `/api/player?${playerQuery}`,
      quality: "1080p",
    },
    {
      name: "سيرفر بديل 1 (MultiEmbed)",
      url: `/api/player?${playerQuery}&srv=2`,
      quality: "1080p",
    },
    {
      name: "سيرفر بديل 2 (VidSrc)",
      url: `/api/player?${playerQuery}&srv=4`,
      quality: "1080p",
    },
    ...(data.episode.servers || []).map((srv) => ({
      name: srv.name + (srv.quality ? ` (${srv.quality})` : ""),
      url: srv.url,
      quality: srv.quality || "1080p",
    })),
  ];

  const downloadUrl = `/api/download?${playerQuery}`;
  const reportUrl = `/contact?anime=${encodeURIComponent(data.anime.slug)}&episode=${encodeURIComponent(
    String(data.episode.number)
  )}`;

  return (
    <div className="py-6 px-2 sm:px-4 max-w-7xl mx-auto">
      <WatchPlayer
        animeSlug={data.anime.slug}
        animeTitle={data.anime.title}
        animeTitleJapanese={data.anime.japaneseTitle || ""}
        animePoster={data.anime.poster}
        animeSynopsis={data.anime.synopsis || ""}
        animeType={data.anime.type || "TV"}
        animeStatus={data.anime.status || "مستمر"}
        animeYear={data.anime.releaseYear || 2024}
        animeRating={data.anime.rating ? data.anime.rating.toString() : "8.5"}
        animeGenres={data.anime.genres || []}
        currentEpisode={data.episode.number}
        totalEpisodes={episodesList.length || 1}
        firstEpisodeNumber={firstEpisodeNumber}
        servers={servers}
        downloadUrl={downloadUrl}
        reportUrl={reportUrl}
        episodesList={episodesList}
        seasons={seasons}
        recommendedAnimes={recommendedAnimes}
        animeId={data.anime.id}
      />
    </div>
  );
}
