export type KpiSnapshot = {
  revenue: number; cogs: number; gross_profit: number; gross_margin_pct: number;
  expenses: number; net_profit: number; net_margin_pct: number;
  total_assets: number; total_liabilities: number; total_equity: number;
  cash_balance: number; accounts_receivable: number; accounts_payable: number; inventory_value: number;
  current_ratio: number | null; quick_ratio: number | null; debt_to_equity: number | null;
  roa_pct: number; roe_pct: number;
  inventory_turnover: number | null; break_even_revenue: number | null;
};

export type KpiAlert = {
  key: string;
  level: "danger" | "warning";
  title: string;
  detail: string;
  advice: string;
};

const egp = (n: number) => Math.abs(n).toLocaleString("en-EG", { maximumFractionDigits: 0 });

export function buildKpiAlerts(k: KpiSnapshot): KpiAlert[] {
  const a: KpiAlert[] = [];

  // 🔴 السيولة الجارية
  if (k.current_ratio != null) {
    if (k.current_ratio < 1)
      a.push({ key: "current_ratio_danger", level: "danger",
        title: `⚠️ أموالك لن تكفي! (النسبة الجارية = ${k.current_ratio.toFixed(2)})`,
        detail: `أي: عليك التزامات يجب سدادها قريباً، ولن تكفي الأموال والبضاعة التي لديك. مقابل كل 1 جنيه عليك، لديك ${k.current_ratio.toFixed(2)} جنيه فقط.`,
        advice: "أي: حصّل من العملاء بسرعة، أجّل أي شراء جديد بالآجل، أو اضخ أموال من لديك الآن." });
    else if (k.current_ratio < 1.5)
      a.push({ key: "current_ratio_warn", level: "warning",
        title: `🟡 السيولة لديك ضعيفة (${k.current_ratio.toFixed(2)})`,
        detail: "أي: ما زلت قادراً على سداد ما عليك، لكن الهامش ضيق. والمعدل الطبيعي بين 1.5 و2.",
        advice: "أي: راقب الخزينة يوماً بيوم، ولا تزد المصروفات الآن." });
  }

  // 🔴 السيولة السريعة
  if (k.quick_ratio != null) {
    if (k.quick_ratio < 0.5)
      a.push({ key: "quick_ratio_danger", level: "danger",
        title: `🚨 إن لم تبع البضاعة فلن تستطيع السداد! (النسبة السريعة = ${k.quick_ratio.toFixed(2)})`,
        detail: "أي: من دون تصفية المخزون، لن يغطي النقد الذي معك حتى نصف ما عليك.",
        advice: "أي: أغلق أي مصروف غير ضروري اليوم، وكلم العملاء يدفعوا فورًا." });
    else if (k.quick_ratio < 1)
      a.push({ key: "quick_ratio_warn", level: "warning",
        title: `🟡 يعتمد على البضاعة ليدفع التزاماته (السريعة = ${k.quick_ratio.toFixed(2)})`,
        detail: "أي: لو البضاعة وقفت أو ما لم يتم إرساله، ستقع في مشكلة سيولة.",
        advice: "أي: صرّف المخزون الراكد، وقلل الكميات التي قاعدة من غير حركة." });
  }

  // 🔴 المديونية
  if (k.debt_to_equity != null) {
    if (k.debt_to_equity > 3)
      a.push({ key: "de_danger", level: "danger",
        title: `🚨 غرقان في الديون! (الرافعة = ${k.debt_to_equity.toFixed(2)})`,
        detail: `أي: كل 1 جنيه من فلوسك، عليك ${k.debt_to_equity.toFixed(2)} جنيه ديون. الشركة شبه مرهونة.`,
        advice: "أي: تجنّب أي استدانة جديدة تماماً، وابدأ خطة سداد، أو ضخ رأسمال من الشركاء." });
    else if (k.debt_to_equity > 2)
      a.push({ key: "de_warn", level: "warning",
        title: `🟡 الديون أصبحت مرتفعة (الرافعة = ${k.debt_to_equity.toFixed(2)})`,
        detail: "أي: الاعتماد على القروض والآجل إذن عالي أكثر من اللازم.",
        advice: "أي: حاول تسدد جزء مما عليك قبل أن تشتري كميات جديدة بالآجل." });
  }

  // 🔴 الخسائر
  if (k.net_profit < 0)
    a.push({ key: "net_loss", level: "danger",
      title: `🚨 الشركة خسرانة ${egp(k.net_profit)} جنيه`,
      detail: "أي: المصاريف الذي خرجت أكثر مما كسبته من البيع.",
      advice: "أي: افتح كشف المصروفات وشوف تصرف أين، وراجع سعر البيع مقابل التكلفة." });
  else if (k.net_margin_pct != null && k.net_margin_pct < 5 && k.revenue > 0)
    a.push({ key: "net_margin_low", level: "warning",
      title: `🟡 مكسبك ضعيف — ${k.net_margin_pct.toFixed(1)}% فقط من المبيعات`,
      detail: "أي: من كل 100 جنيه تبيعها، يبقى لك أقل من 5 جنيه صافياً. وهذا هامش خطِر.",
      advice: "أي: زوّد الأسعار قليلاً أو قلل المصاريف الثابتة." });

  // 🔴 مجمل الربح سالب
  if (k.gross_profit < 0)
    a.push({ key: "gross_loss", level: "danger",
      title: "🚨 أنت تبيع بخسارة!",
      detail: "أي: تكلفة البضاعة التي تبيعها أعلى من سعر بيعها. كل عملية بيع تُكلّفك أموال.",
      advice: "أي: وقّف البيع الآن وراجع سعر التكلفة والأسعار." });

  // 🔴 الخزينة سالبة
  if (k.cash_balance < 0)
    a.push({ key: "cash_neg", level: "danger",
      title: `🚨 الخزينة عاجزة بـ ${egp(k.cash_balance)} جنيه`,
      detail: "أي: الخزينة تخبرك رصيد بالسالب — هذا مستحيل واقعيًا، يبقى توجد حركة تم تسجيلها بشكل خاطئ أو سحب من غير رصيد.",
      advice: "أي: ادخل على حركات الخزينة وراجع آخر العمليات." });

  return a;
}
