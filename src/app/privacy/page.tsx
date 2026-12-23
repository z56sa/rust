export const metadata = {
  title: 'سياسة الخصوصية | انمي راست',
  description: 'سياسة الخصوصية في موقع انمي راست.',
};

export default function PrivacyPage() {
  return (
    <div className="py-10 px-4 max-w-3xl mx-auto text-right space-y-5 text-zinc-300">
      <h1 className="text-2xl sm:text-3xl font-black text-white">سياسة الخصوصية</h1>
      <p className="text-sm leading-7">
        يحترم موقع انمي راست خصوصية زواره. لا نجمع بيانات شخصية إلا ما يقدّمه المستخدم طوعاً عند إنشاء حساب
        (الاسم والبريد الإلكتروني) أو عند إرسال بلاغ عبر صفحة اتصل بنا.
      </p>
      <h2 className="text-lg font-bold text-white">ملفات تعريف الارتباط</h2>
      <p className="text-sm leading-7">
        نستخدم ملف تعريف ارتباط واحد آمن وموقّعاً للحفاظ على جلسة تسجيل الدخول، إضافة إلى تخزين سجل المشاهدة
        محلياً في متصفحك فقط.
      </p>
      <h2 className="text-lg font-bold text-white">مقدّمو المحتوى</h2>
      <p className="text-sm leading-7">
        روابط المشاهدة تأتي من مزودين خارجيين ولا نستضيف ملفات الفيديو على خوادمنا. قد تنطبق سياسات الخصوصية
        الخاصة بكل مزوّد عند تشغيل الفيديو.
      </p>
      <h2 className="text-lg font-bold text-white">تواصل</h2>
      <p className="text-sm leading-7">
        لأي استفسار بخصوص الخصوصية يمكنك مراسلتنا عبر صفحة <a className="text-rose-400 underline" href="/contact">اتصل بنا</a>.
      </p>
    </div>
  );
}
