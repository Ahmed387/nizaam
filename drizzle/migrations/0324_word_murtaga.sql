-- 0324 (owner 2026-12-04 «غير كلمة المردود دي وخليها المرتجع في السيستم كله»): the server's own texts say «مرتجع».
-- Text only: the «فحص السيستم» line («مدفوع … / مرتجع …») and the default chart of accounts of a NEW company
-- («مرتجعات المبيعات»). No table data had the word (accounts, voucher items, till, vouchers, journal: 0 rows).
DO $m$
DECLARE d text; f regprocedure;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.system_integrity_audit(uuid)'::regprocedure, 'public.seed_default_chart_of_accounts(uuid)'::regprocedure] LOOP
    d := pg_get_functiondef(f);
    IF position('مردود' IN d) = 0 THEN RAISE EXCEPTION '0324: word not found in %', f; END IF;
    EXECUTE replace(d, 'مردود', 'مرتجع');
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public' AND p.prosrc LIKE '%مردود%') THEN
    RAISE EXCEPTION '0324: the word is still in a function';
  END IF;
END $m$;
