-- 0330 (owner «نفذ» 2026-12-05 «عاوز التاريخ والوقت وما يخصهما في الصلاحيات افعلها للموظفين»): the date / hour rights that
-- were the owner's / manager's only can now be opened for ONE employee (per branch or every branch) by the company owner,
-- like the other owner-granted keys (0257 / 0303 / 0307). Four keys, card «التاريخ والوقت» in the permissions screen:
--   doc_backdate.create   — a document / movement on an earlier day: sale invoice (process_sale_full), purchase return
--                           (create_purchase_return), stock transfer (transfer_stock_multi_atomic), money transfer between
--                           branches (transfer_treasury_atomic) and between vessels (transfer_between_vessels).
--   doc_time.create       — the hour of a voucher / transfer (`_move_time_set`, 0328 doors *_at).
--   move_time.update      — «تعديل الساعة» of a till row (set_movement_time).
--   count_backdate.create — «تسوية الوعاء» on an earlier day or at a typed hour (submit_vessel_count).
-- The owner / manager (and super admin) keep every right as before (`can_datetime`); a future day or hour stays refused
-- for everybody. Nothing here moves money, documents or books.

-- 1) the four keys are owner-granted: only the employee's own rule counts; only the owner writes / copies them
DO $$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.perm_resolve(uuid, text, uuid)'::regprocedure);
  IF position('doc_backdate' IN d) = 0 THEN
    n := replace(d, $s$|contact_opening\.update)$' THEN$s$, $s$|contact_opening\.update|doc_backdate\.create|doc_time\.create|move_time\.update|count_backdate\.create)$' THEN$s$);
    IF n = d THEN RAISE EXCEPTION '0330: perm_resolve not the expected version'; END IF;
    EXECUTE n;
  END IF;
  FOREACH d IN ARRAY ARRAY[pg_get_functiondef('public.save_user_permissions(uuid, jsonb)'::regprocedure),
                          pg_get_functiondef('public.copy_user_permissions(uuid, uuid, boolean, boolean)'::regprocedure)] LOOP
    IF position('doc_backdate' IN d) > 0 THEN CONTINUE; END IF;
    n := replace(d, $s$|contact_opening\.|voucher_category\.)'$s$, $s$|contact_opening\.|voucher_category\.|doc_backdate\.|doc_time\.|move_time\.|count_backdate\.)'$s$);
    IF n = d THEN RAISE EXCEPTION '0330: save / copy_user_permissions not the expected version'; END IF;
    EXECUTE n;
  END LOOP;
END $$;

-- 2) one helper: the owner / manager / super admin always, anybody else with the key in that branch
CREATE OR REPLACE FUNCTION public.can_datetime(p_uid uuid, p_key text, p_branch uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT p_uid IS NOT NULL AND (public.is_owner(p_uid) OR public.is_admin(p_uid) OR public.is_super_admin(p_uid)
         OR public.perm_resolve(p_uid, p_key, p_branch))
$$;
REVOKE ALL ON FUNCTION public.can_datetime(uuid, text, uuid) FROM PUBLIC, anon, authenticated;

-- 3) the guards
DO $$
DECLARE d text; n text; a text; b text;
BEGIN
  -- sale invoice
  d := pg_get_functiondef('public.process_sale_full(uuid, uuid, numeric, numeric, numeric, text, numeric, text, jsonb, jsonb, numeric, numeric, date, text, text, numeric, text)'::regprocedure);
  IF position('doc_backdate' IN d) = 0 THEN
    a := $s$IF p_invoice_date IS NOT NULL AND p_invoice_date <> cairo_today() THEN$s$;
    b := $s$RAISE EXCEPTION 'تغيير تاريخ الفاتورة متاح لمدير النظام فقط';$s$;
    IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 OR position(b IN d) = 0 THEN RAISE EXCEPTION '0330: process_sale_full not the expected version'; END IF;
    n := replace(d, a, $s$IF p_invoice_date IS NOT NULL AND p_invoice_date <> cairo_today()
       AND (p_invoice_date > cairo_today() OR NOT public.can_datetime(auth.uid(), 'doc_backdate.create', p_branch_id)) THEN$s$);
    n := replace(n, b, $s$RAISE EXCEPTION 'تسجيل الفاتورة بتاريخ آخر يحتاج صلاحية «التاريخ والوقت» من صاحب الشركة، والتاريخ لا يكون في المستقبل';$s$);
    EXECUTE n;
  END IF;

  -- purchase return
  d := pg_get_functiondef('public.create_purchase_return(jsonb, jsonb)'::regprocedure);
  IF position('doc_backdate' IN d) = 0 THEN
    a := $s$IF NOT (public.is_admin(v_uid) OR public.is_super_admin(v_uid)) THEN
      RAISE EXCEPTION 'تسجيل مرتجع بتاريخ سابق متاح للإدارة فقط' USING ERRCODE = '42501';$s$;
    IF position(a IN d) = 0 THEN RAISE EXCEPTION '0330: create_purchase_return not the expected version'; END IF;
    EXECUTE replace(d, a, $s$IF NOT public.can_datetime(v_uid, 'doc_backdate.create', s.branch_id) THEN
      RAISE EXCEPTION 'تسجيل مرتجع بتاريخ سابق يحتاج صلاحية «التاريخ والوقت» من صاحب الشركة' USING ERRCODE = '42501';$s$);
  END IF;

  -- stock transfer
  d := pg_get_functiondef('public.transfer_stock_multi_atomic(uuid, uuid, jsonb, text, date)'::regprocedure);
  IF position('doc_backdate' IN d) = 0 THEN
    a := $s$IF v_date <> v_today AND NOT (public.is_admin(v_user) OR v_owner) THEN RAISE EXCEPTION 'تسجيل تحويل بتاريخ سابق متاح للإدارة فقط'; END IF;$s$;
    IF position(a IN d) = 0 THEN RAISE EXCEPTION '0330: transfer_stock_multi_atomic not the expected version'; END IF;
    EXECUTE replace(d, a, $s$IF v_date <> v_today AND NOT (v_owner OR public.can_datetime(v_user, 'doc_backdate.create', p_from_branch)) THEN RAISE EXCEPTION 'تسجيل تحويل بتاريخ سابق يحتاج صلاحية «التاريخ والوقت» من صاحب الشركة'; END IF;$s$);
  END IF;

  -- money transfer between branches
  d := pg_get_functiondef('public.transfer_treasury_atomic(uuid, uuid, numeric, text, text, numeric, text, text, boolean, date, text, text, numeric)'::regprocedure);
  IF position('doc_backdate' IN d) = 0 THEN
    a := $s$IF NOT (public.is_admin(v_user) OR v_owner) THEN RAISE EXCEPTION 'تاريخ قديم للمالك والمدير بس'; END IF;$s$;
    IF position(a IN d) = 0 THEN RAISE EXCEPTION '0330: transfer_treasury_atomic not the expected version'; END IF;
    EXECUTE replace(d, a, $s$IF NOT (v_owner OR public.can_datetime(v_user, 'doc_backdate.create', p_from_branch)) THEN RAISE EXCEPTION 'تحويل بتاريخ قديم يحتاج صلاحية «التاريخ والوقت» من صاحب الشركة'; END IF;$s$);
  END IF;

  -- between vessels
  d := pg_get_functiondef('public.transfer_between_vessels(uuid, text, text, numeric, text, numeric, date, text, text, text)'::regprocedure);
  IF position('doc_backdate' IN d) = 0 THEN
    a := $s$IF NOT (public.is_admin(v_uid) OR public.is_owner(v_uid) OR public.is_super_admin(v_uid)) THEN
      RAISE EXCEPTION 'تاريخ قديم للمالك والمدير بس';$s$;
    IF position(a IN d) = 0 THEN RAISE EXCEPTION '0330: transfer_between_vessels not the expected version'; END IF;
    EXECUTE replace(d, a, $s$IF NOT public.can_datetime(v_uid, 'doc_backdate.create', p_branch) THEN
      RAISE EXCEPTION 'تحويل بتاريخ قديم يحتاج صلاحية «التاريخ والوقت» من صاحب الشركة';$s$);
  END IF;

  -- vessel count on an earlier day / at a typed hour
  d := pg_get_functiondef('public.submit_vessel_count(uuid, text, numeric, text, date, text, uuid, text, time)'::regprocedure);
  IF position('count_backdate' IN d) = 0 THEN
    a := $s$IF NOT v_owner THEN RAISE EXCEPTION 'تسوية بتاريخ قديم للمالك بس'; END IF;$s$;
    b := $s$IF p_time IS NOT NULL AND NOT v_owner THEN RAISE EXCEPTION 'تحديد ساعة التسوية لصاحب الشركة فقط'; END IF;$s$;
    IF position(a IN d) = 0 OR position(b IN d) = 0 THEN RAISE EXCEPTION '0330: submit_vessel_count not the expected version'; END IF;
    n := replace(d, a, $s$IF NOT (v_owner OR public.perm_resolve(v_uid, 'count_backdate.create', p_branch)) THEN RAISE EXCEPTION 'تسوية بتاريخ قديم تحتاج صلاحية «التاريخ والوقت» من صاحب الشركة'; END IF;$s$);
    n := replace(n, b, $s$IF p_time IS NOT NULL AND NOT (v_owner OR public.perm_resolve(v_uid, 'count_backdate.create', p_branch)) THEN RAISE EXCEPTION 'تحديد ساعة التسوية يحتاج صلاحية «التاريخ والوقت» من صاحب الشركة'; END IF;$s$);
    EXECUTE n;
  END IF;
END $$;

-- 4) the hour of a voucher / transfer: the branch decides who may type it
-- SECURITY DEFINER: it reads the permission rules (not readable by the browser); it only checks and sets a
-- transaction-local hour for the rows the same call writes
CREATE OR REPLACE FUNCTION public._move_time_set(p_day date, p_time time, p_branch uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF p_time IS NULL THEN RETURN; END IF;
  IF NOT public.can_datetime(auth.uid(), 'doc_time.create', p_branch) THEN
    RAISE EXCEPTION 'تحديد ساعة الحركة يحتاج صلاحية «التاريخ والوقت» من صاحب الشركة' USING ERRCODE = '42501';
  END IF;
  IF ((coalesce(p_day, public.cairo_today()) + p_time) AT TIME ZONE 'Africa/Cairo') > now() + interval '1 minute' THEN
    RAISE EXCEPTION 'هذه الساعة لم تأتِ بعد';
  END IF;
  PERFORM set_config('app.move_time', p_time::text, true);
END $function$;
-- the 0328 form keeps working (no branch = the every-branch rule)
CREATE OR REPLACE FUNCTION public._move_time_set(p_day date, p_time time)
RETURNS void LANGUAGE sql SET search_path TO 'public' AS $$ SELECT public._move_time_set(p_day, p_time, NULL::uuid) $$;

CREATE OR REPLACE FUNCTION public.create_manual_voucher_at(p_branch_id uuid, p_type voucher_type, p_category_id uuid, p_amount numeric,
  p_payment_method text, p_reference_number text DEFAULT NULL, p_transferred_to text DEFAULT NULL, p_fee_amount numeric DEFAULT 0,
  p_party_type voucher_party_type DEFAULT NULL, p_party_id uuid DEFAULT NULL, p_party_name text DEFAULT NULL, p_description text DEFAULT NULL,
  p_voucher_date date DEFAULT NULL, p_transferred_from text DEFAULT NULL, p_time time DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE v uuid;
BEGIN
  PERFORM public._move_time_set(p_voucher_date, p_time, p_branch_id);
  v := public.create_manual_voucher(p_branch_id, p_type, p_category_id, p_amount, p_payment_method, p_reference_number, p_transferred_to,
         p_fee_amount, p_party_type, p_party_id, p_party_name, p_description, coalesce(p_voucher_date, public.cairo_today()), p_transferred_from);
  PERFORM set_config('app.move_time', '', true);
  RETURN v;
END $function$;

CREATE OR REPLACE FUNCTION public.transfer_between_vessels_at(p_branch uuid, p_from text, p_to text, p_amount numeric, p_fee_mode text DEFAULT 'none',
  p_fee_value numeric DEFAULT 0, p_date date DEFAULT NULL, p_notes text DEFAULT NULL, p_from_account text DEFAULT NULL, p_to_account text DEFAULT NULL,
  p_time time DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE v jsonb;
BEGIN
  PERFORM public._move_time_set(p_date, p_time, p_branch);
  v := public.transfer_between_vessels(p_branch, p_from, p_to, p_amount, p_fee_mode, p_fee_value, p_date, p_notes, p_from_account, p_to_account);
  PERFORM set_config('app.move_time', '', true);
  RETURN v;
END $function$;

CREATE OR REPLACE FUNCTION public.transfer_treasury_atomic_at(p_from_branch uuid, p_to_branch uuid, p_amount numeric, p_reason text,
  p_payment_method text DEFAULT 'cash', p_fee_amount numeric DEFAULT 0, p_reference_number text DEFAULT NULL, p_transfer_to_account text DEFAULT NULL,
  p_fee_actually_charged boolean DEFAULT true, p_date date DEFAULT NULL, p_transfer_from_account text DEFAULT NULL, p_fee_mode text DEFAULT NULL,
  p_fee_value numeric DEFAULT NULL, p_time time DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE v uuid;
BEGIN
  PERFORM public._move_time_set(p_date, p_time, p_from_branch);
  v := public.transfer_treasury_atomic(p_from_branch, p_to_branch, p_amount, p_reason, p_payment_method, p_fee_amount, p_reference_number,
         p_transfer_to_account, p_fee_actually_charged, p_date, p_transfer_from_account, p_fee_mode, p_fee_value);
  PERFORM set_config('app.move_time', '', true);
  RETURN v;
END $function$;

-- 5) «تعديل الساعة» of a till row: the owner, or whoever he opened it for in that row's branch
CREATE OR REPLACE FUNCTION public.set_movement_time(p_treasury_id uuid, p_time time)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE t public.treasury%ROWTYPE; v_at timestamptz; n int; v_uid uuid := auth.uid();
BEGIN
  SELECT * INTO t FROM public.treasury WHERE id = p_treasury_id AND tenant_id = public.current_tenant_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'الحركة غير موجودة'; END IF;
  IF NOT (public.is_owner(v_uid) OR public.perm_resolve(v_uid, 'move_time.update', t.branch_id)) THEN
    RAISE EXCEPTION 'تعديل ساعة الحركة يحتاج صلاحية «التاريخ والوقت» من صاحب الشركة' USING ERRCODE = '42501';
  END IF;
  PERFORM public.assert_access(t.branch_id, NULL);
  IF p_time IS NULL THEN RAISE EXCEPTION 'اكتب الساعة'; END IF;
  IF t.transaction_date IS NULL THEN RAISE EXCEPTION 'الحركة بلا تاريخ'; END IF;
  IF public.ledger_effective_date(t.tenant_id, t.transaction_date) <> t.transaction_date THEN RAISE EXCEPTION 'فترة هذه الحركة مقفولة'; END IF;
  IF EXISTS (SELECT 1 FROM public.vessel_counts vc JOIN public.vouchers v ON v.id = vc.voucher_id WHERE v.treasury_id = t.id) THEN
    RAISE EXCEPTION 'هذه حركة تسوية وعاء — عدّلها من «تعديل» التسوية';
  END IF;
  v_at := (t.transaction_date + p_time) AT TIME ZONE 'Africa/Cairo';
  IF v_at > now() + interval '1 minute' THEN RAISE EXCEPTION 'هذه الساعة لم تأتِ بعد'; END IF;
  UPDATE public.treasury s SET transaction_time = p_time
   WHERE s.tenant_id = t.tenant_id AND s.transaction_date = t.transaction_date AND s.category IS DISTINCT FROM 'إلغاء سند'
     AND (s.id = t.id OR (t.reference_id IS NOT NULL AND s.reference_id = t.reference_id));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('rows', n, 'at', v_at);
END $function$;

REVOKE ALL ON FUNCTION public._move_time_set(date, time, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._move_time_set(date, time, uuid) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('_move_time_set', '0330', 'checks «التاريخ والوقت» (doc_time.create) for the signed-in user and sets the transaction-local hour of the rows the *_at doors write')
ON CONFLICT (function_name) DO NOTHING;
