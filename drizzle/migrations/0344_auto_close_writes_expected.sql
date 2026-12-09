-- 0344 «القفل التلقائي» (owner «تمام نفذ» 2026-12-09): an auto-closed shift wrote closing_cash = 0, so it showed a fake shortage
-- of the whole drawer and the NEXT shift's expected (= last closing_cash + till since) started from 0 (a fake overage).
-- Now it writes the EXPECTED amount, variance 0, and a note «الدرج لم يُجرد»: the real count is the next opening — a difference
-- there reaches the owner as an opening difference, with «على الموظف الذي سلّم الوردية» (the one who left without closing).
-- No till row, no journal. Up to 2026-12-09 no shift was ever auto-closed, so no old row needs repair.
-- Patched in place from pg_get_functiondef; raises if any expected text is not found.
DO $$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.run_shift_maintenance()'::regprocedure);
  n := d;
  n := replace(n, 'closed_at = now(), closing_cash = 0, cash_sales = v_cash,', 'closed_at = now(), closing_cash = v_expected, cash_sales = v_cash,');
  n := replace(n, 'expected_cash = v_expected, variance = 0 - v_expected,', 'expected_cash = v_expected, variance = 0, closing_diff_state = ''none'',');
  n := replace(n, ''' — الدرج لم يُجرد، الفرق الظاهر يحتاج مراجعة]''', ''' — الدرج لم يُجرد: كُتب المتوقع، ويُعدّ الدرج عند فتح الوردية التالية]''');
  n := replace(n, '''وردية '' || COALESCE(v_name,''كاشير'') || '' في فرع '' || COALESCE(v_branch,'''') || '' اتقفلت تلقائيًا وتحتاج مراجعة.''',
    '''أُغلقت وردية '' || COALESCE(v_name,''أمين الصندوق'') || '' في فرع '' || COALESCE(v_branch,'''') || '' تلقائياً الساعة '' || to_char(now() AT TIME ZONE ''Africa/Cairo'',''HH24:MI'') || '' دون عدّ الدرج — كُتب المبلغ المتوقع '' || to_char(v_expected,''FM999,999,990.00'') || ''، ويُعدّ الدرج عند فتح الوردية التالية وأي فرق يصلك.''');
  IF position('closing_cash = v_expected' in n) = 0 OR position('variance = 0, closing_diff_state' in n) = 0
     OR position('يُعدّ الدرج عند فتح الوردية التالية]' in n) = 0 OR position('دون عدّ الدرج' in n) = 0 THEN
    RAISE EXCEPTION '0344: run_shift_maintenance text not found — not patched';
  END IF;
  EXECUTE n;
END $$;
