-- 0397 (owner 2026-12-17, spec SPEC-edit-in-place.md, س1 ضيف / س2 أيوه / س3 يبين العكسي):
-- «التعديل يغيّر السند نفسه (RV-8056 يفضل بنفس الرقم)» — a manual receipt / payment voucher is edited IN PLACE:
-- same voucher, same number, same till row, its creator / created time / attachments kept; no «إلغاء سند» row.
-- Its fee voucher follows on its own number (bearer switched or fee removed → the fee voucher alone is cancelled).
-- Every edit is logged (voucher_edit_log) and the voucher shows «معدّل — مين — إمتى — السبب».

-- ── 1. edit marks + log ──────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.vouchers ADD COLUMN IF NOT EXISTS edited_at timestamptz;
ALTER TABLE public.vouchers ADD COLUMN IF NOT EXISTS edited_by uuid;
ALTER TABLE public.vouchers ADD COLUMN IF NOT EXISTS edited_by_name text;
ALTER TABLE public.vouchers ADD COLUMN IF NOT EXISTS edit_reason text;
ALTER TABLE public.vouchers ADD COLUMN IF NOT EXISTS edit_count int NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.voucher_edit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  voucher_id uuid NOT NULL REFERENCES public.vouchers(id) ON DELETE CASCADE,
  edited_at timestamptz NOT NULL DEFAULT now(),
  edited_by uuid,
  edited_by_name text,
  reason text,
  changes jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS voucher_edit_log_voucher_idx ON public.voucher_edit_log (voucher_id, edited_at);
ALTER TABLE public.voucher_edit_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS voucher_edit_log_read ON public.voucher_edit_log;
CREATE POLICY voucher_edit_log_read ON public.voucher_edit_log FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.vouchers v WHERE v.id = voucher_id));   -- seen exactly when its voucher is seen
REVOKE ALL ON public.voucher_edit_log FROM anon;
GRANT SELECT ON public.voucher_edit_log TO authenticated;

-- ── 2. the guards a NEW till row passes also guard an edited one (only inside an in-place edit) ──────
DROP TRIGGER IF EXISTS a0_guard_vessel_access_edit ON public.treasury;
CREATE TRIGGER a0_guard_vessel_access_edit BEFORE UPDATE ON public.treasury FOR EACH ROW
  WHEN (current_setting('app.till_edit', true) = '1') EXECUTE FUNCTION public.a0_guard_vessel_access();
DROP TRIGGER IF EXISTS zzz_guard_treasury_account_branch_edit ON public.treasury;
CREATE TRIGGER zzz_guard_treasury_account_branch_edit BEFORE UPDATE ON public.treasury FOR EACH ROW
  WHEN (current_setting('app.till_edit', true) = '1') EXECUTE FUNCTION public.trg_treasury_account_branch();
DROP TRIGGER IF EXISTS zzz_treasury_account_limit_edit ON public.treasury;
CREATE CONSTRAINT TRIGGER zzz_treasury_account_limit_edit AFTER UPDATE ON public.treasury
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (current_setting('app.till_edit', true) = '1') EXECUTE FUNCTION public.trg_treasury_account_limit_check();

-- balance of the scopes one till row touches (branch + method, the number, the shared wallet)
CREATE OR REPLACE FUNCTION public._till_scope_bal(p_tenant uuid, p_branch uuid, p_method text, p_vessel uuid)
RETURNS numeric[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE pm text := coalesce(nullif(p_method, ''), 'cash'); m numeric; n numeric; w numeric;
BEGIN
  SELECT coalesce(sum(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0) INTO m
    FROM treasury WHERE branch_id = p_branch AND coalesce(nullif(payment_method, ''), 'cash') = pm;
  IF p_vessel IS NOT NULL THEN n := public._vessel_number_balance(p_vessel); END IF;
  IF pm <> 'cash' AND pm = ANY (public._shared_methods(p_tenant)) THEN w := public._spendable(p_tenant, p_branch, pm); END IF;
  RETURN ARRAY[m, n, w];
END $f$;

-- ── 3. edit ONE till row in place ───────────────────────────────────────────────────────────────────
-- p_to / p_from: the numbers on the row (NULL = keep). Refuses a result that leaves a scope below zero when the edit
-- made it worse (the same «رصيد غير كافٍ» a new expense gets).
CREATE OR REPLACE FUNCTION public._till_row_edit(p_id uuid, p_amount numeric, p_method text, p_ref text, p_to text, p_from text,
                                                 p_desc text, p_category text, p_date date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE t treasury%ROWTYPE; n treasury%ROWTYPE; b_old0 numeric[]; b_new0 numeric[]; b_old1 numeric[]; b_new1 numeric[];
        lbl text; d numeric;
BEGIN
  SELECT * INTO t FROM treasury WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'حركة الخزنة غير موجودة'; END IF;
  IF coalesce(p_amount, 0) <= 0 THEN RAISE EXCEPTION 'المبلغ لازم يكون أكبر من صفر'; END IF;
  b_old0 := public._till_scope_bal(t.tenant_id, t.branch_id, t.payment_method, t.vessel_account_id);

  PERFORM set_config('app.till_edit', '1', true);
  UPDATE treasury SET amount = p_amount,
         payment_method = coalesce(p_method, payment_method),
         reference_number = p_ref,
         transfer_to_account = p_to, transfer_from_account = p_from,
         vessel_account_id = NULL,                       -- re-found from the numbers by zz_treasury_vessel_account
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
  ELSE   -- the new scope before the row came in
    b_new0 := ARRAY[b_new1[1] - d, b_new1[2] - d, b_new1[3] - d];
  END IF;
  lbl := public._vessel_label(n.tenant_id, coalesce(n.payment_method, 'cash'));
  -- the new scope: after < 0 and worse than before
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
  -- the old scope (the method / number the money left): an income taken off it must not leave it below zero
  IF (n.branch_id, coalesce(n.payment_method, ''), n.vessel_account_id) IS DISTINCT FROM (t.branch_id, coalesce(t.payment_method, ''), t.vessel_account_id) THEN
    IF (b_old1[1] < 0 AND b_old1[1] < b_old0[1]) OR (b_old1[2] IS NOT NULL AND b_old1[2] < 0 AND b_old1[2] < b_old0[2]) THEN
      RAISE EXCEPTION 'مينفعش تنقل الحركة: رصيد % القديم هيبقى بالسالب', public._vessel_label(t.tenant_id, coalesce(t.payment_method, 'cash'))
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
END $f$;

-- ── 4. a voucher's own journal entry is written again (no reversal entry) ───────────────────────────
CREATE OR REPLACE FUNCTION public._voucher_journal_drop(p_voucher uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  -- the closed-period guard on journal_entries refuses this inside a closed period (same message as any edit there)
  DELETE FROM journal_entries WHERE source_type = 'voucher' AND source_id = p_voucher AND reversed_by IS NULL;
END $f$;

-- ── 5. edit_voucher: in place ───────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.edit_voucher(p_voucher_id uuid, p_category_id uuid, p_amount numeric, p_payment_method text, p_voucher_date date,
  p_party_type voucher_party_type DEFAULT NULL::voucher_party_type, p_party_id uuid DEFAULT NULL::uuid, p_party_name text DEFAULT NULL::text,
  p_description text DEFAULT NULL::text, p_reference_number text DEFAULT NULL::text, p_transferred_to text DEFAULT NULL::text,
  p_transferred_from text DEFAULT NULL::text, p_fee_amount numeric DEFAULT 0, p_edit_reason text DEFAULT NULL::text,
  p_fee_on_customer boolean DEFAULT NULL::boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_old vouchers%ROWTYPE; v_changes jsonb := '{}'::jsonb; v_old_cat_name text; v_new_cat_name text; v_cat_active boolean;
  fv vouchers%ROWTYPE; v_has_fee boolean; v_num text; v_acc_num text; v_fee_tr uuid; v_uname text; t_main treasury%ROWTYPE; v_fee_num text;
BEGIN
  IF NOT public.doc_edit_is_direct() THEN
    RAISE EXCEPTION 'التعديل محتاج موافقة المالك — ابعت طلب تعديل' USING ERRCODE = '42501';
  END IF;
  p_fee_amount := public.payment_fee_of(p_payment_method, p_amount, COALESCE(p_fee_amount, (SELECT x.fee_amount FROM public.vouchers x WHERE x.id = p_voucher_id)));
  PERFORM public.assert_access((SELECT v.branch_id FROM public.vouchers v WHERE v.id = p_voucher_id), NULL);
  IF p_edit_reason IS NULL OR btrim(p_edit_reason) = '' THEN RAISE EXCEPTION 'سبب التعديل مطلوب'; END IF;

  SELECT * INTO v_old FROM vouchers WHERE id = p_voucher_id FOR UPDATE;
  IF v_old.id IS NULL THEN RAISE EXCEPTION 'السند غير موجود'; END IF;
  IF v_old.status <> 'active' THEN RAISE EXCEPTION 'لا يمكن تعديل سند غير نشط'; END IF;
  IF v_old.source = 'system' THEN RAISE EXCEPTION 'لا يمكن تعديل السندات النظامية — عدّل المستند الأصلي بدلاً من ذلك'; END IF;
  IF NOT (is_admin(auth.uid())
          OR (user_in_branch(auth.uid(), v_old.branch_id) AND has_role(auth.uid(), 'branch_manager'::app_role))
          OR is_super_admin(auth.uid()) OR public._owner_approved_edit()) THEN
    RAISE EXCEPTION 'ليس لديك صلاحية لتعديل السند';
  END IF;
  PERFORM public._validate_transfer_payment(p_payment_method, p_reference_number, p_transferred_from, p_transferred_to);

  SELECT name INTO v_old_cat_name FROM voucher_categories WHERE id = v_old.category_id;
  SELECT name, is_active INTO v_new_cat_name, v_cat_active FROM voucher_categories
   WHERE id = p_category_id AND tenant_id = v_old.tenant_id AND type = v_old.type;
  IF v_new_cat_name IS NULL THEN RAISE EXCEPTION 'تصنيف غير صالح'; END IF;
  IF p_category_id <> v_old.category_id AND NOT coalesce(v_cat_active, false) THEN
    RAISE EXCEPTION 'التصنيف "%" معطّل', v_new_cat_name;
  END IF;

  IF v_old.amount <> p_amount THEN v_changes := v_changes || jsonb_build_object('amount', jsonb_build_object('old', v_old.amount, 'new', p_amount)); END IF;
  IF v_old.voucher_date <> p_voucher_date THEN v_changes := v_changes || jsonb_build_object('voucher_date', jsonb_build_object('old', v_old.voucher_date, 'new', p_voucher_date)); END IF;
  IF v_old.category_id <> p_category_id THEN v_changes := v_changes || jsonb_build_object('category', jsonb_build_object('old', v_old_cat_name, 'new', v_new_cat_name)); END IF;
  IF COALESCE(v_old.payment_method,'') <> COALESCE(p_payment_method,'') THEN v_changes := v_changes || jsonb_build_object('payment_method', jsonb_build_object('old', v_old.payment_method, 'new', p_payment_method)); END IF;
  IF COALESCE(v_old.party_name,'') <> COALESCE(p_party_name,'') OR COALESCE(v_old.party_id::text,'') <> COALESCE(p_party_id::text,'') THEN
    v_changes := v_changes || jsonb_build_object('party', jsonb_build_object('old', v_old.party_name, 'new', p_party_name)); END IF;
  IF COALESCE(v_old.description,'') <> COALESCE(p_description,'') THEN v_changes := v_changes || jsonb_build_object('description', jsonb_build_object('old', v_old.description, 'new', p_description)); END IF;
  IF COALESCE(v_old.reference_number,'') <> COALESCE(p_reference_number,'') THEN v_changes := v_changes || jsonb_build_object('reference_number', jsonb_build_object('old', v_old.reference_number, 'new', p_reference_number)); END IF;
  IF COALESCE(v_old.transferred_to,'') <> COALESCE(p_transferred_to,'') THEN v_changes := v_changes || jsonb_build_object('transferred_to', jsonb_build_object('old', v_old.transferred_to, 'new', p_transferred_to)); END IF;
  IF COALESCE(v_old.transferred_from,'') <> COALESCE(p_transferred_from,'') THEN v_changes := v_changes || jsonb_build_object('transferred_from', jsonb_build_object('old', v_old.transferred_from, 'new', p_transferred_from)); END IF;
  IF COALESCE(v_old.fee_amount,0) <> COALESCE(p_fee_amount,0) THEN v_changes := v_changes || jsonb_build_object('fee_amount', jsonb_build_object('old', v_old.fee_amount, 'new', p_fee_amount)); END IF;
  p_fee_on_customer := coalesce(p_fee_on_customer, v_old.fee_on_customer, false) AND coalesce(p_fee_amount, 0) > 0;
  IF coalesce(p_fee_amount, 0) > 0 AND coalesce(v_old.fee_on_customer, false) <> p_fee_on_customer THEN
    v_changes := v_changes || jsonb_build_object('fee_on_customer', jsonb_build_object('old', v_old.fee_on_customer, 'new', p_fee_on_customer)); END IF;
  IF v_changes = '{}'::jsonb THEN RAISE EXCEPTION 'لم يتم تغيير أي حقل'; END IF;

  SELECT name INTO v_uname FROM profiles WHERE id = auth.uid();

  -- the journal entry of the voucher (and of its fee voucher) is written again below
  PERFORM public._voucher_journal_drop(v_old.id);

  -- the till row: same row, new values
  IF v_old.treasury_id IS NOT NULL THEN
    PERFORM public._till_row_edit(v_old.treasury_id, p_amount, p_payment_method, p_reference_number, p_transferred_to, p_transferred_from,
                                  p_description, v_new_cat_name, p_voucher_date);
  END IF;

  -- the voucher: same row, same number, same creator
  UPDATE vouchers SET category_id = p_category_id, amount = p_amount, payment_method = p_payment_method,
         fee_amount = coalesce(p_fee_amount, 0), reference_number = p_reference_number,
         transferred_to = p_transferred_to, transferred_from = p_transferred_from,
         party_type = p_party_type, party_id = p_party_id, party_name = p_party_name, description = p_description,
         voucher_date = p_voucher_date, fee_on_customer = p_fee_on_customer,
         edited_at = now(), edited_by = auth.uid(), edited_by_name = v_uname, edit_reason = p_edit_reason,
         edit_count = edit_count + 1
   WHERE id = v_old.id;
  PERFORM public.post_voucher_journal(v_old.id);
  IF v_old.party_id IS NOT NULL AND v_old.party_id IS DISTINCT FROM p_party_id THEN
    PERFORM public.ledger_sync_safe(v_old.party_id, NULL, 'vouchers');   -- the old party lets the money go
  END IF;

  -- the fee voucher follows
  SELECT * INTO t_main FROM treasury WHERE id = v_old.treasury_id;
  SELECT a.account_number INTO v_acc_num FROM vessel_accounts a WHERE a.id = t_main.vessel_account_id;   -- our number
  SELECT * INTO fv FROM vouchers WHERE source_type = 'voucher_fee' AND source_id = v_old.id AND status = 'active'
   ORDER BY created_at DESC LIMIT 1;
  v_has_fee := FOUND;
  IF v_has_fee AND (coalesce(p_fee_amount, 0) <= 0 OR (fv.type = 'receipt') <> p_fee_on_customer) THEN
    -- removed, or «علينا» ↔ «على العميل» (a PV can't become an RV): this fee voucher alone is cancelled
    PERFORM public.till_cancel_on_original_date(fv.treasury_id, 'تعديل السند ' || v_old.voucher_number || ': ' || p_edit_reason);
    v_has_fee := false;
  ELSIF v_has_fee THEN
    PERFORM public._voucher_journal_drop(fv.id);
    PERFORM public._till_row_edit(fv.treasury_id, p_fee_amount, p_payment_method, NULL,
                                  CASE WHEN fv.type = 'receipt' THEN v_acc_num END,
                                  CASE WHEN fv.type = 'payment' THEN v_acc_num END,
                                  CASE WHEN p_fee_on_customer THEN 'عمولة لصالحنا سند ' ELSE 'عمولة سند ' END || v_old.voucher_number,
                                  NULL, p_voucher_date);
    UPDATE vouchers SET amount = p_fee_amount, payment_method = p_payment_method, voucher_date = p_voucher_date,
           edited_at = now(), edited_by = auth.uid(), edited_by_name = v_uname, edit_reason = p_edit_reason, edit_count = edit_count + 1
     WHERE id = fv.id;
    PERFORM public.post_voucher_journal(fv.id);
    RETURN public._voucher_edit_done(v_old, v_changes, p_edit_reason, v_uname);
  END IF;

  IF coalesce(p_fee_amount, 0) > 0 AND NOT v_has_fee THEN
    -- a new fee voucher, on the voucher's number and day
    v_fee_num := next_voucher_number(v_old.tenant_id, CASE WHEN p_fee_on_customer THEN 'receipt' ELSE 'payment' END::voucher_type);
    PERFORM set_config('app.skip_treasury_voucher', '1', true);
    INSERT INTO treasury (tenant_id, branch_id, type, category, amount, description, payment_method, is_fee, created_by,
                          transaction_date, transfer_to_account, transfer_from_account)
    VALUES (v_old.tenant_id, v_old.branch_id, CASE WHEN p_fee_on_customer THEN 'income' ELSE 'expense' END::treasury_type, 'عمولات تحويل',
            p_fee_amount, CASE WHEN p_fee_on_customer THEN 'عمولة لصالحنا سند ' ELSE 'عمولة سند ' END || v_old.voucher_number,
            p_payment_method, true, auth.uid(), p_voucher_date,
            CASE WHEN p_fee_on_customer THEN v_acc_num END,
            CASE WHEN NOT p_fee_on_customer THEN v_acc_num END)
    RETURNING id INTO v_fee_tr;
    INSERT INTO vouchers (tenant_id, branch_id, voucher_number, type, source, source_type, source_id, treasury_id, category_id, amount,
                          payment_method, description, voucher_date, created_by, created_by_name)
    VALUES (v_old.tenant_id, v_old.branch_id, v_fee_num, CASE WHEN p_fee_on_customer THEN 'receipt' ELSE 'payment' END::voucher_type,
            'system', 'voucher_fee', v_old.id, v_fee_tr,
            get_system_category(v_old.tenant_id, CASE WHEN p_fee_on_customer THEN 'receipt' ELSE 'payment' END::voucher_type,
                                CASE WHEN p_fee_on_customer THEN 'transfer_fee_income' ELSE 'transfer_fee' END),
            p_fee_amount, p_payment_method,
            CASE WHEN p_fee_on_customer THEN 'عمولة تحويل لصالحنا سند ' ELSE 'عمولة تحويل سند ' END || v_old.voucher_number,
            p_voucher_date, auth.uid(), v_uname);
    PERFORM set_config('app.skip_treasury_voucher', '0', true);
  END IF;
  RETURN public._voucher_edit_done(v_old, v_changes, p_edit_reason, v_uname);
END;
$function$;

CREATE OR REPLACE FUNCTION public._voucher_edit_done(v_old vouchers, p_changes jsonb, p_reason text, p_uname text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  INSERT INTO voucher_edit_log (tenant_id, voucher_id, edited_by, edited_by_name, reason, changes)
  VALUES (v_old.tenant_id, v_old.id, auth.uid(), p_uname, p_reason, p_changes);
  INSERT INTO audit_log (user_id, user_name, tenant_id, branch_id, action, entity, entity_id, details)
  VALUES (auth.uid(), coalesce(p_uname, '?'), v_old.tenant_id, v_old.branch_id, 'EDIT', 'voucher', v_old.id::text,
          jsonb_build_object('voucher_number', v_old.voucher_number, 'reason', p_reason, 'changes', p_changes, 'in_place', true));
  -- same id twice: the screens that read new_voucher_id keep working
  RETURN jsonb_build_object('new_voucher_id', v_old.id, 'old_voucher_id', v_old.id, 'changes', p_changes, 'in_place', true);
END $f$;

REVOKE ALL ON FUNCTION public._till_row_edit(uuid, numeric, text, text, text, text, text, text, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._till_scope_bal(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._voucher_journal_drop(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._voucher_edit_done(vouchers, jsonb, text, text) FROM PUBLIC, anon, authenticated;
