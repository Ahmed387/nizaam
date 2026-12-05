-- 0337 — «العمولة علينا ولا على …؟» on EVERY money movement by a transfer (owner 2026-12-05: «اتأكد بردوا إنها في جميع
-- وسائل الدفع والحركات … عشان مش كل شوية هنعدل»).
--
-- 0336 covered the returns. The other screens that move money by a vessel had no fee at all: a 2025-invoice return paid
-- back, a partner's contribution / withdrawal / advance repayment, buying / selling a fixed asset, moving capital to or
-- between branches. Their save paths stay as they are; right after the save the screen sends the fee WE carry:
--   record_till_fee_recent(branch | NULL, method, amount | NULL, 'income' | 'expense', mode, value)
-- = finds the till row the caller just wrote (same branch / method / amount / direction, last 10 minutes, no fee yet)
--   and adds ONE is_fee till row «عمولات تحويل» in the same vessel on the same day + ONE system payment voucher
--   (source_type 'till_fee', source_id = that till row) — the shape of a voucher's own fee (5800 in the books).
-- «على الطرف الآخر» sends nothing. Cash and book vessels never have a fee. amount NULL = the amount the server decided
-- (money given back when a sale / purchase invoice is cancelled — also after the owner approves a cancel request).
--
-- And the refund of an invoice edit («يُردّ إليه الآن», 0141) took the vessel's fee from the old settings
-- (calculate_payment_fee); it now takes the fee the owner typed (excess.fee_mode / fee_value; nothing = no fee).

CREATE OR REPLACE FUNCTION public.record_till_fee_recent(p_branch uuid, p_method text, p_amount numeric, p_type text,
                                                         p_fee_mode text, p_fee_value numeric)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_t uuid := public.current_tenant_id(); r record; v_fee numeric; v_tr uuid; v_v uuid; uname text;
BEGIN
  IF coalesce(p_fee_mode, 'none') NOT IN ('fixed', 'percent') THEN RETURN NULL; END IF;
  IF coalesce(nullif(p_method, ''), 'cash') = 'cash'
     OR EXISTS (SELECT 1 FROM public.transfer_fees f WHERE f.tenant_id = v_t AND f.payment_method = p_method AND f.kind = 'virtual') THEN
    RAISE EXCEPTION 'لا توجد عمولة على النقدي أو الوعاء الدفتري';
  END IF;
  SELECT t.* INTO r FROM public.treasury t
   WHERE t.tenant_id = v_t AND (p_branch IS NULL OR t.branch_id = p_branch)
     AND t.payment_method = p_method AND (p_amount IS NULL OR t.amount = round(p_amount, 2)) AND t.type::text = p_type
     AND NOT coalesce(t.is_fee, false)
     AND (t.created_by = auth.uid() OR t.created_by IS NULL)
     AND t.created_at > now() - interval '10 minutes'
     AND NOT EXISTS (SELECT 1 FROM public.vouchers v WHERE v.source_type = 'till_fee' AND v.source_id = t.id AND v.status = 'active')
   ORDER BY t.created_at DESC LIMIT 1;
  IF r.id IS NULL THEN RAISE EXCEPTION 'لم نجد حركة الخزينة التي سُجّلت الآن لتسجيل عمولتها'; END IF;
  PERFORM public.assert_access(r.branch_id, NULL);

  v_fee := public.money_transfer_fee(p_method, r.amount, p_fee_mode, p_fee_value);
  IF v_fee <= 0 THEN RETURN NULL; END IF;

  SELECT name INTO uname FROM public.profiles WHERE id = auth.uid();
  PERFORM set_config('app.skip_treasury_voucher', '1', true);
  INSERT INTO public.treasury (tenant_id, branch_id, type, category, amount, description, payment_method, is_fee, created_by, transaction_date)
  VALUES (v_t, r.branch_id, 'expense'::treasury_type, 'عمولات تحويل', v_fee, 'عمولة تحويل — ' || coalesce(r.description, r.category, ''),
          p_method, true, auth.uid(), r.transaction_date)
  RETURNING id INTO v_tr;
  INSERT INTO public.vouchers (tenant_id, branch_id, voucher_number, type, source, source_type, source_id,
                               treasury_id, category_id, amount, payment_method, description, voucher_date, created_by, created_by_name)
  VALUES (v_t, r.branch_id, public.next_voucher_number(v_t, 'payment'), 'payment', 'system', 'till_fee', r.id,
          v_tr, public.get_system_category(v_t, 'payment', 'transfer_fee'), v_fee, p_method,
          'عمولة تحويل — ' || coalesce(r.description, r.category, ''), r.transaction_date, auth.uid(), uname)
  RETURNING id INTO v_v;
  PERFORM set_config('app.skip_treasury_voucher', '0', true);
  RETURN v_v;
END $function$;

REVOKE ALL ON FUNCTION public.record_till_fee_recent(uuid, text, numeric, text, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_till_fee_recent(uuid, text, numeric, text, text, numeric) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('record_till_fee_recent', '0337', 'the fee WE carry on a till row the caller wrote in the last 10 minutes (same branch / method / amount / direction): one is_fee row + system voucher')
ON CONFLICT (function_name) DO NOTHING;

-- the invoice-edit refund takes the typed fee
DO $patch$
DECLARE d text; old text := 'public.calculate_payment_fee(coalesce(v_ex->>''method'', ''cash''), (v_ex->>''amount'')::numeric)';
BEGIN
  d := pg_get_functiondef('public.apply_document_edit(jsonb)'::regprocedure);
  IF position(old IN d) = 0 THEN RAISE EXCEPTION '0337: apply_document_edit text not found'; END IF;
  d := replace(d, old, 'public.money_transfer_fee(coalesce(v_ex->>''method'', ''cash''), (v_ex->>''amount'')::numeric, coalesce(v_ex->>''fee_mode'', ''none''), nullif(v_ex->>''fee_value'', '''')::numeric)');
  EXECUTE d;
END $patch$;
