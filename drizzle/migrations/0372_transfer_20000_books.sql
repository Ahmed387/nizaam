-- 0372 (owner «طبق» 2026-12-12): the money transfer عبدالمنعم → شلبى of 8/12 (treasury_transfers 1fd8c028, 20,000) was
-- recorded twice; its two vouchers were cancelled from the vouchers screen (PV-9689 in عبدالمنعم, RV-7981 in شلبى), which
-- put the tills right but left the transfer's two journal legs (source treasury_row) posted: عبدالمنعم books −20,000 under
-- its till, شلبى +20,000 over it. The two legs are reversed on their own day (8/12); tills, vouchers, vessels and the
-- transfer row are not touched. Dry-run: ledger_gl_reconciliation → every branch difference 0, 2 reversal entries.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.journal_entries WHERE source_type = 'treasury_row'
                 AND source_id = 'bb050517-db0c-48e9-8426-16a319ff7f19' AND status = 'posted') THEN
    RAISE NOTICE '0372: already reversed'; RETURN;
  END IF;
  PERFORM set_config('app.reverse_on_original_date', '1', true);
  PERFORM public.reverse_journal_for_source('5316fbfe-b862-4c91-b48b-1d81c8aa5a71', 'treasury_row', 'bb050517-db0c-48e9-8426-16a319ff7f19',
    'تحويل مسجل مرتين — PV-9689 ملغي (قرار المالك 2026-12-12)');
  PERFORM public.reverse_journal_for_source('5316fbfe-b862-4c91-b48b-1d81c8aa5a71', 'treasury_row', '916bea05-f926-4d5c-bb2b-4ea51fa5f5f5',
    'تحويل مسجل مرتين — RV-7981 ملغي (قرار المالك 2026-12-12)');
END $$;
