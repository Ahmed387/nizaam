-- 0399 (owner 2026-12-17, spec SPEC-edit-in-place.md §3): editing a sale / purchase return keeps the SAME refund voucher
-- (same till row, same number, «معدّل» line) and the SAME fee voucher when the fee stays on the same side.
-- The return document itself is still re-issued as today (cancel + new return on the old day); only its money follows in place:
--   * edit_*_return remembers the old refund row (app.return_inplace_tr) and the old fee voucher (app.return_inplace_fee);
--   * cancel_*_return writes no «إلغاء مرتجع» money row for it, and the fee voucher is not cancelled with the old return;
--   * the new return's refund trigger edits that row in place (_till_inplace) and points it (and its voucher) to the new return;
--   * _return_money_after_edit: a refund that became zero is cancelled for real; the fee is edited in place or re-issued.

-- ── 1. the new return's refund: the old row in place ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._return_refund_inplace(p_new uuid, p_amount numeric, p_method text, p_ref text, p_to text, p_from text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_tr text := coalesce(current_setting('app.return_inplace_tr', true), ''); v_old uuid;
BEGIN
  IF v_tr = '' OR coalesce(p_amount, 0) <= 0 THEN RETURN false; END IF;
  PERFORM set_config('app.return_inplace_tr', '', true);
  SELECT reference_id INTO v_old FROM public.treasury WHERE id = v_tr::uuid;
  PERFORM public._till_inplace(v_tr::uuid, p_amount, coalesce(nullif(p_method, ''), 'cash'), nullif(p_ref, ''),
                               nullif(p_to, ''), nullif(p_from, ''), 'تعديل المرتجع');
  UPDATE public.treasury SET reference_id = p_new WHERE id = v_tr::uuid;
  UPDATE public.vouchers SET source_id = p_new WHERE treasury_id = v_tr::uuid AND source_id IS NOT DISTINCT FROM v_old;
  RETURN true;
END $f$;

CREATE OR REPLACE FUNCTION public.process_return_refund()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_cash_out numeric; v_ts timestamptz;
BEGIN
  v_cash_out := COALESCE(NEW.refund_cash_amount, 0) + COALESCE(NEW.refund_transfer_amount, 0);
  IF COALESCE(NEW.status, 'active') = 'active' AND v_cash_out > 0 THEN
    -- 0399: an edited return keeps its refund voucher (same row, same number)
    IF public._return_refund_inplace(NEW.id, v_cash_out, NEW.refund_method, NEW.refund_reference, NEW.refund_account, NULL) THEN
      RETURN NEW;
    END IF;
    v_ts := CASE WHEN NEW.invoice_date IS NULL
                   OR (NEW.invoice_date AT TIME ZONE 'Africa/Cairo')::date = (now() AT TIME ZONE 'Africa/Cairo')::date
                 THEN now() ELSE NEW.invoice_date END;
    INSERT INTO public.treasury(branch_id, type, category, amount, description, reference_id, created_by, tenant_id, payment_method, reference_number, transfer_to_account, created_at)
    VALUES (NEW.branch_id, 'expense', 'return', v_cash_out, 'مرتجع فاتورة', NEW.id, NEW.created_by, NEW.tenant_id,
            NEW.refund_method, NEW.refund_reference, NEW.refund_account, v_ts);
  END IF;
  RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION public.process_purchase_return_refund()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_in numeric; v_ts timestamptz;
BEGIN
  v_in := COALESCE(NEW.refund_cash_amount, 0) + COALESCE(NEW.refund_transfer_amount, 0);
  IF COALESCE(NEW.status, 'active') = 'active' AND v_in > 0 THEN
    -- 0399: an edited return keeps its refund voucher (same row, same number)
    IF public._return_refund_inplace(NEW.id, v_in, NEW.refund_method, NEW.refund_reference, NULL, NEW.refund_account) THEN
      RETURN NEW;
    END IF;
    v_ts := CASE WHEN NEW.invoice_date IS NULL
                   OR (NEW.invoice_date AT TIME ZONE 'Africa/Cairo')::date = (now() AT TIME ZONE 'Africa/Cairo')::date
                 THEN now() ELSE NEW.invoice_date END;
    INSERT INTO public.treasury(branch_id, type, category, amount, description, reference_id,
                                created_by, tenant_id, payment_method, reference_number, transfer_from_account, created_at)
    VALUES (NEW.branch_id, 'income', 'purchase_return', v_in,
            'مرتجع شراء ' || COALESCE(NEW.return_number, ''), NEW.id, NEW.created_by, NEW.tenant_id,
            NEW.refund_method, NEW.refund_reference, NEW.refund_account, v_ts);
  END IF;
  RETURN NEW;
END $function$;

-- ── 2. the old return's fee voucher stays live while its return is re-issued ──────────────────────────────────
CREATE OR REPLACE FUNCTION public._return_fee_follow_cancel()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v record;
BEGIN
  IF NEW.status::text = 'cancelled' AND OLD.status::text IS DISTINCT FROM 'cancelled' THEN
    FOR v IN SELECT id, treasury_id FROM public.vouchers
              WHERE source_type = 'return_fee' AND source_id = NEW.id AND status::text = 'active'
                AND id::text <> coalesce(current_setting('app.return_inplace_fee', true), '') LOOP   -- 0399
      PERFORM public.till_cancel_on_original_date(v.treasury_id, 'إلغاء المرتجع ' || coalesce(NEW.return_number, ''));
    END LOOP;
  END IF;
  RETURN NEW;
END $function$;

-- ── 3. after the new return: a refund that went to zero, and the fee ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._return_money_after_edit(p_kind text, p_new uuid, p_old_type text, p_old_amount numeric,
                                                          p_fee_mode text, p_fee_value numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_tr text := coalesce(current_setting('app.return_inplace_tr', true), '');
        v_fv text := coalesce(current_setting('app.return_inplace_fee', true), '');
        fv public.vouchers%ROWTYPE; v_mode text; v_val numeric; v_method text; v_transfer numeric; v_fee numeric := 0; v_in boolean;
BEGIN
  PERFORM set_config('app.return_inplace_tr', '', true);
  PERFORM set_config('app.return_inplace_fee', '', true);
  -- the new return pays nothing back: the old refund leaves the till for real (on its day)
  IF v_tr <> '' AND public._till_live(v_tr::uuid) THEN
    PERFORM public.till_cancel_on_original_date(v_tr::uuid, 'تعديل المرتجع — مفيش فلوس راجعة');
  END IF;
  IF v_fv = '' THEN
    PERFORM public._return_fee_after_edit(p_kind, p_new, p_old_type, p_old_amount, p_fee_mode, p_fee_value);
    RETURN;
  END IF;
  SELECT * INTO fv FROM public.vouchers WHERE id = v_fv::uuid;
  IF p_fee_mode IS NOT NULL THEN v_mode := p_fee_mode; v_val := p_fee_value;
  ELSE v_mode := CASE WHEN p_old_type = 'receipt' THEN 'other_fixed' ELSE 'fixed' END; v_val := p_old_amount;
  END IF;
  IF p_kind = 'sale_return' THEN
    SELECT refund_method, coalesce(refund_transfer_amount, 0) INTO v_method, v_transfer FROM public.returns WHERE id = p_new;
  ELSE
    SELECT refund_method, coalesce(refund_transfer_amount, 0) INTO v_method, v_transfer FROM public.purchase_returns WHERE id = p_new;
  END IF;
  IF v_mode IN ('fixed', 'percent', 'other_fixed', 'other_percent') AND coalesce(v_val, 0) > 0
     AND coalesce(v_method, 'cash') NOT IN ('cash', 'credit', 'balance', 'mixed') AND v_transfer > 0 THEN
    v_fee := coalesce(public.money_transfer_fee(v_method, v_transfer, replace(v_mode, 'other_', ''), v_val), 0);
  END IF;
  v_in := v_mode IN ('other_fixed', 'other_percent');
  IF v_fee > 0 AND (fv.type::text = 'receipt') = v_in AND public._till_live(fv.treasury_id) THEN
    PERFORM public._till_inplace(fv.treasury_id, round(v_fee, 2), v_method, NULL, NULL, NULL, 'تعديل عمولة المرتجع');
    UPDATE public.vouchers SET source_id = p_new WHERE id = fv.id;
  ELSE
    IF public._till_live(fv.treasury_id) THEN
      PERFORM public.till_cancel_on_original_date(fv.treasury_id, 'تعديل عمولة المرتجع');
    END IF;
    IF v_fee > 0 THEN PERFORM public.record_return_fee(p_kind, p_new, v_mode, v_val); END IF;
  END IF;
END $f$;

-- ── 4. cancel_*_return: no «إلغاء مرتجع» money row for a refund that moves in place; edit_*_return sets it up ──
CREATE OR REPLACE FUNCTION pg_temp.p0399(p_sig text, p_old text, p_new text)
 RETURNS void LANGUAGE plpgsql AS $p$
DECLARE d text; c int;
BEGIN
  d := pg_get_functiondef(p_sig::regprocedure);
  c := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
  IF c <> 1 THEN RAISE EXCEPTION '0399: % — النص موجود % مرة', p_sig, c; END IF;
  EXECUTE replace(d, p_old, p_new);
END $p$;

SELECT pg_temp.p0399('public.cancel_sale_return(uuid,text)',
  $a$  IF v_money > 0 THEN$a$,
  $b$  IF v_money > 0 AND coalesce(current_setting('app.return_inplace_tr', true), '') = '' THEN   -- 0399$b$);
SELECT pg_temp.p0399('public.cancel_purchase_return(uuid,text)',
  $a$  IF v_money > 0 THEN$a$,
  $b$  IF v_money > 0 AND coalesce(current_setting('app.return_inplace_tr', true), '') = '' THEN   -- 0399$b$);

SELECT pg_temp.p0399('public.edit_sale_return(uuid,text,text,text,text,text,text,jsonb,text,numeric)',
  $a$  PERFORM public.cancel_sale_return(_return_id,$a$,
  $b$  -- 0399: the refund row and the fee voucher stay (same numbers) and follow the new return in place
  PERFORM set_config('app.return_inplace_tr', coalesce((SELECT CASE WHEN count(*) = 1 THEN min(t.id::text) END FROM public.treasury t
     WHERE t.reference_id = _return_id AND t.category = 'return' AND public._till_live(t.id)), ''), true);
  PERFORM set_config('app.return_inplace_fee', coalesce((SELECT v.id::text FROM public.vouchers v
     WHERE v.source_type = 'return_fee' AND v.source_id = _return_id AND v.status::text = 'active' LIMIT 1), ''), true);
  PERFORM public.cancel_sale_return(_return_id,$b$);
SELECT pg_temp.p0399('public.edit_sale_return(uuid,text,text,text,text,text,text,jsonb,text,numeric)',
  $a$PERFORM public._return_fee_after_edit('sale_return',$a$, $b$PERFORM public._return_money_after_edit('sale_return',$b$);

SELECT pg_temp.p0399('public.edit_purchase_return(uuid,text,jsonb,jsonb)',
  $a$  PERFORM public.cancel_purchase_return(_return_id,$a$,
  $b$  -- 0399: the refund row and the fee voucher stay (same numbers) and follow the new return in place
  PERFORM set_config('app.return_inplace_tr', coalesce((SELECT CASE WHEN count(*) = 1 THEN min(t.id::text) END FROM public.treasury t
     WHERE t.reference_id = _return_id AND t.category = 'purchase_return' AND public._till_live(t.id)), ''), true);
  PERFORM set_config('app.return_inplace_fee', coalesce((SELECT v.id::text FROM public.vouchers v
     WHERE v.source_type = 'return_fee' AND v.source_id = _return_id AND v.status::text = 'active' LIMIT 1), ''), true);
  PERFORM public.cancel_purchase_return(_return_id,$b$);
SELECT pg_temp.p0399('public.edit_purchase_return(uuid,text,jsonb,jsonb)',
  $a$PERFORM public._return_fee_after_edit('purchase_return',$a$, $b$PERFORM public._return_money_after_edit('purchase_return',$b$);

REVOKE ALL ON FUNCTION public._return_refund_inplace(uuid, numeric, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._return_money_after_edit(text, uuid, text, numeric, text, numeric) FROM PUBLIC, anon, authenticated;
