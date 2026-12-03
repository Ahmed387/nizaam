-- 0312 — «أرصدة الخزينة والأوعية» is a permission (owner 2026-12-03: «انا عطيت الموظف دة الصلاحيات وبردوا قافل كارت الرصيد
--        و كارت الاوعية و الكروت التانية» — ا/محمد طه, أمين مخازن, شلبى).
-- Before: the treasury page showed the balance card, the vessels card and the period cards only to admin / branch manager /
-- viewer BY ROLE (Treasury.tsx canSeeBalances), so no permission the owner opened could show them.
-- Now: key `treasury_balances.view` — on by default for the branch manager (and the owner / admin always, and viewers),
-- off for the other roles; the owner opens it per person / branch / role from settings → الموظفين. Same default in the
-- app (DEFAULT_ROLE_PERMISSIONS: branch_manager gets every branch key) and here.
DO $$
DECLARE d text := pg_get_functiondef('public.role_permission_default(text,text)'::regprocedure);
BEGIN
  IF position('treasury_balances.view' IN d) > 0 THEN RETURN; END IF;
  IF (SELECT count(*) FROM regexp_matches(d, '''vessel_counts\.create''', 'g')) <> 1 THEN RAISE EXCEPTION '0312: role_permission_default not the expected version'; END IF;
  EXECUTE replace(d, '''vessel_counts.create''', '''vessel_counts.create'',''treasury_balances.view''');
END $$;
