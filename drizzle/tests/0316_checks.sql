-- 0316 checks (rollback-only): run after the migration in ONE transaction; always ends with RAISE.
-- شلبى: the first shift ever (ا/محمد طه, open) → close it at its expected cash, open a new one 300 short.
DO $t$
DECLARE
  TAHA uuid := '22bd79c0-ba02-4775-9e93-7b95ae2ae453'; OWNER uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a';
  B uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59'; T uuid := '5316fbfe-b862-4c91-b48b-1d81c8aa5a71';
  seq jsonb; out text := ''; fails int := 0; old uuid; sh public.cashier_shifts; d jsonb; e numeric; cash numeric; tr uuid; n int;
  adv record; g record;
  cashsum text := $q$SELECT COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0) FROM public.treasury WHERE branch_id = $1 AND COALESCE(payment_method, 'cash') = 'cash'$q$;
BEGIN
  SELECT jsonb_object_agg(sequencename, last_value) INTO seq FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL;
  EXECUTE cashsum INTO cash USING B;

  -- 1) no closed shift in شلبى yet → expected = the till's cash
  e := public.expected_opening_cash__unguarded(B);
  IF NOT EXISTS (SELECT 1 FROM cashier_shifts WHERE branch_id = B AND status <> 'open') AND e = round(cash, 2)
  THEN out := out || format(E'\nPASS 1 أول وردية: المتوقع = رصيد الخزينة %s (كان 0)', e);
  ELSE fails := fails + 1; out := out || format(E'\nFAIL 1 expected %s cash %s', e, cash); END IF;

  -- close Taha's open shift at its expected cash
  PERFORM set_config('request.jwt.claims', json_build_object('sub', TAHA, 'role', 'authenticated')::text, true);
  SELECT id INTO old FROM cashier_shifts WHERE branch_id = B AND cashier_id = TAHA AND status = 'open';
  SELECT * INTO sh FROM cashier_shifts WHERE id = old;
  PERFORM public.close_cashier_shift(old, sh.opening_cash + public.shift_cash_movement(old), 'تجربة 0316', false, false);

  -- 2) open again 300 short, reason «don't know»: opens, state open, owner notified
  e := public.expected_opening_cash__unguarded(B);
  sh := public.open_cashier_shift_secure(B, e - 300, 'تجربة 0316', false, 'unknown', 'عديت مرتين');
  SELECT count(*) INTO n FROM notifications WHERE related_entity_id = sh.id AND user_id = OWNER AND type = 'shift_opening_diff';
  IF sh.opening_status = 'accepted' AND sh.opening_diff_state = 'open' AND sh.opening_reason = 'unknown' AND n = 1
  THEN out := out || format(E'\nPASS 2 الوردية اتفتحت رغم عجز 300 — المتوقع %s — وصلك إشعار', e);
  ELSE fails := fails + 1; out := out || format(E'\nFAIL 2 %s %s %s notif %s', sh.opening_status, sh.opening_diff_state, sh.opening_reason, n); END IF;

  -- 3) he can sell
  IF (SELECT allowed FROM public.shift_sale_gate(B)) THEN out := out || E'\nPASS 3 البيع شغال';
  ELSE fails := fails + 1; out := out || E'\nFAIL 3 sale gate closed'; END IF;

  -- 4) a forgotten expense of 200, ticked «before the shift» → 100 left, still open
  INSERT INTO treasury (tenant_id, branch_id, type, category, amount, description, created_by, payment_method)
  VALUES (T, B, 'expense', '11- نقل و مواصلات', 200, 'تجربة 0316 — مصروف اتنسى', TAHA, 'cash') RETURNING id INTO tr;
  d := public.link_shift_opening_fix(sh.id, tr, true);
  IF (d->>'remaining')::numeric = -100 AND d->>'state' = 'open' AND jsonb_array_length(d->'linked') = 1
  THEN out := out || E'\nPASS 4 سند الصرف المنسي 200 اتربط — الباقي عجز 100';
  ELSE fails := fails + 1; out := out || format(E'\nFAIL 4 %s', d); END IF;

  -- 5) the fix row is not a drawer movement of this shift
  IF public.shift_cash_movement(sh.id) = 0 THEN out := out || E'\nPASS 5 حركة التصحيح مش محسوبة على درج الوردية';
  ELSE fails := fails + 1; out := out || format(E'\nFAIL 5 movement %s', public.shift_cash_movement(sh.id)); END IF;

  -- 6) untick → 300 again, tick again → 100
  d := public.link_shift_opening_fix(sh.id, tr, false);
  IF (d->>'remaining')::numeric = -300 THEN d := public.link_shift_opening_fix(sh.id, tr, true); out := out || E'\nPASS 6 فك الربط رجّع الفرق 300 والربط تاني رجّعه 100';
  ELSE fails := fails + 1; out := out || format(E'\nFAIL 6 %s', d->>'remaining'); END IF;

  -- 7) the cashier can't decide
  BEGIN
    PERFORM public.settle_shift_opening(sh.id, 'company');
    fails := fails + 1; out := out || E'\nFAIL 7 the cashier settled';
  EXCEPTION WHEN OTHERS THEN out := out || E'\nPASS 7 الموظف ميقدرش يقرر: ' || SQLERRM; END;

  -- 8) owner: on the employee who handed over (Taha), an advance of 100 deducted 50 a month
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  d := public.settle_shift_opening(sh.id, 'previous', 'advance', 50, 'تجربة');
  SELECT a.* INTO adv FROM advances a WHERE a.id = (d->'settlement'->>'advance_id')::uuid;
  IF d->>'state' = 'settled' AND adv.amount = 100 AND adv.monthly_deduct = 50 AND adv.remaining = 100
     AND EXISTS (SELECT 1 FROM treasury WHERE id = (d->'settlement'->>'treasury_id')::uuid AND category = 'advance' AND amount = 100)
  THEN out := out || format(E'\nPASS 8 العجز 100 اتسجل سلفة على %s تتخصم 50 في الشهر', d->'settlement'->>'employee_name');
  ELSE fails := fails + 1; out := out || format(E'\nFAIL 8 %s', d); END IF;

  -- 9) the system's cash = the drawer now, and the shift's drawer movement is still 0
  EXECUTE cashsum INTO cash USING B;
  IF round(cash, 2) = sh.reported_opening_cash AND public.shift_cash_movement(sh.id) = 0
  THEN out := out || format(E'\nPASS 9 رصيد الخزينة في السيستم = الدرج (%s)', round(cash, 2));
  ELSE fails := fails + 1; out := out || format(E'\nFAIL 9 cash %s drawer %s', cash, sh.reported_opening_cash); END IF;

  -- 10) close it on the counted cash → no closing difference
  PERFORM set_config('request.jwt.claims', json_build_object('sub', TAHA, 'role', 'authenticated')::text, true);
  sh := public.close_cashier_shift(sh.id, sh.reported_opening_cash, 'تجربة 0316', false, false);
  IF abs(sh.variance) < 0.01 THEN out := out || E'\nPASS 10 قفل الوردية من غير فرق';
  ELSE fails := fails + 1; out := out || format(E'\nFAIL 10 variance %s', sh.variance); END IF;

  -- 11) overage 50 → company income, the employee option refused
  e := public.expected_opening_cash__unguarded(B);
  sh := public.open_cashier_shift_secure(B, e + 50, NULL, false, 'added', NULL);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.settle_shift_opening(sh.id, 'current', 'advance');
    fails := fails + 1; out := out || E'\nFAIL 11 overage on an employee';
  EXCEPTION WHEN OTHERS THEN
    d := public.settle_shift_opening(sh.id, 'company');
    IF EXISTS (SELECT 1 FROM treasury WHERE id = (d->'settlement'->>'treasury_id')::uuid AND type = 'income' AND category = 'زيادة عهدة وردية' AND amount = 50)
    THEN out := out || E'\nPASS 11 الزيادة 50 اتسجلت إيراد للشركة (ومينفعش على موظف)';
    ELSE fails := fails + 1; out := out || format(E'\nFAIL 11 %s', d); END IF;
  END;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', TAHA, 'role', 'authenticated')::text, true);
  sh := public.close_cashier_shift(sh.id, sh.reported_opening_cash, NULL, false, false);

  -- 12) shortage 30 → penalty on the one who received (Taha) on this month's salary
  e := public.expected_opening_cash__unguarded(B);
  sh := public.open_cashier_shift_secure(B, e - 30, NULL, false, 'took', 'حد أخد 30');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  BEGIN
    d := public.settle_shift_opening(sh.id, 'current', 'penalty', NULL, NULL);
    IF EXISTS (SELECT 1 FROM employee_adjustments WHERE id = (d->'settlement'->>'adjustment_id')::uuid AND kind = 'penalty' AND amount = 30)
       AND EXISTS (SELECT 1 FROM treasury WHERE id = (d->'settlement'->>'treasury_id')::uuid AND category = 'عجز عهدة وردية' AND amount = 30)
    THEN out := out || format(E'\nPASS 12 العجز 30 جزاء على %s من مرتب %s', d->'settlement'->>'employee_name', d->'settlement'->>'month');
    ELSE fails := fails + 1; out := out || format(E'\nFAIL 12 %s', d); END IF;
  EXCEPTION WHEN OTHERS THEN fails := fails + 1; out := out || E'\nFAIL 12: ' || SQLERRM; END;

  -- 13) a shortage on the company → expense
  PERFORM set_config('request.jwt.claims', json_build_object('sub', TAHA, 'role', 'authenticated')::text, true);
  sh := public.close_cashier_shift(sh.id, sh.reported_opening_cash, NULL, false, false);
  e := public.expected_opening_cash__unguarded(B);
  sh := public.open_cashier_shift_secure(B, e - 10, NULL, false, NULL, NULL);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  d := public.settle_shift_opening(sh.id, 'company');
  IF sh.opening_reason = 'unknown' AND EXISTS (SELECT 1 FROM treasury WHERE id = (d->'settlement'->>'treasury_id')::uuid AND type = 'expense' AND category = 'عجز عهدة وردية' AND amount = 10)
  THEN out := out || E'\nPASS 13 عجز 10 على الشركة = مصروف «عجز عهدة وردية» (ومن غير سبب = «لا أعرف»)';
  ELSE fails := fails + 1; out := out || format(E'\nFAIL 13 %s %s', sh.opening_reason, d); END IF;

  -- 14) the till = the books after all of it
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  SET CONSTRAINTS ALL IMMEDIATE;
  SELECT * INTO g FROM (SELECT (br->>'difference')::numeric diff FROM jsonb_array_elements((public.ledger_gl_reconciliation())->'branches') br WHERE (br->>'branch_id')::uuid = B) x;
  IF g.diff IS NULL OR abs(g.diff) < 0.01 THEN out := out || format(E'\nPASS 14 خزينة شلبى = الدفاتر (فرق %s)', COALESCE(g.diff, 0));
  ELSE fails := fails + 1; out := out || format(E'\nFAIL 14 till vs books %s', g.diff); END IF;

  PERFORM setval(k, (seq->>k)::bigint) FROM jsonb_object_keys(seq) k WHERE (SELECT last_value FROM pg_sequences WHERE schemaname = 'public' AND sequencename = k) IS DISTINCT FROM (seq->>k)::bigint;
  RAISE EXCEPTION 'DRY 0316 (rolled back) — % fail(s):%', fails, out;
END $t$;
