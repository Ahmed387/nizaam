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
