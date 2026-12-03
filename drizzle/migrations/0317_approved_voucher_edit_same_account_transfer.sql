-- 0317 (owner «نفذ» 2026-12-03)
-- 1) «ليس لديك صلاحية لتعديل السند» / «تحتاج صلاحية payment_vouchers.delete» when the OWNER approved an employee's voucher edit: since 0256 an approved edit runs
--    under the requester's name (`process_approval_request` sets the sub + `app.approved_edit`), and `edit_voucher` still had
--    its old role check (admin / branch manager) — a warehouse employee's approved request always failed. An edit the owner
--    approved passes that check (the owner gate is `apply_document_edit` → `doc_edit_is_direct`).
-- 2) A branch money transfer whose «من حساب» and «على حساب» are the SAME vessel account (same number): the money never left
--    that account — no commission, and it is not counted against the account's daily / monthly limit. The vessel balance
--    check and the receiving branch's «استلام» stay.

-- an edit the owner approved is being applied right now (set by process_approval_request, checked against the pending request)
CREATE OR REPLACE FUNCTION public._owner_approved_edit()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT nullif(current_setting('app.approved_edit', true), '') IS NOT NULL AND public.doc_edit_is_direct();
$f$;
REVOKE ALL ON FUNCTION public._owner_approved_edit() FROM PUBLIC, anon, authenticated;

DO $v$
DECLARE d text := pg_get_functiondef('public.edit_voucher(uuid,uuid,numeric,text,date,voucher_party_type,uuid,text,text,text,text,text,numeric,text)'::regprocedure);
  a text := '    OR is_super_admin(auth.uid())
  ) THEN
    RAISE EXCEPTION ''ليس لديك صلاحية لتعديل السند'';';
  b text := '    OR is_super_admin(auth.uid())
    OR public._owner_approved_edit()   -- 0317: the owner approved this edit
  ) THEN
    RAISE EXCEPTION ''ليس لديك صلاحية لتعديل السند'';';
BEGIN
  IF position('0317' IN d) > 0 THEN RETURN; END IF;
  IF position(a IN d) = 0 THEN RAISE EXCEPTION '0317: edit_voucher is not the expected version'; END IF;
  EXECUTE replace(d, a, b);
END $v$;

-- the steps inside an approved edit (cancel the old voucher, write the new one) check the requester's own switches too:
-- the owner's approval covers them; branch / company / suspension checks stay
DO $a$
DECLARE d text := pg_get_functiondef('public.assert_access(uuid,text)'::regprocedure);
  a text := '    IF p_permission IS NOT NULL AND NOT public.perm_resolve(v_uid, p_permission, p_branch_id) THEN';
  b text := '    IF p_permission IS NOT NULL AND NOT public.perm_resolve(v_uid, p_permission, p_branch_id) AND NOT public._owner_approved_edit() THEN   -- 0317';
BEGIN
  IF position('0317' IN d) > 0 THEN RETURN; END IF;
  IF position(a IN d) = 0 THEN RAISE EXCEPTION '0317: assert_access is not the expected version'; END IF;
  EXECUTE replace(d, a, b);
END $a$;
DO $r$
DECLARE d text := pg_get_functiondef('public.require_switch(text,uuid,text)'::regprocedure);
  a text := '  IF NOT public.perm_resolve(auth.uid(), p_key, p_branch) THEN';
  b text := '  IF NOT public.perm_resolve(auth.uid(), p_key, p_branch) AND NOT public._owner_approved_edit() THEN   -- 0317';
BEGIN
  IF position('0317' IN d) > 0 THEN RETURN; END IF;
  IF position(a IN d) = 0 THEN RAISE EXCEPTION '0317: require_switch is not the expected version'; END IF;
  EXECUTE replace(d, a, b);
END $r$;

-- the two sides of a transfer are the same vessel account (same number)
CREATE OR REPLACE FUNCTION public.same_vessel_account(p_from text, p_to text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $f$
  SELECT coalesce(nullif(public.vessel_account_key(p_from), ''), '#') = coalesce(nullif(public.vessel_account_key(p_to), ''), '$');
$f$;

CREATE OR REPLACE FUNCTION public.vessel_account_sent(p_account uuid, p_from date, p_to date)
RETURNS numeric LANGUAGE sql STABLE SET search_path TO 'public' AS $function$
  SELECT coalesce(sum(t.amount), 0) FROM treasury t
   WHERE t.vessel_account_id = p_account AND t.type = 'expense' AND NOT coalesce(t.is_fee, false)
     AND t.category IS DISTINCT FROM 'إلغاء سند'
     AND t.transaction_date BETWEEN p_from AND p_to
     AND NOT public._treasury_is_cancelled(t.id)
     AND NOT (t.category = 'transfer' AND public.same_vessel_account(t.transfer_from_account, t.transfer_to_account))   -- 0317
$function$;

DO $l$
DECLARE d text := pg_get_functiondef('public.trg_treasury_account_limit()'::regprocedure);
  a text := '     OR NEW.category = ''إلغاء سند'' THEN RETURN NEW; END IF;';
  b text := '     OR NEW.category = ''إلغاء سند''
     OR (NEW.category = ''transfer'' AND public.same_vessel_account(NEW.transfer_from_account, NEW.transfer_to_account)) THEN RETURN NEW; END IF;   -- 0317';
BEGIN
  IF position('0317' IN d) > 0 THEN RETURN; END IF;
  IF position(a IN d) = 0 THEN RAISE EXCEPTION '0317: trg_treasury_account_limit is not the expected version'; END IF;
  EXECUTE replace(d, a, b);
END $l$;

DO $t$
DECLARE d text := pg_get_functiondef('public.transfer_treasury_atomic(uuid,uuid,numeric,text,text,numeric,text,text,boolean,date,text,text,numeric)'::regprocedure);
  a text := '  IF p_fee_mode IS NOT NULL THEN
    IF p_fee_mode NOT IN';
  b text := '  -- 0317: the same vessel account on both sides = no commission
  IF public.same_vessel_account(p_transfer_from_account, p_transfer_to_account) THEN
    p_fee_mode := ''none''; p_fee_value := 0; p_fee_amount := 0;
  END IF;
  IF p_fee_mode IS NOT NULL THEN
    IF p_fee_mode NOT IN';
BEGIN
  IF position('0317' IN d) > 0 THEN RETURN; END IF;
  IF position(a IN d) = 0 THEN RAISE EXCEPTION '0317: transfer_treasury_atomic is not the expected version'; END IF;
  EXECUTE replace(d, a, b);
END $t$;

REVOKE ALL ON FUNCTION public.same_vessel_account(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.same_vessel_account(text, text) TO authenticated;
DO $chk$
BEGIN
  IF EXISTS (SELECT 1 FROM public.security_exposed_definer_functions()) THEN RAISE EXCEPTION '0317: exposed'; END IF;
END $chk$;
