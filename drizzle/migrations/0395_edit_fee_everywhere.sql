-- 0395 (owner 2026-12-16 «عاوز التعديل يشتغل … من غير ما تلغي» — spec SPEC-vessel-review.md, المرحلة 0-ب):
-- every operation paid through a vessel is edited (amount, fee, who carries it, vessel) WITHOUT cancel / redo.
-- The rule: the old fee row is cancelled on ITS day and the new one is written on the operation's day — the vessel, the
-- party and the fee account (4251… income / 5801… expense) end as if the operation had been saved right the first time.

-- ───────────────────────── shared helpers ─────────────────────────
-- the till row of a fee written with a payment whose id was not kept (on-us fees went through «expenses»)
CREATE OR REPLACE FUNCTION public._fee_row_find(p_branch uuid, p_method text, p_fee numeric, p_at timestamptz, p_income boolean)
 RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT t.id FROM public.treasury t
   WHERE t.branch_id = p_branch AND t.payment_method = p_method AND coalesce(t.is_fee, false)
     AND t.type = CASE WHEN p_income THEN 'income' ELSE 'expense' END::treasury_type
     AND round(t.amount, 2) = round(p_fee, 2) AND t.category NOT IN ('إلغاء سند', 'fee_edit')
     AND abs(extract(epoch FROM t.created_at - p_at)) < 900
     AND NOT EXISTS (SELECT 1 FROM public.vouchers v WHERE v.treasury_id = t.id AND v.status::text = 'cancelled')
     AND NOT EXISTS (SELECT 1 FROM public.treasury r WHERE r.category = 'إلغاء سند' AND r.reference_id = t.id)
   ORDER BY abs(extract(epoch FROM t.created_at - p_at)) LIMIT 1
$function$;

-- a fee row on the operation's day: on the other side = our income «عمولات تحويل»; on us = our expense. NULL = no fee.
CREATE OR REPLACE FUNCTION public._fee_row_write(p_branch uuid, p_tenant uuid, p_method text, p_fee numeric, p_on_cust boolean,
                                                p_at timestamptz, p_label text, p_reference text DEFAULT NULL)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_day date; v_orig date := (p_at AT TIME ZONE 'Africa/Cairo')::date; v_ts timestamptz; v_id uuid;
BEGIN
  IF coalesce(p_fee, 0) <= 0 OR coalesce(p_method, 'cash') IN ('cash', '') THEN RETURN NULL; END IF;
  v_day := public.ledger_effective_date(p_tenant, v_orig);
  v_ts := CASE WHEN v_day = v_orig THEN p_at ELSE now() END;
  IF coalesce(p_on_cust, false) THEN
    RETURN public.record_customer_fee_income(p_branch, p_tenant, p_method, round(p_fee, 2), v_ts, p_label, p_reference);
  END IF;
  INSERT INTO public.treasury(branch_id, tenant_id, type, category, amount, description, payment_method, reference_number,
                              is_fee, created_by, transaction_date, created_at)
  VALUES (p_branch, p_tenant, 'expense', 'fee', round(p_fee, 2), 'عمولة ' || p_method || ' — ' || coalesce(p_label, ''),
          p_method, p_reference, true, auth.uid(), v_day, v_ts)
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;

-- the fee of an operation follows its edit: cancel the old fee row on its day, write the new one on the operation's day.
-- returns the new fee row (NULL = no fee now). An old fee whose row cannot be found is offset by a row of the other kind.
CREATE OR REPLACE FUNCTION public._fee_reapply(p_branch uuid, p_tenant uuid, p_old_tr uuid, p_old_method text, p_old_fee numeric,
                                              p_old_on_cust boolean, p_new_method text, p_new_fee numeric, p_new_on_cust boolean,
                                              p_at timestamptz, p_label text, p_reference text, p_reason text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_old uuid := p_old_tr;
BEGIN
  IF coalesce(p_old_fee, 0) > 0 THEN
    IF v_old IS NULL THEN
      v_old := public._fee_row_find(p_branch, p_old_method, p_old_fee, p_at, coalesce(p_old_on_cust, false));
    END IF;
    IF v_old IS NOT NULL THEN
      PERFORM public.till_cancel_on_original_date(v_old, 'تعديل العمولة' || coalesce(' — ' || nullif(btrim(p_reason), ''), ''));
    ELSE
      -- not found (very old rows): the opposite kind on the same day keeps the vessel and the month's profit right
      PERFORM public._fee_row_write(p_branch, p_tenant, p_old_method, p_old_fee, NOT coalesce(p_old_on_cust, false), p_at,
                                    'عكس عمولة قديمة — ' || coalesce(p_label, ''), p_reference);
    END IF;
  END IF;
  RETURN public._fee_row_write(p_branch, p_tenant, p_new_method, p_new_fee, p_new_on_cust, p_at, p_label, p_reference);
END $function$;
REVOKE ALL ON FUNCTION public._fee_row_find(uuid, text, numeric, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._fee_row_write(uuid, uuid, text, numeric, boolean, timestamptz, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._fee_reapply(uuid, uuid, uuid, text, numeric, boolean, text, numeric, boolean, timestamptz, text, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION pg_temp.p0395(p_sig text, p_pairs text[], p_new_sig boolean DEFAULT false)
 RETURNS void LANGUAGE plpgsql AS $p$
DECLARE d text; n text; i int; v_cnt int; v_auth boolean; v_name text;
BEGIN
  d := pg_get_functiondef(p_sig::regprocedure);
  n := d;
  FOR i IN 1 .. coalesce(array_length(p_pairs, 1), 0) BY 2 LOOP
    v_cnt := (length(n) - length(replace(n, p_pairs[i], ''))) / greatest(length(p_pairs[i]), 1);
    IF v_cnt <> 1 THEN
      RAISE EXCEPTION '0395: النص رقم % لقيته % مرة في % (لازم مرة واحدة)', (i + 1) / 2, v_cnt, p_sig;
    END IF;
    n := replace(n, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  IF p_new_sig THEN
    v_auth := has_function_privilege('authenticated', p_sig::regprocedure, 'EXECUTE');
    v_name := (SELECT p.proname FROM pg_proc p WHERE p.oid = p_sig::regprocedure);
    EXECUTE 'DROP FUNCTION ' || p_sig::regprocedure::text;
    EXECUTE n;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I FROM PUBLIC, anon', v_name);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I TO service_role', v_name);
    IF v_auth THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I TO authenticated', v_name); END IF;
  ELSE
    EXECUTE n;
  END IF;
END $p$;

-- ───────────────────────── (1) دفعة على فاتورة ─────────────────────────
SELECT pg_temp.p0395('public.edit_invoice_payment(uuid,numeric,text,text,text,text,numeric,boolean,text,text)', ARRAY[
$a$  IF (v_new_fee_on_cust OR COALESCE(v_pay.fee_on_customer, false)) AND v_pay.fee_treasury_id IS NOT NULL
     AND (v_new_fee <> COALESCE(v_pay.fee_amount, 0) OR v_new_fee_on_cust <> COALESCE(v_pay.fee_on_customer, false)
          OR p_payment_method IS DISTINCT FROM v_pay.payment_method) THEN
    RAISE EXCEPTION 'الدفعة دي عليها عمولة لصالحنا — الغي الدفعة واعمل واحدة جديدة بالعمولة الصح';
  END IF;
$a$, '',
$a$  v_day date;
BEGIN$a$,
$b$  v_day date;
  v_fee_tr uuid; v_fee_changed boolean;
BEGIN$b$,
$a$  IF v_fee_delta > 0 AND NOT v_new_fee_on_cust THEN
    PERFORM set_config('app.skip_expense_till', '1', true);   -- Step 6E: one till row for the fee (below)$a$,
$b$  -- 0395: the fee follows the edit on the payment's day (old fee row cancelled, the new one written)
  v_fee_changed := v_new_fee <> COALESCE(v_pay.fee_amount, 0) OR v_new_fee_on_cust <> COALESCE(v_pay.fee_on_customer, false)
                   OR p_payment_method IS DISTINCT FROM v_pay.payment_method;
  v_fee_tr := v_pay.fee_treasury_id;
  IF v_fee_changed THEN
    v_fee_tr := public._fee_reapply(v_pay.branch_id, v_pay.tenant_id, v_pay.fee_treasury_id, v_pay.payment_method,
      v_pay.fee_amount, COALESCE(v_pay.fee_on_customer, false), p_payment_method, v_new_fee, v_new_fee_on_cust,
      COALESCE(v_orig.created_at, v_pay.created_at), 'فاتورة ' || COALESCE(v_inv.invoice_number, ''),
      COALESCE(p_reference_number, v_pay.reference_number), p_reason);
  END IF;
  IF false THEN
    PERFORM set_config('app.skip_expense_till', '1', true);   -- Step 6E: one till row for the fee (below)$b$,
$a$  ELSIF v_fee_delta < 0 AND NOT v_new_fee_on_cust THEN$a$,
$b$  ELSIF false THEN$b$,
$a$    fee_on_customer = v_new_fee_on_cust,
    received_by_name = COALESCE(p_received_by_name, received_by_name)$a$,
$b$    fee_on_customer = v_new_fee_on_cust,
    fee_treasury_id = v_fee_tr,
    received_by_name = COALESCE(p_received_by_name, received_by_name)$b$
]);

-- ───────────────────────── (2) دفعة على خطة ─────────────────────────
ALTER TABLE public.payment_transactions ADD COLUMN IF NOT EXISTS fee_on_customer boolean NOT NULL DEFAULT false;
UPDATE public.payment_transactions pt SET fee_on_customer = true
  FROM public.treasury t WHERE t.id = pt.fee_treasury_id AND t.type = 'income' AND NOT pt.fee_on_customer;

SELECT pg_temp.p0395('public.record_payment_transaction(uuid,uuid,numeric,text,text,text,text,numeric,text,boolean,text,text,date)', ARRAY[
$a$    treasury_id, fee_treasury_id, created_by, created_at)$a$,
$b$    treasury_id, fee_treasury_id, created_by, created_at, fee_on_customer)$b$,
$a$    v_treasury_id, v_fee_treasury_id, v_uid, v_ts)$a$,
$b$    v_treasury_id, v_fee_treasury_id, v_uid, v_ts, COALESCE(p_fee_on_customer, false) AND COALESCE(p_fee_amount, 0) > 0)$b$
]);

SELECT pg_temp.p0395('public.edit_payment_transaction(uuid,numeric,text,text,text,text,numeric,text,text)', ARRAY[
$a$p_received_by_name text, p_reason text)
 RETURNS uuid$a$,
$b$p_received_by_name text, p_reason text, p_fee_on_customer boolean DEFAULT NULL::boolean)
 RETURNS uuid$b$,
$a$  v_new_till uuid;
BEGIN$a$,
$b$  v_new_till uuid;
  v_new_on_cust boolean; v_fee_tr uuid;
BEGIN$b$,
$a$  IF v_fee_delta <> 0 THEN
    IF v_fee_delta > 0 THEN
    PERFORM set_config('app.skip_expense_till', '1', true);$a$,
$b$  -- 0395: the fee follows the edit on the payment's day (old fee row cancelled, the new one written)
  v_new_on_cust := COALESCE(p_fee_on_customer, v_tx.fee_on_customer, false) AND COALESCE(v_new_fee, 0) > 0;
  v_fee_tr := v_tx.fee_treasury_id;
  IF v_fee_delta <> 0 OR v_new_on_cust <> COALESCE(v_tx.fee_on_customer, false)
     OR (COALESCE(v_new_fee, 0) > 0 AND p_payment_method IS DISTINCT FROM v_tx.payment_method) THEN
    v_fee_tr := public._fee_reapply(v_tx.branch_id, v_tx.tenant_id, v_tx.fee_treasury_id, v_tx.payment_method,
      v_tx.fee_amount, COALESCE(v_tx.fee_on_customer, false), p_payment_method, v_new_fee, v_new_on_cust,
      COALESCE(v_orig.created_at, v_tx.created_at), 'دفعة #' || substr(v_tx.id::text, 1, 8),
      COALESCE(p_reference_number, v_tx.reference_number), p_reason);
  END IF;
  IF false THEN
    IF v_fee_delta > 0 THEN
    PERFORM set_config('app.skip_expense_till', '1', true);$b$,
$a$    treasury_id = COALESCE(v_new_till, treasury_id)
  WHERE id = p_tx_id;$a$,
$b$    treasury_id = COALESCE(v_new_till, treasury_id),
    fee_treasury_id = v_fee_tr,
    fee_on_customer = v_new_on_cust
  WHERE id = p_tx_id;$b$
], true);

-- ───────────────────────── (3) المرتجعات ─────────────────────────
-- a cancelled return takes its transfer fee with it (on the fee's own day) — before 0395 the fee voucher stayed active
CREATE OR REPLACE FUNCTION public._return_fee_follow_cancel()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v record;
BEGIN
  IF NEW.status::text = 'cancelled' AND OLD.status::text IS DISTINCT FROM 'cancelled' THEN
    FOR v IN SELECT id, treasury_id FROM public.vouchers
              WHERE source_type = 'return_fee' AND source_id = NEW.id AND status::text = 'active' LOOP
      PERFORM public.till_cancel_on_original_date(v.treasury_id, 'إلغاء المرتجع ' || coalesce(NEW.return_number, ''));
    END LOOP;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public._return_fee_follow_cancel() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_return_fee_follow_cancel ON public.returns;
CREATE TRIGGER zz_return_fee_follow_cancel AFTER UPDATE OF status ON public.returns
  FOR EACH ROW EXECUTE FUNCTION public._return_fee_follow_cancel();
DROP TRIGGER IF EXISTS zz_return_fee_follow_cancel ON public.purchase_returns;
CREATE TRIGGER zz_return_fee_follow_cancel AFTER UPDATE OF status ON public.purchase_returns
  FOR EACH ROW EXECUTE FUNCTION public._return_fee_follow_cancel();

-- the fee of an edited return: the one typed in the edit, else the old one carried over (same amount, same side)
CREATE OR REPLACE FUNCTION public._return_fee_after_edit(p_kind text, p_new uuid, p_old_type text, p_old_amount numeric,
                                                        p_fee_mode text, p_fee_value numeric)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_mode text; v_val numeric; v_method text; v_transfer numeric;
BEGIN
  IF p_fee_mode IS NOT NULL THEN v_mode := p_fee_mode; v_val := p_fee_value;
  ELSIF coalesce(p_old_amount, 0) > 0 THEN
    v_mode := CASE WHEN p_old_type = 'receipt' THEN 'other_fixed' ELSE 'fixed' END; v_val := p_old_amount;
  ELSE RETURN; END IF;
  IF v_mode NOT IN ('fixed', 'percent', 'other_fixed', 'other_percent') OR coalesce(v_val, 0) <= 0 THEN RETURN; END IF;
  IF p_kind = 'sale_return' THEN
    SELECT refund_method, coalesce(refund_transfer_amount, 0) INTO v_method, v_transfer FROM public.returns WHERE id = p_new;
  ELSE
    SELECT refund_method, coalesce(refund_transfer_amount, 0) INTO v_method, v_transfer FROM public.purchase_returns WHERE id = p_new;
  END IF;
  IF coalesce(v_method, 'cash') IN ('cash', 'credit', 'balance', 'mixed') OR v_transfer <= 0 THEN RETURN; END IF;
  PERFORM public.record_return_fee(p_kind, p_new, v_mode, v_val);
END $function$;
REVOKE ALL ON FUNCTION public._return_fee_after_edit(text, uuid, text, numeric, text, numeric) FROM PUBLIC, anon, authenticated;

SELECT pg_temp.p0395('public.edit_sale_return(uuid,text,text,text,text,text,text,jsonb)', ARRAY[
$a$_refund_account text, _items jsonb)
 RETURNS jsonb$a$,
$b$_refund_account text, _items jsonb, _fee_mode text DEFAULT NULL::text, _fee_value numeric DEFAULT NULL::numeric)
 RETURNS jsonb$b$,
$a$  r record; it record; v_avail numeric; v_prev text; v_new jsonb; v_new_id uuid; n record;
BEGIN$a$,
$b$  r record; it record; v_avail numeric; v_prev text; v_new jsonb; v_new_id uuid; n record; v_ofee record;
BEGIN$b$,
$a$  PERFORM public.cancel_sale_return(_return_id, 'تعديل المرتجع: ' || btrim(_edit_reason));$a$,
$b$  SELECT v.type::text AS t, v.amount INTO v_ofee FROM public.vouchers v
   WHERE v.source_type = 'return_fee' AND v.source_id = _return_id AND v.status::text = 'active' LIMIT 1;   -- 0395
  PERFORM public.cancel_sale_return(_return_id, 'تعديل المرتجع: ' || btrim(_edit_reason));$b$,
$a$  PERFORM set_config('app.return_edit_id', v_prev, true);

  SELECT * INTO n FROM public.returns WHERE id = v_new_id;$a$,
$b$  PERFORM set_config('app.return_edit_id', v_prev, true);
  PERFORM public._return_fee_after_edit('sale_return', v_new_id, v_ofee.t, v_ofee.amount, _fee_mode, _fee_value);  -- 0395

  SELECT * INTO n FROM public.returns WHERE id = v_new_id;$b$
], true);

SELECT pg_temp.p0395('public.edit_purchase_return(uuid,text,jsonb,jsonb)', ARRAY[
$a$  r record; v_new jsonb; v_new_id uuid; n record; v_header jsonb; v_prev text;
BEGIN$a$,
$b$  r record; v_new jsonb; v_new_id uuid; n record; v_header jsonb; v_prev text; v_ofee record;
BEGIN$b$,
$a$  PERFORM public.cancel_purchase_return(_return_id, 'تعديل المرتجع: ' || btrim(_edit_reason));$a$,
$b$  SELECT v.type::text AS t, v.amount INTO v_ofee FROM public.vouchers v
   WHERE v.source_type = 'return_fee' AND v.source_id = _return_id AND v.status::text = 'active' LIMIT 1;   -- 0395
  PERFORM public.cancel_purchase_return(_return_id, 'تعديل المرتجع: ' || btrim(_edit_reason));$b$,
$a$  PERFORM set_config('app.return_edit_id', v_prev, true);

  SELECT * INTO n FROM public.purchase_returns WHERE id = v_new_id;$a$,
$b$  PERFORM set_config('app.return_edit_id', v_prev, true);
  -- 0395: the fee typed in the edit (p_header fee_mode / fee_value), else the old one carried over
  PERFORM public._return_fee_after_edit('purchase_return', v_new_id, v_ofee.t, v_ofee.amount,
    nullif(p_header->>'fee_mode', ''), nullif(p_header->>'fee_value', '')::numeric);

  SELECT * INTO n FROM public.purchase_returns WHERE id = v_new_id;$b$
]);

SELECT pg_temp.p0395('public.apply_document_edit(jsonb)', ARRAY[
$a$a->>'_refund_method', a->>'_refund_reference', a->>'_refund_account', a->'_items'));$a$,
$b$a->>'_refund_method', a->>'_refund_reference', a->>'_refund_account', a->'_items',
                 nullif(a->>'_fee_mode', ''), nullif(a->>'_fee_value', '')::numeric));$b$
]);

-- ───────────────────────── (4) إلغاء السلفة: العمولة لصالحنا تتلغي كمان ─────────────────────────
SELECT pg_temp.p0395('public.cancel_employee_advance(uuid,text)', ARRAY[
$a$WHERE t.reference_id = a.id AND t.category IN ('advance', 'transfer_fee') AND t.type = 'expense'$a$,
$b$WHERE t.reference_id = a.id AND (t.category = 'advance' AND t.type = 'expense' OR t.category = 'transfer_fee')$b$
]);

-- ───────────────────────── (5) الحوالة بين حسابين: «تعديل» ─────────────────────────
-- same branch: the 3 vouchers cancelled on their day, made again from the new values, same hawala number.
-- between branches, still waiting: the request itself is edited. Approved: a non-owner's edit is a NEW request to the
-- other branch (edit_of = the hawala); the hawala stays as it is until it is approved (رفض = nothing changes).
-- The owner's edit runs at once.
ALTER TABLE public.contact_transfers ADD COLUMN IF NOT EXISTS edit_of uuid REFERENCES public.contact_transfers(id);

CREATE OR REPLACE FUNCTION public._ct_void_vouchers(p_id uuid, p_why text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE r public.contact_transfers%ROWTYPE; tr uuid; v_old text; v_cross boolean;
BEGIN
  SELECT * INTO r FROM public.contact_transfers WHERE id = p_id;
  v_cross := r.to_branch_id IS NOT NULL AND r.to_branch_id <> r.branch_id;
  IF v_cross THEN v_old := public._ct_as_owner(r.tenant_id); END IF;
  PERFORM set_config('app.contact_transfer_op', '1', true);
  FOR tr IN SELECT v.treasury_id FROM public.vouchers v WHERE v.id IN (r.from_voucher_id, r.to_voucher_id, r.fee_voucher_id) AND v.status::text = 'active' LOOP
    PERFORM public.till_cancel_on_original_date(tr, p_why);
  END LOOP;
  PERFORM set_config('app.contact_transfer_op', '', true);
  IF v_cross THEN PERFORM set_config('request.jwt.claims', v_old, true); END IF;
END $function$;

-- the vouchers of a same-branch hawala from its row (the create path of create_contact_transfer)
CREATE OR REPLACE FUNCTION public._ct_post_same(p_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE r public.contact_transfers%ROWTYPE; f public.contacts%ROWTYPE; t public.contacts%ROWTYPE; v_mlabel text; v_desc text;
  v_cat_from uuid; v_cat_to uuid; v_famt numeric; v_tamt numeric; v_fv uuid; v_tv uuid; v_fee_v uuid; v_ref text;
BEGIN
  SELECT * INTO r FROM public.contact_transfers WHERE id = p_id;
  SELECT * INTO f FROM public.contacts WHERE id = r.from_contact_id;
  SELECT * INTO t FROM public.contacts WHERE id = r.to_contact_id;
  v_cat_from := public._contact_transfer_category(r.tenant_id, 'receipt', r.from_side);
  v_cat_to := public._contact_transfer_category(r.tenant_id, 'payment', r.to_side);
  v_mlabel := CASE r.pay_method WHEN 'cash' THEN 'نقدي' WHEN 'vodafone' THEN 'فودافون كاش' WHEN 'instapay' THEN 'إنستاباي' WHEN 'bank' THEN 'تحويل بنكي' END;
  v_mlabel := coalesce((SELECT nullif(label, '') FROM public.transfer_fees WHERE tenant_id = r.tenant_id AND payment_method = r.pay_method LIMIT 1), v_mlabel, r.pay_method);
  v_desc := 'حوالة ' || r.transfer_number || ': «' || f.name || '» حوّل لـ«' || t.name || '» ' || r.amount || ' — ' || v_mlabel
            || coalesce(' من ' || r.pay_from_account, '') || coalesce(' إلى ' || r.pay_to_account, '') || coalesce(' — عملية ' || r.pay_reference, '')
            || coalesce(' — ' || r.notes, '');
  SELECT a.from_amount, a.to_amount INTO v_famt, v_tamt FROM public._ct_fee_amounts(r.amount, r.fee_amount, r.fee_bearer) a;
  v_ref := coalesce(r.pay_reference, r.transfer_number);
  PERFORM set_config('app.contact_transfer_op', '1', true);
  v_fv := public.create_manual_voucher_at(r.branch_id, 'receipt', v_cat_from, v_famt, 'hawala', v_ref, coalesce(r.pay_to_account, 'حوالة'), 0,
            r.from_side::voucher_party_type, f.id, f.name, v_desc, r.transfer_date, coalesce(r.pay_from_account, 'حوالة'), r.transfer_time);
  v_tv := public.create_manual_voucher_at(r.branch_id, 'payment', v_cat_to, v_tamt, 'hawala', v_ref, coalesce(r.pay_to_account, 'حوالة'), 0,
            r.to_side::voucher_party_type, t.id, t.name, v_desc, r.transfer_date, coalesce(r.pay_from_account, 'حوالة'), r.transfer_time);
  v_fee_v := public._ct_fee_voucher(r.tenant_id, r.branch_id, r.fee_bearer, r.fee_amount, r.pay_method, v_ref, v_desc, r.transfer_date, r.transfer_time);
  PERFORM set_config('app.contact_transfer_op', '', true);
  UPDATE public.vouchers SET flow_class = 'internal' WHERE id IN (v_fv, v_tv);
  UPDATE public.contact_transfers SET from_voucher_id = v_fv, to_voucher_id = v_tv, fee_voucher_id = v_fee_v WHERE id = r.id;
END $function$;

CREATE OR REPLACE FUNCTION public._ct_refresh(p_tenant uuid, p_contacts uuid[])
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE c uuid;
BEGIN
  FOR c IN SELECT DISTINCT x FROM unnest(p_contacts) x WHERE x IS NOT NULL LOOP
    PERFORM public.ledger_refresh_contact(c);
    PERFORM public.ledger_gl_sync(p_tenant, c, NULL);
  END LOOP;
END $function$;

CREATE OR REPLACE FUNCTION public.edit_contact_transfer(p_id uuid, p_req_branch uuid, p_from uuid, p_from_side text, p_to uuid, p_to_side text,
  p_amount numeric, p_date date, p_time time without time zone, p_notes text, p_method text, p_from_account text, p_to_account text,
  p_reference text, p_fee_amount numeric, p_fee_bearer text, p_reason text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE r public.contact_transfers%ROWTYPE; v_t uuid := public.current_tenant_id(); v_uid uuid := auth.uid(); f public.contacts%ROWTYPE;
  t public.contacts%ROWTYPE; v_amt numeric := round(p_amount, 2); v_day date; v_m text := nullif(btrim(coalesce(p_method, '')), '');
  v_fee numeric := round(coalesce(p_fee_amount, 0), 2); v_bearer text := coalesce(nullif(p_fee_bearer, ''), 'none');
  v_why text := nullif(btrim(coalesce(p_reason, '')), ''); v_cross boolean; v_owner boolean; v_req uuid; v_new uuid; v_n int;
  v_note text := nullif(btrim(coalesce(p_notes, '')), ''); v_other uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM public.contact_transfers WHERE id = p_id AND tenant_id = v_t FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الحوالة غير موجودة'; END IF;
  IF r.status <> 'active' THEN RAISE EXCEPTION 'الحوالة ملغاة — مينفعش تتعدل'; END IF;
  IF v_why IS NULL THEN RAISE EXCEPTION 'اكتب سبب التعديل'; END IF;
  IF EXISTS (SELECT 1 FROM public.contact_transfers q WHERE q.edit_of = r.id AND q.status = 'active' AND q.approval_status = 'pending') THEN
    RAISE EXCEPTION 'فيه طلب تعديل للحوالة دي لسه مستني موافقة الفرع التاني — اسحبه الأول';
  END IF;
  v_day := coalesce(p_date, r.transfer_date);
  -- the same checks as a new hawala
  IF p_from_side NOT IN ('customer', 'supplier') OR p_to_side NOT IN ('customer', 'supplier') THEN RAISE EXCEPTION 'اختر نوع الحساب: عميل أم مورد'; END IF;
  IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'يجب أن يكون المبلغ أكبر من صفر'; END IF;
  IF v_bearer NOT IN ('none', 'payer', 'receiver', 'us') THEN RAISE EXCEPTION 'اختار العمولة على مين'; END IF;
  IF v_fee < 0 THEN RAISE EXCEPTION 'عمولة غير صالحة'; END IF;
  IF v_bearer = 'none' OR v_fee = 0 THEN v_bearer := 'none'; v_fee := 0; END IF;
  IF v_fee >= v_amt THEN RAISE EXCEPTION 'العمولة لازم تبقى أقل من مبلغ الحوالة'; END IF;
  IF v_day < DATE '2026-01-01' OR v_day > public.cairo_today() THEN RAISE EXCEPTION 'يجب أن يكون التاريخ في 2026 وألا يكون في المستقبل'; END IF;
  IF v_m IS NULL OR v_m = 'hawala' OR NOT public.vessel_is_known(v_t, v_m) THEN RAISE EXCEPTION 'اختر طريقة الدفع التي دفع بها'; END IF;
  SELECT * INTO f FROM public.contacts WHERE id = p_from AND tenant_id = v_t AND NOT coalesce(is_archived, false);
  IF NOT FOUND THEN RAISE EXCEPTION 'الحساب المحوِّل غير موجود'; END IF;
  SELECT * INTO t FROM public.contacts WHERE id = p_to AND tenant_id = v_t AND NOT coalesce(is_archived, false);
  IF NOT FOUND THEN RAISE EXCEPTION 'الحساب المحوَّل له غير موجود'; END IF;
  IF f.id = t.id THEN RAISE EXCEPTION 'اختر حسابين مختلفين'; END IF;
  IF f.type::text NOT IN (p_from_side, 'both') THEN RAISE EXCEPTION '«%» غير مسجّل ك%', f.name, CASE p_from_side WHEN 'customer' THEN 'عميل' ELSE 'مورد' END; END IF;
  IF t.type::text NOT IN (p_to_side, 'both') THEN RAISE EXCEPTION '«%» غير مسجّل ك%', t.name, CASE p_to_side WHEN 'customer' THEN 'عميل' ELSE 'مورد' END; END IF;

  v_cross := r.to_branch_id IS NOT NULL AND r.to_branch_id <> r.branch_id;
  v_owner := public.is_owner(v_uid);

  -- (a) a request still waiting (a new hawala between branches, or an edit request): the request itself changes
  IF r.approval_status = 'pending' THEN
    IF NOT (v_owner OR r.created_by = v_uid) THEN RAISE EXCEPTION 'يعدّل الطلب اللي عمله أو صاحب الشركة' USING ERRCODE = '42501'; END IF;
    UPDATE public.contact_transfers SET from_contact_id = f.id, from_side = p_from_side, to_contact_id = t.id, to_side = p_to_side,
           amount = v_amt, transfer_date = v_day, transfer_time = coalesce(p_time, transfer_time), notes = v_note, pay_method = v_m,
           pay_from_account = nullif(btrim(coalesce(p_from_account, '')), ''), pay_to_account = nullif(btrim(coalesce(p_to_account, '')), ''),
           pay_reference = nullif(btrim(coalesce(p_reference, '')), ''), fee_amount = v_fee, fee_bearer = v_bearer WHERE id = r.id;
    RETURN jsonb_build_object('id', r.id, 'transfer_number', r.transfer_number, 'approval_status', 'pending');
  END IF;

  -- (b) same branch: on its day, same number
  IF NOT v_cross THEN
    PERFORM public.assert_access(r.branch_id, NULL);
    IF NOT (v_owner OR public.perm_resolve(v_uid, 'contact_transfer.create', r.branch_id)) THEN
      RAISE EXCEPTION 'تعديل الحوالة يحتاج صلاحية «حوالة بين حسابين» من صاحب الشركة' USING ERRCODE = '42501';
    END IF;
    PERFORM public._ct_void_vouchers(r.id, 'تعديل الحوالة ' || r.transfer_number || ': ' || v_why);
    UPDATE public.contact_transfers SET from_contact_id = f.id, from_side = p_from_side, to_contact_id = t.id, to_side = p_to_side,
           amount = v_amt, transfer_date = v_day, transfer_time = coalesce(p_time, transfer_time), notes = v_note, pay_method = v_m,
           pay_from_account = nullif(btrim(coalesce(p_from_account, '')), ''), pay_to_account = nullif(btrim(coalesce(p_to_account, '')), ''),
           pay_reference = nullif(btrim(coalesce(p_reference, '')), ''), fee_amount = v_fee, fee_bearer = v_bearer WHERE id = r.id;
    PERFORM public._ct_post_same(r.id);
    PERFORM public._ct_refresh(v_t, ARRAY[r.from_contact_id, r.to_contact_id, f.id, t.id]);
    RETURN jsonb_build_object('id', r.id, 'transfer_number', r.transfer_number, 'approval_status', 'approved');
  END IF;

  -- (c) between branches, approved
  v_req := coalesce(p_req_branch, r.requested_branch_id, r.branch_id);
  IF v_req NOT IN (r.branch_id, r.to_branch_id) THEN RAISE EXCEPTION 'التعديل يتعمل من أحد الفرعين'; END IF;
  PERFORM public.assert_access(v_req, NULL);
  IF NOT (v_owner OR public.perm_resolve(v_uid, 'contact_transfer.create', v_req)) THEN
    RAISE EXCEPTION 'تعديل الحوالة يحتاج صلاحية «حوالة بين حسابين» من صاحب الشركة' USING ERRCODE = '42501';
  END IF;
  IF v_owner THEN
    PERFORM public._ct_void_vouchers(r.id, 'تعديل الحوالة ' || r.transfer_number || ': ' || v_why);
    UPDATE public.contact_transfers SET from_contact_id = f.id, from_side = p_from_side, to_contact_id = t.id, to_side = p_to_side,
           amount = v_amt, transfer_date = v_day, transfer_time = coalesce(p_time, transfer_time), notes = v_note, pay_method = v_m,
           pay_from_account = nullif(btrim(coalesce(p_from_account, '')), ''), pay_to_account = nullif(btrim(coalesce(p_to_account, '')), ''),
           pay_reference = nullif(btrim(coalesce(p_reference, '')), ''), fee_amount = v_fee, fee_bearer = v_bearer WHERE id = r.id;
    PERFORM public._ct_execute(r.id, v_uid);
    PERFORM public._ct_refresh(v_t, ARRAY[r.from_contact_id, r.to_contact_id]);
    RETURN jsonb_build_object('id', r.id, 'transfer_number', r.transfer_number, 'approval_status', 'approved');
  END IF;
  SELECT count(*) + 1 INTO v_n FROM public.contact_transfers WHERE edit_of = r.id;
  INSERT INTO public.contact_transfers (tenant_id, branch_id, to_branch_id, requested_branch_id, transfer_number, transfer_date, transfer_time,
         from_contact_id, from_side, to_contact_id, to_side, amount, notes, created_by, pay_method, pay_from_account, pay_to_account, pay_reference,
         approval_status, fee_amount, fee_bearer, edit_of)
  VALUES (v_t, r.branch_id, r.to_branch_id, v_req, r.transfer_number || '-ت' || v_n, v_day, coalesce(p_time, r.transfer_time), f.id, p_from_side,
          t.id, p_to_side, v_amt, v_note, v_uid, v_m, nullif(btrim(coalesce(p_from_account, '')), ''), nullif(btrim(coalesce(p_to_account, '')), ''),
          nullif(btrim(coalesce(p_reference, '')), ''), 'pending', v_fee, v_bearer, r.id)
  RETURNING id INTO v_new;
  v_other := CASE WHEN v_req = r.branch_id THEN r.to_branch_id ELSE r.branch_id END;
  PERFORM public._ct_notify(v_new, v_other, 'طلب تعديل الحوالة ' || r.transfer_number || ' محتاج موافقتك',
          '«' || f.name || '» حوّل لـ«' || t.name || '» ' || v_amt || ' بدل ' || r.amount || ' — السبب: ' || v_why);
  RETURN jsonb_build_object('id', v_new, 'transfer_number', r.transfer_number, 'approval_status', 'pending', 'edit_of', r.id);
END $function$;
REVOKE ALL ON FUNCTION public.edit_contact_transfer(uuid, uuid, uuid, text, uuid, text, numeric, date, time without time zone, text, text, text, text, text, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_contact_transfer(uuid, uuid, uuid, text, uuid, text, numeric, date, time without time zone, text, text, text, text, text, numeric, text, text) TO authenticated, service_role;

-- the other branch approved an edit request: the hawala takes the new values (old vouchers cancelled on their day)
CREATE OR REPLACE FUNCTION public._ct_apply_edit_request(p_req uuid, p_actor uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE q public.contact_transfers%ROWTYPE; o public.contact_transfers%ROWTYPE;
BEGIN
  SELECT * INTO q FROM public.contact_transfers WHERE id = p_req FOR UPDATE;
  SELECT * INTO o FROM public.contact_transfers WHERE id = q.edit_of FOR UPDATE;
  IF o.status <> 'active' THEN RAISE EXCEPTION 'الحوالة الأصلية % اتلغت — الطلب ده مبقاش له لازمة', o.transfer_number; END IF;
  PERFORM public._ct_void_vouchers(o.id, 'تعديل الحوالة ' || o.transfer_number || ' (موافقة ' || q.transfer_number || ')');
  UPDATE public.contact_transfers SET from_contact_id = q.from_contact_id, from_side = q.from_side, to_contact_id = q.to_contact_id,
         to_side = q.to_side, amount = q.amount, transfer_date = q.transfer_date, transfer_time = q.transfer_time, notes = q.notes,
         pay_method = q.pay_method, pay_from_account = q.pay_from_account, pay_to_account = q.pay_to_account, pay_reference = q.pay_reference,
         fee_amount = q.fee_amount, fee_bearer = q.fee_bearer, requested_branch_id = q.requested_branch_id WHERE id = o.id;
  PERFORM public._ct_execute(o.id, p_actor);
  UPDATE public.contact_transfers SET status = 'cancelled', approval_status = 'approved', decided_by = p_actor, decided_at = now(),
         cancelled_at = now(), cancelled_by = p_actor, cancel_reason = 'اتطبق التعديل على الحوالة ' || o.transfer_number WHERE id = q.id;
  PERFORM public._ct_refresh(o.tenant_id, ARRAY[o.from_contact_id, o.to_contact_id]);
END $function$;
REVOKE ALL ON FUNCTION public._ct_void_vouchers(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._ct_post_same(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._ct_refresh(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._ct_apply_edit_request(uuid, uuid) FROM PUBLIC, anon, authenticated;

SELECT pg_temp.p0395('public.decide_contact_transfer(uuid,boolean,text)', ARRAY[
$a$    PERFORM public._ct_execute(r.id, v_uid);$a$,
$b$    IF r.edit_of IS NOT NULL THEN PERFORM public._ct_apply_edit_request(r.id, v_uid);   -- 0395: an edit request
    ELSE PERFORM public._ct_execute(r.id, v_uid); END IF;$b$
]);

-- ───────────────────────── (6) المرتب والسلفة: «تعديل» ─────────────────────────
-- (owner ت2: the salary edit changes the vessel and the fee only; the advance: amount, monthly, vessel, fee — never below
-- what the salaries already took). Same rule as cancel: the owner / the manager. Every row moves on ITS day.
CREATE OR REPLACE FUNCTION public._till_live(p_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT NOT EXISTS (SELECT 1 FROM public.vouchers v WHERE v.treasury_id = p_id AND v.status::text = 'cancelled')
     AND NOT EXISTS (SELECT 1 FROM public.treasury r WHERE r.category = 'إلغاء سند' AND r.reference_id = p_id)
$function$;

-- the same till row again with a new amount / vessel / numbers: the old one cancelled on its day, the new one on that day
CREATE OR REPLACE FUNCTION public._till_redo(p_old uuid, p_amount numeric, p_method text, p_ref text, p_to text, p_from text, p_reason text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE o public.treasury%ROWTYPE; v_day date; v_id uuid;
BEGIN
  SELECT * INTO o FROM public.treasury WHERE id = p_old;
  PERFORM public.till_cancel_on_original_date(o.id, p_reason);
  v_day := public.ledger_effective_date(o.tenant_id, o.transaction_date);
  INSERT INTO public.treasury(branch_id, tenant_id, type, category, amount, description, reference_id, created_by, payment_method,
                              reference_number, transfer_to_account, transfer_from_account, is_fee, created_at, transaction_date)
  VALUES (o.branch_id, o.tenant_id, o.type, o.category, round(p_amount, 2), o.description || ' (بعد التعديل)', o.reference_id, auth.uid(),
          p_method, p_ref, p_to, p_from, coalesce(o.is_fee, false),
          CASE WHEN v_day = o.transaction_date THEN o.created_at ELSE now() END, v_day)
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;

-- a fee row tied to its operation (reference_id), on the operation's day: on the other side = income, on us = expense
CREATE OR REPLACE FUNCTION public._fee_ref_write(p_main uuid, p_ref_id uuid, p_method text, p_fee numeric, p_on_cust boolean, p_label text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE m public.treasury%ROWTYPE; v_id uuid;
BEGIN
  IF coalesce(p_fee, 0) <= 0 OR coalesce(p_method, 'cash') = 'cash' THEN RETURN NULL; END IF;
  SELECT * INTO m FROM public.treasury WHERE id = p_main;
  INSERT INTO public.treasury(branch_id, tenant_id, type, category, amount, description, reference_id, created_by, is_fee, payment_method,
                              created_at, transaction_date)
  VALUES (m.branch_id, m.tenant_id, CASE WHEN coalesce(p_on_cust, false) THEN 'income' ELSE 'expense' END::treasury_type, 'transfer_fee',
          round(p_fee, 2), CASE WHEN coalesce(p_on_cust, false) THEN 'عمولة على الموظف ' ELSE 'عمولة ' END || p_method || ' - ' || p_label,
          p_ref_id, auth.uid(), true, p_method, m.created_at, m.transaction_date)
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;

-- the vessel / numbers / fee of an operation's money row + its fee rows (reference_id = the operation)
CREATE OR REPLACE FUNCTION public._money_row_edit(p_ref_id uuid, p_category text, p_amount numeric, p_method text, p_ref text, p_to text,
                                                 p_from text, p_fee numeric, p_on_cust boolean, p_label text, p_reason text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE m public.treasury%ROWTYPE; f record; v_main uuid; v_fee numeric; v_old_fee numeric := 0; v_old_in boolean := false;
  v_moved boolean; v_fee_changed boolean; n int := 0;
BEGIN
  SELECT t.* INTO m FROM public.treasury t
   WHERE t.reference_id = p_ref_id AND t.category = p_category AND t.type = 'expense' AND public._till_live(t.id)
   ORDER BY t.created_at DESC LIMIT 1;
  IF m.id IS NULL THEN RAISE EXCEPTION 'مفيش حركة فلوس للعملية دي'; END IF;
  IF coalesce(nullif(p_method, ''), 'cash') <> 'cash' AND NOT public.vessel_is_known(m.tenant_id, p_method) THEN RAISE EXCEPTION 'اختر طريقة الدفع'; END IF;
  v_fee := CASE WHEN coalesce(nullif(p_method, ''), 'cash') = 'cash' THEN 0 ELSE round(greatest(coalesce(p_fee, 0), 0), 2) END;
  SELECT coalesce(sum(t.amount), 0), coalesce(bool_or(t.type = 'income'), false) INTO v_old_fee, v_old_in FROM public.treasury t
   WHERE t.reference_id = p_ref_id AND t.category = 'transfer_fee' AND public._till_live(t.id);
  v_moved := round(m.amount, 2) <> round(p_amount, 2) OR m.payment_method IS DISTINCT FROM coalesce(nullif(p_method, ''), 'cash')
             OR m.reference_number IS DISTINCT FROM nullif(p_ref, '') OR m.transfer_to_account IS DISTINCT FROM nullif(p_to, '')
             OR m.transfer_from_account IS DISTINCT FROM nullif(p_from, '');
  v_fee_changed := v_moved OR v_old_fee <> v_fee OR (v_fee > 0 AND v_old_in <> coalesce(p_on_cust, false));
  v_main := m.id;
  IF v_fee_changed THEN
    FOR f IN SELECT t.id FROM public.treasury t WHERE t.reference_id = p_ref_id AND t.category = 'transfer_fee' AND public._till_live(t.id) LOOP
      PERFORM public.till_cancel_on_original_date(f.id, 'تعديل العمولة — ' || p_reason); n := n + 1;
    END LOOP;
  END IF;
  IF v_moved THEN
    v_main := public._till_redo(m.id, p_amount, coalesce(nullif(p_method, ''), 'cash'), nullif(p_ref, ''), nullif(p_to, ''), nullif(p_from, ''),
                                'تعديل ' || p_label || ' — ' || p_reason);
  END IF;
  IF v_fee_changed THEN
    PERFORM public._fee_ref_write(v_main, p_ref_id, coalesce(nullif(p_method, ''), 'cash'), v_fee, p_on_cust, p_label);
  END IF;
  RETURN jsonb_build_object('treasury_id', v_main, 'moved', v_moved, 'fee', v_fee, 'fee_changed', v_fee_changed);
END $function$;

CREATE OR REPLACE FUNCTION public.edit_salary_payment(p_salary_id uuid, p_payment_method text, p_reference_number text,
  p_transfer_to_account text, p_transfer_from_account text, p_fee_amount numeric, p_fee_on_customer boolean, p_reason text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_user uuid := auth.uid(); s record; v_emp record; v_res jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'اكتب سبب التعديل'; END IF;
  SELECT * INTO s FROM public.salaries WHERE id = p_salary_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الصرف غير موجود'; END IF;
  IF s.status <> 'active' THEN RAISE EXCEPTION 'الصرف ملغي'; END IF;
  IF s.tenant_id IS DISTINCT FROM public.current_tenant_id() AND NOT public.is_super_admin(v_user) THEN RAISE EXCEPTION 'غير مصرح'; END IF;
  IF NOT (public.is_admin(v_user) OR public.is_owner(v_user) OR public.is_super_admin(v_user)) THEN RAISE EXCEPTION 'تعديل صرف المرتب للمالك والمدير بس'; END IF;
  SELECT id, name, branch_id INTO v_emp FROM public.employees WHERE id = s.employee_id;
  v_res := public._money_row_edit(s.id, 'salary', s.net_salary, p_payment_method, p_reference_number, p_transfer_to_account,
                                  p_transfer_from_account, p_fee_amount, p_fee_on_customer, 'راتب ' || v_emp.name, btrim(p_reason));
  INSERT INTO public.audit_log(user_id, user_name, branch_id, action, entity, entity_id, details, tenant_id)
  VALUES (v_user, (SELECT name FROM public.profiles WHERE id = v_user), v_emp.branch_id, 'UPDATE', 'salary', s.id::text,
          v_res || jsonb_build_object('month', s.month, 'method', p_payment_method, 'reason', p_reason), s.tenant_id);
  RETURN v_res;
END $function$;

CREATE OR REPLACE FUNCTION public.edit_employee_advance(p_advance_id uuid, p_amount numeric, p_monthly_deduct numeric, p_payment_method text,
  p_reference_number text, p_transfer_to_account text, p_transfer_from_account text, p_fee_amount numeric, p_fee_on_customer boolean, p_reason text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); a public.advances%ROWTYPE; v_emp record; v_taken numeric; v_amt numeric := round(coalesce(p_amount, 0), 2); v_res jsonb;
BEGIN
  IF v_uid IS NULL OR NOT (public.is_admin(v_uid) OR public.is_owner(v_uid) OR public.is_super_admin(v_uid)) THEN
    RAISE EXCEPTION 'تعديل السلفة للمالك والمدير بس' USING ERRCODE = '42501';
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'اكتب سبب التعديل'; END IF;
  SELECT * INTO a FROM public.advances WHERE id = p_advance_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'السلفة غير موجودة'; END IF;
  IF a.tenant_id IS DISTINCT FROM public.current_tenant_id() AND NOT public.is_super_admin(v_uid) THEN RAISE EXCEPTION 'غير مصرح'; END IF;
  IF a.status = 'cancelled' THEN RAISE EXCEPTION 'السلفة ملغية'; END IF;
  IF a.count_session_id IS NOT NULL THEN RAISE EXCEPTION 'السلفة دي من عجز جرد — تتعدل من الجرد نفسه'; END IF;
  IF a.voucher_id IS NOT NULL THEN RAISE EXCEPTION 'السلفة دي معمولة بسند — عدّل السند نفسه'; END IF;
  IF v_amt <= 0 THEN RAISE EXCEPTION 'أدخل مبلغ السلفة'; END IF;
  IF coalesce(p_monthly_deduct, 0) <= 0 THEN RAISE EXCEPTION 'أدخل قيمة الخصم الشهري'; END IF;
  v_taken := round(coalesce(a.amount, 0) - coalesce(a.remaining, 0), 2);
  IF v_amt < v_taken THEN RAISE EXCEPTION 'اتخصم من السلفة % من المرتبات — المبلغ مينفعش يقل عن كده', v_taken; END IF;
  SELECT id, name, branch_id INTO v_emp FROM public.employees WHERE id = a.employee_id;
  PERFORM public.assert_access(v_emp.branch_id, 'advances.update');
  v_res := public._money_row_edit(a.id, 'advance', v_amt, p_payment_method, p_reference_number, p_transfer_to_account,
                                  p_transfer_from_account, p_fee_amount, p_fee_on_customer, 'سلفة ' || v_emp.name, btrim(p_reason));
  UPDATE public.advances SET amount = v_amt, monthly_deduct = round(p_monthly_deduct, 2), remaining = v_amt - v_taken WHERE id = a.id;
  INSERT INTO public.audit_log (user_id, user_name, action, entity, entity_id, details, tenant_id)
  VALUES (v_uid, (SELECT coalesce(name, username) FROM public.profiles WHERE id = v_uid), 'update', 'advance', a.id,
          v_res || jsonb_build_object('employee', v_emp.name, 'old_amount', a.amount, 'amount', v_amt, 'reason', p_reason), a.tenant_id);
  RETURN v_res || jsonb_build_object('advance_id', a.id, 'amount', v_amt, 'remaining', v_amt - v_taken);
END $function$;
REVOKE ALL ON FUNCTION public._till_live(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._till_redo(uuid, numeric, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._fee_ref_write(uuid, uuid, text, numeric, boolean, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._money_row_edit(uuid, text, numeric, text, text, text, text, numeric, boolean, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.edit_salary_payment(uuid, text, text, text, text, numeric, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.edit_employee_advance(uuid, numeric, numeric, text, text, text, text, numeric, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_salary_payment(uuid, text, text, text, text, numeric, boolean, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.edit_employee_advance(uuid, numeric, numeric, text, text, text, text, numeric, boolean, text) TO authenticated, service_role;
