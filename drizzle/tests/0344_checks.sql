-- 0344 check (rollback-only): an open shift forced past auto_close_hours closes on its EXPECTED amount, variance 0, no till row,
-- the next expected = that amount, owners + cashier notified. Pick any open shift id before running.
DO $t$ DECLARE s record; r jsonb; BEGIN
  UPDATE cashier_shifts SET opened_at = now() - interval '20 hours' WHERE id = '5133572b-3471-4b6e-8807-174f73a6627b';
  PERFORM public.run_shift_maintenance();
  SELECT * INTO s FROM cashier_shifts WHERE id = '5133572b-3471-4b6e-8807-174f73a6627b';
  r := jsonb_build_object('status', s.status, 'closing', s.closing_cash, 'expected', s.expected_cash, 'variance', s.variance, 'diff_state', s.closing_diff_state,
    'note', s.close_notes, 'next_expected', public.expected_opening_cash__unguarded(s.branch_id),
    'notif', (SELECT body FROM notifications WHERE related_entity_id = s.id AND type = 'shift_auto_closed' LIMIT 1),
    'notif_count', (SELECT count(*) FROM notifications WHERE related_entity_id = s.id AND type = 'shift_auto_closed'),
    'till_rows', (SELECT count(*) FROM treasury WHERE created_at > now() - interval '1 minute'));
  RAISE EXCEPTION 'DRYRUN %', r;
END $t$;
