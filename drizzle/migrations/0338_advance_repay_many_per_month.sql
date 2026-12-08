-- 0338: an employee may pay back an advance by receipt voucher more than once in the same month.
-- uq_advance_payments_month_legacy (0270) — one repayment row per advance per month — was meant for the
-- old monthly salary deduction (no salary / daily wage link), but voucher repayments (voucher_advance_link, 0294)
-- also have salary_id and daily_wage_id NULL, so a 2nd receipt from the same employee in the same month failed
-- with «هذا البيان مسجّل من قبل (مكرر)» (محمد احمد, 2026-12-08: RV-7911 300 on the 7th, then a 2nd receipt on the 8th).
-- Rows that carry a voucher are now outside the index; the salary / daily-wage guards are unchanged.
DROP INDEX IF EXISTS public.uq_advance_payments_month_legacy;
CREATE UNIQUE INDEX uq_advance_payments_month_legacy
  ON public.advance_payments (advance_id, month)
  WHERE salary_id IS NULL AND daily_wage_id IS NULL AND voucher_id IS NULL AND amount > 0;
