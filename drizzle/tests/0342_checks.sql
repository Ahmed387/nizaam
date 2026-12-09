-- 0342 dry-run checks: run AFTER the migration in the same transaction; always ends with RAISE (rollback). Sequences are put
-- back before the raise (setval is not transactional). Uses the open shift of شلبى (any cashier) and سكة (none open).
DO $t$
DECLARE r jsonb := '{}'; e text; h text; seqs jsonb; s record; v_new public.cashier_shifts; v_old uuid; v_exp numeric; v_set jsonb;
  shal uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59'; sek uuid := '1329f6cc-a4a5-418c-9e91-cccd651b3142';
  owner uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a'; v_tr uuid; v_emp uuid;
BEGIN
  SELECT jsonb_object_agg(schemaname || '.' || sequencename, last_value) INTO seqs FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', owner, 'role', 'authenticated')::text, true);

  -- 1) a day off is told, never blocked
  INSERT INTO branch_closures (tenant_id, branch_id, start_date, end_date, reason)
  VALUES ('5316fbfe-b862-4c91-b48b-1d81c8aa5a71', sek, cairo_today(), cairo_today(), 'تجربة');
  v_new := public.open_cashier_shift_secure(sek, public.expected_opening_cash__unguarded(sek), NULL, true, NULL, NULL);
  r := r || jsonb_build_object('1_off_day_opened', v_new.opened_on_off_day,
    '1_tg_queued', (SELECT count(*) FROM tg_text_queue WHERE what = 'فتح وردية يوم إجازة'),
    '1_notified', (SELECT count(*) FROM notifications WHERE related_entity_id = v_new.id AND type = 'shift_off_day'));

  -- 2) one drawer: a second shift beside a colleague's is refused
  SELECT id INTO v_old FROM cashier_shifts WHERE branch_id = shal AND status = 'open' AND cashier_id <> owner LIMIT 1;
  r := r || jsonb_build_object('2_colleague_open_in_shalaby', v_old IS NOT NULL);
  IF v_old IS NOT NULL THEN
    BEGIN PERFORM public.open_cashier_shift_secure(shal, 100, NULL, true, NULL, NULL); e := 'no error';
    EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS e = MESSAGE_TEXT, h = PG_EXCEPTION_HINT; END;
    r := r || jsonb_build_object('2_second_refused', e, '2_hint', h);

    -- 3) take over with a count 50 short: old shift closed, difference waits for the owner; mine opens clean
    SELECT expected FROM (SELECT COALESCE(opening_cash,0) + public.shift_cash_movement(id) expected FROM cashier_shifts WHERE id = v_old) x INTO v_exp;
    v_new := public.takeover_cashier_shift(shal, v_exp - 50, 'تجربة استلام');
    SELECT * INTO s FROM cashier_shifts WHERE id = v_old;
    r := r || jsonb_build_object('3_old', jsonb_build_object('status', s.status, 'variance', round(s.variance, 2), 'diff_state', s.closing_diff_state, 'taken_by_owner', s.taken_over_by = owner),
      '3_new', jsonb_build_object('diff_state', v_new.opening_diff_state, 'expected', v_new.expected_opening_cash, 'reported', v_new.reported_opening_cash),
      '3_notified_owner_or_cashier', (SELECT count(*) FROM notifications WHERE related_entity_id = v_old));

    -- 4) the owner puts it on the cashier (penalty) → in his file; the till row is a correction, not my shift's movement
    SELECT id INTO v_emp FROM employees WHERE user_id = s.cashier_id ORDER BY (branch_id = shal) DESC LIMIT 1;
    IF v_emp IS NOT NULL THEN
      v_set := public.settle_shift_closing(v_old, 'cashier', 'penalty', NULL, 'تجربة');
      r := r || jsonb_build_object('4_state', v_set->>'state', '4_target', v_set->'settlement'->>'target',
        '4_in_his_file', (SELECT count(*) FROM public.employee_shift_shortages(v_emp) WHERE shift_id = v_old),
        '4_my_shift_movement', public.shift_cash_movement(v_new.id));
    ELSE
      v_set := public.settle_shift_closing(v_old, 'company', NULL, NULL, 'تجربة');
      r := r || jsonb_build_object('4_state_company', v_set->>'state', '4_my_shift_movement', public.shift_cash_movement(v_new.id));
    END IF;
    BEGIN PERFORM public.settle_shift_closing(v_old, 'company', NULL, NULL, NULL); e := 'no error'; EXCEPTION WHEN OTHERS THEN e := SQLERRM; END;
    r := r || jsonb_build_object('4_twice_refused', e);
  END IF;

  -- 5) closing my سكة shift 30 over → waits; company income; a decided company difference is in nobody's file
  PERFORM public.close_cashier_shift((SELECT id FROM cashier_shifts WHERE branch_id = sek AND status = 'open' AND cashier_id = owner),
     (SELECT COALESCE(opening_cash,0) + public.shift_cash_movement(id) + 30 FROM cashier_shifts WHERE branch_id = sek AND status = 'open' AND cashier_id = owner), 'تجربة', false, false);
  SELECT * INTO s FROM cashier_shifts WHERE branch_id = sek AND cashier_id = owner ORDER BY closed_at DESC NULLS LAST LIMIT 1;
  r := r || jsonb_build_object('5_close_state', s.closing_diff_state, '5_variance', round(s.variance, 2));
  BEGIN PERFORM public.settle_shift_closing(s.id, 'cashier', 'penalty', NULL, NULL); e := 'no error'; EXCEPTION WHEN OTHERS THEN e := SQLERRM; END;
  r := r || jsonb_build_object('5_overage_on_cashier_refused', e);
  v_set := public.settle_shift_closing(s.id, 'company', NULL, NULL, NULL);
  r := r || jsonb_build_object('5_overage_settled', v_set->'settlement'->>'side');
  r := r || jsonb_build_object('5_next_expected_unchanged_by_decision',
     public.expected_opening_cash__unguarded(sek) = s.closing_cash);

  -- 6) the plan follows: keys in the catalogue and allowed for A & N (unlimited)
  r := r || jsonb_build_object('6_features', (SELECT count(*) FROM platform_features WHERE key IN ('contact_transfer', 'internal_branches', 'svc.telegram_shift_alerts')),
    '6_allowed', public.tenant_feature_allowed('5316fbfe-b862-4c91-b48b-1d81c8aa5a71', 'internal_branches'),
    '6_basic_plan_hawala', (SELECT count(*) FROM platform_plan_features f JOIN platform_plans p ON p.id = f.plan_id WHERE p.name = 'أساسي' AND f.feature_key = 'contact_transfer'),
    '6_ib_on_still', public._ib_on(shal));

  FOR s IN SELECT key, value FROM jsonb_each(seqs) LOOP
    PERFORM setval(s.key::regclass, (s.value)::bigint, true);
  END LOOP;
  RAISE EXCEPTION 'DRYRUN %', r;
END $t$;
