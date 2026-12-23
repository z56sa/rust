"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { Film } from "lucide-react";

export function AdminNavLink() {
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me")
      .then((res) => res.json())
      .then((data) => {
        if (active) setIsAdmin(data?.user?.role === "admin");
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!isAdmin) return null;

  return (
    <Link
      href="/admin"
      className="text-rose-400 hover:text-rose-300 transition-colors flex items-center gap-1.5 font-bold"
    >
      <Film className="w-4 h-4 text-rose-400" />
      <span>لوحة الإدارة (Admin)</span>
    </Link>
  );
}
