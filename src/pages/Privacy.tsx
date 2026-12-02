// Public privacy page (no sign-in) — the link on Google's consent screen for «اربط Google Drive» (migration 0309).
export default function Privacy() {
  return (
    <main dir="rtl" className="mx-auto max-w-2xl p-6 space-y-4 text-sm leading-7">
      <h1 className="text-2xl font-bold">سياسة الخصوصية — نظام (Nizam)</h1>
      <p>نظام برنامج لإدارة البيع والشراء والحسابات للشركات وفروعها.</p>
      <h2 className="text-lg font-semibold">Google Drive</h2>
      <ul className="list-disc pr-6 space-y-1">
        <li>لما صاحب الشركة يدوس «اربط Google Drive»، النظام بيطلب صلاحية واحدة بس: إنه يعمل ملفات ويديرها جوه الـ Drive بتاعه (drive.file).</li>
        <li>النظام بيعمل فولدر باسم الشركة، وبيحط فيه النسخ الاحتياطية بتاعة بيانات الشركة نفسها، وبيمسح كل نسخة بعد المدة المتظبطة (7 أيام).</li>
        <li>النظام مبيقراش ولا بيغيّر ولا بيشوف أي ملف تاني في الـ Drive، ومبيبعتش أي حاجة منه لأي حد.</li>
        <li>إيميل حساب Google بيتسجل عشان يظهر لصاحب الشركة في شاشة النسخ الاحتياطي بس.</li>
        <li>تقدر تفك الربط في أي وقت من «النسخ الاحتياطي» ← «فك الربط»، أو من إعدادات حساب Google ← الأمان ← التطبيقات المتصلة. الملفات اللي على الـ Drive بتفضل بتاعتك.</li>
      </ul>
      <h2 className="text-lg font-semibold">بيانات الشركة</h2>
      <p>بيانات كل شركة متشافة بس لمستخدمين الشركة دي على حسب صلاحياتهم، ومبتتباعش ولا بتتشارك مع أي حد.</p>
      <p className="text-muted-foreground">للتواصل: www201820192020@gmail.com</p>
    </main>
  );
}
