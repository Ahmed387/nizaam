import { supabase } from "@/integrations/supabase/client";
import type { CashierShift } from "@/lib/shifts";

/**
 * 0342 / 0343 (owner «طبق واتاكد من كل التجارب ناجحة وونفذ وارفع» 2026-12-09):
 * - one open shift per drawer: a newcomer TAKES OVER the colleague's shift with one count (`takeover_cashier_shift`);
 * - every closing difference waits for the owner («مستني قرار المالك») — on the cashier (advance / penalty) or the company;
 *   an overage is always the company's income. It reaches the employee's file ONLY when the owner puts it on him.
 */
export type ClosingState = "none" | "open" | "settled" | "cancelled";
export type ClosingTarget = "cashier" | "company";
export type ClosingKind = "advance" | "penalty";

export type ClosingDiff = {
  id: string; branch_id: string; branch_name: string | null; status: string; opened_at: string; closed_at: string | null;
  cashier: { user_id: string; name: string | null; employee_id: string | null };
  taken_over_by: string | null;
  expected: number; counted: number; variance: number; state: ClosingState; settlement: any; notes: string | null;
};

export type OpenShiftInfo = {
  // 0345: expected / opening_cash are null for a cashier when «إخفاء المتوقع» is on
  id: string; cashier_id: string; mine: boolean; cashier_name: string | null; opened_at: string; opening_cash: number | null; expected: number | null;
};

export type ShiftShortage = {
  shift_id: string; branch_id: string; branch_name: string; shift_day: string; moment: "opening" | "closing";
  amount: number; kind: ClosingKind | null; month: string | null; monthly: number | null; note: string | null; decided_at: string | null;
};

/** the owner's choices for a closing difference: an overage → company only; a shortage → the cashier (if he is an employee) or the company */
export function closingSettleChoices(d: Pick<ClosingDiff, "variance" | "cashier">) {
  if (d.variance > 0) return [{ target: "company" as ClosingTarget, label: "تُسجَّل إيراداً للشركة (زيادة عهدة وردية)", disabled: false }];
  return [
    { target: "cashier" as ClosingTarget, label: d.cashier.employee_id ? `على أمين الصندوق: ${d.cashier.name ?? "—"}` : `على أمين الصندوق: ${d.cashier.name ?? "—"} (غير مسجل في الموظفين)`,
      disabled: !d.cashier.employee_id },
    { target: "company" as ClosingTarget, label: "على الشركة (مصروف عجز عهدة وردية)", disabled: false },
  ];
}

const money = (n: unknown) => Number(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** one line for a decided closing difference */
export function closingSettleText(s: any): string {
  if (!s) return "";
  const amt = money(s.amount);
  if (s.side === "overage") return `الزيادة ${amt} سُجِّلت إيراداً للشركة`;
  if (s.target === "company") return `العجز ${amt} سُجِّل مصروفاً على الشركة`;
  if (s.kind === "advance") return `العجز ${amt} سلفة على ${s.employee_name} تُخصم ${money(s.monthly ?? s.amount)} شهرياً`;
  return `العجز ${amt} جزاء على ${s.employee_name} من مرتب ${s.month}`;
}

/** what is missing before the one «أقر باستلام العهدة وافتح الوردية» button can be pressed */
export function openFormProblem(p: { counted: string | number; diff: number; reason: string | null }): string | null {
  if (p.counted === "" || p.counted === null || p.counted === undefined) return "اكتب المبلغ الذي عددته في الدرج";
  const n = Number(p.counted);
  if (!Number.isFinite(n) || n < 0) return "المبلغ لا يكون أقل من صفر";
  if (Math.abs(p.diff) >= 0.01 && !p.reason) return "اختر سبب الفرق";
  return null;
}

/** the server refused because a colleague's shift is still open in this drawer */
export function isShiftTakenError(e: any) {
  return String(e?.hint ?? "").includes("SHIFT_TAKEN") || String(e?.message ?? "").includes("ما زالت مفتوحة في هذا الفرع");
}

/** inbox row kind: a shift can have an opening difference, a closing one, or both */
export function shiftDiffKinds(row: { opening_diff_state?: string | null; closing_diff_state?: string | null }) {
  const out: ("opening" | "closing")[] = [];
  if (row.opening_diff_state === "open") out.push("opening");
  if (row.closing_diff_state === "open") out.push("closing");
  return out;
}
/** PostgREST filter for «فروق العهدة»: opening OR closing waiting for the owner */
export const SHIFT_DIFFS_OR = "opening_diff_state.eq.open,closing_diff_state.eq.open";

export async function fetchClosingDiff(shiftId: string): Promise<ClosingDiff> {
  const { data, error } = await (supabase.rpc as any)("shift_closing_diff", { p_shift: shiftId });
  if (error) throw error;
  return data as ClosingDiff;
}
export async function settleClosingDiff(shiftId: string, target: ClosingTarget, kind: ClosingKind | null, monthly: number | null, note: string | null): Promise<ClosingDiff> {
  const { data, error } = await (supabase.rpc as any)("settle_shift_closing", { p_shift: shiftId, p_target: target, p_kind: kind, p_monthly: monthly, p_note: note });
  if (error) throw error;
  return data as ClosingDiff;
}
export async function fetchBranchOpenShift(branchId: string): Promise<OpenShiftInfo | null> {
  const { data, error } = await (supabase.rpc as any)("branch_open_shift", { p_branch: branchId });
  if (error) throw error;
  const d = data as any;
  if (!d?.id) return null;
  const num = (v: unknown) => (v == null ? null : Number(v));
  return { ...d, expected: num(d.expected), opening_cash: num(d.opening_cash) };
}
export async function fetchShiftExpectedCash(shiftId: string): Promise<number> {
  const { data, error } = await (supabase.rpc as any)("shift_expected_cash", { p_shift: shiftId });
  if (error) throw error;
  return Number(data ?? 0);
}
export async function takeoverShift(branchId: string, counted: number, notes?: string | null): Promise<CashierShift> {
  const { data, error } = await (supabase.rpc as any)("takeover_cashier_shift", { p_branch_id: branchId, p_counted: counted, p_notes: notes ?? null });
  if (error) throw error;
  return (Array.isArray(data) ? data[0] : data) as CashierShift;
}
export async function fetchEmployeeShiftShortages(employeeId: string): Promise<ShiftShortage[]> {
  const { data, error } = await (supabase.rpc as any)("employee_shift_shortages", { p_employee: employeeId });
  if (error) throw error;
  return ((data ?? []) as any[]).map((r) => ({ ...r, amount: Number(r.amount ?? 0), monthly: r.monthly == null ? null : Number(r.monthly) }));
}
