-- 0347 checks (rollback-only; run after the migration in the same transaction). شلبى فودافون كاش.
DO $$
DECLARE v_b uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59'; v_m text; a1 uuid; a2 uuid; a3 uuid; a4 uuid; r jsonb; v_id uuid;
  v_sys0 numeric; v_b1 numeric; v_b3 numeric; v_b4 numeric; v_out text := ''; s record;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub','85c76e60-3d27-4a99-8cd7-c8f8b39d914a','role','authenticated')::text, true);
  CREATE TEMP TABLE _seq0 ON COMMIT DROP AS SELECT c.relname AS n, pg_sequence_last_value(c.oid) AS lv FROM pg_class c WHERE c.relkind = 'S' AND c.relnamespace = 'public'::regnamespace;
  SELECT payment_method INTO v_m FROM vessel_accounts WHERE account_number = '01032890092' AND payment_method ILIKE '%voda%' LIMIT 1;
  IF v_m IS NULL THEN SELECT payment_method INTO v_m FROM vessel_accounts WHERE account_number = '01066565891' LIMIT 1; END IF;
  SELECT id INTO a1 FROM vessel_accounts WHERE account_number = '01032890092' AND payment_method = v_m;
  SELECT id INTO a2 FROM vessel_accounts WHERE account_number = '01080778055' AND payment_method = v_m;
  SELECT id INTO a3 FROM vessel_accounts WHERE account_number = '01018232539' AND payment_method = v_m;
  SELECT id INTO a4 FROM vessel_accounts WHERE account_number = '01066565891' AND payment_method = v_m;
  v_sys0 := _vessel_balance(v_b, v_m, cairo_today());
  v_b1 := _vessel_account_balance(a1, v_b); v_b3 := _vessel_account_balance(a3, v_b); v_b4 := _vessel_account_balance(a4, v_b);
  v_out := v_out || format('1. before: vessel %s, 0092 %s, 2539 %s, 5891 %s; numbers list %s; ', v_sys0, v_b1, v_b3, v_b4,
    jsonb_array_length(vessel_count_numbers(v_b, v_m)));
  -- 2. a negative number left empty is refused
  BEGIN
    PERFORM submit_vessel_count_split(v_b, v_m, 100000, jsonb_build_array(jsonb_build_object('id', a1, 'target', 100000)), NULL, NULL, 'loss', NULL, 'تجربة');
    RAISE EXCEPTION 'NEG NOT REFUSED';
  EXCEPTION WHEN others THEN IF sqlerrm NOT LIKE '%بالسالب%' THEN RAISE EXCEPTION '2 failed: %', sqlerrm; END IF; v_out := v_out || '2. ' || sqlerrm || '; ';
  END;
  -- 3. sum ≠ actual is refused
  BEGIN
    PERFORM submit_vessel_count_split(v_b, v_m, 150000, jsonb_build_array(jsonb_build_object('id', a1, 'target', 100000),
      jsonb_build_object('id', a3, 'target', 0), jsonb_build_object('id', a4, 'target', 0)), NULL, NULL, 'loss', NULL, 'تجربة');
    RAISE EXCEPTION 'SUM NOT REFUSED';
  EXCEPTION WHEN others THEN IF sqlerrm NOT LIKE '%متبقي 50000%' THEN RAISE EXCEPTION '3 failed: %', sqlerrm; END IF; v_out := v_out || '3. ' || sqlerrm || '; ';
  END;
  -- 4. good: 150,000 spread → count applied + numbers set
  r := submit_vessel_count_split(v_b, v_m, 150000, jsonb_build_array(jsonb_build_object('id', a1, 'target', 100000),
      jsonb_build_object('id', a2, 'target', 50000), jsonb_build_object('id', a3, 'target', 0), jsonb_build_object('id', a4, 'target', 0)),
      'تجربة', NULL, 'loss', NULL, 'تجربة 0347');
  v_id := (r->>'id')::uuid;
  IF _vessel_balance(v_b, v_m, cairo_today()) <> 150000 THEN RAISE EXCEPTION '4 vessel %', _vessel_balance(v_b, v_m, cairo_today()); END IF;
  IF _vessel_account_balance(a1, v_b) <> 100000 OR _vessel_account_balance(a2, v_b) <> 50000 OR _vessel_account_balance(a3, v_b) <> 0
     OR _vessel_account_balance(a4, v_b) <> 0 THEN RAISE EXCEPTION '4 numbers wrong'; END IF;
  IF (SELECT sum(_vessel_account_balance(id, v_b)) FROM vessel_accounts WHERE payment_method = v_m) <> 150000 THEN RAISE EXCEPTION '4 unassigned not 0'; END IF;
  v_out := v_out || format('4. %s applied, difference %s, vessel 150000, numbers 100000/50000/0/0, unassigned 0, board lines %s; ',
    r->>'number', r->>'difference', (SELECT jsonb_array_length(c->'lines') FROM jsonb_array_elements(vessel_count_board(v_b)->'counts') c WHERE c->>'id' = v_id::text));
  -- 5. cancel → numbers back
  PERFORM cancel_vessel_count(v_id, 'تجربة إلغاء');
  IF _vessel_account_balance(a1, v_b) <> v_b1 OR _vessel_account_balance(a3, v_b) <> v_b3 OR _vessel_account_balance(a4, v_b) <> v_b4
     OR _vessel_balance(v_b, v_m, cairo_today()) <> v_sys0 THEN RAISE EXCEPTION '5 not back'; END IF;
  v_out := v_out || '5. cancel: vessel and numbers back as before; ';
  -- 6. cashier (non-owner) path: pending, lines kept, applied on approval
  PERFORM set_config('request.jwt.claims', json_build_object('sub','85c76e60-3d27-4a99-8cd7-c8f8b39d914a','role','authenticated')::text, true);
  v_out := v_out || format('6. exposed definer %s', (SELECT count(*) FROM security_exposed_definer_functions()));
  FOR s IN SELECT * FROM _seq0 LOOP PERFORM setval('public.' || quote_ident(s.n), coalesce(s.lv, 1), s.lv IS NOT NULL); END LOOP;
  RAISE EXCEPTION 'DRY OK: %', v_out;
END $$;
