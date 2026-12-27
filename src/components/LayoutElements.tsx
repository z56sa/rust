import React from "react";
import Link from "next/link";
import Image from "next/image";
import { SearchBar } from "@/components/SearchBar";
import { AuthNavButton } from "@/components/AuthNavButton";
import { AdminNavLink } from "@/components/AdminNavLink";
import { NotificationsBell } from "@/components/NotificationsBell";

export const Navbar = () => {
  return (
    <header className="sticky top-0 z-50 bg-[#0e1017]/95 backdrop-blur-md border-b border-zinc-800/80 text-white">
      <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-2 sm:gap-4">
        {/* Right side: Logo + Navigation Links (exact WitAnime order & clean text) */}
        <div className="flex items-center gap-3 sm:gap-6">
          {/* Logo */}
          <Link href="/" className="flex items-center gap-2 shrink-0">
            <Image referrerPolicy="no-referrer"
              src="/brand-logo.jpg?v=3"
              alt="انمي راست | AnimeRust"
              width={36}
              height={36}
              className="object-cover rounded-lg shadow border border-zinc-800"
            />
            <span className="hidden sm:inline font-black text-lg tracking-wide text-white">RUSTANIME</span>
          </Link>

          {/* Navigation Links - Plain clean text without icons, exactly like WitAnime */}
          <nav className="hidden md:flex items-center gap-3 lg:gap-5 text-xs lg:text-sm font-semibold text-zinc-300 whitespace-nowrap">
            <Link href="/" className="hover:text-white transition-colors">
              الرئيسية
            </Link>
            <Link href="/anime" className="hover:text-white transition-colors">
              قائمة الأنمي
            </Link>
            <Link href="/movies" className="hover:text-white transition-colors">
              أفلام
            </Link>
            <Link href="/seasonal" className="hover:text-white transition-colors">
              أنميات الموسم
            </Link>
            <Link href="/schedule" className="hover:text-white transition-colors">
              مواعيد الحلقات
            </Link>
            <Link href="/discover" className="hover:text-purple-300 text-purple-300/90 transition-colors">
              استكشف
            </Link>
            <AdminNavLink />
          </nav>
        </div>

        {/* Left side: Search Bar & Actions */}
        <div className="flex items-center gap-3 min-w-0">
          <SearchBar />
          <NotificationsBell />
          <AuthNavButton />
        </div>
      </div>
    </header>
  );
};

export const Footer = () => {
  return (
    <footer className="bg-[#0b0d14] border-t border-zinc-800/80 text-zinc-400 text-sm mt-20 py-10">
      <div className="max-w-7xl mx-auto px-4 flex flex-col md:flex-row items-center justify-between gap-6 text-center md:text-right">
        <div>
          <div className="flex items-center justify-center md:justify-start gap-2 mb-2">
            <span className="font-extrabold text-lg text-zinc-300">RUST</span>
            <span className="font-bold text-lg text-white">ANIME</span>
          </div>
          <p className="text-xs text-zinc-500 max-w-md">
            موقع انمي راست (AnimeRust) وجهتك المثالية لمتابعة واستكشاف محتوى الأنمي المترجم بسهولة وسرعة.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-6 text-xs font-medium">
          <Link href="/anime" className="hover:text-white transition-colors">قائمة الأنمي</Link>
          <Link href="/movies" className="hover:text-white transition-colors">أفلام</Link>
          <Link href="/seasonal" className="hover:text-white transition-colors">أنميات الموسم</Link>
          <Link href="/schedule" className="hover:text-white transition-colors">مواعيد الحلقات</Link>
          <Link href="/contact" className="hover:text-white transition-colors">اتصل بنا</Link>
          <Link href="/privacy" className="hover:text-white transition-colors">الخصوصية</Link>
          <Link href="/terms" className="hover:text-white transition-colors">الشروط</Link>
        </div>
      </div>
    </footer>
  );
};
