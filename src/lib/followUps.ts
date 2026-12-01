/**
 * «متابعة» cards (migration 0147): the server's numbers → the cards, in the owner's order. A card that needs an action
 * (something waiting, a period not booked) is marked `attention`.
 */
import { formatEGP } from "@/lib/format";

export type FollowUps = {
  month_from: string; month_to: string;
  approvals_pending: number;
  money_transfers_pending: { count: number; amount: number };
  stock_transfers_pending: number;
  other_income_month: number;
  count_diff_month: number;
  internal_sales_month: { count: number; amount: number };
  partner_advances: { count: number; amount: number };
  period_shares_missing: { from: string; to: string } | null;
  /** 0234: automatic jobs that stopped (backup, e-invoices, hourly checks, …) */
  jobs_failing?: { count: number; labels: string[] };
};

export type FollowUpKey = "jobs" | "approvals" | "money" | "stock" | "other_income" | "count_diff" | "internal" | "advances" | "shares";
export type FollowUpItem = {
  key: FollowUpKey; label: string; value: number; money: boolean; hint: string; to: string;
  attention: boolean; meaning: string; formula: string;
};

export function followUpItems(d: FollowUps): FollowUpItem[] {
  const n = (x: unknown) => Number(x ?? 0);
  const items: FollowUpItem[] = [
    { key: "approvals", label: "طلبات موافقة مستنية", value: n(d.approvals_pending), money: false, hint: "تعديل / استرجاع مستني ردك",
      to: "/admin/approvals-hub?tab=approvals", attention: n(d.approvals_pending) > 0,
      meaning: "طلبات تعديل أو استرجاع من الموظفين مستنية موافقتك", formula: "عدد الطلبات التي حالتها «مستني»" },
    { key: "money", label: "تحويل أموال مستني الاستلام", value: n(d.money_transfers_pending?.amount), money: true,
      hint: `${n(d.money_transfers_pending?.count)} تحويل`, to: "/admin/main-treasury", attention: n(d.money_transfers_pending?.count) > 0,
      meaning: "أموال تم إرسالها من فرع لفرع والفرع التاني لسه ماأكدش", formula: "مجموع التحويلات التي لسه ماتأكدتش ولا تم رفضها" },
    { key: "stock", label: "تحويل بضاعة مستني", value: n(d.stock_transfers_pending), money: false, hint: "لسه الفرع التاني ماستلمش",
      to: "/admin/dashboard#branches", attention: n(d.stock_transfers_pending) > 0,
      meaning: "بضاعة تم إرسالها لفرع ولسه ماتأكدتش", formula: "عدد تحويلات البضاعة المستنية" },
    { key: "other_income", label: "إيرادات أخرى هذا الشهر", value: n(d.other_income_month), money: true, hint: "زي عمولة التحويل على العميل",
      to: "/admin/accounting/income-statement", attention: false,
      meaning: "إيرادات غير من البيع، زي العمولة التي العميل دفعها", formula: "سطر «إيرادات أخرى» في قائمة الدخل من أول الشهر" },
    { key: "count_diff", label: "فروقات الجرد هذا الشهر", value: n(d.count_diff_month), money: true, hint: "زيادة − عجز",
      to: "/admin/accounting/income-statement", attention: Math.abs(n(d.count_diff_month)) > 0.005,
      meaning: "الذي الجرد لقاه زيادة أو ناقص عن الدفاتر", formula: "زيادة الجرد − عجز الجرد من أول الشهر" },
    { key: "internal", label: "مبيعات لفروعنا هذا الشهر", value: n(d.internal_sales_month?.amount), money: true,
      hint: `${n(d.internal_sales_month?.count)} فاتورة لحساب فرع داخلي`, to: "/admin/reports-hub?tab=snapshot", attention: false,
      meaning: "فواتير بيع لحسابات معلّمة «فرع داخلي» — جوه المبيعات بس غير بيع لبره", formula: "مجموع الفواتير الشغالة من غير الضريبة من أول الشهر" },
    { key: "advances", label: "سلف الشركاء", value: n(d.partner_advances?.amount), money: true,
      hint: `${n(d.partner_advances?.count)} سلفة — يتم خصم من التوزيع الجاي`, to: "/admin/financial-position?tab=partners",
      attention: n(d.partner_advances?.amount) > 0,
      meaning: "الذي الشركاء سحبوه أكتر من ربحهم", formula: "مجموع الباقي من كل سلفة مفتوحة" },
  ];
  // a waiting stock transfer is handled inside its branch — the card shows only while there is one
  const out = items.filter((it) => it.key !== "stock" || it.value > 0);
  // an automatic job that stopped comes FIRST, and only while there is one (owner 2026-11-16)
  const jobs = n(d.jobs_failing?.count);
  if (jobs > 0) {
    out.unshift({ key: "jobs", label: "مهام أوتوماتيك وقفت", value: jobs, money: false,
      hint: (d.jobs_failing?.labels ?? []).slice(0, 3).join(" • ") || "افتح «فحص السيستم»", to: "/admin/system-health#jobs", attention: true,
      meaning: "مهمة تعمل لوحدها (زي النسخة الاحتياطية أو سحب الفواتير الإلكترونية أو الفحص كل ساعة) آخر مرة فشلت أو وقفت",
      formula: "عدد المهام الذي آخر تشغيل لها فشل أو بقالها أكتر من ميعادها ما اشتغلتش" });
  }
  if (d.period_shares_missing) {
    out.push({ key: "shares", label: "حصص التشغيل لسه لم يتم تسجيلها", value: 0, money: false,
      hint: `فترة ${d.period_shares_missing.from} → ${d.period_shares_missing.to}`, to: "/admin/financial-position?tab=partners", attention: true,
      meaning: "في شريك له حصة تشغيل أو مرتب نسبة، والشهر الذي فات لسه حصصه لم يتم تسجيلها — التوزيع هيرفض لحد ما تتسجل",
      formula: "لا يوجد حصص تشغيل / مرتبات مسجلة للشهر الذي فات" });
  }
  return out;
}

/** One line for a notification / the top of the page: what needs the owner now. */
export function followUpSummary(d: FollowUps): string {
  const parts: string[] = [];
  if (Number(d.jobs_failing?.count) > 0) parts.push(`${d.jobs_failing!.count} مهمة أوتوماتيك وقفت`);
  if (Number(d.approvals_pending) > 0) parts.push(`${d.approvals_pending} طلب موافقة`);
  if (Number(d.money_transfers_pending?.count) > 0) parts.push(`${formatEGP(d.money_transfers_pending.amount)} تحويل مستني`);
  if (Number(d.partner_advances?.amount) > 0) parts.push(`سلف شركاء ${formatEGP(d.partner_advances.amount)}`);
  if (d.period_shares_missing) parts.push("حصص تشغيل الشهر الذي فات");
  return parts.join(" • ");
}
