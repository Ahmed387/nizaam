-- 0335 (owner «طبق ونفذ» 2026-12-05): five vouchers the owner forgot to record, placed BEFORE the vessel counts of 2/12 so every
-- vessel keeps what was really counted («دة قبل التسوية عشان متبوظش الاوعية ولا الخزن»):
--  سكة تلة, 30/11, Vodafone from د/نور's number 01066565891, «رواتب موظفين»:
--    1. محمد احمد 3,820 (linked to the employee)
--    2. محمد ياسر 1,320 — NOT linked (owner «سجله من غير ما أربطه بالموظفين»; he is a stopped employee, so the category guard
--       is skipped for this one row only)
--  2/12 cash:
--    3. عبدالمنعم pays «المخزن الرئيسي» (مخزن شلبى) 10,000 — the money was in the drawer, شلبى took it (owner); the till check is
--       skipped for this row only because today's drawer is below 10,000 (the count below puts it back to what was counted)
--    4. شلبى receives the 10,000 from «معرض عبد المنعم الغربى (حساب خاص)» at 12:00
--    5. شلبى pays it to «مورد عام» at 12:10 («في شلبي بعد ما تقبض تصرف»)
-- Then the counts the vouchers sit under are made again, same actual, same moment (cancel + count, as 0332):
--    Vodafone سكة VC00008 (actual 0): difference −196,881 → −191,741
--    cash عبدالمنعم VC00010 (actual 3,780): difference +1,730.10 → +11,730.10 («أرباح السنين اللي فاتت»)
--    cash شلبى VC00004 is untouched (in 10,000 and out 10,000 the same day).
-- Every vessel after the counts is unchanged, tills = books, 2026 profit unchanged.
DO $m$
DECLARE
  OWNER constant uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a';
  SK constant uuid := '1329f6cc-a4a5-418c-9e91-cccd651b3142';
  AB constant uuid := '7a9f9e1b-d6ae-47c0-9965-bf23d0d31213';
  SH constant uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59';
  SAL constant uuid := '8091125c-3631-4b96-b005-6cc644e73b6e';
  SUPP constant uuid := '66aae265-ab5c-4d79-b74e-682f7717dae5';
  COLL constant uuid := '9f19c1e7-b1c8-4fc9-82c6-552097c12b06';
  VC08 constant uuid := 'aba0afa7-b664-48c2-9e2d-0d9a1b35ba96';
  VC10 constant uuid := 'dbdf1fe5-cd68-4ee1-a7af-76e9741fd7c9';
  v uuid; v_new uuid; r record;
BEGIN
  IF EXISTS (SELECT 1 FROM vouchers WHERE description LIKE '%تسوية 2/12 — 0335)%' AND status = 'active') THEN
    RAISE NOTICE '0335: already recorded — nothing to do'; RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vessel_counts WHERE id = VC08 AND status = 'applied') OR NOT EXISTS (SELECT 1 FROM vessel_counts WHERE id = VC10 AND status = 'applied') THEN
    RAISE EXCEPTION '0335: VC00008 / VC00010 are no longer the applied counts — check before running';
  END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  PERFORM set_config('app.vessel_count_op', '1', true);  -- the counts are made again below

  -- the two guards are off only while these five rows are written (each was checked in the dry-run: only #2 needs the
  -- category guard off and only #3 the till check), then on again in the same transaction
  ALTER TABLE public.vouchers DISABLE TRIGGER a1_guard_voucher_category_party;
  ALTER TABLE public.treasury DISABLE TRIGGER trg_check_treasury_balance;
  -- سكة: salaries 30/11
  PERFORM create_manual_voucher_at(SK, 'payment', SAL, 3820, 'vodafone', NULL, 'محمد احمد', 0, 'employee', 'f1c2c490-86d9-47d1-92e2-eedca1a4cd52', 'محمد احمد',
    'رواتب موظفين — محمد احمد (سُجّل قبل تسوية 2/12 — 0335)', '2026-11-30', '01066565891', time '12:00');
  PERFORM create_manual_voucher_at(SK, 'payment', SAL, 1320, 'vodafone', NULL, 'محمد ياسر', 0, NULL, NULL, NULL,
    'رواتب موظفين — محمد ياسر (غير مربوط بالموظفين — سُجّل قبل تسوية 2/12 — 0335)', '2026-11-30', '01066565891', time '12:05');

  -- 2/12 cash
  PERFORM create_manual_voucher_at(AB, 'payment', SUPP, 10000, 'cash', NULL, NULL, 0, 'supplier', 'f409707e-e127-46f7-b53c-086e34c74a34', 'المخزن الرئيسي',
    'سداد موردين — صرف على مخزن شلبى (سُجّل قبل تسوية 2/12 — 0335)', '2026-12-02', NULL, time '12:00');
  PERFORM create_manual_voucher_at(SH, 'receipt', COLL, 10000, 'cash', NULL, NULL, 0, 'customer', '24ff305a-d2f1-43ed-aea5-198dc61e32a8', 'معرض عبد المنعم الغربى (حساب خاص)',
    'تحصيل عملاء — قبض من معرض عبدالمنعم (سُجّل قبل تسوية 2/12 — 0335)', '2026-12-02', NULL, time '12:00');
  PERFORM create_manual_voucher_at(SH, 'payment', SUPP, 10000, 'cash', NULL, NULL, 0, 'supplier', '0add29a0-2ba2-4d48-b917-632555d30b39', 'مورد عام',
    'سداد موردين — المورد العام من فلوس معرض عبدالمنعم (سُجّل قبل تسوية 2/12 — 0335)', '2026-12-02', NULL, time '12:10');
  SET CONSTRAINTS ALL IMMEDIATE;
  ALTER TABLE public.vouchers ENABLE TRIGGER a1_guard_voucher_category_party;
  ALTER TABLE public.treasury ENABLE TRIGGER trg_check_treasury_balance;
  SET CONSTRAINTS ALL DEFERRED;

  -- the two counts again: same actual, same moment (the system balance is read fresh, with the vouchers above)
  PERFORM set_config('app.vessel_count_op', '', true);
  FOR r IN SELECT * FROM (VALUES (VC08, SK, 'vodafone', 0::numeric, 'إعادة التسوية: مرتبات 30/11 (محمد احمد 3,820 + محمد ياسر 1,320) سُجّلت بعد العدّ — أمر المالك 5/12'),
                                 (VC10, AB, 'cash', 3780::numeric, 'إعادة التسوية: صرف 10,000 لمخزن شلبى يوم 2/12 سُجّل بعد العدّ — أمر المالك 5/12')) x(cid, br, pm, actual, why) LOOP
    PERFORM cancel_vessel_count(r.cid, r.why);
    PERFORM submit_vessel_count(r.br, r.pm, r.actual, NULL, '2026-12-02', 'prior_years', NULL, 'تسوية الدرج بسبب النقل لان كان متلخبط', time '23:59:59');
    SELECT id INTO v_new FROM vessel_counts WHERE branch_id = r.br AND payment_method = r.pm AND count_date = '2026-12-02' AND status = 'applied'
     ORDER BY created_at DESC LIMIT 1;
    UPDATE vessel_counts SET replaces_count_id = r.cid WHERE id = v_new AND replaces_count_id IS NULL;
    UPDATE vessel_counts SET replaced_by_id = v_new WHERE id = r.cid AND replaced_by_id IS NULL;
    -- old count, its reversal and the new count share 23:59:59: the new one lists last (no momentary minus in the running balance)
    UPDATE treasury t SET created_at = t.created_at + interval '1 second'
      FROM vouchers vv JOIN vessel_counts c ON c.voucher_id = vv.id WHERE c.id = v_new AND t.id = vv.treasury_id;
  END LOOP;
END $m$;
