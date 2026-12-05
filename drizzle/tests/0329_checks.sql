-- 0329 checks (rollback-only: ends with RAISE; run in the same call as the migration). Sequences put back.
DO $t$
DECLARE
  OWNER constant uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a';
  EMP constant uuid := '22bd79c0-ba02-4775-9e93-7b95ae2ae453';
  B constant uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59';
  CAT constant uuid := '16a87a33-7df7-41a3-89d5-1bed0f2a4109';
  ACC constant uuid := 'f5f146e2-6d99-433e-81a0-243d81a8c8dd';
  out text := ''; seqs jsonb; s record; u record; ok boolean; msg text; v uuid; left_m numeric;
BEGIN
  SELECT jsonb_object_agg(sequencename, last_value) INTO seqs FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL;
  -- 1 send side unchanged against the old helper
  SELECT * INTO u FROM vessel_account_used(ACC, 'send', cairo_today());
  out := '1 send month = old helper: ' || (u.month_used = vessel_account_sent(ACC, date_trunc('month', cairo_today())::date,
           (date_trunc('month', cairo_today()) + interval '1 month' - interval '1 day')::date))::text;
  -- 2 employee cannot set limits
  PERFORM set_config('request.jwt.claims', json_build_object('sub', EMP, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM save_vessel_account_limits(jsonb_build_array(jsonb_build_object('id', ACC, 'monthly_receive_limit', 1))); ok := true; EXCEPTION WHEN others THEN ok := false; END;
  EXECUTE 'RESET ROLE';
  out := out || ' | 2 employee refused=' || (NOT ok)::text;
  -- 3 owner: receive limits + received before the system
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM save_vessel_account_limits(jsonb_build_array(jsonb_build_object('id', ACC, 'daily_receive_limit', 100000, 'monthly_receive_limit', 5000, 'received_before', 4500)));
  SELECT * INTO u FROM vessel_account_usage(ARRAY[ACC]);
  left_m := 5000 - u.received_month;
  out := out || ' | 3 usage: receive limits ' || u.daily_receive_limit || '/' || u.monthly_receive_limit || ' before=' || u.received_before
      || ' received_month=' || u.received_month || ' left=' || left_m;
  -- 4 a receipt above what is left is refused with the fusha message
  BEGIN
    PERFORM create_manual_voucher_at(B, 'receipt', CAT, left_m + 1, 'vodafone', NULL, '01066565891', 0, 'other', NULL, 'تجربة', 'تجربة 0329', cairo_today(), '01000000000', NULL);
    ok := true; msg := '';
  EXCEPTION WHEN others THEN ok := false; msg := SQLERRM; END;
  out := out || ' | 4 above left refused=' || (NOT ok)::text || ' «' || left(msg, 110) || '»';
  -- 5 exactly what is left passes
  IF left_m > 0 THEN
    v := create_manual_voucher_at(B, 'receipt', CAT, left_m, 'vodafone', NULL, '01066565891', 0, 'other', NULL, 'تجربة', 'تجربة 0329', cairo_today(), '01000000000', NULL);
    out := out || ' | 5 exact left accepted, row on the number=' ||
      (SELECT (t.vessel_account_id = ACC)::text FROM vouchers vv JOIN treasury t ON t.id = vv.treasury_id WHERE vv.id = v);
  END IF;
  -- 6 reset: from now on only later rows count
  PERFORM reset_vessel_account_limit(ACC, 'receive');
  SELECT * INTO u FROM vessel_account_usage(ARRAY[ACC]);
  out := out || ' | 6 after reset received_month=' || u.received_month || ' before=' || u.received_before || ' reset=' || (u.receive_reset_at IS NOT NULL)::text
      || ' send untouched=' || (u.send_reset_at IS NULL)::text;
  EXECUTE 'RESET ROLE';
  -- 7 open limits (NULL) never block
  UPDATE vessel_accounts SET daily_receive_limit = NULL, monthly_receive_limit = NULL WHERE id = ACC;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM create_manual_voucher_at(B, 'receipt', CAT, 999999, 'vodafone', NULL, '01066565891', 0, 'other', NULL, 'تجربة', 'تجربة', cairo_today(), '01000000000', NULL); ok := true;
  EXCEPTION WHEN others THEN ok := false; msg := SQLERRM; END;
  EXECUTE 'RESET ROLE';
  out := out || ' | 7 no receive limit → accepted=' || ok::text || CASE WHEN ok THEN '' ELSE ' «' || left(msg, 80) || '»' END;
  out := out || ' | 8 exposed=' || (SELECT count(*) FROM security_exposed_definer_functions());
  FOR s IN SELECT * FROM jsonb_each_text(seqs) LOOP PERFORM setval('public.' || quote_ident(s.key), s.value::bigint); END LOOP;
  RAISE EXCEPTION 'DRY 0329 — %', out;
END $t$;
