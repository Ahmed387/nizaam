-- 0332 checks (rollback-only). Dry-run: CREATE TEMP TABLE _seq0332 AS SELECT sequencename, last_value FROM pg_sequences WHERE schemaname='public' AND last_value IS NOT NULL;
-- then the migration, then this block (it puts the sequences back and raises). Alone it reads the current state.
DO $t$
DECLARE out text := ''; r record;
  SH constant uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59';
  AM constant uuid := '7a9f9e1b-d6ae-47c0-9965-bf23d0d31213';
BEGIN
  SET CONSTRAINTS ALL IMMEDIATE;
  FOR r IN SELECT b.name, sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END) bal
             FROM treasury t JOIN branches b ON b.id = t.branch_id
            WHERE t.payment_method = 'vodafone' AND t.branch_id IN (SH, AM) GROUP BY b.name LOOP
    out := out || r.name || ' vodafone=' || r.bal || ' | ';
  END LOOP;
  -- lowest running balance from 2/12 on, in the till's own order
  FOR r IN SELECT x.branch_id, min(x.run) lo FROM (
             SELECT t.branch_id, t.moved_at, sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END)
                      OVER (PARTITION BY t.branch_id ORDER BY t.moved_at, t.created_at, t.id) run
               FROM treasury t WHERE t.payment_method = 'vodafone' AND t.branch_id IN (SH, AM)) x
            WHERE x.moved_at >= '2026-12-02 00:00+02' GROUP BY x.branch_id LOOP
    out := out || CASE WHEN r.branch_id = SH THEN 'شلبى' ELSE 'عبدالمنعم' END || ' lowest from 2/12=' || r.lo || ' | ';
  END LOOP;
  SELECT string_agg(to_char(x.moved_at AT TIME ZONE 'Africa/Cairo', 'DD HH24:MI') || ' ' || x.signed || '→' || x.run, ' ; ' ORDER BY x.moved_at, x.created_at, x.id) INTO r
    FROM (SELECT t.id, t.moved_at, t.created_at, CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END signed,
                 sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END) OVER (ORDER BY t.moved_at, t.created_at, t.id) run
            FROM treasury t WHERE t.payment_method = 'vodafone' AND t.branch_id = SH) x
   WHERE x.moved_at >= '2026-12-03 15:00+02';
  out := out || 'شلبى from 3/12 15:00: ' || r.string_agg || ' | ';
  SELECT string_agg(count_number || ' ' || status || ' sys=' || system_balance || ' diff=' || difference
         || ' at=' || (count_at AT TIME ZONE 'Africa/Cairo')::text, ' ; ' ORDER BY created_at) INTO r
    FROM vessel_counts WHERE branch_id = SH AND payment_method = 'vodafone' AND count_date = '2026-12-03';
  out := out || 'counts: ' || coalesce(r.string_agg, '-') || ' | ';
  SELECT string_agg(v.voucher_number || ' ' || t.transaction_date || ' ' || coalesce(t.transaction_time::text, '-')
         || ' ' || (t.moved_at AT TIME ZONE 'Africa/Cairo')::time, ' ; ' ORDER BY v.voucher_number) INTO r
    FROM vouchers v JOIN treasury t ON t.id = v.treasury_id
   WHERE v.voucher_number IN ('PV-9525', 'RV-7851', 'PV-9526', 'PV-9528');
  out := out || 'rows: ' || r.string_agg || ' | ';
  SELECT string_agg(entry_number || '@' || entry_date, ',') INTO r FROM journal_entries
   WHERE source_type = 'treasury_row' AND source_id IN ('3bc6a6f9-a743-416e-a59b-0f294b7c4887', 'd60631d6-9731-46e6-acba-fa9cca2e5568');
  out := out || 'journal: ' || r.string_agg || ' | ';
  SELECT coalesce(sum(l.debit - l.credit), 0) INTO r FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
    JOIN chart_of_accounts a ON a.id = l.account_id
   WHERE e.tenant_id = (SELECT tenant_id FROM branches WHERE id = SH) AND a.code = '1910' AND e.status = 'posted';
  out := out || '1910=' || r.coalesce || ' | ';
  -- tills = books per branch (cash 1100 + 1110), same as ledger_gl_reconciliation
  FOR r IN SELECT b.name,
                  (SELECT coalesce(sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END), 0) FROM treasury t WHERE t.branch_id = b.id) till,
                  (SELECT coalesce(sum(l.debit - l.credit), 0) FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
                     JOIN chart_of_accounts a ON a.id = l.account_id
                    WHERE e.branch_id = b.id AND e.status = 'posted' AND a.code IN ('1100', '1110')) books
             FROM branches b WHERE b.id IN (SH, AM) LOOP
    out := out || r.name || ' till-books=' || round(r.till - r.books, 2) || ' | ';
  END LOOP;
  IF to_regclass('pg_temp._seq0332') IS NOT NULL THEN
    FOR r IN SELECT sequencename, last_value FROM _seq0332 LOOP PERFORM setval(format('public.%I', r.sequencename), r.last_value, true); END LOOP;
  END IF;
  RAISE EXCEPTION 'DRY 0332: %', out;
END $t$;
