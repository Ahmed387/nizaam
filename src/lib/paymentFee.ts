// The fee of one payment (owner 2026-11-25 «اللي بيعمل العملية بيحدد العمولة نسبة او رقم ثابت … ماعدا الكاش»):
// the person doing the operation types it — none / a fixed amount / a percent of the operation — and a hint says exactly
// where it goes before he saves. Cash never has a fee. The settings no longer hold a fee per vessel.
// «other» (owner 2026-12-05 «العمولة علينا ولا على العميل/المورد؟»): the other side carries the fee — nothing is recorded
// for us. Left undefined = the question was not answered yet (a payment with a customer / supplier / employee must answer).
// 0394 (owner 2026-12-16 «العمولة … لو على العميل تنزل إيراد عمولات تحويل تحت بند الوعاء»): «على الطرف الآخر» now also
// has an amount — "other_fixed" / "other_percent" — booked as OUR income per vessel. "other" alone = on him, no fee.
export type FeeMode = "none" | "fixed" | "percent" | "other" | "other_fixed" | "other_percent";

export type FeeBearer = "us" | "other";
const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
/** who carries the fee, from the stored mode (undefined = not answered yet) */
export const bearerOf = (mode: FeeMode | undefined): FeeBearer | undefined =>
  mode === undefined ? undefined : mode.startsWith("other") ? "other" : "us";

/** the fee's kind without its bearer: none / fixed / percent */
export const feeKind = (mode: FeeMode | undefined): "none" | "fixed" | "percent" =>
  mode === "fixed" || mode === "other_fixed" ? "fixed" : mode === "percent" || mode === "other_percent" ? "percent" : "none";

/** the stored mode for a bearer + kind */
export const feeModeOf = (bearer: FeeBearer, kind: "none" | "fixed" | "percent"): FeeMode =>
  bearer === "us" ? kind : kind === "none" ? "other" : (`other_${kind}` as FeeMode);

/**
 * 0394 (owner 2026-12-16): the amount typed is what REALLY moved in the vessel (V). The amount booked on the other side:
 *  - in  + fee on him  → V − F (the fee is our income)      · in  + fee on us → V + F (our expense)
 *  - out + fee on us   → V − F (our expense)                 · out + fee on him → V + F (our income)
 * A transfer between our own branches (both / none) keeps V.
 */
export function partyAmount(v: number, fee: number, direction: "in" | "out" | "both" | "none", bearer: FeeBearer | undefined): number {
  const V = Number(v) || 0;
  const F = Math.max(Number(fee) || 0, 0);
  if (!(F > 0) || (direction !== "in" && direction !== "out") || !bearer) return r2(V);
  const plus = (direction === "in") === (bearer === "us");
  return r2(plus ? V + F : V - F);
}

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

/** The fee in pounds; never below 0, never on cash. */
export function feeOf(method: string, amount: number, mode: FeeMode | undefined, value: number | string | undefined): number {
  if (!method || method === "cash") return 0;
  const v = Math.max(Number(value) || 0, 0);
  const k = feeKind(mode);
  if (k === "fixed") return r2(v);
  if (k === "percent") return r2((Math.max(Number(amount) || 0, 0) * v) / 100);
  return 0;
}

const fmt = (n: number) => `${r2(n).toLocaleString("en-US", { maximumFractionDigits: 2 })} ج.م`;

/**
 * Where the fee goes, in words (0394: the amount is what moved in the vessel).
 * direction: "in" = money comes to us (sale, receipt) · "out" = money leaves us (purchase, payment, salary, advance)
 *            "both" = between two of our branches · "none" = no side known.
 */
export function feeHint(p: {
  fee: number; amount: number; vessel: string; direction: "in" | "out" | "both" | "none"; bearer?: FeeBearer; party?: string;
  /** @deprecated use bearer */ onCustomer?: boolean;
}): string {
  const { fee, amount, vessel, direction } = p;
  const bearer: FeeBearer = p.bearer ?? (p.onCustomer ? "other" : "us");
  const party = p.party || (direction === "in" ? "العميل" : "الطرف الآخر");
  if (!(fee > 0)) return `لا توجد عمولة — ${vessel} ${direction === "in" ? "يزيد" : "ينقص"} ${fmt(amount)} و${party} يتسجل عليه ${fmt(amount)}.`;
  if (direction === "in" || direction === "out") {
    const P = partyAmount(amount, fee, direction, bearer);
    const moved = `${vessel} ${direction === "in" ? "يزيد" : "ينقص"} ${fmt(amount)}`;
    return bearer === "other"
      ? `${moved}، و${party} يتسجل عليه ${fmt(P)}، و${fmt(fee)} إيراد «عمولات تحويل» تحت ${vessel} (ربح).`
      : `${moved}، و${party} يتسجل عليه ${fmt(P)}، و${fmt(fee)} مصروف «عمولات تحويل» تحت ${vessel} (خسارة).`;
  }
  if (direction === "both") {
    return `سيظهر ${fmt(amount + fee)} من ${vessel} هذا الفرع: ${fmt(amount)} للفرع الآخر و${fmt(fee)} مصروف «عمولات تحويل» على هذا الفرع (يقلّل ربح الشهر). لو تم رفضه التحويل الـ ${fmt(amount)} تعود والعمولة تبقى مصروف.`;
  }
  return `${fmt(fee)} مصروف «عمولات تحويل» من ${vessel} — يقلّل ربح الشهر.`;
}

/** 0394: the reverse of partyAmount — what moved in the vessel, from the amount booked on the party (edit screens) */
export function vesselAmountOf(party: number, fee: number, direction: "in" | "out" | "both" | "none", bearer: FeeBearer | undefined): number {
  const P = Number(party) || 0;
  const F = Math.max(Number(fee) || 0, 0);
  if (!(F > 0) || (direction !== "in" && direction !== "out") || !bearer) return r2(P);
  const plus = (direction === "in") === (bearer === "us");   // party was V + F
  return r2(plus ? P - F : P + F);
}
