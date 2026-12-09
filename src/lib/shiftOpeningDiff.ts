import { supabase } from "@/integrations/supabase/client";

/**
 * 0316 (owner «نفذ» 2026-12-03): a difference between the drawer count and what the system expects at shift opening.
 * The shift opens anyway; the cashier says why, may record the missing document and tick it «يخص ما قبل الوردية»;
 * what is left is decided by the owner (`settle_shift_opening`).
 */
export type OpeningReason = "took" | "added" | "unknown";
export type DiffState = "none" | "open" | "fixed" | "settled" | "cancelled";
export type SettleTarget = "previous" | "current" | "company";
export type SettleKind = "advance" | "penalty";

export const REASONS: { value: OpeningReason; label: string }[] = [
  { value: "took", label: "شخص أخذ مالاً أو بضاعة دون علمي" },
  { value: "added", label: "شخص وضع مالاً دون علمي" },
  { value: "unknown", label: "لا أعرف السبب" },
];
export const reasonLabel = (r?: string | null) => REASONS.find((x) => x.value === r)?.label ?? "—";

export type DiffRow = { treasury_id: string; type: "income" | "expense"; category: string; amount: number; description: string | null;
  created_at: string; voucher_number: string | null; kind?: "fix" | "settle"; cancelled?: boolean };
export type ShiftPerson = { user_id: string; name: string | null; employee_id: string | null };
export type ShiftDiff = {
  id: string; branch_id: string; branch_name?: string; status: string; opened_at?: string;
  cashier: ShiftPerson; previous: ShiftPerson | null;
  expected: number; reported: number; fixes: number; remaining: number;
  state: DiffState; reason: OpeningReason | null; reason_note: string | null; settlement: any;
  linked: DiffRow[]; candidates: DiffRow[];
};

/** counted − expected: + = more in the drawer (زيادة), − = less (عجز) */
export const openingDiff = (counted: number, expected: number) => Math.round(((Number(counted) || 0) - (Number(expected) || 0)) * 100) / 100;
export const hasDiff = (d: number) => Math.abs(d) >= 0.01;
export const diffWord = (d: number) => (d < 0 ? "عجز" : "زيادة");
/** a row's cash effect on the expected opening once ticked: + income, − expense */
export const rowEffect = (r: Pick<DiffRow, "type" | "amount">) => (r.type === "income" ? 1 : -1) * Number(r.amount);
/** what is left after ticking these rows (same rule as the server) */
export const remainingAfter = (reported: number, expected: number, ticked: Pick<DiffRow, "type" | "amount">[]) =>
  openingDiff(reported, expected + ticked.reduce((s, r) => s + rowEffect(r), 0));

/** the owner's choices for what is left: an overage is always the company's income */
export function settleChoices(d: Pick<ShiftDiff, "remaining" | "previous" | "cashier">) {
  if (d.remaining > 0) return [{ target: "company" as SettleTarget, label: "تُسجَّل إيراداً للشركة (زيادة عهدة وردية)", disabled: false }];
  return [
    { target: "previous" as SettleTarget, label: d.previous ? `على الموظف الذي سلّم الوردية: ${d.previous.name ?? "—"}` : "على الموظف الذي سلّم الوردية (لا يوجد — أول وردية)",
      disabled: !d.previous?.employee_id },
    { target: "current" as SettleTarget, label: `على الموظف الذي استلم الوردية: ${d.cashier.name ?? "—"}`, disabled: !d.cashier.employee_id },
    { target: "company" as SettleTarget, label: "على الشركة (مصروف عجز عهدة وردية)", disabled: false },
  ];
}

export const settleText = (s: any): string => {
  if (!s) return "";
  const amt = Number(s.amount ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (s.side === "overage" || (s.target === "company" && s.side !== "shortage" && !s.kind)) return `الزيادة ${amt} سُجِّلت إيراداً للشركة`;
  if (s.target === "company") return `العجز ${amt} سُجِّل مصروفاً على الشركة`;
  if (s.kind === "advance") return `العجز ${amt} سلفة على ${s.employee_name} تُخصم ${Number(s.monthly ?? s.amount).toLocaleString("en-US")} شهرياً`;
  return `العجز ${amt} جزاء على ${s.employee_name} من مرتب ${s.month}`;
};

export async function fetchShiftDiff(shiftId: string): Promise<ShiftDiff> {
  const { data, error } = await (supabase.rpc as any)("shift_opening_diff", { p_shift: shiftId });
  if (error) throw error;
  return data as ShiftDiff;
}
export async function linkShiftFix(shiftId: string, treasuryId: string, link: boolean): Promise<ShiftDiff> {
  const { data, error } = await (supabase.rpc as any)("link_shift_opening_fix", { p_shift: shiftId, p_treasury: treasuryId, p_link: link });
  if (error) throw error;
  return data as ShiftDiff;
}
export async function settleShiftDiff(shiftId: string, target: SettleTarget, kind: SettleKind | null, monthly: number | null, note: string | null): Promise<ShiftDiff> {
  const { data, error } = await (supabase.rpc as any)("settle_shift_opening", { p_shift: shiftId, p_target: target, p_kind: kind, p_monthly: monthly, p_note: note });
  if (error) throw error;
  return data as ShiftDiff;
}
