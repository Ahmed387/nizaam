-- 0345 checks (rollback-only; run right after the migration in ONE call). Sequences are put back before the raise.
DO $t$
DECLARE r jsonb := '{}'; seqs jsonb; s record; e text;
  owner uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a'; cash uuid := '22bd79c0-ba02-4775-9e93-7b95ae2ae453';
  shal uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59'; v_shift uuid; v_exp numeric; v_n int;
BEGIN
  SELECT jsonb_object_agg(schemaname || '.' || sequencename, last_value) INTO seqs FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL;
  -- one-off
  r := r || jsonb_build_object('1_opening_open_left', (SELECT count(*) FROM cashier_shifts WHERE opening_diff_state = 'open'),
    '1_cancelled', (SELECT count(*) FROM cashier_shifts WHERE opening_diff_state = 'cancelled'),
    '1_old_pending_left', (SELECT count(*) FROM approval_requests WHERE status = 'pending' AND created_at < '2026-12-01'),
    '1_old_notices', (SELECT count(*) FROM notifications WHERE related_entity = 'approval_request' AND created_at > now() - interval '1 minute'),
    '1_no_till_rows', (SELECT count(*) FROM treasury WHERE created_at > now() - interval '1 minute'));
  -- blind count
  PERFORM set_config('request.jwt.claims', json_build_object('sub', owner, 'role', 'authenticated')::text, true);
  PERFORM public.set_shift_blind_count(NULL, 'hidden');
  r := r || jsonb_build_object('2_owner_sees', public.expected_opening_cash(shal) IS NOT NULL, '2_state', public.shift_blind_state()->'company');
  SELECT id INTO v_shift FROM cashier_shifts WHERE branch_id = shal AND status = 'open' AND cashier_id = cash;
  v_exp := public.shift_expected_cash(v_shift);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', cash, 'role', 'authenticated')::text, true);
  r := r || jsonb_build_object('2_cashier_blind', public.shift_count_view(shal)->'blind',
    '2_cashier_expected_null', public.expected_opening_cash(shal) IS NULL AND public.shift_expected_cash(v_shift) IS NULL,
    '2_check_wrong', public.shift_count_check('close', shal, v_shift, v_exp + 7)->'match',
    '2_check_right', public.shift_count_check('close', shal, v_shift, v_exp)->'match');
  BEGIN PERFORM public.set_shift_blind_count(NULL, 'shown'); e := 'no error'; EXCEPTION WHEN OTHERS THEN e := SQLERRM; END;
  r := r || jsonb_build_object('2_cashier_cannot_switch', e);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', owner, 'role', 'authenticated')::text, true);
  PERFORM public.set_shift_blind_count(shal, 'shown');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', cash, 'role', 'authenticated')::text, true);
  r := r || jsonb_build_object('2_branch_override_shown', public.shift_count_view(shal)->'blind');
  -- expiry: everything waiting more than 1 hour
  PERFORM set_config('request.jwt.claims', json_build_object('sub', owner, 'role', 'authenticated')::text, true);
  PERFORM public.set_request_expiry('[{"kind":"doc_edit","hours":1},{"kind":"stock_transfer","hours":1},{"kind":"treasury_transfer","hours":1},{"kind":"branch_request","hours":1}]'::jsonb);
  r := r || jsonb_build_object('3_before', jsonb_build_object('doc', (SELECT count(*) FROM approval_requests WHERE status = 'pending' AND created_at < now() - interval '1 hour'),
      'stock_lines', (SELECT count(*) FROM stock_transfers WHERE status = 'pending' AND created_at < now() - interval '1 hour'),
      'money', (SELECT count(*) FROM treasury_transfers WHERE acknowledged_at IS NULL AND rejected_at IS NULL AND cancelled_at IS NULL AND COALESCE(approval_status, 'approved') = 'approved' AND created_at < now() - interval '1 hour'),
      'branch_req', (SELECT count(*) FROM branch_requests WHERE status = 'pending' AND created_at < now() - interval '1 hour')));
  PERFORM set_config('request.jwt.claims', '', true);
  v_n := public.expire_requests();
  r := r || jsonb_build_object('3_expired', v_n,
    '3_log', (SELECT jsonb_agg(jsonb_build_object('k', kind, 'ok', ok, 'err', left(error, 120))) FROM request_expiry_log),
    '3_left', jsonb_build_object('doc', (SELECT count(*) FROM approval_requests WHERE status = 'pending' AND created_at < now() - interval '1 hour'),
      'stock_lines', (SELECT count(*) FROM stock_transfers WHERE status = 'pending' AND created_at < now() - interval '1 hour'),
      'money', (SELECT count(*) FROM treasury_transfers WHERE acknowledged_at IS NULL AND rejected_at IS NULL AND cancelled_at IS NULL AND COALESCE(approval_status, 'approved') = 'approved' AND created_at < now() - interval '1 hour')),
    '3_money_back_rows', (SELECT count(*) FROM treasury WHERE created_at > now() - interval '1 minute' AND category = 'transfer'));
  PERFORM set_config('request.jwt.claims', json_build_object('sub', owner, 'role', 'authenticated')::text, true);
  r := r || jsonb_build_object('4_closed_list', (SELECT jsonb_object_agg(k, n) FROM (SELECT kind k, count(*) n FROM public.inbox_closed_requests(90) GROUP BY kind) z),
    '4_label', (SELECT position('request-expiry' in pg_get_functiondef(p.oid)) > 0 FROM pg_proc p WHERE p.proname = 'background_jobs_status__all'),
    '4_job', (SELECT count(*) FROM cron.job WHERE jobname = 'request-expiry'));
  FOR s IN SELECT key, value FROM jsonb_each(seqs) LOOP PERFORM setval(s.key::regclass, (s.value)::bigint, true); END LOOP;
  RAISE EXCEPTION 'DRYRUN %', r;
END $t$;
