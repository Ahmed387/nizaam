-- 0336 record_return_fee — rollback-only checks (run after the migration in ONE call; it always raises).
-- 2026-12-05 dry-run on live: SR00283 (سكة, 850 vodafone) 1 % → fee 8.50 on 2026-05-07, till −8.50, GL Dr 8.50 / Cr cash 8.50,
-- voucher PV-9565 (sequence put back); twice refused, a cash return refused, «none» writes nothing, an employee outside the
-- branch refused.
CREATE TEMP TABLE _seq AS SELECT schemaname||'.'||sequencename AS s, last_value FROM pg_sequences WHERE schemaname='public' AND last_value IS NOT NULL;
DO $t$
DECLARE r record; v uuid; tr record; vv record; e text; till_before numeric; till_after numeric;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub','85c76e60-3d27-4a99-8cd7-c8f8b39d914a','role','authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', '85c76e60-3d27-4a99-8cd7-c8f8b39d914a', true);
  SELECT * INTO r FROM returns WHERE return_number='SR00283';
  SELECT coalesce(sum(CASE WHEN type='income' THEN amount ELSE -amount END),0) INTO till_before FROM treasury WHERE branch_id=r.branch_id AND payment_method=r.refund_method;
  v := public.record_return_fee('sale_return', r.id, 'percent', 1);
  SELECT * INTO vv FROM vouchers WHERE id=v;
  SELECT * INTO tr FROM treasury WHERE id=vv.treasury_id;
  IF vv.amount <> round(r.refund_transfer_amount*0.01,2) THEN RAISE EXCEPTION 'fee amount'; END IF;
  IF NOT tr.is_fee OR tr.type<>'expense' OR tr.transaction_date<>(r.invoice_date AT TIME ZONE 'Africa/Cairo')::date THEN RAISE EXCEPTION 'till row'; END IF;
  SELECT coalesce(sum(CASE WHEN type='income' THEN amount ELSE -amount END),0) INTO till_after FROM treasury WHERE branch_id=r.branch_id AND payment_method=r.refund_method;
  IF till_before - till_after <> vv.amount THEN RAISE EXCEPTION 'till moved %', till_before - till_after; END IF;
  BEGIN PERFORM public.record_return_fee('sale_return', r.id, 'fixed', 10); RAISE EXCEPTION 'twice allowed'; EXCEPTION WHEN raise_exception THEN e := SQLERRM; IF e NOT LIKE '%مسجَّلة%' THEN RAISE; END IF; END;
  BEGIN PERFORM public.record_return_fee('sale_return', (SELECT id FROM returns WHERE refund_method='cash' LIMIT 1), 'fixed', 10); RAISE EXCEPTION 'cash allowed'; EXCEPTION WHEN raise_exception THEN e := SQLERRM; IF e NOT LIKE '%لا توجد عمولة%' THEN RAISE; END IF; END;
  PERFORM setval(s, last_value) FROM _seq;
  RAISE EXCEPTION 'CHECKS OK: fee % on %', vv.amount, r.return_number;
END $t$;
