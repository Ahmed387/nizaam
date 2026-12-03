-- 0313 checks (rollback-only: paste the migration above this block; ends with RAISE so nothing stays).
DO $t$
DECLARE
  T uuid := '5316fbfe-b862-4c91-b48b-1d81c8aa5a71'; OWNER uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a';
  B uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59'; ACC uuid := '2f5df077-c1ee-45d0-a7d7-ebe94eb86768';
  RCAT uuid := '9bf21f19-ee13-44e3-9304-f3f97aa95847'; PCAT uuid := '8c40bc9f-3011-460f-b72b-e21009852f0b';
  seq jsonb; out text := ''; fails int := 0; vr uuid; vp uuid; vp2 uuid; pv jsonb;
  bal0 numeric; bal1 numeric; till0 numeric; till1 numeric; sd0 numeric; sd1 numeric; n int; s text;
BEGIN
  SELECT jsonb_object_agg(sequencename, last_value) INTO seq FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  SET CONSTRAINTS ALL IMMEDIATE;

  -- 1) RV-7834: the reversal has the number now; the number's balance is the truth (0)
  bal0 := public._vessel_account_balance(ACC, B);
  IF (SELECT vessel_account_id FROM treasury WHERE id = '0cacb154-36a6-4516-9ccd-ff005449648c') = ACC AND bal0 = 0
  THEN out := out || E'\nPASS 1 عكس RV-7834 على رقم احمد ناصر — رصيد الرقم 0';
  ELSE fails := fails + 1; out := out || format(E'\nFAIL 1 balance %s', bal0); END IF;

  SELECT coalesce(sum(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0) INTO till0 FROM treasury WHERE branch_id = B AND payment_method = 'instapay';
  sd0 := public.vessel_account_sent(ACC, public.cairo_today(), public.cairo_today());

  -- 2) a receipt to the number, then cancelled: the number back to where it was, the reversal on the number
  BEGIN
    vr := public.create_manual_voucher(B, 'receipt', RCAT, 500, 'instapay', NULL, '01018232539', 0, NULL, NULL, NULL, 'تجربة 0313', public.cairo_today(), 'عميل تجربة');
    bal1 := public._vessel_account_balance(ACC, B);
    pv := public.voucher_cancel_preview(vr);
    PERFORM public.cancel_voucher_ex(vr, 'تجربة 0313', false);
    IF bal1 = bal0 + 500 AND public._vessel_account_balance(ACC, B) = bal0
       AND (pv->'account'->>'balance_after')::numeric = bal0
       AND (SELECT vessel_account_id FROM treasury WHERE reference_id = vr AND category = 'إلغاء سند') = ACC
    THEN out := out || format(E'\nPASS 2 قبض 500 ثم إلغاء: الرقم %s → %s → %s، والمعاينة قالت %s', bal0, bal1, bal0, pv->'account'->>'balance_after');
    ELSE fails := fails + 1; out := out || format(E'\nFAIL 2 %s / %s / %s', bal1, public._vessel_account_balance(ACC, B), pv); END IF;
  EXCEPTION WHEN OTHERS THEN fails := fails + 1; out := out || E'\nFAIL 2: ' || SQLERRM; END;

  -- 3) a send of 300 with a fee of 5, cancelled: the limit comes back and the fee goes with it
  BEGIN
    vr := public.create_manual_voucher(B, 'receipt', RCAT, 1000, 'instapay', NULL, '01018232539', 0, NULL, NULL, NULL, 'تجربة 0313 رصيد', public.cairo_today(), 'عميل تجربة');
    vp := public.create_manual_voucher(B, 'payment', PCAT, 300, 'instapay', NULL, 'مورد تجربة', 5, NULL, NULL, NULL, 'تجربة 0313 صرف', public.cairo_today(), '01018232539');
    sd1 := public.vessel_account_sent(ACC, public.cairo_today(), public.cairo_today());
    pv := public.voucher_cancel_preview(vp);
    PERFORM public.cancel_voucher_ex(vp, 'تجربة 0313', false);
    SELECT string_agg(status::text, ',') INTO s FROM vouchers WHERE source_type = 'voucher_fee' AND source_id = vp;
    IF sd1 = sd0 + 300 AND public.vessel_account_sent(ACC, public.cairo_today(), public.cairo_today()) = sd0
       AND s = 'cancelled' AND (pv->'fee'->>'amount')::numeric = 5 AND (pv->'account'->>'sent_today_after')::numeric = sd0
    THEN out := out || format(E'\nPASS 3 صرف 300 + عمولة 5 ثم إلغاء: المبعوت النهارده %s → %s → %s، العمولة اتلغت معاه', sd0, sd1, sd0);
    ELSE fails := fails + 1; out := out || format(E'\nFAIL 3 sent %s→%s→%s fee %s pv %s', sd0, sd1, public.vessel_account_sent(ACC, public.cairo_today(), public.cairo_today()), s, pv); END IF;
  EXCEPTION WHEN OTHERS THEN fails := fails + 1; out := out || E'\nFAIL 3: ' || SQLERRM; END;

  -- 4) «العمولة اتخصمت فعلًا»: the fee stays
  BEGIN
    vp2 := public.create_manual_voucher(B, 'payment', PCAT, 200, 'instapay', NULL, 'مورد تجربة', 5, NULL, NULL, NULL, 'تجربة 0313 صرف 2', public.cairo_today(), '01018232539');
    PERFORM public.cancel_voucher_ex(vp2, 'تجربة 0313', true);
    SELECT string_agg(status::text, ',') INTO s FROM vouchers WHERE source_type = 'voucher_fee' AND source_id = vp2;
    IF s = 'active' AND public.vessel_account_sent(ACC, public.cairo_today(), public.cairo_today()) = sd0
    THEN out := out || E'\nPASS 4 إلغاء مع «العمولة اتخصمت فعلًا»: العمولة فضلت، والليمت رجع';
    ELSE fails := fails + 1; out := out || format(E'\nFAIL 4 fee %s', s); END IF;
  EXCEPTION WHEN OTHERS THEN fails := fails + 1; out := out || E'\nFAIL 4: ' || SQLERRM; END;

  -- 5) the till of instapay: +1000 (receipt kept) − 5 (the kept fee); nothing else moved
  SELECT coalesce(sum(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0) INTO till1 FROM treasury WHERE branch_id = B AND payment_method = 'instapay';
  IF till1 = till0 + 1000 - 5 THEN out := out || format(E'\nPASS 5 خزنة إنستاباي %s → %s (القبض 1000 − العمولة 5 بس)', till0, till1);
  ELSE fails := fails + 1; out := out || format(E'\nFAIL 5 till %s → %s', till0, till1); END IF;

  -- 6) a cashier cannot see another company's voucher preview; exposed functions none
  SELECT count(*) INTO n FROM public.security_exposed_definer_functions();
  IF n = 0 THEN out := out || E'\nPASS 6 مفيش دالة مكشوفة'; ELSE fails := fails + 1; out := out || E'\nFAIL 6 exposed ' || n; END IF;

  PERFORM setval(k, (seq->>k)::bigint) FROM jsonb_object_keys(seq) k WHERE (SELECT last_value FROM pg_sequences WHERE schemaname = 'public' AND sequencename = k) IS DISTINCT FROM (seq->>k)::bigint;
  RAISE EXCEPTION 'DRY 0313 (rolled back) — % fail(s):%', fails, out;
END $t$;
