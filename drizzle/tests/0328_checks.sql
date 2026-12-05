-- 0328 checks (rollback-only: run after the migration in ONE call; the final RAISE undoes everything; sequences put back first).
DO $t$
DECLARE
  OWNER constant uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a';
  EMP constant uuid := '22bd79c0-ba02-4775-9e93-7b95ae2ae453';
  B constant uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59';
  CAT constant uuid := '16a87a33-7df7-41a3-89d5-1bed0f2a4109';
  out text := ''; seqs jsonb; s record; r jsonb; ok boolean; v uuid; t treasury%ROWTYPE; n vessel_counts%ROWTYPE; x numeric; y numeric; k int;
  pv35 uuid;
BEGIN
  SELECT jsonb_object_agg(sequencename, last_value) INTO seqs FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL;

  out := '1 rows without moment=' || (SELECT count(*) FROM treasury WHERE moved_at IS NULL)
      || ' counts without moment=' || (SELECT count(*) FROM vessel_counts WHERE count_at IS NULL)
      || ' | VC00006 at=' || (SELECT (count_at AT TIME ZONE 'Africa/Cairo')::text FROM vessel_counts WHERE count_number = 'VC00006')
      || ' | applied counts with drift≠0=' || (SELECT count(*) FROM vessel_counts c WHERE c.status = 'applied'
                                                AND abs(_vessel_balance_at(c.branch_id, c.payment_method, c.count_at) - c.actual_balance) > 0.009)
      || ' | sahl row moment kept 12:00=' || (SELECT ((moved_at AT TIME ZONE 'Africa/Cairo')::time = time '12:00')::text FROM treasury
                                               WHERE description LIKE '%سهل شلبى — سند قبض 10359%' LIMIT 1);

  -- 2 the employee may not move a row's hour nor type a count time
  SELECT treasury_id INTO pv35 FROM vouchers WHERE voucher_number = 'PV-9535';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', EMP, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM set_movement_time(pv35, time '20:00'); ok := true; EXCEPTION WHEN others THEN ok := false; END;
  EXECUTE 'RESET ROLE';
  out := out || ' | 2 employee set_movement_time refused=' || (NOT ok)::text;

  -- 3 owner: PV-9535 (2,001 شلبى → عبدالمنعم) to 20:00 on 3/12, both sides
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  r := set_movement_time(pv35, time '20:00');
  EXECUTE 'RESET ROLE';
  out := out || ' | 3 PV-9535 rows moved=' || (r->>'rows') || ' both at 20:00=' ||
         (SELECT bool_and((moved_at AT TIME ZONE 'Africa/Cairo') = timestamp '2026-12-03 20:00') FROM treasury
           WHERE reference_id = (SELECT reference_id FROM treasury WHERE id = pv35))::text
      || ' vodafone 3/12 16:00=' || _vessel_balance_at(B, 'vodafone', timestamptz '2026-12-03 16:00+02');

  -- 4 owner edits VC00006 → 3/12 16:00, actual 55,165, same treatment (prior years)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  r := vessel_count_edit_preview((SELECT id FROM vessel_counts WHERE count_number = 'VC00006'), DATE '2026-12-03', time '16:00', NULL);
  out := out || ' | 4 preview system_now=' || (r->>'system_now');
  r := edit_vessel_count((SELECT id FROM vessel_counts WHERE count_number = 'VC00006'), 55165, 'تسوية المحافظ لأداء نظام جديد — العدّ الفعلي كان 3/12 الساعة 4 العصر',
                         'prior_years', NULL, NULL, DATE '2026-12-03', time '16:00', NULL);
  EXECUTE 'RESET ROLE';
  SELECT * INTO n FROM vessel_counts WHERE count_number = r->>'number';
  out := out || ' new=' || n.count_number || ' at=' || (n.count_at AT TIME ZONE 'Africa/Cairo')::text || ' system=' || n.system_balance
      || ' diff=' || n.difference || ' old=' || (SELECT status FROM vessel_counts WHERE count_number = 'VC00006')
      || ' PV-9511=' || (SELECT status::text FROM vouchers WHERE voucher_number = 'PV-9511')
      || ' voucher row at count moment=' || (SELECT ((t2.moved_at) = n.count_at)::text FROM vouchers v2 JOIN treasury t2 ON t2.id = v2.treasury_id WHERE v2.id = n.voucher_id)
      || ' vodafone after count=' || _vessel_balance_at(B, 'vodafone', n.count_at)
      || ' vodafone now=' || _vessel_balance(B, 'vodafone', cairo_today())
      || ' drift=' || round(_vessel_balance_at(B, 'vodafone', n.count_at) - n.actual_balance, 2);

  -- 5 vouchers with an hour: back-dated 10:00 / back-dated with no hour (end of day) / today (entry time); cancel keeps the moment
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  v := create_manual_voucher_at(B, 'receipt', CAT, 100, 'cash', NULL, NULL, 0, 'other', NULL, 'تجربة', 'تجربة 0328', DATE '2026-12-02', NULL, time '10:00');
  SELECT tt.* INTO t FROM vouchers vv JOIN treasury tt ON tt.id = vv.treasury_id WHERE vv.id = v;
  out := out || ' | 5a back-dated 10:00 → ' || (t.moved_at AT TIME ZONE 'Africa/Cairo')::text;
  PERFORM cancel_voucher(v, 'تجربة');
  out := out || ' cancel reversal same moment=' || (SELECT bool_and(r2.moved_at = t.moved_at)::text FROM treasury r2 WHERE r2.reference_id = v AND r2.category = 'إلغاء سند');
  v := create_manual_voucher_at(B, 'receipt', CAT, 100, 'cash', NULL, NULL, 0, 'other', NULL, 'تجربة', 'تجربة 0328', DATE '2026-12-02', NULL, NULL);
  out := out || ' | 5b no hour → ' || (SELECT (tt.moved_at AT TIME ZONE 'Africa/Cairo')::text FROM vouchers vv JOIN treasury tt ON tt.id = vv.treasury_id WHERE vv.id = v);
  v := create_manual_voucher(B, 'receipt', CAT, 100, 'cash', NULL, NULL, 0, 'other', NULL, 'تجربة', 'تجربة 0328', cairo_today(), NULL);
  out := out || ' | 5c today → within a minute of now=' || (SELECT (abs(extract(epoch FROM tt.moved_at - now())) < 60)::text FROM vouchers vv JOIN treasury tt ON tt.id = vv.treasury_id WHERE vv.id = v);
  BEGIN PERFORM create_manual_voucher_at(B, 'receipt', CAT, 100, 'cash', NULL, NULL, 0, 'other', NULL, 'تجربة', 'تجربة', cairo_today(), NULL,
                 ((now() AT TIME ZONE 'Africa/Cairo') + interval '2 hours')::time); ok := true; EXCEPTION WHEN others THEN ok := false; END;
  out := out || ' | 5d future hour refused=' || (NOT ok)::text;

  -- 6 a vodafone receipt typed later at 3/12 10:00 (before the new count) → the board shows drift and the owner is told
  k := (SELECT count(*) FROM notifications WHERE type = 'vessel_count_drift');
  v := create_manual_voucher_at(B, 'receipt', CAT, 500, 'vodafone', NULL, '01017144488', 0, 'other', NULL, 'تجربة', 'تجربة 0328 drift', DATE '2026-12-03', '01000000000', time '10:00');
  r := vessel_count_board(B);
  EXECUTE 'RESET ROLE';
  out := out || ' | 6 notified=' || ((SELECT count(*) FROM notifications WHERE type = 'vessel_count_drift') - k)
      || ' board drift=' || coalesce((SELECT e->>'drift' FROM jsonb_array_elements(r->'counts') e WHERE e->>'number' = n.count_number), 'null');

  -- 7 employee may not type a count hour
  PERFORM set_config('request.jwt.claims', json_build_object('sub', EMP, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM submit_vessel_count(B, 'cash', 1, NULL, NULL, NULL, NULL, NULL, time '09:00'); ok := true; EXCEPTION WHEN others THEN ok := false; END;
  EXECUTE 'RESET ROLE';
  out := out || ' | 7 employee count hour refused=' || (NOT ok)::text;

  -- 8 running balance follows the moment; exposed definer functions
  out := out || ' | 8 exposed=' || (SELECT count(*) FROM security_exposed_definer_functions());

  FOR s IN SELECT * FROM jsonb_each_text(seqs) LOOP PERFORM setval('public.' || quote_ident(s.key), s.value::bigint); END LOOP;
  RAISE EXCEPTION 'DRY 0328 — %', out;
END $t$;
