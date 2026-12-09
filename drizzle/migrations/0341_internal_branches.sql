-- 0341 «الفروع الداخلية» + «الحوالة بين حسابين في فرعين» (owner «نفذ» 2026-12-09).
--
-- 1) Every branch has an account at every other branch («الفروع الداخلية»): ONLY transfers live there — goods (at the sender's
--    average cost, what the receiver confirmed), money between branches (what the receiver confirmed) and the new cross-branch
--    hawala. No sale / purchase, nothing in the books changes: `internal_branch_lines` is a record next to the documents.
--    Sign: + = the other branch owes this branch (this branch GAVE goods / money), − = this branch took.
--    Old accounts («المخزن الرئيسي», «… (حساب خاص)») are NOT touched (owner: «مش هنيجي جنبها»); transfers made before today
--    are loaded (owner: «التحويلات اللي حصلت قبل النهارده … تدخل في الحسابات الجديدة»).
-- 2) Two switches: ONE for the company (owner, «إدارة الفروع»): off = off everywhere; on = every branch follows its own
--    switch on its page: on / off, «دين يتسدد» or «متابعة بس» (display), and while off: «يسجل في الخلفية» or «ما يسجلش».
--    A line is written for a branch when the branch is on, or when it is off and «يسجل في الخلفية»; once written it stays.
-- 3) Hawala between accounts of TWO branches: the other branch approves / refuses (with a reason); permission
--    `contact_transfer.update` = «يوافق» (owner-granted per employee and branch); the owner's own hawala runs at once. On approval:
--    a receipt from the payer in HIS branch and a payment to the receiver in HIS branch, both in the book vessel «حوالات»
--    (as 0333), and one line each side in «الفروع الداخلية» (the payer's branch took, the receiver's branch gave).

-- ── tables ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.internal_branch_master (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.internal_branch_settings (
  branch_id uuid PRIMARY KEY REFERENCES public.branches(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  mode text NOT NULL DEFAULT 'debt' CHECK (mode IN ('debt', 'track')),
  when_off text NOT NULL DEFAULT 'record' CHECK (when_off IN ('record', 'skip')),
  updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.internal_branch_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  other_branch_id uuid NOT NULL REFERENCES public.branches(id),
  line_date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('stock', 'money', 'hawala')),
  source_table text NOT NULL,
  source_id uuid NOT NULL,
  reference text,
  amount numeric(14, 2) NOT NULL,
  description text,
  voided boolean NOT NULL DEFAULT false,
  voided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_table, source_id, branch_id)
);
CREATE INDEX IF NOT EXISTS internal_branch_lines_acc ON public.internal_branch_lines (branch_id, other_branch_id, line_date);
-- the browser reads and writes them only through the functions below
ALTER TABLE public.internal_branch_master ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.internal_branch_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.internal_branch_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.internal_branch_master, public.internal_branch_settings, public.internal_branch_lines FROM PUBLIC, anon, authenticated;

-- ── switches ────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._ib_master(p_tenant uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT coalesce((SELECT enabled FROM public.internal_branch_master WHERE tenant_id = p_tenant), true)
$$;
CREATE OR REPLACE FUNCTION public._ib_on(p_branch uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT public._ib_master(b.tenant_id) AND coalesce((SELECT s.enabled FROM public.internal_branch_settings s WHERE s.branch_id = b.id), true)
    FROM public.branches b WHERE b.id = p_branch
$$;
CREATE OR REPLACE FUNCTION public._ib_should_record(p_branch uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT coalesce(public._ib_on(p_branch), false)
      OR coalesce((SELECT s.when_off = 'record' FROM public.internal_branch_settings s WHERE s.branch_id = p_branch), true)
$$;

-- ── the record: one source (a stock transfer group, a money transfer, a hawala) → its two lines ─────────────────────────
CREATE OR REPLACE FUNCTION public.ib_sync(p_table text, p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid; v_giver uuid; v_taker uuid; v_amt numeric := 0; v_day date; v_ref text; v_desc text; v_kind text;
  v_ok boolean := false; v_n int; tt public.treasury_transfers%ROWTYPE; ct public.contact_transfers%ROWTYPE; s record;
BEGIN
  IF p_table = 'stock_transfers' THEN
    v_kind := 'stock';
    SELECT st.tenant_id, st.from_branch_id, st.to_branch_id, min(coalesce(st.transfer_date, (st.created_at AT TIME ZONE 'Africa/Cairo')::date)),
           count(*) FILTER (WHERE st.status::text = 'confirmed' AND coalesce(st.received_quantity, st.quantity) > 0)
      INTO v_t, v_giver, v_taker, v_day, v_n
      FROM public.stock_transfers st WHERE coalesce(st.group_id, st.id) = p_id
     GROUP BY st.tenant_id, st.from_branch_id, st.to_branch_id LIMIT 1;
    IF v_t IS NULL THEN RETURN; END IF;
    SELECT coalesce(sum(round(coalesce(st.received_quantity, st.quantity)::numeric
             * coalesce(public.product_avg_cost(st.product_id,
                 ((coalesce(st.transfer_date, (st.created_at AT TIME ZONE 'Africa/Cairo')::date) + time '12:00') AT TIME ZONE 'Africa/Cairo') - interval '1 microsecond'), 0), 2)), 0)
      INTO v_amt
      FROM public.stock_transfers st
     WHERE coalesce(st.group_id, st.id) = p_id AND st.status::text = 'confirmed' AND coalesce(st.received_quantity, st.quantity) > 0;
    v_ok := v_n > 0 AND v_amt > 0;
    v_desc := 'تحويل بضاعة (' || v_n || ' صنف)';
  ELSIF p_table = 'treasury_transfers' THEN
    v_kind := 'money';
    SELECT * INTO tt FROM public.treasury_transfers WHERE id = p_id;
    IF NOT FOUND THEN RETURN; END IF;
    v_t := tt.tenant_id; v_giver := tt.from_branch_id; v_taker := tt.to_branch_id; v_ref := tt.reference_number;
    v_day := coalesce(tt.transfer_date, (tt.created_at AT TIME ZONE 'Africa/Cairo')::date);
    v_amt := round(coalesce(tt.received_amount, tt.amount - coalesce(tt.returned_amount, 0)), 2);
    v_ok := tt.acknowledged_at IS NOT NULL AND tt.cancelled_at IS NULL AND tt.rejected_at IS NULL AND v_amt > 0;
    v_desc := 'تحويل فلوس' || coalesce(' — ' || nullif(tt.reason, ''), '');
  ELSIF p_table = 'contact_transfers' THEN
    v_kind := 'hawala';
    SELECT * INTO ct FROM public.contact_transfers WHERE id = p_id;
    IF NOT FOUND OR ct.to_branch_id IS NULL OR ct.to_branch_id = ct.branch_id THEN RETURN; END IF;
    v_t := ct.tenant_id; v_giver := ct.to_branch_id; v_taker := ct.branch_id; v_ref := ct.transfer_number;
    v_day := ct.transfer_date; v_amt := ct.amount;
    v_ok := ct.status = 'active' AND ct.approval_status = 'approved';
    v_desc := 'حوالة: «' || (SELECT name FROM public.contacts WHERE id = ct.from_contact_id) || '» ← «'
              || (SELECT name FROM public.contacts WHERE id = ct.to_contact_id) || '»';
  ELSE
    RAISE EXCEPTION 'ib_sync: %', p_table;
  END IF;
  IF v_giver IS NULL OR v_taker IS NULL OR v_giver = v_taker THEN RETURN; END IF;

  FOR s IN SELECT * FROM (VALUES (v_giver, v_taker, v_amt), (v_taker, v_giver, -v_amt)) x(b, o, a) LOOP
    IF v_ok THEN
      UPDATE public.internal_branch_lines SET amount = s.a, line_date = v_day, reference = v_ref, description = v_desc, other_branch_id = s.o,
                                              voided = false, voided_at = NULL
       WHERE source_table = p_table AND source_id = p_id AND branch_id = s.b;
      IF NOT FOUND AND public._ib_should_record(s.b) THEN
        INSERT INTO public.internal_branch_lines (tenant_id, branch_id, other_branch_id, line_date, kind, source_table, source_id, reference, amount, description)
        VALUES (v_t, s.b, s.o, v_day, v_kind, p_table, p_id, v_ref, s.a, v_desc);
      END IF;
    ELSE
      UPDATE public.internal_branch_lines SET voided = true, voided_at = now()
       WHERE source_table = p_table AND source_id = p_id AND branch_id = s.b AND NOT voided;
    END IF;
  END LOOP;
END $function$;

-- a transfer saved / confirmed / received / cancelled → its lines follow; never blocks the business action
CREATE OR REPLACE FUNCTION public.ib_trg() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  BEGIN
    IF TG_TABLE_NAME = 'stock_transfers' THEN PERFORM public.ib_sync('stock_transfers', coalesce(NEW.group_id, NEW.id));
    ELSE PERFORM public.ib_sync(TG_TABLE_NAME, NEW.id); END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'ib_sync % %: %', TG_TABLE_NAME, NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $function$;

-- ── cross-branch hawala: columns, read policy, attachments ──────────────────────────────────────────────────────────────
ALTER TABLE public.contact_transfers
  ADD COLUMN IF NOT EXISTS to_branch_id uuid REFERENCES public.branches(id),
  ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS requested_branch_id uuid REFERENCES public.branches(id),
  ADD COLUMN IF NOT EXISTS decided_by uuid,
  ADD COLUMN IF NOT EXISTS decided_at timestamptz,
  ADD COLUMN IF NOT EXISTS reject_reason text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contact_transfers_approval_status_check') THEN
    ALTER TABLE public.contact_transfers ADD CONSTRAINT contact_transfers_approval_status_check CHECK (approval_status IN ('approved', 'pending', 'rejected'));
  END IF;
END $$;
DROP POLICY IF EXISTS ct_read ON public.contact_transfers;
CREATE POLICY ct_read ON public.contact_transfers FOR SELECT TO authenticated USING (
  (SELECT is_super_admin((SELECT auth.uid()))) OR (tenant_id = (SELECT current_tenant_id()) AND (
    (SELECT is_admin((SELECT auth.uid()))) OR (SELECT is_owner((SELECT auth.uid()))) OR (SELECT has_role((SELECT auth.uid()), 'viewer'::app_role))
    OR branch_id = ANY ((SELECT my_branch_ids())::uuid[]) OR to_branch_id = ANY ((SELECT my_branch_ids())::uuid[]))));
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_record_type_check;
ALTER TABLE public.attachments ADD CONSTRAINT attachments_record_type_check CHECK (record_type = ANY (ARRAY['voucher', 'invoice', 'shipment',
  'sale_return', 'purchase_return', 'stock_transfer', 'inventory_adjustment', 'personal_expense', 'treasury_transfer', 'quote',
  'partner_transaction', 'vessel_transfer', 'vessel_count', 'contact_transfer']));

-- owner-granted key (like contact_transfer.create): `contact_transfer.update`
DO $$ DECLARE d text; BEGIN
  d := pg_get_functiondef('public.perm_resolve(uuid, text, uuid)'::regprocedure);
  IF position('contact_transfer\.create)$' in d) = 0 THEN RAISE EXCEPTION 'perm_resolve: owner-granted list not found'; END IF;
  d := replace(d, 'contact_transfer\.create)$', 'contact_transfer\.(create|update))$');
  EXECUTE d;
END $$;

-- run a few statements as the company owner (both branches' vouchers of an approved hawala), then back
CREATE OR REPLACE FUNCTION public._ct_as_owner(p_tenant uuid) RETURNS text LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE v_old text := coalesce(current_setting('request.jwt.claims', true), ''); v_owner uuid;
BEGIN
  SELECT owner_user_id INTO v_owner FROM public.tenants WHERE id = p_tenant;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'الشركة بدون مالك'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  RETURN v_old;
END $$;

-- the two vouchers of an approved cross-branch hawala
CREATE OR REPLACE FUNCTION public._ct_execute(p_id uuid, p_actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE r public.contact_transfers%ROWTYPE; f public.contacts%ROWTYPE; t public.contacts%ROWTYPE; v_old text; v_fv uuid; v_tv uuid;
  v_cat_from uuid; v_cat_to uuid; v_mlabel text; v_desc text;
BEGIN
  SELECT * INTO r FROM public.contact_transfers WHERE id = p_id FOR UPDATE;
  SELECT * INTO f FROM public.contacts WHERE id = r.from_contact_id;
  SELECT * INTO t FROM public.contacts WHERE id = r.to_contact_id;
  v_cat_from := public._contact_transfer_category(r.tenant_id, 'receipt', r.from_side);
  v_cat_to := public._contact_transfer_category(r.tenant_id, 'payment', r.to_side);
  v_mlabel := coalesce((SELECT nullif(label, '') FROM public.transfer_fees WHERE tenant_id = r.tenant_id AND payment_method = r.pay_method LIMIT 1), r.pay_method);
  v_desc := 'حوالة ' || r.transfer_number || ': «' || f.name || '» (' || (SELECT name FROM public.branches WHERE id = r.branch_id) || ') حوّل لـ«' || t.name
            || '» (' || (SELECT name FROM public.branches WHERE id = r.to_branch_id) || ') ' || r.amount || ' — ' || v_mlabel
            || coalesce(' من ' || r.pay_from_account, '') || coalesce(' إلى ' || r.pay_to_account, '') || coalesce(' — عملية ' || r.pay_reference, '')
            || coalesce(' — ' || r.notes, '');
  v_old := public._ct_as_owner(r.tenant_id);
  PERFORM set_config('app.contact_transfer_op', '1', true);
  v_fv := public.create_manual_voucher_at(r.branch_id, 'receipt', v_cat_from, r.amount, 'hawala', coalesce(r.pay_reference, r.transfer_number),
            coalesce(r.pay_to_account, 'حوالة'), 0, r.from_side::voucher_party_type, f.id, f.name, v_desc, r.transfer_date, coalesce(r.pay_from_account, 'حوالة'), r.transfer_time);
  v_tv := public.create_manual_voucher_at(r.to_branch_id, 'payment', v_cat_to, r.amount, 'hawala', coalesce(r.pay_reference, r.transfer_number),
            coalesce(r.pay_to_account, 'حوالة'), 0, r.to_side::voucher_party_type, t.id, t.name, v_desc, r.transfer_date, coalesce(r.pay_from_account, 'حوالة'), r.transfer_time);
  PERFORM set_config('app.contact_transfer_op', '', true);
  PERFORM set_config('request.jwt.claims', v_old, true);
  UPDATE public.vouchers SET flow_class = 'internal', created_by = coalesce(r.created_by, p_actor) WHERE id IN (v_fv, v_tv);
  UPDATE public.contact_transfers SET from_voucher_id = v_fv, to_voucher_id = v_tv, approval_status = 'approved',
         decided_by = p_actor, decided_at = now() WHERE id = r.id;
  PERFORM public.ledger_refresh_contact(f.id);
  PERFORM public.ledger_refresh_contact(t.id);
  PERFORM public.ledger_gl_sync(r.tenant_id, f.id, NULL);
  PERFORM public.ledger_gl_sync(r.tenant_id, t.id, NULL);
END $function$;

CREATE OR REPLACE FUNCTION public._ct_notify(p_id uuid, p_to_branch uuid, p_title text, p_body text, p_only uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE r public.contact_transfers%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.contact_transfers WHERE id = p_id;
  INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  SELECT DISTINCT r.tenant_id, u.uid, p_title, p_body, 'contact_transfer', '/branch/' || p_to_branch || '/treasury?hawala=' || r.id, 'contact_transfers', r.id
    FROM (SELECT p_only AS uid WHERE p_only IS NOT NULL
          UNION SELECT bu.user_id FROM public.branch_users bu
                 WHERE p_only IS NULL AND bu.branch_id = p_to_branch AND public.perm_resolve(bu.user_id, 'contact_transfer.update', p_to_branch)
          UNION SELECT ur.user_id FROM public.user_roles ur
                 WHERE p_only IS NULL AND ur.tenant_id = r.tenant_id AND ur.role = 'owner') u
   WHERE u.uid IS NOT NULL AND u.uid IS DISTINCT FROM auth.uid();
END $function$;

-- the one door for a hawala: same branch → 0333 as before; two branches → a request the other branch approves (owner: at once)
CREATE OR REPLACE FUNCTION public.create_contact_transfer_x(p_req_branch uuid, p_from_branch uuid, p_from uuid, p_from_side text,
  p_to_branch uuid, p_to uuid, p_to_side text, p_amount numeric, p_date date DEFAULT NULL, p_time time DEFAULT NULL, p_notes text DEFAULT NULL,
  p_method text DEFAULT NULL, p_from_account text DEFAULT NULL, p_to_account text DEFAULT NULL, p_reference text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid := public.current_tenant_id(); v_uid uuid := auth.uid(); f public.contacts%ROWTYPE; t public.contacts%ROWTYPE;
  v_amt numeric := round(p_amount, 2); v_day date := coalesce(p_date, public.cairo_today()); v_num text; v_id uuid; v_other uuid;
  v_m text := nullif(btrim(coalesce(p_method, '')), ''); v_owner boolean;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  IF p_from_branch IS NOT DISTINCT FROM p_to_branch THEN
    RETURN public.create_contact_transfer(p_from_branch, p_from, p_from_side, p_to, p_to_side, p_amount, p_date, p_time, p_notes, p_method,
                                          p_from_account, p_to_account, p_reference);
  END IF;
  IF p_req_branch NOT IN (p_from_branch, p_to_branch) THEN RAISE EXCEPTION 'الطلب يُعمل من أحد الفرعين'; END IF;
  PERFORM public.assert_access(p_req_branch, NULL);
  v_owner := public.is_owner(v_uid);
  IF NOT (v_owner OR public.perm_resolve(v_uid, 'contact_transfer.create', p_req_branch)) THEN
    RAISE EXCEPTION 'الحوالة بين حسابين تحتاج صلاحية من صاحب الشركة (الإعدادات ← الموظفين ← «حوالة بين حسابين»)' USING ERRCODE = '42501';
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
  IF f.branch_id IS NOT NULL AND f.branch_id <> p_from_branch THEN RAISE EXCEPTION '«%» ليس من حسابات الفرع المحوِّل', f.name; END IF;
  IF t.branch_id IS NOT NULL AND t.branch_id <> p_to_branch THEN RAISE EXCEPTION '«%» ليس من حسابات الفرع المحوَّل له', t.name; END IF;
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
  IF v_owner THEN
    PERFORM public._ct_execute(v_id, v_uid);
    RETURN jsonb_build_object('id', v_id, 'transfer_number', v_num, 'approval_status', 'approved');
  END IF;
  PERFORM public._ct_notify(v_id, v_other, 'طلب حوالة ' || v_num || ' محتاج موافقتك',
          '«' || f.name || '» حوّل لـ«' || t.name || '» ' || v_amt || ' — من ' || (SELECT name FROM public.branches WHERE id = p_req_branch));
  RETURN jsonb_build_object('id', v_id, 'transfer_number', v_num, 'approval_status', 'pending');
END $function$;

-- the other branch answers: approve → the vouchers are made; refuse → a reason, nothing moves
CREATE OR REPLACE FUNCTION public.decide_contact_transfer(p_id uuid, p_approve boolean, p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE r public.contact_transfers%ROWTYPE; v_uid uuid := auth.uid(); v_other uuid; v_why text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  SELECT * INTO r FROM public.contact_transfers WHERE id = p_id AND tenant_id = public.current_tenant_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الحوالة غير موجودة'; END IF;
  IF r.approval_status <> 'pending' OR r.status <> 'active' THEN RAISE EXCEPTION 'تم الرد على هذا الطلب بالفعل'; END IF;
  v_other := CASE WHEN r.requested_branch_id = r.branch_id THEN r.to_branch_id ELSE r.branch_id END;
  IF NOT public.is_owner(v_uid) THEN
    PERFORM public.assert_access(v_other, NULL);
    IF NOT public.perm_resolve(v_uid, 'contact_transfer.update', v_other) THEN
      RAISE EXCEPTION 'الموافقة على الحوالات بين الفروع تحتاج صلاحية من صاحب الشركة' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF p_approve THEN
    PERFORM public._ct_execute(r.id, v_uid);
    PERFORM public._ct_notify(r.id, r.requested_branch_id, 'تمت الموافقة على الحوالة ' || r.transfer_number, coalesce(v_why, ''), r.created_by);
    RETURN jsonb_build_object('id', r.id, 'approval_status', 'approved');
  END IF;
  IF v_why IS NULL THEN RAISE EXCEPTION 'اكتب سبب الرفض'; END IF;
  UPDATE public.contact_transfers SET approval_status = 'rejected', status = 'cancelled', reject_reason = v_why, cancel_reason = v_why,
         decided_by = v_uid, decided_at = now(), cancelled_by = v_uid, cancelled_at = now() WHERE id = r.id;
  PERFORM public._ct_notify(r.id, r.requested_branch_id, 'تم رفض الحوالة ' || r.transfer_number, v_why, r.created_by);
  RETURN jsonb_build_object('id', r.id, 'approval_status', 'rejected');
END $function$;

-- cancel: a pending request is withdrawn by who asked (or the owner); an approved cross-branch one by the owner or by whoever has
-- «حوالة بين حسابين» in the payer's branch — both vouchers on their own day (run as the owner, like the approval)
CREATE OR REPLACE FUNCTION public.cancel_contact_transfer(p_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE r public.contact_transfers%ROWTYPE; v_uid uuid := auth.uid(); v_why text := nullif(btrim(coalesce(p_reason, '')), ''); tr uuid; v_old text;
  v_cross boolean;
BEGIN
  SELECT * INTO r FROM public.contact_transfers WHERE id = p_id AND tenant_id = public.current_tenant_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الحوالة غير موجودة'; END IF;
  IF r.status <> 'active' THEN RAISE EXCEPTION 'الحوالة ملغاة بالفعل'; END IF;
  IF v_why IS NULL THEN RAISE EXCEPTION 'اكتب سبب الإلغاء'; END IF;
  v_cross := r.to_branch_id IS NOT NULL AND r.to_branch_id <> r.branch_id;
  IF r.approval_status = 'pending' THEN
    IF NOT (public.is_owner(v_uid) OR r.created_by = v_uid) THEN RAISE EXCEPTION 'يسحب الطلب من عمله أو صاحب الشركة' USING ERRCODE = '42501'; END IF;
    UPDATE public.contact_transfers SET status = 'cancelled', approval_status = 'rejected', cancelled_by = v_uid, cancelled_at = now(),
           cancel_reason = v_why WHERE id = r.id;
    RETURN jsonb_build_object('id', r.id, 'status', 'cancelled');
  END IF;
  PERFORM public.assert_access(r.branch_id, NULL);
  IF NOT (public.is_owner(v_uid) OR public.perm_resolve(v_uid, 'contact_transfer.create', r.branch_id)) THEN
    RAISE EXCEPTION 'إلغاء الحوالة يحتاج صلاحية «حوالة بين حسابين» من صاحب الشركة' USING ERRCODE = '42501';
  END IF;
  IF v_cross THEN v_old := public._ct_as_owner(r.tenant_id); END IF;
  PERFORM set_config('app.contact_transfer_op', '1', true);
  FOR tr IN SELECT v.treasury_id FROM public.vouchers v WHERE v.id IN (r.from_voucher_id, r.to_voucher_id) AND v.status::text = 'active' LOOP
    PERFORM public.till_cancel_on_original_date(tr, 'إلغاء الحوالة ' || r.transfer_number || ': ' || v_why);
  END LOOP;
  PERFORM set_config('app.contact_transfer_op', '', true);
  IF v_cross THEN PERFORM set_config('request.jwt.claims', v_old, true); END IF;
  UPDATE public.contact_transfers SET status = 'cancelled', cancelled_by = v_uid, cancelled_at = now(), cancel_reason = v_why WHERE id = r.id;
  PERFORM public.ledger_refresh_contact(r.from_contact_id);
  PERFORM public.ledger_refresh_contact(r.to_contact_id);
  PERFORM public.ledger_gl_sync(r.tenant_id, r.from_contact_id, NULL);
  PERFORM public.ledger_gl_sync(r.tenant_id, r.to_contact_id, NULL);
  RETURN jsonb_build_object('id', r.id, 'status', 'cancelled');
END $function$;

-- ── settings: read for the company, write by the owner ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.ib_settings() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid := public.current_tenant_id();
BEGIN
  IF auth.uid() IS NULL OR v_t IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('master', public._ib_master(v_t), 'can_edit', public.is_owner(auth.uid()),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', b.id, 'name', b.name, 'enabled', coalesce(s.enabled, true),
                 'mode', coalesce(s.mode, 'debt'), 'when_off', coalesce(s.when_off, 'record'), 'on', public._ib_on(b.id)) ORDER BY b.code)
       FROM public.branches b LEFT JOIN public.internal_branch_settings s ON s.branch_id = b.id
      WHERE b.tenant_id = v_t AND NOT coalesce(b.is_system, false)), '[]'::jsonb));
END $function$;

CREATE OR REPLACE FUNCTION public.ib_set_master(p_enabled boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid := public.current_tenant_id();
BEGIN
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'صاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.internal_branch_master (tenant_id, enabled, updated_by, updated_at) VALUES (v_t, p_enabled, auth.uid(), now())
  ON CONFLICT (tenant_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = now();
  RETURN public.ib_settings();
END $function$;

CREATE OR REPLACE FUNCTION public.ib_set_branch(p_branch uuid, p_enabled boolean, p_mode text, p_when_off text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid := public.current_tenant_id();
BEGIN
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'صاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_branch AND tenant_id = v_t) THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  IF NOT public._ib_master(v_t) THEN RAISE EXCEPTION 'الفروع الداخلية موقوفة من «إدارة الفروع» — فعّلها من هناك أولاً'; END IF;
  IF p_mode NOT IN ('debt', 'track') OR p_when_off NOT IN ('record', 'skip') THEN RAISE EXCEPTION 'اختيار غير صالح'; END IF;
  INSERT INTO public.internal_branch_settings (branch_id, tenant_id, enabled, mode, when_off, updated_by, updated_at)
  VALUES (p_branch, v_t, p_enabled, p_mode, p_when_off, auth.uid(), now())
  ON CONFLICT (branch_id) DO UPDATE SET enabled = EXCLUDED.enabled, mode = EXCLUDED.mode, when_off = EXCLUDED.when_off,
                                        updated_by = EXCLUDED.updated_by, updated_at = now();
  RETURN public.ib_settings();
END $function$;

-- ── readers ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- the branch's accounts: one row per other branch (shown only while the branch is on)
CREATE OR REPLACE FUNCTION public.ib_accounts(p_branch uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid := public.current_tenant_id(); v_on boolean;
BEGIN
  PERFORM public.assert_read_access(p_branch, NULL);
  v_on := coalesce(public._ib_on(p_branch), false);
  RETURN jsonb_build_object('on', v_on, 'master', public._ib_master(v_t),
    'mode', coalesce((SELECT mode FROM public.internal_branch_settings WHERE branch_id = p_branch), 'debt'),
    'rows', CASE WHEN NOT v_on THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(jsonb_build_object('other_branch_id', b.id, 'name', b.name,
               'balance', coalesce(a.bal, 0), 'gave', coalesce(a.gave, 0), 'took', coalesce(a.took, 0),
               'gave_stock', coalesce(a.gs, 0), 'took_stock', coalesce(a.ts, 0), 'gave_money', coalesce(a.gm, 0), 'took_money', coalesce(a.tm, 0),
               'gave_hawala', coalesce(a.gh, 0), 'took_hawala', coalesce(a.th, 0), 'lines', coalesce(a.n, 0), 'last_date', a.last_date) ORDER BY b.code)
        FROM public.branches b
        LEFT JOIN (SELECT other_branch_id, sum(amount) bal, sum(amount) FILTER (WHERE amount > 0) gave, -sum(amount) FILTER (WHERE amount < 0) took,
                          sum(amount) FILTER (WHERE amount > 0 AND kind = 'stock') gs, -sum(amount) FILTER (WHERE amount < 0 AND kind = 'stock') ts,
                          sum(amount) FILTER (WHERE amount > 0 AND kind = 'money') gm, -sum(amount) FILTER (WHERE amount < 0 AND kind = 'money') tm,
                          sum(amount) FILTER (WHERE amount > 0 AND kind = 'hawala') gh, -sum(amount) FILTER (WHERE amount < 0 AND kind = 'hawala') th,
                          count(*) n, max(line_date) last_date
                     FROM public.internal_branch_lines WHERE branch_id = p_branch AND NOT voided GROUP BY 1) a ON a.other_branch_id = b.id
       WHERE b.tenant_id = v_t AND b.id <> p_branch AND NOT coalesce(b.is_system, false)), '[]'::jsonb) END);
END $function$;

-- one account's movements, oldest first, with the running balance (+ = مدين: the other branch owes us)
CREATE OR REPLACE FUNCTION public.ib_statement(p_branch uuid, p_other uuid, p_from date DEFAULT NULL, p_to date DEFAULT NULL)
RETURNS TABLE (line_date date, kind text, reference text, description text, amount numeric, balance numeric, source_table text, source_id uuid, is_opening boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  PERFORM public.assert_read_access(p_branch, NULL);
  IF NOT coalesce(public._ib_on(p_branch), false) THEN RETURN; END IF;
  RETURN QUERY
  WITH l AS (SELECT * FROM public.internal_branch_lines x WHERE x.branch_id = p_branch AND x.other_branch_id = p_other AND NOT x.voided),
  pre AS (SELECT coalesce(sum(l.amount), 0) s FROM l WHERE p_from IS NOT NULL AND l.line_date < p_from)
  SELECT p_from, 'opening'::text, NULL::text, 'رصيد قبل الفترة'::text, (SELECT s FROM pre), (SELECT s FROM pre), NULL::text, NULL::uuid, true
   WHERE p_from IS NOT NULL
  UNION ALL
  SELECT l.line_date, l.kind, l.reference, l.description, l.amount,
         (SELECT s FROM pre) + sum(l.amount) OVER (ORDER BY l.line_date, l.created_at, l.id), l.source_table, l.source_id, false
    FROM l WHERE (p_from IS NULL OR l.line_date >= p_from) AND (p_to IS NULL OR l.line_date <= p_to)
   ORDER BY 9 DESC, 1, 2;
END $function$;

-- ── triggers + the old transfers (owner: they enter the new accounts) ───────────────────────────────────────────────────
DROP TRIGGER IF EXISTS zz_internal_branch_lines ON public.stock_transfers;
CREATE TRIGGER zz_internal_branch_lines AFTER INSERT OR UPDATE ON public.stock_transfers FOR EACH ROW EXECUTE FUNCTION public.ib_trg();
DROP TRIGGER IF EXISTS zz_internal_branch_lines ON public.treasury_transfers;
CREATE TRIGGER zz_internal_branch_lines AFTER INSERT OR UPDATE ON public.treasury_transfers FOR EACH ROW EXECUTE FUNCTION public.ib_trg();
DROP TRIGGER IF EXISTS zz_internal_branch_lines ON public.contact_transfers;
CREATE TRIGGER zz_internal_branch_lines AFTER INSERT OR UPDATE ON public.contact_transfers FOR EACH ROW EXECUTE FUNCTION public.ib_trg();

DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT DISTINCT coalesce(group_id, id) gid FROM public.stock_transfers WHERE status::text = 'confirmed' LOOP
    PERFORM public.ib_sync('stock_transfers', r.gid);
  END LOOP;
  FOR r IN SELECT id FROM public.treasury_transfers WHERE acknowledged_at IS NOT NULL LOOP
    PERFORM public.ib_sync('treasury_transfers', r.id);
  END LOOP;
END $$;

-- ── grants ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public._ib_master(uuid), public._ib_on(uuid), public._ib_should_record(uuid), public.ib_sync(text, uuid),
  public._ct_as_owner(uuid), public._ct_execute(uuid, uuid), public._ct_notify(uuid, uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_contact_transfer_x(uuid, uuid, uuid, text, uuid, uuid, text, numeric, date, time, text, text, text, text, text),
  public.decide_contact_transfer(uuid, boolean, text), public.ib_settings(), public.ib_set_master(boolean),
  public.ib_set_branch(uuid, boolean, text, text), public.ib_accounts(uuid), public.ib_statement(uuid, uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_contact_transfer_x(uuid, uuid, uuid, text, uuid, uuid, text, numeric, date, time, text, text, text, text, text),
  public.decide_contact_transfer(uuid, boolean, text), public.ib_settings(), public.ib_set_master(boolean),
  public.ib_set_branch(uuid, boolean, text, text), public.ib_accounts(uuid), public.ib_statement(uuid, uuid, date, date) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('create_contact_transfer_x', '0341', 'hawala in one branch (0333) or between two branches (a request the other branch approves; the owner at once)'),
  ('decide_contact_transfer', '0341', 'the other branch approves / refuses with a reason (contact_transfer.update, owner-granted)'),
  ('ib_settings', '0341', 'read the «الفروع الداخلية» switches of the own company'),
  ('ib_set_master', '0341', 'owner: the company switch'),
  ('ib_set_branch', '0341', 'owner: one branch on / off, debt / track, while off record / skip'),
  ('ib_accounts', '0341', 'read: a branch''s accounts at the other branches (assert_read_access)'),
  ('ib_statement', '0341', 'read: one account''s movements (assert_read_access)')
ON CONFLICT (function_name) DO NOTHING;
