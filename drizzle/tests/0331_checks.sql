-- 0331 checks (rollback-only: ends with RAISE; run in the same call as the migration). Sequences put back.
-- InstaPay 01018232539 (daily send 120,000, monthly 400,000) had sent 114,000 on 2026-12-05 and 0 on 2026-12-04.
DO $t$
DECLARE
  OWNER constant uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a';
  B constant uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59';
  CAT constant uuid := 'cce7b6e3-37c4-46b6-a98a-281ad2648ed2';
  ACC constant text := '01018232539';
  out text := ''; seqs jsonb; s record; v uuid; d date; u record;
  y date := cairo_today() - 1;
BEGIN
  SELECT jsonb_object_agg(sequencename, last_value) INTO seqs FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL;
  SELECT * INTO u FROM vessel_account_used((SELECT id FROM vessel_accounts WHERE account_number = ACC AND payment_method = 'instapay'), 'send', cairo_today());
  out := 'today used ' || u.day_used || ' month ' || u.month_used;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  -- 1 yesterday 30,000: yesterday is empty → accepted, counted on yesterday (the old check refused it: today only 6,000 left)
  BEGIN
    v := create_manual_voucher(B, 'payment', CAT, 30000, 'instapay', NULL, '01000000000', 0, NULL, NULL, NULL, 'تجربة 0331', y, ACC);
    SET CONSTRAINTS ALL IMMEDIATE;
    SELECT t.transaction_date INTO d FROM vouchers vv JOIN treasury t ON t.id = vv.treasury_id WHERE vv.id = v;
    out := out || ' | 1 yesterday 30,000 accepted on ' || d;
  EXCEPTION WHEN others THEN out := out || ' | 1 yesterday REFUSED «' || left(SQLERRM, 160) || '»'; END;
  SET CONSTRAINTS ALL DEFERRED;
  -- 2 today 10,000: 114,000 + 10,000 > 120,000 → refused with the day in the message
  BEGIN
    v := create_manual_voucher(B, 'payment', CAT, 10000, 'instapay', NULL, '01000000000', 0, NULL, NULL, NULL, 'تجربة 0331', cairo_today(), ACC);
    SET CONSTRAINTS ALL IMMEDIATE;
    out := out || ' | 2 today 10,000 ACCEPTED (wrong)';
  EXCEPTION WHEN others THEN out := out || ' | 2 today 10,000 refused «' || left(SQLERRM, 170) || '»'; END;
  SET CONSTRAINTS ALL DEFERRED;
  -- 3 today 5,000: fits → accepted
  BEGIN
    v := create_manual_voucher(B, 'payment', CAT, 5000, 'instapay', NULL, '01000000000', 0, NULL, NULL, NULL, 'تجربة 0331', cairo_today(), ACC);
    SET CONSTRAINTS ALL IMMEDIATE;
    out := out || ' | 3 today 5,000 accepted';
  EXCEPTION WHEN others THEN out := out || ' | 3 today 5,000 REFUSED «' || left(SQLERRM, 160) || '»'; END;
  EXECUTE 'RESET ROLE';
  out := out || ' | exposed ' || (SELECT count(*) FROM security_exposed_definer_functions());
  FOR s IN SELECT key, value FROM jsonb_each_text(seqs) LOOP
    PERFORM setval(format('public.%I', s.key), s.value::bigint, true);
  END LOOP;
  RAISE EXCEPTION 'DRY 0331: %', out;
END $t$;
