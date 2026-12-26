import ContactForm from '@/components/ContactForm';
import ReportTracker from '@/components/ReportTracker';

export const metadata = {
  title: 'اتصل بنا | انمي راست',
  description: 'أبلغ عن حلقة لا تعمل أو أرسل اقتراحاً لفريق انمي راست.',
};

export default async function ContactPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || '';
  return (
    <div className="py-10 px-4 max-w-3xl mx-auto space-y-6">
      <div className="text-right space-y-2">
        <h1 className="text-2xl sm:text-3xl font-black text-white">اتصل بنا / بلّغ عن مشكلة</h1>
        <p className="text-sm text-zinc-400">
          وجدت حلقة لا تعمل أو أنمي مفقود؟ أرسل لنا البلاغ وسنعمل على إصلاحه في أسرع وقت.
        </p>
      </div>
      <ContactForm initialSlug={first(sp.anime)} initialEpisode={first(sp.episode)} />
      <ReportTracker initialId={first(sp.report)} />
    </div>
  );
}
