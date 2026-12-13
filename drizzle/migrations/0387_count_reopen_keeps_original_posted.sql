-- 0387 (owner 2026-12-13 «عملت تحرير للجرد يعني رجعت التسوية المؤقتة وهو لسا حاسب ربح»):
-- `count_provisional_reopen` («تعديل الجرد») posted the reversing entry (JRDX) but switched the ORIGINAL count entry to
-- status 'reversed'. Every reader of the books (profit_statement_core, balance_sheet, trial balance …) reads status 'posted'
-- only, so the reversal was counted WITHOUT the entry it reverses: December showed «فروقات الجرد» +706,112.42 (4300 debit
-- 839,328.47 / 5600 credit 1,545,440.89 of the three reopened counts) and 1300 «المخزون» 1,977,579.51 too high.
-- The rule everywhere else in the books: the original stays 'posted' with `reversed_by`, the reversal is 'posted' too.
-- 1) the 13 count entries back to 'posted' (they keep reversed_by); 2) the reopen function no longer changes the status.
-- Dry-run 2026-12-13: 13 entries; count lines net 0 on every account; December count_diff 0 (net profit 668,179.94 → −37,952.11);
-- 1300 in the books 4,954,708.80 → 2,977,129.29.
UPDATE public.journal_entries SET status = 'posted'
 WHERE status = 'reversed' AND source_type = 'inventory_session' AND reversed_by IS NOT NULL;

DO $$
DECLARE d text; old_txt text := 'UPDATE journal_entries SET status = ''reversed'', reversed_by = v_new_entry WHERE id = e.id;';
BEGIN
  d := pg_get_functiondef('public.count_provisional_reopen'::regproc);
  IF position(old_txt in d) = 0 THEN RAISE EXCEPTION '0387: count_provisional_reopen text not found'; END IF;
  EXECUTE replace(d, old_txt, 'UPDATE journal_entries SET reversed_by = v_new_entry WHERE id = e.id;');
END $$;
