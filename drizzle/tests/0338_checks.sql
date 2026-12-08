-- 0338 checks (run on live inside one DO block that ends in RAISE — nothing is saved).
-- 1) the index no longer covers voucher repayments
SELECT indexdef LIKE '%voucher_id IS NULL%' AS ok_index
FROM pg_indexes WHERE indexname = 'uq_advance_payments_month_legacy';

-- 2) two receipts from the same employee in the same month both reduce the advance; cancelling one gives it back.
-- Live dry-run 2026-12-08 (محمد احمد, advance 1,400, 300 already repaid by RV-7911 on the 7th):
--   before the fix: 2nd receipt → unique_violation (reproduced)
--   after:  remaining 1,100 → 600 (receipt 500) → 400 (receipt 200); cancel the 500 → 900
