-- 0336 — «العمولة علينا ولا على العميل/المورد؟» on returns (owner 2026-12-05: «في كل عملية (بيع شراء قبض صرف مرتجعات)
-- … العمولة علينا ولا على العميل/المورد ولو علينا بيظهر شاشة المعروفة (لا يوجد عمولة - عمولة ثابتة - عمولة بنسبة)»).
--
-- A sale return paid back by a transfer, or a purchase return the supplier pays back by a transfer, had no fee at all.
-- After the return is saved, the screen sends the fee WE carry (none / fixed / percent of the transferred part):
--   record_return_fee(kind 'sale_return' | 'purchase_return', return id, mode, value)
-- = ONE till row (expense, is_fee, «عمولات تحويل», in the refund's vessel, on the return's day) + ONE system payment
--   voucher (source_type 'return_fee', category «عمولات تحويل» 5800) — the same shape as a voucher's own fee.
-- «على العميل / المورد» sends nothing: no row, no voucher.
-- Who: the person who saved the return (within 2 hours) or the owner / an admin; the return must be active, paid back by
-- a transfer, and have no fee yet. Cancelling the return leaves the fee (the bank kept it), like a transfer between
-- branches (0140).

CREATE OR REPLACE FUNCTION public.record_return_fee(p_kind text, p_return_id uuid, p_fee_mode text, p_fee_value numeric)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant uuid; v_branch uuid; v_status text; v_by uuid; v_at timestamptz; v_day date; v_num text;
  v_method text; v_transfer numeric; v_fee numeric; v_tr uuid; v_v uuid; uname text;
BEGIN
  IF p_kind = 'sale_return' THEN
    SELECT tenant_id, branch_id, status::text, created_by, created_at, (invoice_date AT TIME ZONE 'Africa/Cairo')::date, return_number, refund_method, coalesce(refund_transfer_amount, 0)
      INTO v_tenant, v_branch, v_status, v_by, v_at, v_day, v_num, v_method, v_transfer
      FROM public.returns WHERE id = p_return_id;
  ELSIF p_kind = 'purchase_return' THEN
    SELECT tenant_id, branch_id, status::text, created_by, created_at, (invoice_date AT TIME ZONE 'Africa/Cairo')::date, return_number, refund_method, coalesce(refund_transfer_amount, 0)
      INTO v_tenant, v_branch, v_status, v_by, v_at, v_day, v_num, v_method, v_transfer
      FROM public.purchase_returns WHERE id = p_return_id;
  ELSE
    RAISE EXCEPTION 'نوع غير معروف';
  END IF;
  IF v_branch IS NULL THEN RAISE EXCEPTION 'المرتجع غير موجود'; END IF;

  PERFORM public.assert_access(v_branch, NULL);
  IF NOT (public.is_admin(auth.uid()) OR public.is_owner(auth.uid())
          OR (v_by = auth.uid() AND v_at > now() - interval '2 hours')) THEN
    RAISE EXCEPTION 'عمولة المرتجع يسجّلها من حفظ المرتجع (خلال ساعتين) أو المالك' USING ERRCODE = '42501';
  END IF;
  IF v_status IS DISTINCT FROM 'active' AND v_status IS DISTINCT FROM 'completed' THEN
    RAISE EXCEPTION 'المرتجع ملغي';
  END IF;
  IF coalesce(v_method, 'cash') IN ('cash', 'credit', 'balance', 'mixed') OR v_transfer <= 0 THEN
    RAISE EXCEPTION 'هذا المرتجع ليس فيه أموال بتحويل — لا توجد عمولة';
  END IF;
  IF EXISTS (SELECT 1 FROM public.vouchers WHERE source_type = 'return_fee' AND source_id = p_return_id AND status = 'active') THEN
    RAISE EXCEPTION 'عمولة هذا المرتجع مسجَّلة من قبل';
  END IF;

  v_fee := public.money_transfer_fee(v_method, v_transfer, coalesce(p_fee_mode, 'none'), p_fee_value);
  IF v_fee <= 0 THEN RETURN NULL; END IF;

  SELECT name INTO uname FROM public.profiles WHERE id = auth.uid();
  PERFORM set_config('app.skip_treasury_voucher', '1', true);
  INSERT INTO public.treasury (tenant_id, branch_id, type, category, amount, description, payment_method, is_fee, created_by, transaction_date)
  VALUES (v_tenant, v_branch, 'expense'::treasury_type, 'عمولات تحويل', v_fee, 'عمولة تحويل مرتجع ' || v_num, v_method, true, auth.uid(), v_day)
  RETURNING id INTO v_tr;
  INSERT INTO public.vouchers (tenant_id, branch_id, voucher_number, type, source, source_type, source_id,
                               treasury_id, category_id, amount, payment_method, description, voucher_date, created_by, created_by_name)
  VALUES (v_tenant, v_branch, public.next_voucher_number(v_tenant, 'payment'), 'payment', 'system', 'return_fee', p_return_id,
          v_tr, public.get_system_category(v_tenant, 'payment', 'transfer_fee'), v_fee, v_method,
          'عمولة تحويل مرتجع ' || v_num, v_day, auth.uid(), uname)
  RETURNING id INTO v_v;
  PERFORM set_config('app.skip_treasury_voucher', '0', true);
  RETURN v_v;
END $function$;

REVOKE ALL ON FUNCTION public.record_return_fee(text, uuid, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_return_fee(text, uuid, text, numeric) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('record_return_fee', '0336', 'the fee WE carry on a return paid back by a transfer: one is_fee till row + system voucher; saver (2 h) / owner / admin')
ON CONFLICT (function_name) DO NOTHING;
