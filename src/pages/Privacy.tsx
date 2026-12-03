// Public privacy page (no sign-in) — the link on Google's consent screen for «اربط Google Drive» (migration 0309).
export default function Privacy() {
  return (
    <main dir="rtl" className="mx-auto max-w-2xl p-6 space-y-4 text-sm leading-7">
      <h1 className="text-2xl font-bold">سياسة الخصوصية — نظام (Nizam)</h1>
      <p>نظام برنامج لإدارة البيع والشراء والحسابات للشركات وفروعها.</p>
      <h2 className="text-lg font-semibold">Google Drive</h2>
      <ul className="list-disc pr-6 space-y-1">
        <li>عندما يضغط صاحب الشركة «اربط Google Drive» يطلب النظام صلاحية واحدة فقط: إنشاء ملفات وإدارتها داخل Drive الخاص به (drive.file).</li>
        <li>ينشئ النظام مجلدًا باسم الشركة، ويضع فيه النسخ الاحتياطية لبيانات الشركة نفسها، ويحذف كل نسخة بعد المدة المضبوطة (7 أيام).</li>
        <li>لا يقرأ النظام أي ملف آخر في Drive ولا يغيّره ولا يطّلع عليه، ولا يرسل منه شيئًا لأي أحد.</li>
        <li>يُسجَّل بريد حساب Google لكي يظهر لصاحب الشركة في شاشة النسخ الاحتياطي فقط.</li>
        <li>يمكنك فك الربط في أي وقت من «النسخ الاحتياطي» ← «فك الربط»، أو من إعدادات حساب Google ← الأمان ← التطبيقات المتصلة. وتبقى الملفات الموجودة على Drive ملكك.</li>
      </ul>
      <h2 className="text-lg font-semibold">بيانات الشركة</h2>
      <p>بيانات كل شركة لا يراها إلا مستخدمو تلك الشركة حسب صلاحياتهم، ولا تُباع ولا تُشارَك مع أي أحد.</p>
      <p className="text-muted-foreground">للتواصل: www201820192020@gmail.com</p>
    </main>
  );
}
