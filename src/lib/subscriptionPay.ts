// Subscriptions are activated by their payment (migration 0334, owner 2026-12-05 «لو معملتش الخطوة دي الاشتراك ميتمش»،
// «لازم بسعر الباقة كامل»). Pure helpers for the platform owner's «تفعيل / تجديد الاشتراك» and the company owner's message.
import { afterDiscount, periodEnd, type Plan } from "@/lib/plans";

export type PayCycle = "monthly" | "yearly";
export type PayMethod = "cash" | "vodafone" | "instapay" | "bank" | "other";
export const PAY_METHODS: { value: PayMethod; label: string }[] = [
  { value: "cash", label: "نقدي" }, { value: "vodafone", label: "فودافون كاش" }, { value: "instapay", label: "إنستاباي" },
  { value: "bank", label: "تحويل بنكي" }, { value: "other", label: "أخرى" },
];
export const methodLabel = (m: string) => PAY_METHODS.find((x) => x.value === m)?.label ?? m;
export const cycleLabel = (c: string) => (c === "yearly" ? "سنوي" : c === "monthly" ? "شهري" : "غير محدود");

/** The plan's full price for the cycle, after the plan's own discount — the only amount accepted. */
export function fullPrice(plan: Pick<Plan, "monthly_price" | "yearly_price" | "monthly_discount_pct" | "yearly_discount_pct"> | null, cycle: PayCycle): number {
  if (!plan) return 0;
  return cycle === "yearly" ? afterDiscount(plan.yearly_price, plan.yearly_discount_pct) : afterDiscount(plan.monthly_price, plan.monthly_discount_pct);
}

/** A renewal starts the day after a running paid period, otherwise today (the server does the same). */
export function nextStart(current: { ends_on: string | null; paid: boolean; unlimited: boolean } | null, today: string): string {
  if (current && !current.unlimited && current.paid && current.ends_on && current.ends_on >= today) {
    const d = new Date(`${current.ends_on}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }
  return today;
}
export const periodOf = (start: string, cycle: PayCycle) => ({ start, end: periodEnd(start, cycle) });

export interface ActivationDraft { planId: string; cycle: PayCycle; amount: string; method: PayMethod | ""; toAccount: string; paidDay: string; paidTime: string }

/** What blocks «تفعيل» (null = ready). */
export function activationProblem(d: ActivationDraft, price: number, today: string, now: string): string | null {
  if (!d.planId) return "اختر الباقة";
  if (Number(d.amount) !== price) return `يجب أن يكون المبلغ سعر الباقة كاملاً: ${price.toLocaleString("en-US")} ج.م`;
  if (!d.method) return "اختر طريقة الدفع";
  if (d.method !== "cash" && !d.toAccount.trim()) return "اكتب الرقم أو الحساب الذي تم التحويل عليه";
  if (!d.paidDay) return "اختر تاريخ الدفع";
  if (d.paidDay > today || (d.paidDay === today && d.paidTime && d.paidTime > now)) return "وقت الدفع لم يأتِ بعد";
  return null;
}

/** The company owner's message on opening the app: from 5 days before the end until the grace runs out (null = nothing). */
export function renewalMessage(s: { status?: string; days_left?: number | null; plan?: string; ends_on?: string | null; unlimited?: boolean; grace_days?: number } | null) {
  if (!s || s.unlimited || s.days_left == null) return null;
  const d = s.days_left;
  if (s.status === "ending") return { tone: "warn" as const, title: d === 0 ? "اشتراكك ينتهي اليوم" : `اشتراكك ينتهي بعد ${d} ${d === 1 ? "يوم" : "أيام"}`,
    text: `باقة «${s.plan}» حتى ${s.ends_on}. جدّد الاشتراك قبل انتهائه حتى لا يتوقف الحفظ — تواصل مع إدارة المنصة.` };
  if (s.status === "grace") return { tone: "bad" as const, title: "انتهى اشتراكك",
    text: `باقة «${s.plan}» انتهت يوم ${s.ends_on}. متبقٍ ${Math.max(0, (s.grace_days ?? 0) + d)} أيام سماح، بعدها يصبح النظام للعرض فقط.` };
  if (s.status === "expired") return { tone: "bad" as const, title: "الاشتراك منتهٍ", text: "النظام الآن للعرض فقط حتى التجديد — تواصل مع إدارة المنصة." };
  return null;
}
