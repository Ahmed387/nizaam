-- 0334 checks (rollback-only; run in the same call AFTER the migration). A test company made inside the transaction.
DO $t$
DECLARE SUPER constant uuid := '6739ed29-f36f-4bec-8f72-0fba66b01232';
  TT uuid := gen_random_uuid(); BASIC uuid; out text := ''; ok boolean; msg text; r jsonb; r2 jsonb; s record; seqs jsonb; q record;
  v_today date := (now() AT TIME ZONE 'Africa/Cairo')::date;
BEGIN
  SELECT jsonb_object_agg(sequencename, last_value) INTO seqs FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL;
  SELECT id INTO BASIC FROM platform_plans WHERE name = 'أساسي';
  INSERT INTO tenants (id, name, slug, is_test) VALUES (TT, 'شركة تجربة 0334', 'test-0334-' || substr(TT::text, 1, 6), false);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', SUPER, 'role', 'authenticated')::text, true);
  -- 1 the old door cannot start a monthly period
  BEGIN PERFORM super_tenant_subscription_set(TT, jsonb_build_object('plan_id', BASIC, 'cycle', 'monthly')); ok := true; EXCEPTION WHEN others THEN ok := false; msg := SQLERRM; END;
  out := '1 set monthly refused=' || (NOT ok)::text;
  -- 2 wrong amount / no account → refused
  BEGIN PERFORM super_subscription_activate(TT, BASIC, 'monthly', 900, 'vodafone', '0100', NULL, now(), NULL, NULL); ok := true; EXCEPTION WHEN others THEN ok := false; msg := SQLERRM; END;
  out := out || ' | 2 900 refused=' || (NOT ok)::text || ' «' || left(msg, 50) || '»';
  BEGIN PERFORM super_subscription_activate(TT, BASIC, 'monthly', 990, 'vodafone', '', NULL, now(), NULL, NULL); ok := true; EXCEPTION WHEN others THEN ok := false; msg := SQLERRM; END;
  out := out || ' no account refused=' || (NOT ok)::text;
  -- 3 the full price with the number → active
  r := super_subscription_activate(TT, BASIC, 'monthly', 990, 'vodafone', '01066565891', 'TX1', now() - interval '1 hour', NULL, 'أول اشتراك');
  SELECT * INTO s FROM tenant_subscriptions WHERE tenant_id = TT;
  out := out || ' | 3 ' || (r->>'payment_number') || ' ' || s.starts_on || '→' || s.ends_on || ' paid=' || s.paid || ' status=' || subscription_status(s.ends_on, s.grace_days, s.unlimited);
  -- 4 renew yearly → starts the day after
  r2 := super_subscription_activate(TT, BASIC, 'yearly', 9900, 'cash', NULL, NULL, now(), NULL, NULL);
  SELECT * INTO s FROM tenant_subscriptions WHERE tenant_id = TT;
  out := out || ' | 4 renew ' || (r2->>'starts_on') || '→' || (r2->>'ends_on') || ' (day after ' || (r->>'ends_on') || ')';
  -- 5 cancel the first while a later one exists → refused; cancel the last → back to the monthly
  BEGIN PERFORM super_subscription_payment_cancel((r->>'id')::uuid, 'غلط'); ok := true; EXCEPTION WHEN others THEN ok := false; END;
  PERFORM super_subscription_payment_cancel((r2->>'id')::uuid, 'تجربة');
  SELECT * INTO s FROM tenant_subscriptions WHERE tenant_id = TT;
  out := out || ' | 5 first refused=' || (NOT ok)::text || ' after cancel ' || s.cycle || ' ' || s.ends_on;
  -- 6 totals
  r := super_subscription_totals(v_today - 1, v_today);
  out := out || ' | 6 totals period=' || (r->>'period_total') || ' count=' || (r->>'period_count') || ' active=' || (r->>'active');
  -- 7 reminder 5 days before: notification + Telegram for the company and the platform
  UPDATE tenant_subscriptions SET ends_on = v_today + 5 WHERE tenant_id = TT;
  PERFORM subscription_reminders();
  SELECT count(*) FILTER (WHERE tenant_id = TT) a, count(*) FILTER (WHERE tenant_id <> TT) b, string_agg(left(text, 70), ' ## ') t INTO q
    FROM tg_text_queue WHERE created_at = now();
  out := out || ' | 7 tg company=' || q.a || ' platform=' || q.b || ' «' || coalesce(q.t, '') || '»';
  out := out || ' status at 5 days=' || subscription_status(v_today + 5, 7, false) || ' at 6=' || subscription_status(v_today + 6, 7, false);
  -- 8 the old «تم دفع» is retired; tick wakes the text mode
  BEGIN PERFORM super_tenant_subscription_pay(TT, true, 990, v_today, NULL); ok := true; EXCEPTION WHEN others THEN ok := false; END;
  out := out || ' | 8 old pay refused=' || (NOT ok)::text || ' tick has text=' || (position('tg_text_queue' IN pg_get_functiondef('public.tg_send_tick()'::regprocedure)) > 0)::text
      || ' | exposed ' || (SELECT count(*) FROM security_exposed_definer_functions());
  FOR q IN SELECT key, value FROM jsonb_each_text(seqs) LOOP PERFORM setval(format('public.%I', q.key), q.value::bigint, true); END LOOP;
  RAISE EXCEPTION 'DRY 0334: %', out;
END $t$;
