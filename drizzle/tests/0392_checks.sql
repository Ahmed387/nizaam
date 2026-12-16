-- 0392 checks (rollback-only): run AFTER the migration in the same transaction; always raises at the end.
-- A sale paid by vodafone on number 01018232539 and a payment voucher by vodafone 01018232539 with a 10 fee
-- must land on that number (vessel_account_id), fee included; old rows got their number.
DO $chk$
DECLARE
  v_uid uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a';           -- company owner (A & N)
  v_branch uuid := '1329f6cc-a4a5-418c-9e91-cccd651b3142';
  v_acc uuid := '94a0d0cf-a1ad-4305-b1f4-37e14c619dc0';            -- vodafone 01018232539
  v_seq bigint; v_inv uuid; v_vch uuid; r record; n int; bad text := '';
  v_bal0 numeric; v_bal1 numeric; v_ves0 numeric; v_ves1 numeric;
BEGIN
  SELECT last_value INTO v_seq FROM public.invoice_seq;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'postgres', true);

  -- old rows
  SELECT count(*) INTO n FROM treasury t JOIN invoices i ON i.id = t.reference_id
   WHERE i.invoice_number IN ('IN48396','IN48408','IN48460','IN48508') AND t.category = 'sales' AND t.vessel_account_id IS NOT NULL;
  IF n <> 4 THEN bad := bad || format(' old sales with number=%s (want 4);', n); END IF;
  SELECT count(*) INTO n FROM treasury WHERE is_fee AND description LIKE 'عمولة سند %' AND vessel_account_id IS NULL
     AND payment_method IN (SELECT payment_method FROM vessel_accounts WHERE is_active);
  IF n <> 0 THEN bad := bad || format(' voucher fees still without number=%s;', n); END IF;
  SELECT count(*) INTO n FROM treasury WHERE is_fee AND category = 'إلغاء سند' AND vessel_account_id IS NULL
     AND payment_method IN (SELECT payment_method FROM vessel_accounts WHERE is_active);
  IF n <> 0 THEN bad := bad || format(' fee reversals still without number=%s;', n); END IF;

  SELECT coalesce(sum(CASE WHEN type='income' THEN amount ELSE -amount END),0) INTO v_bal0 FROM treasury WHERE vessel_account_id = v_acc;
  SELECT coalesce(sum(CASE WHEN type='income' THEN amount ELSE -amount END),0) INTO v_ves0 FROM treasury WHERE branch_id = v_branch AND payment_method = 'vodafone';

  -- a sale paid 899 by vodafone to 01018232539
  v_inv := public.process_sale(v_branch, NULL, 899, 0, 0, NULL, 899, 'vodafone',
    jsonb_build_array(jsonb_build_object('product_id','99bd7d80-c50c-4ea5-abe4-60e68986bf27','product_name','test','quantity',1,'selling_price',899)),
    jsonb_build_array(jsonb_build_object('payment_method','vodafone','amount',899,'transfer_to_account','01018232539','transfer_from_account','test','reference_number','R1')),
    0, 0, NULL);
  SELECT * INTO r FROM treasury WHERE reference_id = v_inv AND category = 'sales';
  IF r.vessel_account_id IS DISTINCT FROM v_acc THEN bad := bad || ' sale row not on the number;'; END IF;
  IF r.reference_number IS DISTINCT FROM 'R1' THEN bad := bad || ' sale row lost رقم العملية;'; END IF;

  -- a payment voucher 500 by vodafone from 01018232539 with a fee of 10
  v_vch := public.create_manual_voucher(v_branch, 'payment', 'a8a080ef-7a1a-44df-b319-1ca5bef3e8e2', 500, 'vodafone', NULL, 'x', 10,
             NULL, NULL, NULL, 'test 0392', public.cairo_today(), '01018232539');
  SELECT ft.* INTO r FROM vouchers fv JOIN treasury ft ON ft.id = fv.treasury_id WHERE fv.source_id = v_vch AND fv.source_type = 'voucher_fee';
  IF r.vessel_account_id IS DISTINCT FROM v_acc THEN bad := bad || ' voucher fee not on the number;'; END IF;

  SELECT coalesce(sum(CASE WHEN type='income' THEN amount ELSE -amount END),0) INTO v_bal1 FROM treasury WHERE vessel_account_id = v_acc;
  SELECT coalesce(sum(CASE WHEN type='income' THEN amount ELSE -amount END),0) INTO v_ves1 FROM treasury WHERE branch_id = v_branch AND payment_method = 'vodafone';
  IF v_bal1 - v_bal0 <> 899 - 500 - 10 THEN bad := bad || format(' number moved %s (want 389);', v_bal1 - v_bal0); END IF;
  IF v_ves1 - v_ves0 <> 899 - 500 - 10 THEN bad := bad || format(' vessel moved %s (want 389);', v_ves1 - v_ves0); END IF;

  -- cancel the voucher: the fee reversal goes back to the number too
  PERFORM public.cancel_voucher(v_vch, 'test 0392');
  SELECT coalesce(sum(CASE WHEN type='income' THEN amount ELSE -amount END),0) INTO v_bal1 FROM treasury WHERE vessel_account_id = v_acc;
  IF v_bal1 - v_bal0 <> 899 THEN bad := bad || format(' after cancel number moved %s (want 899);', v_bal1 - v_bal0); END IF;

  PERFORM setval('public.invoice_seq', v_seq, true);
  RAISE EXCEPTION 'DRY 0392: %', CASE WHEN bad = '' THEN 'ALL OK' ELSE bad END;
END $chk$;
