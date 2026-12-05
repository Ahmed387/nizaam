// The fee of one payment (owner 2026-11-25 «اللي بيعمل العملية بيحدد العمولة نسبة او رقم ثابت … ماعدا الكاش»):
// the person doing the operation types it — none / a fixed amount / a percent of the operation — and a hint says exactly
// where it goes before he saves. Cash never has a fee. The settings no longer hold a fee per vessel.
// «other» (owner 2026-12-05 «العمولة علينا ولا على العميل/المورد؟»): the other side carries the fee — nothing is recorded
// for us. Left undefined = the question was not answered yet (a payment with a customer / supplier / employee must answer).
export type FeeMode = "none" | "fixed" | "percent" | "other";

export type FeeBearer = "us" | "other";
/** who carries the fee, from the stored mode (undefined = not answered yet) */
export const bearerOf = (mode: FeeMode | undefined): FeeBearer | undefined =>
  mode === undefined ? undefined : mode === "other" ? "other" : "us";

/** a transfer with a customer / supplier / employee must say who carries the fee before it is saved */
export function feeQuestionMissing(method: string | null | undefined, mode: FeeMode | undefined,
                                   isVirtual: (m: string) => boolean = () => false): boolean {
  return !!method && method !== "cash" && !isVirtual(method) && mode === undefined;
}
export const FEE_QUESTION_MISSING = "حدّد من يتحمّل العمولة (علينا أم على الطرف الآخر) لكل دفعة بتحويل.";

/** the first unanswered line of a list (null = all answered) */
export function feeQuestionProblem(lines: { method?: string | null; mode?: FeeMode; amount?: number }[],
                                   isVirtual: (m: string) => boolean = () => false): string | null {
  return lines.some((l) => (l.amount === undefined || Number(l.amount) > 0) && feeQuestionMissing(l.method, l.mode, isVirtual))
    ? FEE_QUESTION_MISSING : null;
}

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/** The fee in pounds; never below 0, never on cash. */
export function feeOf(method: string, amount: number, mode: FeeMode | undefined, value: number | string | undefined): number {
  if (!method || method === "cash") return 0;
  const v = Math.max(Number(value) || 0, 0);
  if (mode === "fixed") return r2(v);
  if (mode === "percent") return r2((Math.max(Number(amount) || 0, 0) * v) / 100);
  return 0;
}

const fmt = (n: number) => `${r2(n).toLocaleString("en-US", { maximumFractionDigits: 2 })} ج.م`;

/**
 * Where the fee goes, in words.
 * direction: "in" = money comes to us (sale, receipt) · "out" = money leaves us (purchase, payment, salary, advance)
 *            "both" = between two of our branches · "none" = no side known.
 */
export function feeHint(p: {
  fee: number; amount: number; vessel: string; direction: "in" | "out" | "both" | "none"; onCustomer?: boolean; party?: string;
}): string {
  const { fee, amount, vessel, direction, onCustomer } = p;
  const party = p.party || (direction === "in" ? "العميل" : "الطرف الآخر");
  if (!(fee > 0)) return "لا توجد عمولة — لا يوجد أي مصروف يتم تسجيله.";
  if (direction === "in" && onCustomer) {
    return `${party} يدفع ${fmt(amount + fee)}: ${fmt(amount)} تُحتسب له، و${fmt(fee)} تدخل «إيرادات أخرى» وتزود ربح الشهر.`;
  }
  if (direction === "in") {
    return `${vessel} يزيد ${fmt(amount - fee)} فقط: حساب ${party} ينقص ${fmt(amount)} كاملة، و${fmt(fee)} مصروف «عمولات تحويل» يقلّل ربح الشهر.`;
  }
  if (direction === "both") {
    return `سيظهر ${fmt(amount + fee)} من ${vessel} هذا الفرع: ${fmt(amount)} للفرع الآخر و${fmt(fee)} مصروف «عمولات تحويل» على هذا الفرع (يقلّل ربح الشهر). لو تم رفضه التحويل الـ ${fmt(amount)} تعود والعمولة تبقى مصروف.`;
  }
  if (direction === "out") {
    return `سيظهر ${fmt(amount + fee)} من ${vessel}: ${fmt(amount)} لـ${party} و${fmt(fee)} مصروف «عمولات تحويل» يقلّل ربح الشهر.`;
  }
  return `${fmt(fee)} مصروف «عمولات تحويل» من ${vessel} — يقلّل ربح الشهر.`;
}
