'use client';

import { useCallback, useEffect, useState } from 'react';
import { Search, Loader2 } from 'lucide-react';

interface TrackedReport {
  id: string;
  type: string;
  status: string;
  animeSlug: string | null;
  episodeNumber: string | null;
  createdAt: string | null;
}

const TYPE_LABELS: Record<string, string> = {
  'broken-video': 'مشكلة في التشغيل',
  'missing-episode': 'حلقة مفقودة',
  'wrong-anime': 'أنمي/حلقة خاطئة',
  suggestion: 'اقتراح',
  other: 'أخرى',
};

const STATUS_LABELS: Record<string, string> = {
  new: 'جديد — بانتظار المراجعة',
  in_progress: 'قيد المعالجة',
  resolved: 'تم الحل',
};

function formatDate(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('ar-EG');
}

export default function ReportTracker({ initialId = '' }: { initialId?: string }) {
  const [id, setId] = useState(initialId);
  const [report, setReport] = useState<TrackedReport | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const lookup = useCallback(async (rawId: string) => {
    const value = rawId.trim();
    if (!value) return;
    setLoading(true);
    setError('');
    setReport(null);
    try {
      const res = await fetch(`/api/reports/status?id=${encodeURIComponent(value)}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setError(data.error || 'تعذر جلب حالة البلاغ');
        return;
      }
      setReport(data.report);
    } catch {
      setError('تعذر الاتصال بالخادم');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialId.trim()) lookup(initialId);
  }, [initialId, lookup]);

  return (
    <section
      id="track"
      className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-6 sm:p-8 space-y-4 text-right scroll-mt-24"
    >
      <div className="space-y-1">
        <h2 className="text-lg font-black text-white">تتبع بلاغ</h2>
        <p className="text-xs text-zinc-400 leading-6">
          أدخل رقم البلاغ الذي ظهر لك بعد الإرسال (يبدأ بـ <span className="font-mono" dir="ltr">report_</span>) لمعرفة حالته.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          lookup(id);
        }}
        className="flex flex-col sm:flex-row gap-2"
      >
        <input
          value={id}
          onChange={(e) => setId(e.target.value)}
          placeholder="report_1234567890_abc123"
          dir="ltr"
          maxLength={120}
          className="flex-1 rounded-xl bg-zinc-950/70 border border-zinc-800 px-4 py-3 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-rose-500/70 font-mono text-left"
        />
        <button
          type="submit"
          disabled={loading || !id.trim()}
          className="px-6 py-3 rounded-xl bg-zinc-100 hover:bg-white disabled:opacity-50 text-zinc-900 text-sm font-bold inline-flex items-center justify-center gap-2 transition"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          استعلام
        </button>
      </form>

      {error && (
        <p className="text-xs text-rose-400 bg-rose-950/40 border border-rose-800/50 rounded-xl px-4 py-3">{error}</p>
      )}

      {report && (
        <div className="bg-zinc-950/60 border border-zinc-800 rounded-xl p-4 space-y-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-zinc-400">
              {TYPE_LABELS[report.type] || report.type}
            </span>
            <span
              className={`px-3 py-1 rounded-full text-xs font-bold ${
                report.status === 'resolved'
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : report.status === 'in_progress'
                    ? 'bg-amber-500/15 text-amber-400'
                    : 'bg-rose-500/15 text-rose-400'
              }`}
            >
              {STATUS_LABELS[report.status] || report.status}
            </span>
          </div>
          <div className="text-xs text-zinc-500 space-y-1">
            <p>
              رقم البلاغ: <span className="font-mono text-zinc-300" dir="ltr">{report.id}</span>
            </p>
            {report.createdAt && <p>تاريخ الإرسال: {formatDate(report.createdAt)}</p>}
            {report.animeSlug && (
              <p>
                الأنمي:{' '}
                <a
                  href={`/anime/${report.animeSlug}${report.episodeNumber ? `/watch/${encodeURIComponent(report.episodeNumber)}` : ''}`}
                  className="text-cyan-400 hover:underline font-mono"
                  dir="ltr"
                >
                  {report.animeSlug}
                  {report.episodeNumber ? ` #${report.episodeNumber}` : ''}
                </a>
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
