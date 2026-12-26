'use client';

import { useState } from 'react';
import { Send, CheckCircle2 } from 'lucide-react';

interface ContactFormProps {
  initialSlug?: string;
  initialEpisode?: string;
}

export default function ContactForm({ initialSlug = '', initialEpisode = '' }: ContactFormProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [type, setType] = useState(initialSlug ? 'broken-video' : 'other');
  const [animeSlug, setAnimeSlug] = useState(initialSlug);
  const [episodeNumber, setEpisodeNumber] = useState(initialEpisode);
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const [feedback, setFeedback] = useState('');
  const [reportId, setReportId] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatus('sending');
    setFeedback('');
    try {
      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, type, animeSlug, episodeNumber, message }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر الإرسال');
      setStatus('done');
      setFeedback(data.message || 'تم الإرسال بنجاح');
      setReportId(data.id || '');
      setMessage('');
    } catch (err: any) {
      setStatus('error');
      setFeedback(err.message || 'حدث خطأ، حاول مرة أخرى');
    }
  };

  if (status === 'done') {
    return (
      <div className="bg-zinc-900/70 border border-emerald-700/50 rounded-2xl p-8 text-center space-y-3">
        <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
        <p className="text-white font-bold">تم استلام رسالتك</p>
        <p className="text-sm text-zinc-400">{feedback}</p>
        {reportId && (
          <div className="text-xs text-zinc-400 space-y-2">
            <p>
              رقم البلاغ: <span className="font-mono text-zinc-200" dir="ltr">{reportId}</span>
              <br />
              احتفظ بهذا الرقم لتتبع حالة البلاغ لاحقاً.
            </p>
            <a
              href={`/contact?report=${encodeURIComponent(reportId)}#track`}
              className="inline-flex px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 font-bold"
            >
              تتبع حالة البلاغ
            </a>
          </div>
        )}
        <button
          onClick={() => setStatus('idle')}
          className="mt-2 px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200"
        >
          إرسال رسالة أخرى
        </button>
      </div>
    );
  }

  const inputClass =
    'w-full rounded-xl bg-zinc-950/70 border border-zinc-800 px-4 py-3 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-rose-500/70';

  return (
    <form onSubmit={submit} className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-6 sm:p-8 space-y-4 text-right">
      <div>
        <label className="block text-xs font-bold text-zinc-300 mb-1.5">نوع الرسالة</label>
        <select value={type} onChange={(e) => setType(e.target.value)} className={inputClass}>
          <option value="broken-video">بلاغ عن حلقة لا تعمل</option>
          <option value="missing-episode">حلقات أو أنمي مفقود</option>
          <option value="wrong-anime">حلقة أو أنمي خاطئ</option>
          <option value="suggestion">اقتراح أو ملاحظة</option>
          <option value="other">أخرى</option>
        </select>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-bold text-zinc-300 mb-1.5">الاسم (اختياري)</label>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className={inputClass} placeholder="اسمك" />
        </div>
        <div>
          <label className="block text-xs font-bold text-zinc-300 mb-1.5">البريد الإلكتروني (اختياري)</label>
          <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" maxLength={200} className={inputClass} placeholder="name@example.com" />
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-bold text-zinc-300 mb-1.5">معرّف الأنمي (اختياري)</label>
          <input value={animeSlug} onChange={(e) => setAnimeSlug(e.target.value)} maxLength={200} className={inputClass} placeholder="attack-on-titan" dir="ltr" />
        </div>
        <div>
          <label className="block text-xs font-bold text-zinc-300 mb-1.5">رقم الحلقة (اختياري)</label>
          <input value={episodeNumber} onChange={(e) => setEpisodeNumber(e.target.value)} maxLength={20} className={inputClass} placeholder="1" dir="ltr" />
        </div>
      </div>
      <div>
        <label className="block text-xs font-bold text-zinc-300 mb-1.5">الرسالة</label>
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          required
          minLength={5}
          maxLength={4000}
          rows={6}
          className={inputClass}
          placeholder="اشرح المشكلة أو اقتراحك بالتفصيل..."
        />
      </div>
      {feedback && status === 'error' && <p className="text-xs text-rose-400">{feedback}</p>}
      <button
        type="submit"
        disabled={status === 'sending' || message.trim().length < 5}
        className="w-full sm:w-auto px-6 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2"
      >
        <Send className="w-4 h-4" />
        {status === 'sending' ? 'جارٍ الإرسال...' : 'إرسال'}
      </button>
    </form>
  );
}
