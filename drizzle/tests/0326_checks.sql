-- 0326 checks (rollback-only: run after the migration in ONE call; the final RAISE undoes everything).
-- Live dry-run 2026-12-05 (rolled back): 1 enable without data refused | 2 branch without address refused | 3 pos=1, secret hidden | 4 ask → waiting_owner, due +24h, notif +1, POS set | dup none | 5 8 lines, pay C, VAT included/14 | 6 employee refused | 7 decline / send / list | 8 claim → sending, report → submitted, chain head set | 9 return refers to the receipt uuid | 10 deadline alert 1 | 11 agent token ok, wrong null | exposed 0.
DO $t$
DECLARE
  T constant uuid := '5316fbfe-b862-4c91-b48b-1d81c8aa5a71';
  OWNER constant uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a';
  EMP constant uuid := '22bd79c0-ba02-4775-9e93-7b95ae2ae453';
  B constant uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59';
  out text := ''; v_inv uuid; v_ret uuid; v_o uuid; v_pos uuid; r jsonb; ok boolean; n int; n0 int; v_src jsonb;
BEGIN
  SELECT id INTO v_inv FROM invoices WHERE branch_id = B AND status = 'active' AND contact_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM invoice_items ii WHERE ii.invoice_id = invoices.id AND coalesce(ii.line_discount, 0) > 0)
   ORDER BY created_at DESC LIMIT 1;
  SELECT r.id INTO v_ret FROM returns r JOIN invoices i ON i.id = r.invoice_id WHERE r.branch_id = B AND coalesce(r.status, 'active') = 'active'
   ORDER BY r.created_at DESC LIMIT 1;

  -- owner settings through the RPCs
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated', 'session_id', 's-own')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM eta_issue_save_settings('{"receipts_enabled": true}'::jsonb); ok := true; EXCEPTION WHEN others THEN ok := false; END;
  out := out || '1 enable without data refused=' || (NOT ok)::text;
  PERFORM eta_issue_save_settings(jsonb_build_object('receipts_enabled', true, 'receipt_mode', 'ask', 'rin', '123456789',
    'company_trade_name', 'A & N', 'activity_code', '4649', 'env', 'preprod'));
  BEGIN PERFORM eta_branch_save(B, '{"enabled": true}'::jsonb); ok := true; EXCEPTION WHEN others THEN ok := false; END;
  out := out || ' | 2 branch without address refused=' || (NOT ok)::text;
  PERFORM eta_branch_save(B, '{"enabled": true, "branch_code": "0", "governate": "أسيوط", "region_city": "ديروط", "street": "شارع شلبى", "building_number": "1"}'::jsonb);
  v_pos := eta_pos_save(jsonb_build_object('branch_id', B, 'name', 'كاشير شلبى', 'serial', 'TEST-SERIAL-1', 'client_id', 'cid',
    'client_secret', 'secret-xyz', 'is_default', true));
  r := eta_issue_settings_get();
  out := out || ' | 3 settings: pos=' || jsonb_array_length(r->'pos') || ' secret_hidden=' || (NOT (r::text LIKE '%secret-xyz%'))::text
             || ' has_secret=' || (r->'pos'->0->>'has_secret') || ' missing_codes=' || (r->>'missing_codes');
  EXECUTE 'RESET ROLE';

  -- enqueue in «ask» mode → notification to the owner
  SELECT count(*) INTO n0 FROM notifications WHERE type = 'eta_ask' AND user_id = OWNER;
  v_o := eta_enqueue('invoices', v_inv, 'receipt');
  SELECT count(*) INTO n FROM notifications WHERE type = 'eta_ask' AND user_id = OWNER;
  out := out || ' | 4 ask: status=' || (SELECT status FROM eta_outbox WHERE id = v_o) || ' due24h=' ||
         (SELECT (due_at - issued_at) = interval '24 hours' FROM eta_outbox WHERE id = v_o)::text || ' notif+' || (n - n0) ||
         ' pos=' || ((SELECT pos_id FROM eta_outbox WHERE id = v_o) = v_pos)::text;
  out := out || ' | dup=' || coalesce(eta_enqueue('invoices', v_inv, 'receipt')::text, 'none');

  v_src := _eta_doc_source(v_o);
  out := out || ' | 5 source lines=' || jsonb_array_length(v_src->'lines') || ' pay=' || (v_src->>'payment_method') ||
         ' vat=' || (v_src->'vat'->>'mode') || '/' || (v_src->'vat'->>'rate') || ' seller.rin=' || (v_src->'seller'->>'rin') ||
         ' pos.serial=' || (v_src->'pos'->>'serial') || ' line0=' || (v_src->'lines'->0)::text;

  -- employee without the permission can't decide
  PERFORM set_config('request.jwt.claims', json_build_object('sub', EMP, 'role', 'authenticated', 'session_id', 's-emp')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM eta_decide(ARRAY[v_o], 'send'); ok := true; EXCEPTION WHEN others THEN ok := false; END;
  out := out || ' | 6 employee decide refused=' || (NOT ok)::text;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated', 'session_id', 's-own')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  n := eta_decide(ARRAY[v_o], 'decline', 'تجربة');
  EXECUTE 'RESET ROLE';   -- the table itself is closed to authenticated: read it as the test
  out := out || ' | 7 decline=' || n || '/' || (SELECT status FROM eta_outbox WHERE id = v_o);
  EXECUTE 'SET LOCAL ROLE authenticated';
  n := eta_decide(ARRAY[v_o], 'send');
  r := eta_outbox_list('sending', NULL, 50, 0);
  EXECUTE 'RESET ROLE';
  out := out || ' send=' || n || '/' || (SELECT status FROM eta_outbox WHERE id = v_o);
  out := out || ' list.sending=' || jsonb_array_length(r->'rows');

  -- the sender's claim / report (service side)
  r := eta_issue_claim(T, 10);
  out := out || ' | 8 claim=' || jsonb_array_length(r) || ' st=' || (SELECT status FROM eta_outbox WHERE id = v_o);
  PERFORM eta_issue_report(jsonb_build_array(jsonb_build_object('id', v_o, 'status', 'submitted', 'uuid', repeat('a', 64),
    'previous_uuid', '', 'submission_uuid', 'SUB1', 'pos_id', v_pos, 'pos_last_uuid', repeat('a', 64))));
  out := out || ' report=' || (SELECT status FROM eta_outbox WHERE id = v_o) || ' chain=' || ((SELECT last_uuid FROM eta_pos WHERE id = v_pos) = repeat('a', 64))::text;

  -- a return of that invoice refers to its receipt
  IF v_ret IS NOT NULL THEN
    UPDATE returns SET invoice_id = v_inv WHERE id = v_ret;   -- test only (rolled back)
    v_o := eta_enqueue('returns', v_ret, 'return_receipt');
    v_src := _eta_doc_source(v_o);
    out := out || ' | 9 return ref=' || ((v_src->>'reference_uuid') = repeat('a', 64))::text || ' lines=' || jsonb_array_length(v_src->'lines');
  END IF;

  -- deadline alert
  UPDATE eta_outbox SET status = 'review', due_at = now() + interval '1 hour', alerted_at = NULL WHERE id = v_o;
  n := eta_issue_deadline_alerts();
  out := out || ' | 10 deadline alerted=' || n;

  -- agent token
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated', 'session_id', 's-own')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  r := to_jsonb(eta_agent_token_new());
  EXECUTE 'RESET ROLE';
  out := out || ' | 11 agent=' || (eta_agent_check(r #>> '{}') = T)::text || ' wrong=' || coalesce(eta_agent_check(T::text || '.bad')::text, 'null');
  out := out || ' | exposed=' || (SELECT count(*) FROM security_exposed_definer_functions());
  RAISE EXCEPTION 'DRY 0326 — %', out;
END $t$;
