-- 0319 checks (rollback-only; needs 0318 committed): run after the migration in ONE transaction; always ends with RAISE.
DO $t$
DECLARE
  OWNER uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a'; SHALABY uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59';
  TAHA uuid := '22bd79c0-ba02-4775-9e93-7b95ae2ae453'; MOH uuid := '66e80eef-2bcb-4308-acb8-f53227cd56ac';
  PW uuid := '9a09cf0e-23aa-4862-b43a-5d63ae7f876d';
  seq jsonb; out text := ''; fails int := 0; v uuid; v2 uuid; misc uuid; n int; adv record; d1400 numeric; d3200 numeric;
BEGIN
  SELECT jsonb_object_agg(sequencename, last_value) INTO seq FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  SELECT id INTO misc FROM voucher_categories WHERE tenant_id = (SELECT tenant_id FROM branches WHERE id = SHALABY) AND type = 'payment'
     AND is_active AND public.voucher_category_party_rule(id) IS NULL AND NOT is_system LIMIT 1;

  -- 1) a «سحب شركاء» voucher on م/محمد ناصر = his advance, booked 1400
  BEGIN
    v := create_manual_voucher(SHALABY, 'payment', PW, 100, 'cash', NULL, NULL, 0, 'partner', MOH, 'م/محمد ناصر', 'تجربة 0319', public.cairo_today());
    SELECT * INTO adv FROM partner_advances WHERE treasury_id = (SELECT treasury_id FROM vouchers WHERE id = v);
    IF adv.partner_id = MOH AND adv.amount = 100 AND adv.remaining_amount = 100 AND adv.status = 'active'
    THEN out := out || E'\nPASS 1 السند عمل سلفة 100 على الشريك';
    ELSE fails := fails + 1; out := out || format(E'\nFAIL 1 %s', row_to_json(adv)); END IF;
    SELECT coalesce(sum(l.debit) FILTER (WHERE a.code = '1400'), 0), coalesce(sum(l.debit) FILTER (WHERE a.code = '3200'), 0) INTO d1400, d3200
      FROM journal_entries e JOIN journal_entry_lines l ON l.entry_id = e.id JOIN chart_of_accounts a ON a.id = l.account_id
     WHERE e.source_type IN ('voucher', 'partner_advance') AND e.source_id IN (v, adv.id);
    IF d1400 = 100 AND d3200 = 0 THEN out := out || E'\nPASS 2 القيد: مدين سلف الشركاء 1400 مرة واحدة، مش 3200';
    ELSE fails := fails + 1; out := out || format(E'\nFAIL 2 1400=%s 3200=%s', d1400, d3200); END IF;
    SELECT count(*) INTO n FROM treasury WHERE category = 'partner_advance' AND reference_id = adv.id;
    IF n = 0 THEN out := out || E'\nPASS 3 مفيش حركة خزنة مكررة للسلفة'; ELSE fails := fails + 1; out := out || format(E'\nFAIL 3 extra treasury %s', n); END IF;
  EXCEPTION WHEN OTHERS THEN fails := fails + 1; out := out || E'\nFAIL 1: ' || SQLERRM; END;

  -- 4) cancelling the voucher cancels the advance
  BEGIN
    PERFORM cancel_voucher(v, 'تجربة 0319');
    SELECT status, remaining_amount INTO adv FROM partner_advances WHERE treasury_id = (SELECT treasury_id FROM vouchers WHERE id = v);
    IF adv.status = 'cancelled' AND adv.remaining_amount = 0 THEN out := out || E'\nPASS 4 إلغاء السند لغى السلفة';
    ELSE fails := fails + 1; out := out || format(E'\nFAIL 4 %s %s', adv.status, adv.remaining_amount); END IF;
  EXCEPTION WHEN OTHERS THEN fails := fails + 1; out := out || E'\nFAIL 4: ' || SQLERRM; END;

  -- 5) part of it already taken back from a profit share → the voucher can't be cancelled
  BEGIN
    v2 := create_manual_voucher(SHALABY, 'payment', PW, 80, 'cash', NULL, NULL, 0, 'partner', MOH, 'م/محمد ناصر', 'تجربة 0319 ب', public.cairo_today());
    UPDATE partner_advances SET remaining_amount = 30, status = 'partially_paid' WHERE treasury_id = (SELECT treasury_id FROM vouchers WHERE id = v2);
    BEGIN
      PERFORM cancel_voucher(v2, 'تجربة 0319');
      fails := fails + 1; out := out || E'\nFAIL 5 cancelled a repaid advance';
    EXCEPTION WHEN OTHERS THEN out := out || E'\nPASS 5 سلفة اتخصم منها: الإلغاء اترفض — ' || left(SQLERRM, 60); END;
  EXCEPTION WHEN OTHERS THEN fails := fails + 1; out := out || E'\nFAIL 5: ' || SQLERRM; END;

  -- 6) the category needs a partner; «شريك» refused on another category
  BEGIN
    PERFORM create_manual_voucher(SHALABY, 'payment', PW, 10, 'cash', NULL, NULL, 0, 'employee', (SELECT id FROM employees WHERE is_active LIMIT 1), 'x', 'تجربة', public.cairo_today());
    fails := fails + 1; out := out || E'\nFAIL 6 employee on سحب شركاء passed';
  EXCEPTION WHEN OTHERS THEN out := out || E'\nPASS 6 سحب شركاء على موظف اترفض'; END;
  BEGIN
    PERFORM create_manual_voucher(SHALABY, 'payment', misc, 10, 'cash', NULL, NULL, 0, 'partner', MOH, 'م/محمد ناصر', 'تجربة', public.cairo_today());
    fails := fails + 1; out := out || E'\nFAIL 7 partner on another category passed';
  EXCEPTION WHEN OTHERS THEN out := out || E'\nPASS 7 «شريك» على تصنيف تاني اترفض'; END;

  -- 8) «حد السلفة» still applies
  BEGIN
    UPDATE equity_partners SET max_advance = 50 WHERE id = MOH;
    PERFORM create_manual_voucher(SHALABY, 'payment', PW, 100, 'cash', NULL, NULL, 0, 'partner', MOH, 'م/محمد ناصر', 'تجربة', public.cairo_today());
    fails := fails + 1; out := out || E'\nFAIL 8 over max_advance passed';
  EXCEPTION WHEN OTHERS THEN out := out || E'\nPASS 8 حد السلفة شغال — ' || left(SQLERRM, 50); END;

  -- 9) an employee sees the partner names
  PERFORM set_config('request.jwt.claims', json_build_object('sub', TAHA, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.voucher_partner_options();
  IF n = 4 THEN out := out || E'\nPASS 9 الموظف شايف أسماء الشركاء الأربعة'; ELSE fails := fails + 1; out := out || format(E'\nFAIL 9 %s', n); END IF;

  PERFORM setval(k, (seq->>k)::bigint) FROM jsonb_object_keys(seq) k WHERE (SELECT last_value FROM pg_sequences WHERE schemaname = 'public' AND sequencename = k) IS DISTINCT FROM (seq->>k)::bigint;
  RAISE EXCEPTION 'DRY 0319 (rolled back) — % fail(s):%', fails, out;
END $t$;
