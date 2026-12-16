-- 0393 (owner 2026-12-16 «اللي اعطيه الصلاحية يبقى تمم تظهرله كل حاجة زى المالك الا لو طلبت»):
-- «حوالة بين حسابين» for whoever the owner opened `contact_transfer.create` for works like the owner's, in every branch where
-- that key is open for him (a branch the owner closes for him stays closed — perm_resolve's per-branch row wins):
--  1. `contact_transfer_branch_balances(contact)`: the account's balance in each branch he may read OR where his key is open
--     (contact_side_balances refused a branch he is not a member of, so a branch manager saw no balance / no branch).
--  2. `create_contact_transfer_x`: the request may come from a branch he is not a member of when his key is open there
--     (the same checks as assert_access except membership); a same-branch hawala in such a branch is written like
--     `_ct_execute` does (as the owner, then `created_by` = him). A request between two branches runs AT ONCE when he
--     also holds «يوافق على طلب فرع آخر» (`contact_transfer.update`) in the other branch — before, only the owner's did.

CREATE OR REPLACE FUNCTION public._ct_assert_open(p_branch uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_bt uuid; v_paused boolean;
BEGIN
  SELECT tenant_id, platform_paused INTO v_bt, v_paused FROM public.branches WHERE id = p_branch;
  IF v_bt IS NULL THEN RAISE EXCEPTION 'الفرع غير موجود' USING ERRCODE = 'P0002'; END IF;
  IF v_bt IS DISTINCT FROM public.current_tenant_id() THEN RAISE EXCEPTION 'غير مصرح: المستند يخص شركة أخرى' USING ERRCODE = '42501'; END IF;
  IF public.current_tenant_is_suspended() THEN RAISE EXCEPTION 'الشركة موقوفة — لا يمكن تنفيذ العملية' USING ERRCODE = '42501'; END IF;
  IF NOT public.device_session_ok() THEN RAISE EXCEPTION 'هذا الجهاز ليس من أجهزة الشركة — افتح النظام من جهاز مسجَّل' USING ERRCODE = '42501'; END IF;
  IF v_paused THEN RAISE EXCEPTION 'الفرع موقوف مؤقتاً من إدارة المنصة — لا يمكن تنفيذ العملية' USING ERRCODE = '42501'; END IF;
END $f$;
REVOKE ALL ON FUNCTION public._ct_assert_open(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.contact_transfer_branch_balances(p_contact uuid)
RETURNS TABLE(branch_id uuid, customer_balance numeric, supplier_balance numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
#variable_conflict use_column
DECLARE v_uid uuid := auth.uid(); v_t uuid := public.current_tenant_id(); v_all boolean; v_c boolean; v_s boolean;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.contacts c WHERE c.id = p_contact AND c.tenant_id = v_t) THEN RETURN; END IF;
  IF public.hidden_ref(p_contact) AND NOT public.hidden_none_for_me() THEN RETURN; END IF;
  v_all := public.is_owner(v_uid) OR public.is_admin(v_uid) OR public.is_super_admin(v_uid);
  v_c := public.ledger_can_see_side('customer');
  v_s := public.ledger_can_see_side('supplier');
  RETURN QUERY
  SELECT b.id,
         CASE WHEN v_c THEN coalesce((SELECT sb.balance FROM public.ledger_side_balances(v_t, b.id, p_contact) sb WHERE sb.side = 'customer'), 0) END,
         CASE WHEN v_s THEN coalesce((SELECT sb.balance FROM public.ledger_side_balances(v_t, b.id, p_contact) sb WHERE sb.side = 'supplier'), 0) END
    FROM public.branches b
   WHERE b.tenant_id = v_t AND NOT coalesce(b.is_system, false)
     AND (v_all OR public.user_reads_branch(v_uid, b.id) OR public.perm_resolve(v_uid, 'contact_transfer.create', b.id));
END $f$;
REVOKE ALL ON FUNCTION public.contact_transfer_branch_balances(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contact_transfer_branch_balances(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_contact_transfer_x(p_req_branch uuid, p_from_branch uuid, p_from uuid, p_from_side text, p_to_branch uuid, p_to uuid, p_to_side text, p_amount numeric, p_date date DEFAULT NULL::date, p_time time without time zone DEFAULT NULL::time without time zone, p_notes text DEFAULT NULL::text, p_method text DEFAULT NULL::text, p_from_account text DEFAULT NULL::text, p_to_account text DEFAULT NULL::text, p_reference text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_t uuid := public.current_tenant_id(); v_uid uuid := auth.uid(); f public.contacts%ROWTYPE; t public.contacts%ROWTYPE;
  v_amt numeric := round(p_amount, 2); v_day date := coalesce(p_date, public.cairo_today()); v_num text; v_id uuid; v_other uuid;
  v_m text := nullif(btrim(coalesce(p_method, '')), ''); v_owner boolean; v_member boolean; v_old text; v_res jsonb;
BEGIN
  IF NOT public.tenant_feature_allowed(public.current_tenant_id(), 'contact_transfer') THEN
    RAISE EXCEPTION 'الحوالة بين حسابين غير مشمولة في اشتراك الشركة';
  END IF;
  IF v_uid IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  IF p_req_branch IS NULL OR p_req_branch NOT IN (p_from_branch, p_to_branch) THEN RAISE EXCEPTION 'الطلب يُعمل من أحد الفرعين'; END IF;
  v_owner := public.is_owner(v_uid);
  IF NOT (v_owner OR public.perm_resolve(v_uid, 'contact_transfer.create', p_req_branch)) THEN
    RAISE EXCEPTION 'الحوالة بين حسابين تحتاج صلاحية من صاحب الشركة (الإعدادات ← الموظفين ← «حوالة بين حسابين»)' USING ERRCODE = '42501';
  END IF;
  -- 0393: his key open in that branch is enough, like the owner (membership is not needed)
  v_member := v_owner OR public.user_in_branch(v_uid, p_req_branch);
  IF v_member THEN PERFORM public.assert_access(p_req_branch, NULL); ELSE PERFORM public._ct_assert_open(p_req_branch); END IF;
  IF p_from_branch IS NOT DISTINCT FROM p_to_branch THEN
    IF v_member THEN
      RETURN public.create_contact_transfer(p_from_branch, p_from, p_from_side, p_to, p_to_side, p_amount, p_date, p_time, p_notes, p_method,
                                            p_from_account, p_to_account, p_reference);
    END IF;
    v_old := public._ct_as_owner(v_t);
    v_res := public.create_contact_transfer(p_from_branch, p_from, p_from_side, p_to, p_to_side, p_amount, p_date, p_time, p_notes, p_method,
                                            p_from_account, p_to_account, p_reference);
    PERFORM set_config('request.jwt.claims', v_old, true);
    UPDATE public.contact_transfers SET created_by = v_uid WHERE id = (v_res->>'id')::uuid;
    UPDATE public.vouchers SET created_by = v_uid WHERE id IN ((v_res->>'from_voucher_id')::uuid, (v_res->>'to_voucher_id')::uuid);
    RETURN v_res;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_from_branch AND tenant_id = v_t)
     OR NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_to_branch AND tenant_id = v_t) THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  IF p_from_side NOT IN ('customer', 'supplier') OR p_to_side NOT IN ('customer', 'supplier') THEN RAISE EXCEPTION 'اختر نوع الحساب: عميل أم مورد'; END IF;
  IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'يجب أن يكون المبلغ أكبر من صفر'; END IF;
  IF v_day < DATE '2026-01-01' OR v_day > public.cairo_today() THEN RAISE EXCEPTION 'يجب أن يكون التاريخ في 2026 وألا يكون في المستقبل'; END IF;
  IF v_m IS NULL OR v_m = 'hawala' OR NOT public.vessel_is_known(v_t, v_m) THEN RAISE EXCEPTION 'اختر طريقة الدفع التي دفع بها'; END IF;
  SELECT * INTO f FROM public.contacts WHERE id = p_from AND tenant_id = v_t AND NOT coalesce(is_archived, false);
  IF NOT FOUND THEN RAISE EXCEPTION 'الحساب المحوِّل غير موجود'; END IF;
  SELECT * INTO t FROM public.contacts WHERE id = p_to AND tenant_id = v_t AND NOT coalesce(is_archived, false);
  IF NOT FOUND THEN RAISE EXCEPTION 'الحساب المحوَّل له غير موجود'; END IF;
  IF f.id = t.id THEN RAISE EXCEPTION 'اختر حسابين مختلفين'; END IF;
  IF f.type::text NOT IN (p_from_side, 'both') THEN RAISE EXCEPTION '«%» غير مسجّل ك%', f.name, CASE p_from_side WHEN 'customer' THEN 'عميل' ELSE 'مورد' END; END IF;
  IF t.type::text NOT IN (p_to_side, 'both') THEN RAISE EXCEPTION '«%» غير مسجّل ك%', t.name, CASE p_to_side WHEN 'customer' THEN 'عميل' ELSE 'مورد' END; END IF;
  IF public._contact_transfer_category(v_t, 'receipt', p_from_side) IS NULL OR public._contact_transfer_category(v_t, 'payment', p_to_side) IS NULL THEN
    RAISE EXCEPTION 'تصنيفات الحوالة غير موجودة (تحصيل العملاء / مقبوضات من موردين / مدفوعات موردين / مدفوعات لعملاء)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.transfer_fees WHERE tenant_id = v_t AND payment_method = 'hawala') THEN
    INSERT INTO public.transfer_fees (tenant_id, payment_method, fee_type, fee_value, is_enabled, label, kind, show_in_payments)
    VALUES (v_t, 'hawala', 'fixed', 0, true, 'حوالات بين الحسابات', 'virtual', false);
  END IF;
  v_num := 'HW' || lpad(nextval('public.contact_transfer_seq')::text, 5, '0');
  INSERT INTO public.contact_transfers (tenant_id, branch_id, to_branch_id, requested_branch_id, transfer_number, transfer_date, transfer_time,
         from_contact_id, from_side, to_contact_id, to_side, amount, notes, created_by, pay_method, pay_from_account, pay_to_account, pay_reference, approval_status)
  VALUES (v_t, p_from_branch, p_to_branch, p_req_branch, v_num, v_day, p_time, f.id, p_from_side, t.id, p_to_side, v_amt,
          nullif(btrim(coalesce(p_notes, '')), ''), v_uid, v_m, nullif(btrim(coalesce(p_from_account, '')), ''),
          nullif(btrim(coalesce(p_to_account, '')), ''), nullif(btrim(coalesce(p_reference, '')), ''), 'pending')
  RETURNING id INTO v_id;
  v_other := CASE WHEN p_req_branch = p_from_branch THEN p_to_branch ELSE p_from_branch END;
  -- 0393: «يوافق على طلب فرع آخر» open for him in the other branch = runs at once, like the owner's
  IF v_owner OR public.perm_resolve(v_uid, 'contact_transfer.update', v_other) THEN
    PERFORM public._ct_execute(v_id, v_uid);
    RETURN jsonb_build_object('id', v_id, 'transfer_number', v_num, 'approval_status', 'approved');
  END IF;
  PERFORM public._ct_notify(v_id, v_other, 'طلب حوالة ' || v_num || ' محتاج موافقتك',
          '«' || f.name || '» حوّل لـ«' || t.name || '» ' || v_amt || ' — من ' || (SELECT name FROM public.branches WHERE id = p_req_branch));
  RETURN jsonb_build_object('id', v_id, 'transfer_number', v_num, 'approval_status', 'pending');
END $function$;
