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
