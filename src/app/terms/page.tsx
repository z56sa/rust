export const metadata = {
  title: 'شروط الاستخدام | انمي راست',
  description: 'شروط استخدام موقع انمي راست.',
};

export default function TermsPage() {
  return (
    <div className="py-10 px-4 max-w-3xl mx-auto text-right space-y-5 text-zinc-300">
      <h1 className="text-2xl sm:text-3xl font-black text-white">شروط الاستخدام</h1>
      <p className="text-sm leading-7">
        باستخدامك موقع انمي راست فإنك توافق على استخدام الموقع لأغراض المشاهدة الشخصية فقط، وعلى عدم إساءة
        استخدام الخدمة أو محاولة تعطيلها أو العبث بقواعد البيانات.
      </p>
      <h2 className="text-lg font-bold text-white">المحتوى</h2>
      <p className="text-sm leading-7">
        جميع الأنمي والحلقات المعروضة مملوكة لأصحابها، والموقع يوفّر واجهة مشاهدة وروابط من مزودين خارجيين
        ولا يستضيف ملفات الفيديو على خوادمه.
      </p>
      <h2 className="text-lg font-bold text-white">الحسابات</h2>
      <p className="text-sm leading-7">
        أنت مسؤول عن سرية كلمة مرور حسابك، ويُسمح للمشرفين بإزالة أي محتوى مخالف أو تعليق الحسابات المسيئة.
      </p>
    </div>
  );
}
