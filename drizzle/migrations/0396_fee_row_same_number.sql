-- 0396 (owner 2026-12-17, RV-8056 → RV-8100 + RV-8101): a fee written alone takes the number of the money row of
-- the same operation. 0392 matched that row by created_at = now(), but an edit booked on the original day
-- (0395, T5) back-dates the money row, so the «لصالحنا» 100 landed on the vessel without the number
-- (number showed 9,900 instead of 10,000). Match also by the same transaction (xmin), then fix the rows already written.

DO $m$
DECLARE d text; o text := $o$     WHERE t.branch_id = NEW.branch_id AND t.created_at = now()$o$;
        n text := $n$     WHERE t.branch_id = NEW.branch_id
       AND (t.created_at = now() OR t.xmin::text::bigint = pg_current_xact_id()::text::bigint % 4294967296)$n$;
BEGIN
  d := pg_get_functiondef('public.trg_treasury_vessel_account'::regproc);
  IF (length(d) - length(replace(d, o, ''))) / length(o) <> 1 THEN RAISE EXCEPTION '0396: anchor not found once'; END IF;
  EXECUTE replace(d, o, n);
END $m$;

-- existing fee rows with no number: take the number of the non-fee row written in the same transaction
WITH fix AS (
  SELECT f.id, (SELECT t.vessel_account_id FROM treasury t
                 WHERE t.xmin = f.xmin AND t.tenant_id = f.tenant_id AND t.branch_id = f.branch_id
                   AND t.payment_method = f.payment_method AND NOT coalesce(t.is_fee, false)
                   AND t.vessel_account_id IS NOT NULL AND t.created_by IS NOT DISTINCT FROM f.created_by
                 ORDER BY t.moved_at DESC NULLS LAST LIMIT 1) AS v
    FROM treasury f
   WHERE coalesce(f.is_fee, false) AND f.vessel_account_id IS NULL
     AND f.payment_method IS NOT NULL AND f.payment_method <> 'cash'
     AND coalesce(f.transfer_to_account, f.transfer_from_account) IS NULL
)
UPDATE treasury f SET vessel_account_id = fix.v,
       transfer_to_account   = CASE WHEN f.type = 'income'  THEN a.account_number ELSE f.transfer_to_account END,
       transfer_from_account = CASE WHEN f.type = 'expense' THEN a.account_number ELSE f.transfer_from_account END
  FROM fix JOIN vessel_accounts a ON a.id = fix.v
 WHERE f.id = fix.id;
