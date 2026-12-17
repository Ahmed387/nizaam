-- 0401 (owner 2026-12-17, spec SPEC-edit-in-place.md §3): editing a hawala (contact transfer) keeps the SAME vouchers —
-- the «من» receipt, the «إلى» payment and the fee voucher keep their numbers, creator and attachments; each is changed in place
-- (amount, party, category, description, reference, accounts, day) with the «معدّل» line and its edit log.
-- Same branch, owner across branches, and an approved cross-branch request all go through _ct_redo.
-- A fee voucher that switches side (لصالحنا ↔ علينا), moves branch, or is removed is cancelled for real; a new fee gets a new voucher.

-- one hawala voucher, in place
CREATE OR REPLACE FUNCTION public._ct_voucher_inplace(p_vid uuid, p_amount numeric, p_cat uuid, p_ptype voucher_party_type, p_pid uuid,
  p_pname text, p_desc text, p_ref text, p_to text, p_from text, p_day date, p_why text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v public.vouchers%ROWTYPE; v_cat text; v_uname text; v_ch jsonb := '{}'::jsonb;
BEGIN
  SELECT * INTO v FROM public.vouchers WHERE id = p_vid FOR UPDATE;
  IF v.id IS NULL OR v.status::text <> 'active' OR v.treasury_id IS NULL OR NOT public._till_live(v.treasury_id) THEN RETURN false; END IF;
  SELECT name INTO v_cat FROM public.voucher_categories WHERE id = p_cat;
  SELECT name INTO v_uname FROM public.profiles WHERE id = auth.uid();
  IF round(v.amount, 2) <> round(p_amount, 2) THEN v_ch := v_ch || jsonb_build_object('amount', jsonb_build_object('old', v.amount, 'new', round(p_amount, 2))); END IF;
  IF v.party_id IS DISTINCT FROM p_pid OR coalesce(v.party_name, '') <> coalesce(p_pname, '') THEN
    v_ch := v_ch || jsonb_build_object('party', jsonb_build_object('old', v.party_name, 'new', p_pname)); END IF;
  IF v.voucher_date IS DISTINCT FROM p_day THEN v_ch := v_ch || jsonb_build_object('voucher_date', jsonb_build_object('old', v.voucher_date, 'new', p_day)); END IF;
  IF coalesce(v.description, '') <> coalesce(p_desc, '') THEN v_ch := v_ch || jsonb_build_object('description', jsonb_build_object('old', v.description, 'new', p_desc)); END IF;
  IF coalesce(v.reference_number, '') <> coalesce(p_ref, '') THEN v_ch := v_ch || jsonb_build_object('reference_number', jsonb_build_object('old', v.reference_number, 'new', p_ref)); END IF;
  IF v.category_id IS DISTINCT FROM p_cat THEN v_ch := v_ch || jsonb_build_object('category', jsonb_build_object('old', (SELECT name FROM public.voucher_categories WHERE id = v.category_id), 'new', v_cat)); END IF;
  IF v_ch = '{}'::jsonb AND coalesce(v.transferred_to, '') = coalesce(p_to, '') AND coalesce(v.transferred_from, '') = coalesce(p_from, '') THEN
    RETURN true;   -- nothing to change on this voucher
  END IF;
  PERFORM public._voucher_journal_drop(v.id);
  PERFORM public._till_row_edit(v.treasury_id, p_amount, v.payment_method, p_ref, p_to, p_from, p_desc, v_cat, p_day);
  UPDATE public.vouchers SET amount = round(p_amount, 2), category_id = coalesce(p_cat, category_id), party_type = p_ptype, party_id = p_pid,
         party_name = p_pname, description = p_desc, reference_number = p_ref, transferred_to = p_to, transferred_from = p_from,
         voucher_date = p_day, edited_at = now(), edited_by = auth.uid(), edited_by_name = v_uname, edit_reason = p_why,
         edit_count = edit_count + 1
   WHERE id = v.id;
  PERFORM public.post_voucher_journal(v.id);
  IF v.party_id IS NOT NULL AND v.party_id IS DISTINCT FROM p_pid THEN
    PERFORM public.ledger_sync_safe(v.party_id, NULL, 'vouchers');   -- the old party lets the money go
  END IF;
  IF v_ch <> '{}'::jsonb THEN
    INSERT INTO public.voucher_edit_log (tenant_id, voucher_id, edited_by, edited_by_name, reason, changes)
    VALUES (v.tenant_id, v.id, auth.uid(), v_uname, p_why, v_ch);
  END IF;
  RETURN true;
END $f$;

-- the hawala's vouchers after its row was updated: in place when both of its vouchers are live, else the old way
CREATE OR REPLACE FUNCTION public._ct_redo(p_id uuid, p_why text, p_cross boolean, p_actor uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE r public.contact_transfers%ROWTYPE; f public.contacts%ROWTYPE; t public.contacts%ROWTYPE; fv public.vouchers%ROWTYPE;
  tv public.vouchers%ROWTYPE; ev public.vouchers%ROWTYPE; v_desc text; v_mlabel text; v_famt numeric; v_tamt numeric; v_ref text;
  v_cat_from uuid; v_cat_to uuid; v_fee_br uuid; v_in boolean; v_fee_v uuid; v_ok boolean; v_up boolean;
BEGIN
  SELECT * INTO r FROM public.contact_transfers WHERE id = p_id FOR UPDATE;
  SELECT * INTO fv FROM public.vouchers WHERE id = r.from_voucher_id;
  SELECT * INTO tv FROM public.vouchers WHERE id = r.to_voucher_id;
  IF fv.id IS NULL OR tv.id IS NULL OR fv.status::text <> 'active' OR tv.status::text <> 'active'
     OR fv.branch_id IS DISTINCT FROM r.branch_id OR tv.branch_id IS DISTINCT FROM coalesce(CASE WHEN p_cross THEN r.to_branch_id END, r.branch_id) THEN
    PERFORM public._ct_void_vouchers(r.id, p_why);
    IF p_cross THEN PERFORM public._ct_execute(r.id, p_actor); ELSE PERFORM public._ct_post_same(r.id); END IF;
    RETURN;
  END IF;
  SELECT * INTO f FROM public.contacts WHERE id = r.from_contact_id;
  SELECT * INTO t FROM public.contacts WHERE id = r.to_contact_id;
  v_cat_from := public._contact_transfer_category(r.tenant_id, 'receipt', r.from_side);
  v_cat_to := public._contact_transfer_category(r.tenant_id, 'payment', r.to_side);
  v_mlabel := coalesce((SELECT nullif(label, '') FROM public.transfer_fees WHERE tenant_id = r.tenant_id AND payment_method = r.pay_method LIMIT 1),
                       CASE r.pay_method WHEN 'cash' THEN 'نقدي' WHEN 'vodafone' THEN 'فودافون كاش' WHEN 'instapay' THEN 'إنستاباي' WHEN 'bank' THEN 'تحويل بنكي' END,
                       r.pay_method);
  IF p_cross THEN
    v_desc := 'حوالة ' || r.transfer_number || ': «' || f.name || '» (' || (SELECT name FROM public.branches WHERE id = r.branch_id) || ') حوّل لـ«' || t.name
              || '» (' || (SELECT name FROM public.branches WHERE id = r.to_branch_id) || ') ' || r.amount || ' — ' || v_mlabel;
  ELSE
    v_desc := 'حوالة ' || r.transfer_number || ': «' || f.name || '» حوّل لـ«' || t.name || '» ' || r.amount || ' — ' || v_mlabel;
  END IF;
  v_desc := v_desc || coalesce(' من ' || r.pay_from_account, '') || coalesce(' إلى ' || r.pay_to_account, '') || coalesce(' — عملية ' || r.pay_reference, '')
            || coalesce(' — ' || r.notes, '');
  SELECT a.from_amount, a.to_amount INTO v_famt, v_tamt FROM public._ct_fee_amounts(r.amount, r.fee_amount, r.fee_bearer) a;
  v_ref := coalesce(r.pay_reference, r.transfer_number);

  PERFORM set_config('app.contact_transfer_op', '1', true);
  -- the side that grows goes first, so the hawala till never dips below zero in between
  v_up := v_famt >= fv.amount;
  IF NOT v_up THEN
    v_ok := public._ct_voucher_inplace(tv.id, v_tamt, v_cat_to, r.to_side::voucher_party_type, t.id, t.name, v_desc, v_ref,
              coalesce(r.pay_to_account, 'حوالة'), coalesce(r.pay_from_account, 'حوالة'), r.transfer_date, p_why);
  END IF;
  v_ok := public._ct_voucher_inplace(fv.id, v_famt, v_cat_from, r.from_side::voucher_party_type, f.id, f.name, v_desc, v_ref,
            coalesce(r.pay_to_account, 'حوالة'), coalesce(r.pay_from_account, 'حوالة'), r.transfer_date, p_why);
  IF v_up THEN
    v_ok := public._ct_voucher_inplace(tv.id, v_tamt, v_cat_to, r.to_side::voucher_party_type, t.id, t.name, v_desc, v_ref,
              coalesce(r.pay_to_account, 'حوالة'), coalesce(r.pay_from_account, 'حوالة'), r.transfer_date, p_why);
  END IF;

  -- the fee voucher
  v_fee_br := CASE WHEN p_cross THEN coalesce(r.requested_branch_id, r.branch_id) ELSE r.branch_id END;
  v_in := r.fee_bearer IN ('payer', 'receiver');
  v_fee_v := r.fee_voucher_id;
  SELECT * INTO ev FROM public.vouchers WHERE id = r.fee_voucher_id;
  IF ev.id IS NOT NULL AND ev.status::text = 'active' AND coalesce(r.fee_amount, 0) > 0 AND coalesce(r.fee_bearer, 'none') <> 'none'
     AND (ev.type::text = 'receipt') = v_in AND ev.branch_id = v_fee_br THEN
    PERFORM set_config('app.fee_gl_method', r.pay_method, true);
    v_ok := public._ct_voucher_inplace(ev.id, round(r.fee_amount, 2), ev.category_id, ev.party_type, ev.party_id, ev.party_name,
              'عمولة ' || v_desc, v_ref, 'حوالة', 'حوالة', r.transfer_date, p_why);
    UPDATE public.vouchers SET fee_gl_method = r.pay_method WHERE id = ev.id;
    PERFORM set_config('app.fee_gl_method', '', true);
  ELSE
    IF ev.id IS NOT NULL AND ev.status::text = 'active' THEN
      PERFORM public.till_cancel_on_original_date(ev.treasury_id, p_why);
    END IF;
    v_fee_v := public._ct_fee_voucher(r.tenant_id, v_fee_br, r.fee_bearer, r.fee_amount, r.pay_method, v_ref, v_desc, r.transfer_date, r.transfer_time);
  END IF;
  PERFORM set_config('app.contact_transfer_op', '', true);
  UPDATE public.contact_transfers SET fee_voucher_id = v_fee_v,
         approval_status = CASE WHEN p_cross THEN 'approved' ELSE approval_status END,
         decided_by = CASE WHEN p_cross THEN p_actor ELSE decided_by END,
         decided_at = CASE WHEN p_cross THEN now() ELSE decided_at END
   WHERE id = r.id;
  PERFORM public.ledger_refresh_contact(f.id);
  PERFORM public.ledger_refresh_contact(t.id);
  PERFORM public.ledger_gl_sync(r.tenant_id, f.id, NULL);
  PERFORM public.ledger_gl_sync(r.tenant_id, t.id, NULL);
END $f$;
REVOKE ALL ON FUNCTION public._ct_voucher_inplace(uuid, numeric, uuid, voucher_party_type, uuid, text, text, text, text, text, date, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._ct_redo(uuid, text, boolean, uuid) FROM PUBLIC, anon, authenticated;

-- callers: no void before the update; _ct_redo after it
CREATE OR REPLACE FUNCTION pg_temp.p0401(p_sig text, p_old text, p_new text, p_n int)
 RETURNS void LANGUAGE plpgsql AS $p$
DECLARE d text; c int;
BEGIN
  d := pg_get_functiondef(p_sig::regprocedure);
  c := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
  IF c <> p_n THEN RAISE EXCEPTION '0401: % — النص موجود % مرة (المتوقع %)', p_sig, c, p_n; END IF;
  EXECUTE replace(d, p_old, p_new);
END $p$;

-- the «حوالات بين الحسابات» till is a clearing account (each hawala's receipt and payment net to zero, old days can leave it
-- below zero): an in-place hawala edit is not refused for its balance
SELECT pg_temp.p0401('public._till_row_edit(uuid,numeric,text,text,text,text,text,text,date)',
  $a$  lbl := public._vessel_label(n.tenant_id, coalesce(n.payment_method, 'cash'));$a$,
  $b$  IF n.payment_method = 'hawala' AND t.payment_method = 'hawala' THEN RETURN; END IF;   -- 0401: clearing till, no balance refusal
  lbl := public._vessel_label(n.tenant_id, coalesce(n.payment_method, 'cash'));$b$, 1);

SELECT pg_temp.p0401('public.edit_contact_transfer(uuid,uuid,uuid,text,uuid,text,numeric,date,time without time zone,text,text,text,text,text,numeric,text,text)',
  $a$    PERFORM public._ct_void_vouchers(r.id, 'تعديل الحوالة ' || r.transfer_number || ': ' || v_why);
$a$, $b$    -- 0401: the same vouchers are edited in place after the update (_ct_redo)
$b$, 2);
SELECT pg_temp.p0401('public.edit_contact_transfer(uuid,uuid,uuid,text,uuid,text,numeric,date,time without time zone,text,text,text,text,text,numeric,text,text)',
  $a$    PERFORM public._ct_post_same(r.id);$a$,
  $b$    PERFORM public._ct_redo(r.id, 'تعديل الحوالة ' || r.transfer_number || ': ' || v_why, false, v_uid);$b$, 1);
SELECT pg_temp.p0401('public.edit_contact_transfer(uuid,uuid,uuid,text,uuid,text,numeric,date,time without time zone,text,text,text,text,text,numeric,text,text)',
  $a$    PERFORM public._ct_execute(r.id, v_uid);$a$,
  $b$    PERFORM public._ct_redo(r.id, 'تعديل الحوالة ' || r.transfer_number || ': ' || v_why, true, v_uid);$b$, 1);

SELECT pg_temp.p0401('public._ct_apply_edit_request(uuid,uuid)',
  $a$  PERFORM public._ct_void_vouchers(o.id, 'تعديل الحوالة ' || o.transfer_number || ' (موافقة ' || q.transfer_number || ')');
$a$, $b$  -- 0401: the same vouchers are edited in place after the update (_ct_redo)
$b$, 1);
SELECT pg_temp.p0401('public._ct_apply_edit_request(uuid,uuid)',
  $a$  PERFORM public._ct_execute(o.id, p_actor);$a$,
  $b$  PERFORM public._ct_redo(o.id, 'تعديل الحوالة ' || o.transfer_number || ' (موافقة ' || q.transfer_number || ')', true, p_actor);$b$, 1);
