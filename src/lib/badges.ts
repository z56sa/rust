export interface Badge {
  id: string;
  label: string;
  color: string;
}

export function computeBadges(stats: {
  role?: string;
  episodesWatched: number;
  commentsCount: number;
  likesReceived: number;
  listCount: number;
}): Badge[] {
  const badges: Badge[] = [];

  if (stats.role === "admin") {
    badges.push({
      id: "founder",
      label: "مؤسس المنصة",
      color: "bg-amber-500/20 text-amber-300 border-amber-500/40",
    });
  }
  if (stats.episodesWatched >= 500) {
    badges.push({
      id: "legendary_sage",
      label: "حكيم الأساطير",
      color: "bg-yellow-500/20 text-yellow-200 border-yellow-400/50",
    });
  } else if (stats.episodesWatched >= 200) {
    badges.push({
      id: "anime_emperor",
      label: "إمبراطور الأنمي",
      color: "bg-violet-500/20 text-violet-200 border-violet-400/50",
    });
  } else if (stats.episodesWatched >= 100) {
    badges.push({
      id: "century_watcher",
      label: "صائد المئة",
      color: "bg-purple-500/20 text-purple-200 border-purple-400/50",
    });
  } else if (stats.episodesWatched >= 50) {
    badges.push({
      id: "otaku_veteran",
      label: "أوتاكو مخضرم",
      color: "bg-purple-500/20 text-purple-300 border-purple-500/40",
    });
  } else if (stats.episodesWatched >= 10) {
    badges.push({
      id: "binge_watcher",
      label: "مدمن حلقات",
      color: "bg-indigo-500/20 text-indigo-300 border-indigo-500/40",
    });
  } else if (stats.episodesWatched >= 1) {
    badges.push({
      id: "first_step",
      label: "بداية الرحلة",
      color: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
    });
  }
  if (stats.commentsCount >= 50) {
    badges.push({
      id: "golden_pen",
      label: "قلم ذهبي",
      color: "bg-amber-500/20 text-amber-200 border-amber-400/50",
    });
  } else if (stats.commentsCount >= 20) {
    badges.push({
      id: "master_critic",
      label: "محلل بارع",
      color: "bg-teal-500/20 text-teal-200 border-teal-400/50",
    });
  } else if (stats.commentsCount >= 5) {
    badges.push({
      id: "voice_of_community",
      label: "صوت المجتمع",
      color: "bg-cyan-500/20 text-cyan-300 border-cyan-500/40",
    });
  } else if (stats.commentsCount >= 1) {
    badges.push({
      id: "critic",
      label: "ناقد الحلقات",
      color: "bg-sky-500/20 text-sky-300 border-sky-500/40",
    });
  }
  if (stats.likesReceived >= 50) {
    badges.push({
      id: "community_star",
      label: "نجم المنصة",
      color: "bg-pink-500/20 text-pink-200 border-pink-400/50",
    });
  } else if (stats.likesReceived >= 20) {
    badges.push({
      id: "crowd_favorite",
      label: "صاحب حضور",
      color: "bg-rose-500/20 text-rose-200 border-rose-400/50",
    });
  } else if (stats.likesReceived >= 5) {
    badges.push({
      id: "fan_favorite",
      label: "محبوب الجماهير",
      color: "bg-rose-500/20 text-rose-300 border-rose-500/40",
    });
  }
  if (stats.listCount >= 25) {
    badges.push({
      id: "grand_archivist",
      label: "أرشيف الأنمي",
      color: "bg-fuchsia-500/20 text-fuchsia-200 border-fuchsia-400/50",
    });
  } else if (stats.listCount >= 5) {
    badges.push({
      id: "collector",
      label: "جامع الأساطير",
      color: "bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/40",
    });
  }

  return badges;
}
