-- 0333 «حوالة بين حسابين» (owner «نفذ» 2026-12-05: «عميل لنا عنده فلوس حول لمورد له عندنا فلوس ومفيش حاجة اتاثرت من الاوعية ولا ليمت
-- ولا اي حاجة غير الدفاتر»، «كل العملاء والموردين يظهروا في البحث لان ممكن مورد يبعت لعميل والعكس»، «لمن اعطي له الصلاحية»).
-- One account PAID another account directly, on our behalf: the payer's account is credited (as if he paid us) and the receiver's
-- account is debited (as if we paid him). No till, no wallet, no limit, no profit moves:
--   * two ordinary vouchers in ONE branch, both in the book vessel «حوالات بين الحسابات» (transfer_fees.kind 'virtual', hidden from
--     the payment pickers) — a receipt from the payer + a payment to the receiver, same amount, same moment → the vessel nets 0;
--   * the ledger takes both like any contact money (Dr 1110 / Cr 1200|2100 … Dr 2100|1200 / Cr 1110 → 1110 nets 0);
--   * vouchers flow_class 'internal' (outside the collections / payments cards); no vessel number → no limit.
-- Sides: customer → receipt «تحصيل أقساط عملاء», supplier → receipt «مقبوضات من موردين»; to a supplier → «مدفوعات موردين», to a
-- customer → «مرتجعات للعملاء» or the company's own «… لعملاء» payment category.
-- Permission `contact_transfer.create` is OWNER-GRANTED (like 0330): the owner always, anybody else only when the owner opens it for
-- him (per branch or every branch). The same key cancels (on the original day, both vouchers together).
-- Rows in `contact_transfers` (HW#####), read-only for the browser, cancel-only.
-- How the payer really paid the receiver (owner 2026-12-05 «تضيف طريقة الدفع والمرفق … ارقام المحول والعملية تكون اختياري»):
-- `pay_method` (required: cash or any vessel of the company), the number paid from / to and the operation number (optional) —
-- information only, written on the transfer and its two vouchers; the receipt is attached to both vouchers by the screen.

-- 1) the book vessel, per company
INSERT INTO public.transfer_fees (tenant_id, payment_method, fee_type, fee_value, is_enabled, label, kind, show_in_payments)
SELECT t.id, 'hawala', 'fixed', 0, true, 'حوالات بين الحسابات', 'virtual', false
  FROM public.tenants t
 WHERE NOT EXISTS (SELECT 1 FROM public.transfer_fees f WHERE f.tenant_id = t.id AND f.payment_method = 'hawala');

-- 2) the record
CREATE SEQUENCE IF NOT EXISTS public.contact_transfer_seq;
CREATE TABLE IF NOT EXISTS public.contact_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  transfer_number text NOT NULL,
  transfer_date date NOT NULL,
  transfer_time time,
  pay_method text NOT NULL DEFAULT 'cash',
  pay_from_account text,
  pay_to_account text,
  pay_reference text,
  from_contact_id uuid NOT NULL REFERENCES public.contacts(id),
  from_side text NOT NULL CHECK (from_side IN ('customer', 'supplier')),
  to_contact_id uuid NOT NULL REFERENCES public.contacts(id),
  to_side text NOT NULL CHECK (to_side IN ('customer', 'supplier')),
  amount numeric NOT NULL CHECK (amount > 0),
  notes text,
  from_voucher_id uuid REFERENCES public.vouchers(id),
  to_voucher_id uuid REFERENCES public.vouchers(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by uuid,
  cancelled_at timestamptz,
  cancel_reason text,
  UNIQUE (tenant_id, transfer_number)
);
CREATE INDEX IF NOT EXISTS contact_transfers_from_idx ON public.contact_transfers (from_contact_id);
CREATE INDEX IF NOT EXISTS contact_transfers_to_idx ON public.contact_transfers (to_contact_id);
CREATE INDEX IF NOT EXISTS contact_transfers_branch_idx ON public.contact_transfers (branch_id, transfer_date);
ALTER TABLE public.contact_transfers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contact_transfers FROM anon, authenticated;
GRANT SELECT ON public.contact_transfers TO authenticated;
DROP POLICY IF EXISTS ct_read ON public.contact_transfers;
CREATE POLICY ct_read ON public.contact_transfers FOR SELECT TO authenticated USING (
  (SELECT public.is_super_admin((SELECT auth.uid())))
  OR (tenant_id = (SELECT public.current_tenant_id()) AND (
        (SELECT public.is_admin((SELECT auth.uid()))) OR (SELECT public.is_owner((SELECT auth.uid())))
        OR (SELECT public.has_role((SELECT auth.uid()), 'viewer'::app_role))
        OR branch_id = ANY ((SELECT public.my_branch_ids())::uuid[]))));
DROP POLICY IF EXISTS branch_paused_read ON public.contact_transfers;
CREATE POLICY branch_paused_read ON public.contact_transfers AS RESTRICTIVE FOR SELECT TO authenticated USING (
  branch_id IS NULL OR NOT (branch_id = ANY ((SELECT public.paused_branch_ids())::uuid[]))
  OR (SELECT public.is_super_admin((SELECT auth.uid()))) OR (SELECT (public.is_admin((SELECT auth.uid())) OR public.is_owner((SELECT auth.uid())))));
DROP POLICY IF EXISTS suspended_block_write ON public.contact_transfers;
CREATE POLICY suspended_block_write ON public.contact_transfers AS RESTRICTIVE FOR ALL TO authenticated USING (
  (SELECT public.is_super_admin((SELECT auth.uid()))) OR NOT (SELECT public.current_tenant_is_suspended()));
DROP TRIGGER IF EXISTS zz_block_hard_delete ON public.contact_transfers;
CREATE TRIGGER zz_block_hard_delete BEFORE DELETE ON public.contact_transfers FOR EACH ROW EXECUTE FUNCTION public.block_hard_delete();

-- 3) owner-granted key (only the employee's own rule counts; only the owner writes / copies it)
DO $$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.perm_resolve(uuid, text, uuid)'::regprocedure);
  IF position('contact_transfer' IN d) = 0 THEN
    n := replace(d, $s$|count_backdate\.create)$' THEN$s$, $s$|count_backdate\.create|contact_transfer\.create)$' THEN$s$);
    IF n = d THEN RAISE EXCEPTION '0333: perm_resolve not the expected version'; END IF;
    EXECUTE n;
  END IF;
  FOREACH d IN ARRAY ARRAY[pg_get_functiondef('public.save_user_permissions(uuid, jsonb)'::regprocedure),
                          pg_get_functiondef('public.copy_user_permissions(uuid, uuid, boolean, boolean)'::regprocedure)] LOOP
    IF position('contact_transfer' IN d) > 0 THEN CONTINUE; END IF;
    n := replace(d, $s$|count_backdate\.)'$s$, $s$|count_backdate\.|contact_transfer\.)'$s$);
    IF n = d THEN RAISE EXCEPTION '0333: save / copy_user_permissions not the expected version'; END IF;
    EXECUTE n;
  END LOOP;
  -- the two vouchers are written by the transfer itself: its own key replaces the receipt / payment voucher keys
  d := pg_get_functiondef('public.create_manual_voucher(uuid, voucher_type, uuid, numeric, text, text, text, numeric, voucher_party_type, uuid, text, text, date, text)'::regprocedure);
  IF position('app.contact_transfer_op' IN d) = 0 THEN
    n := replace(d, $s$IF NOT public.perm_resolve(auth.uid(), CASE WHEN p_type = 'receipt' THEN 'receipt_vouchers.create' ELSE 'payment_vouchers.create' END, p_branch_id) THEN$s$,
                    $s$IF coalesce(current_setting('app.contact_transfer_op', true), '') <> '1'
     AND NOT public.perm_resolve(auth.uid(), CASE WHEN p_type = 'receipt' THEN 'receipt_vouchers.create' ELSE 'payment_vouchers.create' END, p_branch_id) THEN$s$);
    IF n = d THEN RAISE EXCEPTION '0333: create_manual_voucher not the expected version'; END IF;
    EXECUTE n;
  END IF;
END $$;

-- 4) category of each side
CREATE OR REPLACE FUNCTION public._contact_transfer_category(p_tenant uuid, p_type text, p_side text)
RETURNS uuid LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT c.id FROM public.voucher_categories c
   WHERE c.tenant_id = p_tenant AND coalesce(c.is_active, true) AND c.type::text = p_type
     AND (c.system_key = CASE WHEN p_type = 'receipt' AND p_side = 'customer' THEN 'installment'
                              WHEN p_type = 'payment' AND p_side = 'supplier' THEN 'supplier_payment'
                              WHEN p_type = 'payment' AND p_side = 'customer' THEN 'customer_return' END
          OR public.voucher_category_party_rule(c.id) = p_side)
   ORDER BY (c.system_key IS NOT NULL) DESC, coalesce(c.is_system, false) DESC, c.name
   LIMIT 1
$$;
REVOKE ALL ON FUNCTION public._contact_transfer_category(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- 5) make one
CREATE OR REPLACE FUNCTION public.create_contact_transfer(p_branch uuid, p_from uuid, p_from_side text, p_to uuid, p_to_side text,
  p_amount numeric, p_date date DEFAULT NULL, p_time time DEFAULT NULL, p_notes text DEFAULT NULL,
  p_method text DEFAULT NULL, p_from_account text DEFAULT NULL, p_to_account text DEFAULT NULL, p_reference text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid := public.current_tenant_id(); v_uid uuid := auth.uid(); f public.contacts%ROWTYPE; t public.contacts%ROWTYPE;
  v_amt numeric := round(p_amount, 2); v_day date := coalesce(p_date, public.cairo_today()); v_cat_from uuid; v_cat_to uuid;
  v_num text; v_desc text; v_fv uuid; v_tv uuid; v_id uuid; v_note text := nullif(btrim(coalesce(p_notes, '')), '');
  v_m text := nullif(btrim(coalesce(p_method, '')), ''); v_mlabel text;
  v_fa text := nullif(btrim(coalesce(p_from_account, '')), ''); v_ta text := nullif(btrim(coalesce(p_to_account, '')), '');
  v_ref text := nullif(btrim(coalesce(p_reference, '')), '');
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  PERFORM public.assert_access(p_branch, NULL);
  IF NOT (public.is_owner(v_uid) OR public.perm_resolve(v_uid, 'contact_transfer.create', p_branch)) THEN
    RAISE EXCEPTION 'الحوالة بين حسابين تحتاج صلاحية من صاحب الشركة (الإعدادات ← الموظفين ← «حوالة بين حسابين»)' USING ERRCODE = '42501';
  END IF;
  IF p_from_side NOT IN ('customer', 'supplier') OR p_to_side NOT IN ('customer', 'supplier') THEN RAISE EXCEPTION 'اختر نوع الحساب: عميل أم مورد'; END IF;
  IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'يجب أن يكون المبلغ أكبر من صفر'; END IF;
  IF v_day < DATE '2026-01-01' OR v_day > public.cairo_today() THEN RAISE EXCEPTION 'يجب أن يكون التاريخ في 2026 وألا يكون في المستقبل'; END IF;
  IF v_m IS NULL OR v_m = 'hawala' OR NOT public.vessel_is_known(v_t, v_m) THEN RAISE EXCEPTION 'اختر طريقة الدفع التي دفع بها'; END IF;
  v_mlabel := CASE v_m WHEN 'cash' THEN 'نقدي' WHEN 'vodafone' THEN 'فودافون كاش' WHEN 'instapay' THEN 'إنستاباي' WHEN 'bank' THEN 'تحويل بنكي' END;
  v_mlabel := coalesce((SELECT nullif(label, '') FROM public.transfer_fees WHERE tenant_id = v_t AND payment_method = v_m LIMIT 1), v_mlabel, v_m);
  SELECT * INTO f FROM public.contacts WHERE id = p_from AND tenant_id = v_t AND NOT coalesce(is_archived, false);
  IF NOT FOUND THEN RAISE EXCEPTION 'الحساب المحوِّل غير موجود'; END IF;
  SELECT * INTO t FROM public.contacts WHERE id = p_to AND tenant_id = v_t AND NOT coalesce(is_archived, false);
  IF NOT FOUND THEN RAISE EXCEPTION 'الحساب المحوَّل له غير موجود'; END IF;
  IF f.id = t.id THEN RAISE EXCEPTION 'اختر حسابين مختلفين'; END IF;
  IF f.type::text NOT IN (p_from_side, 'both') THEN RAISE EXCEPTION '«%» غير مسجّل ك%', f.name, CASE p_from_side WHEN 'customer' THEN 'عميل' ELSE 'مورد' END; END IF;
  IF t.type::text NOT IN (p_to_side, 'both') THEN RAISE EXCEPTION '«%» غير مسجّل ك%', t.name, CASE p_to_side WHEN 'customer' THEN 'عميل' ELSE 'مورد' END; END IF;
  v_cat_from := public._contact_transfer_category(v_t, 'receipt', p_from_side);
  v_cat_to := public._contact_transfer_category(v_t, 'payment', p_to_side);
  IF v_cat_from IS NULL OR v_cat_to IS NULL THEN RAISE EXCEPTION 'تصنيفات الحوالة غير موجودة (تحصيل العملاء / مقبوضات من موردين / مدفوعات موردين / مدفوعات لعملاء)'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.transfer_fees WHERE tenant_id = v_t AND payment_method = 'hawala') THEN
    INSERT INTO public.transfer_fees (tenant_id, payment_method, fee_type, fee_value, is_enabled, label, kind, show_in_payments)
    VALUES (v_t, 'hawala', 'fixed', 0, true, 'حوالات بين الحسابات', 'virtual', false);
  END IF;

  v_num := 'HW' || lpad(nextval('public.contact_transfer_seq')::text, 5, '0');
  v_desc := 'حوالة ' || v_num || ': «' || f.name || '» حوّل لـ«' || t.name || '» ' || v_amt || ' — ' || v_mlabel
            || coalesce(' من ' || v_fa, '') || coalesce(' إلى ' || v_ta, '') || coalesce(' — عملية ' || v_ref, '') || coalesce(' — ' || v_note, '');
  PERFORM set_config('app.contact_transfer_op', '1', true);
  v_fv := public.create_manual_voucher_at(p_branch, 'receipt', v_cat_from, v_amt, 'hawala', coalesce(v_ref, v_num), coalesce(v_ta, 'حوالة'), 0,
            p_from_side::voucher_party_type, f.id, f.name, v_desc, v_day, coalesce(v_fa, 'حوالة'), p_time);
  v_tv := public.create_manual_voucher_at(p_branch, 'payment', v_cat_to, v_amt, 'hawala', coalesce(v_ref, v_num), coalesce(v_ta, 'حوالة'), 0,
            p_to_side::voucher_party_type, t.id, t.name, v_desc, v_day, coalesce(v_fa, 'حوالة'), p_time);
  PERFORM set_config('app.contact_transfer_op', '', true);
  UPDATE public.vouchers SET flow_class = 'internal' WHERE id IN (v_fv, v_tv);

  INSERT INTO public.contact_transfers (tenant_id, branch_id, transfer_number, transfer_date, transfer_time, from_contact_id, from_side,
                                        to_contact_id, to_side, amount, notes, from_voucher_id, to_voucher_id, created_by,
                                        pay_method, pay_from_account, pay_to_account, pay_reference)
  VALUES (v_t, p_branch, v_num, v_day, p_time, f.id, p_from_side, t.id, p_to_side, v_amt, v_note, v_fv, v_tv, v_uid, v_m, v_fa, v_ta, v_ref)
  RETURNING id INTO v_id;

  PERFORM public.ledger_refresh_contact(f.id);
  PERFORM public.ledger_refresh_contact(t.id);
  PERFORM public.ledger_gl_sync(v_t, f.id, NULL);
  PERFORM public.ledger_gl_sync(v_t, t.id, NULL);
  RETURN jsonb_build_object('id', v_id, 'transfer_number', v_num, 'from_voucher_id', v_fv, 'to_voucher_id', v_tv);
END $function$;

-- 6) cancel one (both vouchers, on their own day)
CREATE OR REPLACE FUNCTION public.cancel_contact_transfer(p_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE r public.contact_transfers%ROWTYPE; v_uid uuid := auth.uid(); v_why text := nullif(btrim(coalesce(p_reason, '')), ''); tr uuid;
BEGIN
  SELECT * INTO r FROM public.contact_transfers WHERE id = p_id AND tenant_id = public.current_tenant_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الحوالة غير موجودة'; END IF;
  PERFORM public.assert_access(r.branch_id, NULL);
  IF NOT (public.is_owner(v_uid) OR public.perm_resolve(v_uid, 'contact_transfer.create', r.branch_id)) THEN
    RAISE EXCEPTION 'إلغاء الحوالة يحتاج صلاحية «حوالة بين حسابين» من صاحب الشركة' USING ERRCODE = '42501';
  END IF;
  IF r.status <> 'active' THEN RAISE EXCEPTION 'الحوالة ملغاة بالفعل'; END IF;
  IF v_why IS NULL THEN RAISE EXCEPTION 'اكتب سبب الإلغاء'; END IF;
  PERFORM set_config('app.contact_transfer_op', '1', true);
  FOR tr IN SELECT v.treasury_id FROM public.vouchers v WHERE v.id IN (r.from_voucher_id, r.to_voucher_id) AND v.status::text = 'active' LOOP
    PERFORM public.till_cancel_on_original_date(tr, 'إلغاء الحوالة ' || r.transfer_number || ': ' || v_why);
  END LOOP;
  UPDATE public.contact_transfers SET status = 'cancelled', cancelled_by = v_uid, cancelled_at = now(), cancel_reason = v_why WHERE id = r.id;
  PERFORM set_config('app.contact_transfer_op', '', true);
  PERFORM public.ledger_refresh_contact(r.from_contact_id);
  PERFORM public.ledger_refresh_contact(r.to_contact_id);
  PERFORM public.ledger_gl_sync(r.tenant_id, r.from_contact_id, NULL);
  PERFORM public.ledger_gl_sync(r.tenant_id, r.to_contact_id, NULL);
  RETURN jsonb_build_object('id', r.id, 'status', 'cancelled');
END $function$;

-- 7) the two vouchers of a transfer move only together: no single cancel / edit (the transfer is cancelled as a whole)
CREATE OR REPLACE FUNCTION public.guard_contact_transfer_voucher()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
BEGIN
  IF coalesce(current_setting('app.contact_transfer_op', true), '') = '1' OR public.sahl_import_mode() THEN RETURN NEW; END IF;
  IF OLD.payment_method = 'hawala' AND EXISTS (SELECT 1 FROM public.contact_transfers ct WHERE ct.status = 'active'
       AND (ct.from_voucher_id = OLD.id OR ct.to_voucher_id = OLD.id))
     AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.voucher_date IS DISTINCT FROM OLD.voucher_date
          OR NEW.party_id IS DISTINCT FROM OLD.party_id OR NEW.category_id IS DISTINCT FROM OLD.category_id) THEN
    RAISE EXCEPTION 'هذا السند جزء من حوالة بين حسابين — تُلغى الحوالة نفسها (السندان معاً) ثم تُسجَّل من جديد';
  END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS a0_guard_contact_transfer_voucher ON public.vouchers;
CREATE TRIGGER a0_guard_contact_transfer_voucher BEFORE UPDATE ON public.vouchers FOR EACH ROW EXECUTE FUNCTION public.guard_contact_transfer_voucher();

REVOKE ALL ON FUNCTION public.create_contact_transfer(uuid, uuid, text, uuid, text, numeric, date, time, text, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_contact_transfer(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_contact_transfer(uuid, uuid, text, uuid, text, numeric, date, time, text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_contact_transfer(uuid, text) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('create_contact_transfer', '0333', 'owner / whoever the owner opened «حوالة بين حسابين» for in that branch: two book vouchers, no till / limit'),
  ('cancel_contact_transfer', '0333', 'same key: cancels both vouchers on their own day')
ON CONFLICT (function_name) DO NOTHING;
