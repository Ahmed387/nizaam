-- 0339 checks (live, ONE call ending in RAISE; sequences saved in _seq and put back before the raise).
-- Live dry-run 2026-12-08:
--   * a number dedicated to شلبى (01032890092): a receipt on it from سكة → refused «الرقم … مخصص لفرع مكتب ومخزن شلبى»;
--     the same receipt in شلبى saves on the number; cancelling it passes (reversals are never stopped).
--   * a branch that is not the company's → refused.
--   * vessel_account_last_moves(NULL) as a branch employee (محمد طه): 9 numbers, 64 ms; per number in − out − fees =
--     its whole balance (01032890092: 193,299.98 − 174,953.98 − 7.50 = 18,338.50; instapay 01018232539 27,550;
--     د/نور 01066565891 −43,228 = money that came in on vodafone with no number).
SELECT count(*) = 1 AS has_column FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'vessel_accounts' AND column_name = 'branch_id';
SELECT count(*) = 0 AS all_shared_at_start FROM public.vessel_accounts WHERE branch_id IS NOT NULL;
SELECT count(*) = 1 AS guard_on FROM pg_trigger WHERE tgname = 'zzz_guard_treasury_account_branch';
SELECT count(*) = 1 AS reader_allowed FROM public.security_rpc_allowlist WHERE function_name = 'vessel_account_last_moves';
SELECT count(*) = 0 AS nothing_exposed FROM public.security_exposed_definer_functions();
