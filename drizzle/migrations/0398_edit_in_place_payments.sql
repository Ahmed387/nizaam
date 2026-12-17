-- 0398 (owner 2026-12-17, spec SPEC-edit-in-place.md): the money row of an edited operation is changed IN PLACE —
-- same till row, same voucher number, no «إلغاء سند» row — for: a payment on an invoice, a plan payment, a salary,
-- an advance; and every fee that stays on the same side (_fee_reapply / _money_row_edit) follows on its own number.

-- ── 1. _till_row_edit: no numbers given + same vessel = keep the row's numbers; a fee row that moves takes the
--       number of its operation's row edited in this same transaction ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._till_row_edit(p_id uuid, p_amount numeric, p_method text, p_ref text, p_to text, p_from text,
                                                 p_desc text, p_category text, p_date date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE t treasury%ROWTYPE; n treasury%ROWTYPE; b_old0 numeric[]; b_new0 numeric[]; b_old1 numeric[]; b_new1 numeric[];
        lbl text; d numeric; v_to text := p_to; v_from text := p_from; v_pm text; v_num text;
BEGIN
  SELECT * INTO t FROM treasury WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'حركة الخزنة غير موجودة'; END IF;
  IF coalesce(p_amount, 0) <= 0 THEN RAISE EXCEPTION 'المبلغ لازم يكون أكبر من صفر'; END IF;
  v_pm := coalesce(p_method, t.payment_method);
  IF p_to IS NULL AND p_from IS NULL THEN
    IF v_pm IS NOT DISTINCT FROM t.payment_method THEN
      v_to := t.transfer_to_account; v_from := t.transfer_from_account;
    ELSIF coalesce(t.is_fee, false) AND coalesce(v_pm, 'cash') <> 'cash' THEN
      SELECT a.account_number INTO v_num FROM treasury s JOIN vessel_accounts a ON a.id = s.vessel_account_id
       WHERE s.xmin::text::bigint = pg_current_xact_id()::text::bigint % 4294967296
         AND s.branch_id = t.branch_id AND s.payment_method = v_pm AND NOT coalesce(s.is_fee, false) AND s.id <> t.id
       ORDER BY s.moved_at DESC NULLS LAST LIMIT 1;
      IF t.type = 'income' THEN v_to := v_num; ELSE v_from := v_num; END IF;
    END IF;
  END IF;
  b_old0 := public._till_scope_bal(t.tenant_id, t.branch_id, t.payment_method, t.vessel_account_id);

  PERFORM set_config('app.till_edit', '1', true);
  UPDATE treasury SET amount = round(p_amount, 2),
         payment_method = v_pm,
         reference_number = p_ref,
         transfer_to_account = v_to, transfer_from_account = v_from,
         vessel_account_id = NULL,
         description = p_desc,
         category = coalesce(p_category, category),
         transaction_date = coalesce(p_date, transaction_date)
   WHERE id = p_id RETURNING * INTO n;
  PERFORM set_config('app.till_edit', '0', true);

  b_new1 := public._till_scope_bal(n.tenant_id, n.branch_id, n.payment_method, n.vessel_account_id);
  b_old1 := public._till_scope_bal(t.tenant_id, t.branch_id, t.payment_method, t.vessel_account_id);
  d := CASE WHEN n.type = 'income' THEN n.amount ELSE -n.amount END;
  IF n.branch_id = t.branch_id AND coalesce(n.payment_method, '') = coalesce(t.payment_method, '')
     AND n.vessel_account_id IS NOT DISTINCT FROM t.vessel_account_id THEN
    b_new0 := b_old0;
  ELSE
    b_new0 := ARRAY[b_new1[1] - d, b_new1[2] - d, b_new1[3] - d];
  END IF;
  lbl := public._vessel_label(n.tenant_id, coalesce(n.payment_method, 'cash'));
  IF b_new1[1] < 0 AND b_new1[1] < coalesce(b_new0[1], 0) THEN
    RAISE EXCEPTION 'رصيد % غير كافٍ بعد التعديل — هيبقى % ج.م', lbl, round(b_new1[1], 2) USING ERRCODE = 'check_violation';
  END IF;
  IF b_new1[2] IS NOT NULL AND b_new1[2] < 0 AND b_new1[2] < coalesce(b_new0[2], 0) THEN
    RAISE EXCEPTION 'رصيد الرقم % غير كافٍ بعد التعديل — هيبقى % ج.م', coalesce(n.transfer_from_account, n.transfer_to_account, ''), round(b_new1[2], 2)
      USING ERRCODE = 'check_violation';
  END IF;
  IF b_new1[3] IS NOT NULL AND b_new1[3] < 0 AND b_new1[3] < coalesce(b_new0[3], 0) THEN
    RAISE EXCEPTION 'رصيد % (محفظة مشتركة) غير كافٍ بعد التعديل — هيبقى % ج.م', lbl, round(b_new1[3], 2) USING ERRCODE = 'check_violation';
  END IF;
  IF (n.branch_id, coalesce(n.payment_method, ''), n.vessel_account_id) IS DISTINCT FROM (t.branch_id, coalesce(t.payment_method, ''), t.vessel_account_id) THEN
    IF (b_old1[1] < 0 AND b_old1[1] < b_old0[1]) OR (b_old1[2] IS NOT NULL AND b_old1[2] < 0 AND b_old1[2] < b_old0[2]) THEN
      RAISE EXCEPTION 'مينفعش تنقل الحركة: رصيد % القديم هيبقى بالسالب', public._vessel_label(t.tenant_id, coalesce(t.payment_method, 'cash'))
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
END $f$;

-- ── 2. one till row + its voucher, in place (same number, the voucher shows «معدّل») ───────────────────────────
CREATE OR REPLACE FUNCTION public._till_inplace(p_id uuid, p_amount numeric, p_method text, p_ref text, p_to text, p_from text, p_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE t treasury%ROWTYPE; n treasury%ROWTYPE; v vouchers%ROWTYPE; v_uname text; v_ch jsonb := '{}'::jsonb;
BEGIN
  SELECT * INTO t FROM treasury WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'حركة الخزنة غير موجودة'; END IF;
  SELECT * INTO v FROM vouchers WHERE treasury_id = p_id AND status = 'active' LIMIT 1;
  IF v.id IS NOT NULL THEN PERFORM public._voucher_journal_drop(v.id); END IF;
  PERFORM public._till_row_edit(p_id, p_amount, p_method, p_ref, p_to, p_from, t.description, NULL, NULL);
  SELECT * INTO n FROM treasury WHERE id = p_id;
  IF v.id IS NOT NULL THEN
    SELECT name INTO v_uname FROM profiles WHERE id = auth.uid();
    IF round(t.amount, 2) <> round(n.amount, 2) THEN v_ch := v_ch || jsonb_build_object('amount', jsonb_build_object('old', t.amount, 'new', n.amount)); END IF;
    IF t.payment_method IS DISTINCT FROM n.payment_method THEN v_ch := v_ch || jsonb_build_object('payment_method', jsonb_build_object('old', t.payment_method, 'new', n.payment_method)); END IF;
    IF t.reference_number IS DISTINCT FROM n.reference_number THEN v_ch := v_ch || jsonb_build_object('reference_number', jsonb_build_object('old', t.reference_number, 'new', n.reference_number)); END IF;
    IF t.transfer_to_account IS DISTINCT FROM n.transfer_to_account THEN v_ch := v_ch || jsonb_build_object('transferred_to', jsonb_build_object('old', t.transfer_to_account, 'new', n.transfer_to_account)); END IF;
    IF t.transfer_from_account IS DISTINCT FROM n.transfer_from_account THEN v_ch := v_ch || jsonb_build_object('transferred_from', jsonb_build_object('old', t.transfer_from_account, 'new', n.transfer_from_account)); END IF;
    UPDATE vouchers SET amount = n.amount, payment_method = n.payment_method,
           reference_number = coalesce(n.reference_number, reference_number),
           transferred_to = CASE WHEN n.transfer_to_account IS NOT NULL OR n.payment_method IS DISTINCT FROM t.payment_method THEN n.transfer_to_account ELSE transferred_to END,
           transferred_from = CASE WHEN n.transfer_from_account IS NOT NULL OR n.payment_method IS DISTINCT FROM t.payment_method THEN n.transfer_from_account ELSE transferred_from END,
           edited_at = now(), edited_by = auth.uid(), edited_by_name = v_uname, edit_reason = p_reason, edit_count = edit_count + 1
     WHERE id = v.id;
    PERFORM public.post_voucher_journal(v.id);
    IF v_ch <> '{}'::jsonb THEN
      INSERT INTO voucher_edit_log (tenant_id, voucher_id, edited_by, edited_by_name, reason, changes)
      VALUES (v.tenant_id, v.id, auth.uid(), v_uname, p_reason, v_ch);
    END IF;
  END IF;
  RETURN p_id;
END $f$;

-- ── 3. the helpers 0395 built on cancel + redo now edit in place ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._till_redo(p_old uuid, p_amount numeric, p_method text, p_ref text, p_to text, p_from text, p_reason text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  -- 0398: same row, same voucher (was: cancel on its day + a new row)
  RETURN public._till_inplace(p_old, p_amount, p_method, p_ref, p_to, p_from, p_reason);
END $function$;

CREATE OR REPLACE FUNCTION public._fee_reapply(p_branch uuid, p_tenant uuid, p_old_tr uuid, p_old_method text, p_old_fee numeric,
                                              p_old_on_cust boolean, p_new_method text, p_new_fee numeric, p_new_on_cust boolean,
                                              p_at timestamptz, p_label text, p_reference text, p_reason text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_old uuid := p_old_tr;
BEGIN
  IF coalesce(p_old_fee, 0) > 0 AND v_old IS NULL THEN
    v_old := public._fee_row_find(p_branch, p_old_method, p_old_fee, p_at, coalesce(p_old_on_cust, false));
  END IF;
  -- 0398: the fee stays on the same side → the same fee row and voucher, in place
  IF v_old IS NOT NULL AND public._till_live(v_old) AND coalesce(p_old_on_cust, false) = coalesce(p_new_on_cust, false)
     AND coalesce(p_new_fee, 0) > 0 AND coalesce(p_new_method, 'cash') NOT IN ('cash', '') THEN
    RETURN public._till_inplace(v_old, round(p_new_fee, 2), p_new_method, p_reference, NULL, NULL,
                                'تعديل العمولة' || coalesce(' — ' || nullif(btrim(p_reason), ''), ''));
  END IF;
  IF coalesce(p_old_fee, 0) > 0 THEN
    IF v_old IS NOT NULL THEN
      PERFORM public.till_cancel_on_original_date(v_old, 'تعديل العمولة' || coalesce(' — ' || nullif(btrim(p_reason), ''), ''));
    ELSE
      PERFORM public._fee_row_write(p_branch, p_tenant, p_old_method, p_old_fee, NOT coalesce(p_old_on_cust, false), p_at,
                                    'عكس عمولة قديمة — ' || coalesce(p_label, ''), p_reference);
    END IF;
  END IF;
  RETURN public._fee_row_write(p_branch, p_tenant, p_new_method, p_new_fee, p_new_on_cust, p_at, p_label, p_reference);
END $function$;

CREATE OR REPLACE FUNCTION public._money_row_edit(p_ref_id uuid, p_category text, p_amount numeric, p_method text, p_ref text, p_to text,
                                                 p_from text, p_fee numeric, p_on_cust boolean, p_label text, p_reason text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE m public.treasury%ROWTYPE; f record; v_main uuid; v_fee numeric; v_old_fee numeric := 0; v_old_in boolean := false;
  v_moved boolean; v_fee_changed boolean; v_cnt int := 0; v_fee_row uuid; v_pm text;
BEGIN
  SELECT t.* INTO m FROM public.treasury t
   WHERE t.reference_id = p_ref_id AND t.category = p_category AND t.type = 'expense' AND public._till_live(t.id)
   ORDER BY t.created_at DESC LIMIT 1;
  IF m.id IS NULL THEN RAISE EXCEPTION 'مفيش حركة فلوس للعملية دي'; END IF;
  v_pm := coalesce(nullif(p_method, ''), 'cash');
  IF v_pm <> 'cash' AND NOT public.vessel_is_known(m.tenant_id, p_method) THEN RAISE EXCEPTION 'اختر طريقة الدفع'; END IF;
  v_fee := CASE WHEN v_pm = 'cash' THEN 0 ELSE round(greatest(coalesce(p_fee, 0), 0), 2) END;
  SELECT coalesce(sum(t.amount), 0), coalesce(bool_or(t.type = 'income'), false), count(*), (array_agg(t.id))[1]
    INTO v_old_fee, v_old_in, v_cnt, v_fee_row FROM public.treasury t
   WHERE t.reference_id = p_ref_id AND t.category = 'transfer_fee' AND public._till_live(t.id);
  v_moved := round(m.amount, 2) <> round(p_amount, 2) OR m.payment_method IS DISTINCT FROM v_pm
             OR m.reference_number IS DISTINCT FROM nullif(p_ref, '') OR m.transfer_to_account IS DISTINCT FROM nullif(p_to, '')
             OR m.transfer_from_account IS DISTINCT FROM nullif(p_from, '');
  v_fee_changed := v_moved OR v_old_fee <> v_fee OR (v_fee > 0 AND v_old_in <> coalesce(p_on_cust, false));
  v_main := m.id;
  -- the money row first (in place), so a fee that moves finds its number
  IF v_moved THEN
    v_main := public._till_inplace(m.id, p_amount, v_pm, nullif(p_ref, ''), nullif(p_to, ''), nullif(p_from, ''),
                                   'تعديل ' || p_label || ' — ' || p_reason);
  END IF;
  IF v_fee_changed THEN
    IF v_cnt = 1 AND v_fee > 0 AND v_old_in = coalesce(p_on_cust, false) THEN
      PERFORM public._till_inplace(v_fee_row, v_fee, v_pm, NULL, NULL, NULL, 'تعديل العمولة — ' || p_reason);   -- same side: in place
    ELSE
      FOR f IN SELECT t.id FROM public.treasury t WHERE t.reference_id = p_ref_id AND t.category = 'transfer_fee' AND public._till_live(t.id) LOOP
        PERFORM public.till_cancel_on_original_date(f.id, 'تعديل العمولة — ' || p_reason);
      END LOOP;
      PERFORM public._fee_ref_write(v_main, p_ref_id, v_pm, v_fee, p_on_cust, p_label);
    END IF;
  END IF;
  RETURN jsonb_build_object('treasury_id', v_main, 'moved', v_moved, 'fee', v_fee, 'fee_changed', v_fee_changed);
END $function$;

-- ── 4. a payment on an invoice / a plan payment: the same till row (was: cancel + «(بعد التصحيح)» row) ─────────────
CREATE OR REPLACE FUNCTION pg_temp.p0398(p_sig text, p_old text, p_new text)
 RETURNS void LANGUAGE plpgsql AS $p$
DECLARE d text; c int;
BEGIN
  d := pg_get_functiondef(p_sig::regprocedure);
  c := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
  IF c <> 1 THEN RAISE EXCEPTION '0398: % — النص موجود % مرة', p_sig, c; END IF;
  EXECUTE replace(d, p_old, p_new);
END $p$;

SELECT pg_temp.p0398('public.edit_invoice_payment(uuid,numeric,text,text,text,text,numeric,boolean,text,text)',
$a$    PERFORM public.till_cancel_on_original_date(v_orig.id,
      'تصحيح دفعة على فاتورة ' || COALESCE(v_inv.invoice_number, '') || COALESCE(' — ' || p_reason, ''));
    v_day := public.ledger_effective_date(v_pay.tenant_id, v_orig.transaction_date);
    INSERT INTO public.treasury($a$,
$b$    -- 0398: the same till row and voucher, in place
    PERFORM public._till_inplace(v_orig.id, v_new_amount, p_payment_method,
      COALESCE(p_reference_number, v_pay.reference_number),
      COALESCE(p_transfer_to_account, v_pay.transfer_to_account),
      COALESCE(p_transfer_from_account, v_pay.transfer_from_account),
      'تعديل دفعة على فاتورة ' || COALESCE(v_inv.invoice_number, '') || COALESCE(' — ' || p_reason, ''));
  END IF;
  IF false THEN
    INSERT INTO public.treasury($b$);

SELECT pg_temp.p0398('public.edit_payment_transaction(uuid,numeric,text,text,text,text,numeric,text,text,boolean)',
$a$      PERFORM public.till_cancel_on_original_date(v_orig.id,
        'تصحيح دفعة #' || substr(v_tx.id::text, 1, 8) || COALESCE(' — ' || p_reason, ''));
      v_day := public.ledger_effective_date(v_tx.tenant_id, v_orig.transaction_date);
      PERFORM set_config('app.contact_money',
        CASE WHEN v_tx.contact_id IS NOT NULL AND public.ledger_day(v_tx.created_at) >= public.ledger_cutoff() THEN '1' ELSE '' END, true);
      INSERT INTO public.treasury($a$,
$b$      -- 0398: the same till row and voucher, in place
      PERFORM set_config('app.contact_money',
        CASE WHEN v_tx.contact_id IS NOT NULL AND public.ledger_day(v_tx.created_at) >= public.ledger_cutoff() THEN '1' ELSE '' END, true);
      v_new_till := public._till_inplace(v_orig.id, v_new_amount, p_payment_method,
        COALESCE(p_reference_number, v_tx.reference_number),
        COALESCE(p_transfer_to_account, v_tx.transfer_to_account),
        COALESCE(p_transfer_from_account, v_tx.transfer_from_account),
        'تعديل دفعة #' || substr(v_tx.id::text, 1, 8) || COALESCE(' — ' || p_reason, ''));
      PERFORM set_config('app.contact_money', '', true);
    END IF;
  END IF;
  IF false THEN
    IF true THEN
      INSERT INTO public.treasury($b$);

REVOKE ALL ON FUNCTION public._till_inplace(uuid, numeric, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._till_row_edit(uuid, numeric, text, text, text, text, text, text, date) FROM PUBLIC, anon, authenticated;
