import { feeQuestionProblem, type FeeMode } from "@/lib/paymentFee";
import { isVirtualMethod } from "@/lib/paymentMethods";

/**
 * Owner 2026-12-05: every sale / purchase / receipt / payment / return paid by a transfer says who carries the fee
 * («علينا» / «على العميل-المورد») before it is saved. A book vessel («خصومات / عروض الشركات») has no fee and no question.
 * null = all answered; otherwise the message to show.
 */
export function feeQuestionCheck(lines: { method?: string | null; mode?: FeeMode; amount?: number }[]): string | null {
  return feeQuestionProblem(lines, (m) => isVirtualMethod(m));
}

export type FeeAnswer = { mode?: FeeMode; value: string };
export const NO_FEE_ANSWER: FeeAnswer = { value: "" };

/**
 * After a save whose own door has no fee (2025-invoice return, partner money, fixed asset, capital move — 0337): the
 * fee WE carry on the till row just written. Nothing for «على الطرف الآخر» / «لا يوجد». A failure is shown, the
 * operation itself stays saved.
 */
export async function recordTillFee(p: {
  /** null = the amount the server decided (the latest row of that vessel / direction this user wrote) */
  branchId: string | null; method: string; amount: number | null; type: "income" | "expense"; fee: FeeAnswer;
}): Promise<void> {
  if (!["fixed", "percent", "other_fixed", "other_percent"].includes(p.fee.mode ?? "")) return;   // 0395: on the other side = our income
  if (!p.method || p.method === "cash" || (p.amount !== null && !(p.amount > 0))) return;
  const { supabase } = await import("@/integrations/supabase/client");
  const { toast } = await import("sonner");
  const { error } = await (supabase.rpc as any)("record_till_fee_recent", {
    p_branch: p.branchId, p_method: p.method, p_amount: p.amount === null ? null : Math.round(p.amount * 100) / 100, p_type: p.type,
    p_fee_mode: p.fee.mode, p_fee_value: Number(p.fee.value) || 0,
  });
  if (error) toast.error(`تم الحفظ لكن العمولة لم تُسجَّل: ${error.message}`);
}

/** after the owner approves a purchase-invoice cancel whose supplier sent the money back by a transfer (0337) */
export async function feeAfterApproval(req: { branch_id?: string | null; payload?: any }): Promise<void> {
  const p = req.payload ?? {};
  if (p.money_action !== "refund" || !p.refund_method || !["fixed", "percent", "other_fixed", "other_percent"].includes(p.fee_mode ?? "")) return;
  await recordTillFee({ branchId: req.branch_id ?? null, method: p.refund_method, amount: null, type: "income",
    fee: { mode: p.fee_mode, value: String(p.fee_value ?? "") } });
}
