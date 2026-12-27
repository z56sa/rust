"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Activity, ArrowRight, RefreshCw, CheckCircle2, XCircle } from "lucide-react";

interface CheckResult {
  name: string;
  ok: boolean;
  ms: number;
  error?: string;
}

export default function AdminStatusPage() {
  const [checks, setChecks] = useState<CheckResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [checkedAt, setCheckedAt] = useState<string>("");

  async function runCheck() {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/status");
      const data = await res.json();
      if (Array.isArray(data?.checks)) setChecks(data.checks);
      if (data?.checkedAt) setCheckedAt(data.checkedAt);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    runCheck();
  }, []);

  return (
    <div className="max-w-4xl mx-auto px-4 py-10 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link
            href="/admin"
            className="p-2 rounded-xl bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-300"
          >
            <ArrowRight className="w-4 h-4" />
          </Link>
          <div>
            <h1 className="text-xl font-black text-white flex items-center gap-2">
              <Activity className="w-5 h-5 text-sky-400" />
              حالة النظام والخدمات
            </h1>
            <p className="text-xs text-zinc-400">
              {checkedAt ? `آخر فحص: ${new Date(checkedAt).toLocaleTimeString("ar-SA")}` : "فحص مباشر لقواعد البيانات والخدمات"}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={runCheck}
          disabled={loading}
          className="px-4 py-2 rounded-xl bg-white hover:bg-neutral-200 disabled:opacity-50 text-black text-xs font-black flex items-center gap-1.5 cursor-pointer transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          إعادة الفحص
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {checks.map((c) => (
          <div
            key={c.name}
            className="bg-[#121522] border border-zinc-800 rounded-2xl p-5 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3 min-w-0">
              {c.ok ? (
                <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0" />
              ) : (
                <XCircle className="w-6 h-6 text-rose-400 shrink-0" />
              )}
              <div className="min-w-0">
                <p className="text-sm font-bold text-white truncate">{c.name}</p>
                {c.error && <p className="text-[11px] text-rose-300 truncate">{c.error}</p>}
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded-full text-xs font-mono font-bold shrink-0 ${
                c.ok ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"
              }`}
            >
              {c.ms}ms
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
