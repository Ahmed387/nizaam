-- 0366 (owner 2026-12-10, «تسوية الوعاء» on إنستاباي: «record "v_a" is not assigned yet»): a bug of 0363.
--   check_treasury_balance read `v_a.branch_id` in `IF v_acc IS NULL OR v_a.branch_id IS NULL` — when the till row has
--   no number of the shared wallet (a count's shortage on the whole wallet, a voucher with the wallet only), `v_a` was
--   never filled and PL/pgSQL refuses to read a field of an unfilled record, even behind the OR. Every EXPENSE on a shared
--   wallet with no number failed since 0363. Now a boolean says «dedicated number» and `v_a` is read only after its SELECT.
--   Nothing else changes: same checks, same messages (whole wallet → `_spendable`, chosen number → `_vessel_number_balance`).
DO $patch$
DECLARE
  d text;
  old_decl text := $o$v_a record; v_wallet numeric;$o$;
  new_decl text := $n$v_a record; v_dedicated boolean := false; v_wallet numeric;$n$;
  old_blk text := $o$    IF v_acc IS NOT NULL THEN
      SELECT a.branch_id, a.holder_name, a.account_number INTO v_a FROM public.vessel_accounts a WHERE a.id = v_acc;
    END IF;
    IF v_acc IS NULL OR v_a.branch_id IS NULL THEN$o$;
  new_blk text := $n$    IF v_acc IS NOT NULL THEN
      SELECT a.branch_id, a.holder_name, a.account_number INTO v_a FROM public.vessel_accounts a WHERE a.id = v_acc;
      -- 0366: read v_a only after its SELECT (an unfilled record cannot be read, even behind an OR)
      v_dedicated := FOUND AND v_a.branch_id IS NOT NULL;
    END IF;
    IF NOT v_dedicated THEN$n$;
BEGIN
  d := pg_get_functiondef('public.check_treasury_balance()'::regprocedure);
  IF position('v_dedicated' IN d) > 0 THEN RETURN; END IF;
  IF position(old_decl IN d) = 0 OR position(old_blk IN d) = 0 THEN RAISE EXCEPTION '0366: check_treasury_balance text not found'; END IF;
  d := replace(replace(d, old_decl, new_decl), old_blk, new_blk);
  EXECUTE d;
END $patch$;
