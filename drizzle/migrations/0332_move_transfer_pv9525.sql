-- 0332 (owner «نفذ» 2026-12-05): the branch money transfer PV-9525 / RV-7851 (29,101 Vodafone 01066565891, شلبى → عبدالمنعم,
-- «جوابات المحافظة») really left شلبى on 3/12 at 18:00 — AFTER the Vodafone count of شلبى VC00019 (3/12 16:00, actual 55,165).
-- It was saved on 2/12. Owner: «عاوز اخلي 29,101 بعد التسوية عشان تكون خزنة فودافون كاش في شلبي 24,063».
--  1. the transfer (both till rows, both vouchers, both journal entries, treasury_transfers) → 3/12 18:00;
--  2. عبدالمنعم's two payments from that money (PV-9526 28,499, PV-9528 600, saved 3/12 with no hour = 12:00) → 18:15 / 18:30,
--     so the wallet never goes below zero (its count VC00012 was made before the transfer was received: it is right as it is);
--  3. شلبى's count VC00019 is redone (cancelled + counted again, same actual 55,165 at 3/12 16:00): the shortage grows by
--     the 29,101 that was still in the wallet when it was counted (128,444.20 → 157,545.20, «أرباح السنين اللي فاتت»).
-- Result: Vodafone شلبى at the end of 3/12 = 24,063 (today, after the 5/12 movements, 42,994 → 13,893), Vodafone عبدالمنعم 0 → 0, 2026 profit unchanged, 1910 = 0.
DO $m$
DECLARE
  OWNER constant uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a';
  TR constant uuid := '063794bf-ba1b-4120-a55c-543672fb925c';
  SEND constant uuid := '3bc6a6f9-a743-416e-a59b-0f294b7c4887';
  RECV constant uuid := 'd60631d6-9731-46e6-acba-fa9cca2e5568';
  VC19 constant uuid := '8dc4072e-9546-4935-9206-de27ed147c29';
  D constant date := '2026-12-03';
  SH constant uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59';
  n int; v_new uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM treasury_transfers WHERE id = TR AND transfer_date = '2026-12-02' AND amount = 29101) THEN
    RAISE NOTICE '0332: PV-9525 already moved — nothing to do'; RETURN;
  END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  PERFORM set_config('app.vessel_count_op', '1', true);  -- no «حركة قبل التسوية» notices: the count is redone below
  -- 1 the transfer
  UPDATE treasury_transfers SET transfer_date = D,
         edit_note = concat_ws(' | ', edit_note, '05/12 المالك: نقل التحويل من 2/12 إلى 3/12 الساعة 6 مساءً (بعد تسوية فودافون شلبى VC00019)')
   WHERE id = TR;
  UPDATE vouchers SET voucher_date = D WHERE treasury_id IN (SEND, RECV) AND voucher_date <> D;
  UPDATE treasury SET transaction_date = D, transaction_time = time '18:00' WHERE id IN (SEND, RECV);
  UPDATE journal_entries SET entry_date = D WHERE source_type = 'treasury_row' AND source_id IN (SEND, RECV) AND entry_date <> D;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 2 THEN RAISE EXCEPTION '0332: expected 2 journal entries, moved %', n; END IF;
  -- 2 عبدالمنعم's two payments after the money arrived
  UPDATE treasury t SET transaction_time = time '18:15' FROM vouchers v WHERE v.treasury_id = t.id AND v.voucher_number = 'PV-9526';
  UPDATE treasury t SET transaction_time = time '18:30' FROM vouchers v WHERE v.treasury_id = t.id AND v.voucher_number = 'PV-9528';
  -- 3 شلبى's count again, same actual, same moment. edit_vessel_count keeps the counted system balance when the moment does
  --   not change (by design), so: cancel VC00019 and count again at 3/12 16:00 — the system balance is read fresh (without
  --   the transfer, which now leaves at 18:00)
  PERFORM set_config('app.vessel_count_op', '', true);
  PERFORM cancel_vessel_count(VC19, 'إعادة التسوية: التحويل PV-9525 خرج بعد العدّ (3/12 الساعة 6 مساءً) — أمر المالك 5/12');
  PERFORM submit_vessel_count(SH, 'vodafone', 55165, 'بدل VC00019 — التحويل PV-9525 (29,101) خرج بعد العدّ', D, 'prior_years', NULL,
                              'تسوية المحافظ لأداء نظام جديد — العدّ الفعلي كان 3/12 الساعة 4 العصر', time '16:00');
  SELECT id INTO v_new FROM vessel_counts WHERE branch_id = SH AND payment_method = 'vodafone' AND count_date = D AND status = 'applied'
   ORDER BY created_at DESC LIMIT 1;
  UPDATE vessel_counts SET replaces_count_id = VC19 WHERE id = v_new AND replaces_count_id IS NULL;
  UPDATE vessel_counts SET replaced_by_id = v_new WHERE id = VC19 AND replaced_by_id IS NULL;
  -- the old count, its reversal and the new count share 16:00: list the new one last so the running balance never shows a
  -- momentary minus between them (order = moment, then entry time)
  UPDATE treasury t SET created_at = t.created_at + interval '1 second'
    FROM vouchers v JOIN vessel_counts c ON c.voucher_id = v.id WHERE c.id = v_new AND t.id = v.treasury_id;
END $m$;
