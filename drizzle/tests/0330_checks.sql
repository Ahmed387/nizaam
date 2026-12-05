-- 0330 checks (rollback-only: ends with RAISE; run in the same call as the migration). Sequences put back.
DO $t$
DECLARE
  OWNER constant uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a';
  EMP constant uuid := '22bd79c0-ba02-4775-9e93-7b95ae2ae453';
  B constant uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59';
  CAT constant uuid := '16a87a33-7df7-41a3-89d5-1bed0f2a4109';
  out text := ''; seqs jsonb; s record; ok boolean; msg text; v uuid; tr uuid; other uuid;
  y date := cairo_today() - 1;
BEGIN
  SELECT jsonb_object_agg(sequencename, last_value) INTO seqs FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL;
  SELECT id INTO other FROM branches WHERE tenant_id = (SELECT tenant_id FROM branches WHERE id = B) AND id <> B AND NOT coalesce(is_system, false) LIMIT 1;
  out := '0 emp can make receipts in شلبى=' || perm_resolve(EMP, 'receipt_vouchers.create', B)::text
      || ' keys before: ' || perm_resolve(EMP, 'doc_time.create', B)::text || '/' || perm_resolve(EMP, 'move_time.update', B)::text
      || '/' || perm_resolve(EMP, 'doc_backdate.create', B)::text || '/' || perm_resolve(EMP, 'count_backdate.create', B)::text;
  -- 1 before the owner opens them: the employee is refused
  PERFORM set_config('request.jwt.claims', json_build_object('sub', EMP, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM create_manual_voucher_at(B, 'receipt', CAT, 10, 'cash', NULL, NULL, 0, 'other', NULL, 'تجربة', 'تجربة 0330', y, NULL, time '10:00'); ok := true;
  EXCEPTION WHEN others THEN ok := false; msg := SQLERRM; END;
  out := out || ' | 1 hour refused=' || (NOT ok)::text || ' «' || left(coalesce(msg, ''), 70) || '»';
  SELECT treasury_id INTO tr FROM vouchers vv WHERE branch_id = B AND status::text = 'active' AND source = 'manual'
     AND NOT EXISTS (SELECT 1 FROM vessel_counts vc WHERE vc.voucher_id = vv.id) ORDER BY created_at DESC LIMIT 1;
  BEGIN PERFORM set_movement_time(tr, time '09:00'); ok := true; EXCEPTION WHEN others THEN ok := false; END;
  out := out || ' move refused=' || (NOT ok)::text;
  -- an employee cannot open them for himself
  BEGIN PERFORM save_user_permissions(EMP, jsonb_build_array(jsonb_build_object('key', 'doc_time.create', 'allowed', true))); ok := true; EXCEPTION WHEN others THEN ok := false; END;
  EXECUTE 'RESET ROLE';
  out := out || ' self-grant refused or ignored=' || (NOT ok OR NOT perm_resolve(EMP, 'doc_time.create', B))::text;
  -- 2 the owner opens them for شلبى only
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM save_user_permissions(EMP, jsonb_build_array(
    jsonb_build_object('key', 'doc_time.create', 'allowed', true, 'branch', B),
    jsonb_build_object('key', 'move_time.update', 'allowed', true, 'branch', B),
    jsonb_build_object('key', 'doc_backdate.create', 'allowed', true, 'branch', B),
    jsonb_build_object('key', 'count_backdate.create', 'allowed', true, 'branch', B)));
  EXECUTE 'RESET ROLE';
  out := out || ' | 2 after owner: ' || perm_resolve(EMP, 'doc_time.create', B)::text || '/' || perm_resolve(EMP, 'move_time.update', B)::text
      || '/' || perm_resolve(EMP, 'doc_backdate.create', B)::text || '/' || perm_resolve(EMP, 'count_backdate.create', B)::text
      || ' other branch=' || coalesce(perm_resolve(EMP, 'doc_time.create', other)::text, 'n/a');
  -- 3 now the employee may
  PERFORM set_config('request.jwt.claims', json_build_object('sub', EMP, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    v := create_manual_voucher_at(B, 'receipt', CAT, 10, 'cash', NULL, NULL, 0, 'other', NULL, 'تجربة', 'تجربة 0330', y, NULL, time '10:00');
    out := out || ' | 3 hour accepted → ' || (SELECT (t.moved_at AT TIME ZONE 'Africa/Cairo')::text FROM vouchers vv JOIN treasury t ON t.id = vv.treasury_id WHERE vv.id = v);
  EXCEPTION WHEN others THEN out := out || ' | 3 hour FAILED «' || left(SQLERRM, 90) || '»'; END;
  BEGIN PERFORM set_movement_time(tr, time '09:00'); out := out || ' move accepted'; EXCEPTION WHEN others THEN out := out || ' move FAILED «' || left(SQLERRM, 80) || '»'; END;
  -- 4 a future hour is still refused
  BEGIN PERFORM create_manual_voucher_at(B, 'receipt', CAT, 10, 'cash', NULL, NULL, 0, 'other', NULL, 'تجربة', 'تجربة', cairo_today(), NULL,
          ((now() AT TIME ZONE 'Africa/Cairo') + interval '2 hours')::time); ok := true; EXCEPTION WHEN others THEN ok := false; END;
  out := out || ' | 4 future refused=' || (NOT ok)::text;
  -- 5 another branch is still closed for him
  IF other IS NOT NULL THEN
    BEGIN PERFORM _move_time_set(y, time '10:00', other); ok := true; EXCEPTION WHEN others THEN ok := false; END;
    out := out || ' | 5 other branch refused=' || (NOT ok)::text;
  END IF;
  EXECUTE 'RESET ROLE';
  -- 6 the guards were patched
  out := out || ' | 6 patched: sale=' || (position('doc_backdate' IN pg_get_functiondef('public.process_sale_full(uuid, uuid, numeric, numeric, numeric, text, numeric, text, jsonb, jsonb, numeric, numeric, date, text, text, numeric, text)'::regprocedure)) > 0)::text
      || ' pr=' || (position('doc_backdate' IN pg_get_functiondef('public.create_purchase_return(jsonb, jsonb)'::regprocedure)) > 0)::text
      || ' stock=' || (position('doc_backdate' IN pg_get_functiondef('public.transfer_stock_multi_atomic(uuid, uuid, jsonb, text, date)'::regprocedure)) > 0)::text
      || ' money=' || (position('doc_backdate' IN pg_get_functiondef('public.transfer_treasury_atomic(uuid, uuid, numeric, text, text, numeric, text, text, boolean, date, text, text, numeric)'::regprocedure)) > 0)::text
      || ' vessels=' || (position('doc_backdate' IN pg_get_functiondef('public.transfer_between_vessels(uuid, text, text, numeric, text, numeric, date, text, text, text)'::regprocedure)) > 0)::text
      || ' count=' || (position('count_backdate' IN pg_get_functiondef('public.submit_vessel_count(uuid, text, numeric, text, date, text, uuid, text, time)'::regprocedure)) > 0)::text;
  -- 7 the owner keeps everything
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM create_manual_voucher_at(B, 'receipt', CAT, 10, 'cash', NULL, NULL, 0, 'other', NULL, 'تجربة', 'تجربة', y, NULL, time '11:00'); ok := true;
  EXCEPTION WHEN others THEN ok := false; msg := SQLERRM; END;
  EXECUTE 'RESET ROLE';
  out := out || ' | 7 owner ok=' || ok::text;
  out := out || ' | 8 exposed=' || (SELECT count(*) FROM security_exposed_definer_functions());
  FOR s IN SELECT * FROM jsonb_each_text(seqs) LOOP PERFORM setval('public.' || quote_ident(s.key), s.value::bigint); END LOOP;
  RAISE EXCEPTION 'DRY 0330 — %', out;
END $t$;
