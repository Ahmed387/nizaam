-- 0327 checks (rollback-only: run after the migration in ONE call; the final RAISE undoes everything; sequences put back first).
-- Live dry-run 2026-12-05 (rolled back, sequences put back): VC00016 instapay 3/12 (system 0, actual 1,840.45): employee refused | preview = the count's own system | no reason refused | VC00017 applied same day, same system, diff 2,840.45, old cancelled «تعديل التسوية: …», old voucher cancelled, new RV 2,840.45 | the vessel moved exactly 1,000 that day and today | pending edited in place, no voucher | board keys | exposed 0.
DO $t$
DECLARE
  OWNER constant uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a';
  EMP constant uuid := '22bd79c0-ba02-4775-9e93-7b95ae2ae453';
  out text := ''; c public.vessel_counts%ROWTYPE; n public.vessel_counts%ROWTYPE; r jsonb; ok boolean; seqs jsonb;
  bal_before numeric; bal_after numeric; today_before numeric; today_after numeric; v_pend uuid; s record;
BEGIN
  SELECT jsonb_object_agg(sequencename, last_value) INTO seqs FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL;
  SELECT * INTO c FROM vessel_counts vc WHERE vc.status = 'applied' AND abs(vc.difference) >= 1 AND vc.voucher_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM vessel_allocations a WHERE a.vessel_count_id = vc.id)
   ORDER BY vc.counted_at DESC LIMIT 1;
  IF c.id IS NULL THEN RAISE EXCEPTION 'DRY 0327 — no applied count to test'; END IF;
  bal_before := _vessel_balance(c.branch_id, c.payment_method, c.count_date);
  today_before := _vessel_balance(c.branch_id, c.payment_method, cairo_today());
  out := c.count_number || ' ' || c.payment_method || ' day ' || c.count_date || ': system ' || c.system_balance || ' actual ' || c.actual_balance
         || ' diff ' || c.difference || ' / balance that day ' || bal_before;

  -- an employee may not edit
  PERFORM set_config('request.jwt.claims', json_build_object('sub', EMP, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM edit_vessel_count(c.id, c.actual_balance + 1000, 'تجربة'); ok := true; EXCEPTION WHEN others THEN ok := false; END;
  EXECUTE 'RESET ROLE';
  out := out || ' | 1 employee refused=' || (NOT ok)::text;

  -- owner: preview then edit (+1000 on the counted amount, same treatment)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  r := vessel_count_edit_preview(c.id);
  out := out || ' | 2 preview system_now=' || (r->>'system_now') || ' (= old system ' || ((r->>'system_now')::numeric = c.system_balance)::text || ')';
  BEGIN PERFORM edit_vessel_count(c.id, c.actual_balance + 1000, ''); ok := true; EXCEPTION WHEN others THEN ok := false; END;
  out := out || ' | 3 no reason refused=' || (NOT ok)::text;
  r := edit_vessel_count(c.id, c.actual_balance + 1000, 'تجربة تعديل', CASE WHEN c.difference + 1000 < 0 THEN coalesce(c.treatment, 'loss')
                          WHEN c.treatment IN ('gain', 'prior_years') THEN c.treatment ELSE 'prior_years' END, c.employee_id, NULL);
  EXECUTE 'RESET ROLE';
  SELECT * INTO n FROM vessel_counts WHERE count_number = r->>'number';
  bal_after := _vessel_balance(c.branch_id, c.payment_method, c.count_date);
  today_after := _vessel_balance(c.branch_id, c.payment_method, cairo_today());
  out := out || ' | 4 new=' || n.count_number || ' status=' || n.status || ' date same=' || (n.count_date = c.count_date)::text
         || ' diff=' || n.difference || ' replaces=' || ((SELECT count_number FROM vessel_counts WHERE id = n.replaces_count_id) = c.count_number)::text
         || ' | old=' || (SELECT status || ' — ' || cancel_reason FROM vessel_counts WHERE id = c.id)
         || ' replaced_by ok=' || ((SELECT replaced_by_id FROM vessel_counts WHERE id = c.id) = n.id)::text
         || ' old voucher=' || (SELECT status::text FROM vouchers WHERE id = c.voucher_id)
         || ' new voucher=' || coalesce((SELECT voucher_number || ' ' || amount || ' ' || status::text FROM vouchers WHERE id = n.voucher_id), 'none');
  out := out || ' | 5 balance that day ' || bal_before || ' → ' || bal_after || ' (moved 1000 ' || (bal_after - bal_before = 1000)::text || ')'
         || ' today moved ' || (today_after - today_before) || ' (=1000 ' || (today_after - today_before = 1000)::text || ')';
  -- a waiting count changes in place
  INSERT INTO vessel_counts (tenant_id, branch_id, count_number, payment_method, count_date, system_balance, actual_balance, difference, status, counted_by)
  VALUES (c.tenant_id, c.branch_id, 'VCTEST', c.payment_method, cairo_today(), today_after, today_after - 50, -50, 'pending', EMP) RETURNING id INTO v_pend;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  r := edit_vessel_count(v_pend, today_after - 20, NULL, NULL, NULL, 'عدّ تاني');
  EXECUTE 'RESET ROLE';
  out := out || ' | 6 pending in place: ' || (SELECT status || ' diff ' || difference || ' note ' || note FROM vessel_counts WHERE id = v_pend)
         || ' voucher none=' || ((SELECT voucher_id FROM vessel_counts WHERE id = v_pend) IS NULL)::text;
  out := out || ' | 7 board keys=' || (SELECT (pg_get_functiondef('public.vessel_count_board(uuid)'::regprocedure) LIKE '%''replaced_by''%')::text);
  out := out || ' | exposed=' || (SELECT count(*) FROM security_exposed_definer_functions());
  FOR s IN SELECT * FROM jsonb_each_text(seqs) LOOP
    PERFORM setval(format('public.%I', s.key), s.value::bigint, true);
  END LOOP;
  RAISE EXCEPTION 'DRY 0327 — %', out;
END $t$;
