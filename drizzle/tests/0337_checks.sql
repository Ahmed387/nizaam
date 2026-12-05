-- 0337 record_till_fee_recent + the invoice-edit refund fee — rollback-only (one call, always raises).
-- 2026-12-05 dry-run on live: an InstaPay receipt of 2,000 in شلبى → fee 1 % = 20 (5800 Dr 20), the same row again refused,
-- a partner contribution of 3,000 by InstaPay → fee 0.5 % with amount NULL = 15, apply_document_edit patched.
CREATE TEMP TABLE _seq AS SELECT schemaname||'.'||sequencename AS s, last_value FROM pg_sequences WHERE schemaname='public' AND last_value IS NOT NULL;
DO $t$
DECLARE v uuid; f uuid; vv record; e text;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub','85c76e60-3d27-4a99-8cd7-c8f8b39d914a','role','authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', '85c76e60-3d27-4a99-8cd7-c8f8b39d914a', true);
  v := public.create_manual_voucher('f2b47364-4837-4e1b-84b0-e39f78940d59', 'receipt', '1fc0e486-8acc-4395-9a4a-5c553222d44e', 2000, 'instapay', NULL, '01018232539', 0, NULL, NULL, NULL, 'تجربة 0337', public.cairo_today(), 'from');
  f := public.record_till_fee_recent('f2b47364-4837-4e1b-84b0-e39f78940d59', 'instapay', 2000, 'income', 'percent', 1);
  SELECT * INTO vv FROM vouchers WHERE id = f;
  IF vv.amount <> 20 OR vv.source_type <> 'till_fee' THEN RAISE EXCEPTION 'fee wrong'; END IF;
  BEGIN PERFORM public.record_till_fee_recent(NULL, 'instapay', NULL, 'income', 'fixed', 5); RAISE EXCEPTION 'twice'; EXCEPTION WHEN raise_exception THEN e := SQLERRM; IF e NOT LIKE '%لم نجد%' THEN RAISE; END IF; END;
  IF public.record_till_fee_recent(NULL, 'instapay', 2000, 'income', 'none', 0) IS NOT NULL THEN RAISE EXCEPTION 'none wrote'; END IF;
  IF position('money_transfer_fee(coalesce(v_ex' IN pg_get_functiondef('public.apply_document_edit(jsonb)'::regprocedure)) = 0 THEN RAISE EXCEPTION 'edit refund not patched'; END IF;
  PERFORM setval(s, last_value) FROM _seq;
  RAISE EXCEPTION 'CHECKS OK: fee %', vv.amount;
END $t$;
