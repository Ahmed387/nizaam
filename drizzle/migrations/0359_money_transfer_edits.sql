-- 0359 (owner «طبق» 2026-12-09, «نفذوا كلهم» 2026-12-10): editing a money transfer between branches.
--  * Before it is received: EVERYTHING changes from the transfer itself — amount, fee, the vessel / number it left from, the
--    branch and the number it goes to, the notes, the day (owner or «التاريخ والوقت»). The old rows are reversed on their
--    day and the new ones written on the transfer's day; the other branch is told.
--  * After it is received: the sender may still edit within `transfer_edit_grace_hours` (company setting, default 2) of
--    the receipt. The owner applies it at once; anybody else sends a request (`transfer_edit_requests`) that the receiving
--    branch AND the owner see — the first one to answer decides (approve = applied on the transfer's day, reject = nothing
--    changes, with the reason). The owner is told of every edit. A changed destination = the new branch receives it again.
--  * Cancelling after it was received: the company owner only — the sender's and the receiver's rows are reversed on their day.

CREATE TABLE IF NOT EXISTS public.transfer_edit_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'money' CHECK (kind IN ('money')),
  transfer_id uuid NOT NULL REFERENCES public.treasury_transfers(id) ON DELETE CASCADE,
  requested_by uuid, requested_at timestamptz NOT NULL DEFAULT now(),
  old_values jsonb NOT NULL, new_values jsonb NOT NULL, reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by uuid, decided_at timestamptz, decision_note text
);
CREATE UNIQUE INDEX IF NOT EXISTS transfer_edit_requests_one_pending ON public.transfer_edit_requests (transfer_id) WHERE status = 'pending';
ALTER TABLE public.transfer_edit_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.transfer_edit_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.transfer_edit_requests TO authenticated;
DROP POLICY IF EXISTS transfer_edit_requests_read ON public.transfer_edit_requests;
CREATE POLICY transfer_edit_requests_read ON public.transfer_edit_requests FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_tenant_id()));

-- the grace after a receipt (hours), company setting `transfer_edit_grace_hours`
CREATE OR REPLACE FUNCTION public._transfer_grace_hours(p_tenant uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce((SELECT CASE WHEN jsonb_typeof(value) = 'number' THEN (value #>> '{}')::numeric
                               WHEN jsonb_typeof(value) = 'object' THEN (value->>'hours')::numeric END
                     FROM public.settings WHERE scope = p_tenant AND key = 'transfer_edit_grace_hours' LIMIT 1), 2)
$$;

-- a transfer's values as an edit sees them
CREATE OR REPLACE FUNCTION public._money_transfer_values(tr public.treasury_transfers) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT jsonb_build_object('amount', tr.amount, 'fee_mode', coalesce(tr.fee_mode, 'none'), 'fee_value', coalesce(tr.fee_value, 0),
    'fee', coalesce(tr.fee_amount, 0), 'method', coalesce(tr.payment_method, 'cash'), 'from_account', tr.transfer_from_account,
    'to_branch', tr.to_branch_id, 'to_account', tr.transfer_to_account, 'note', tr.reason, 'date', tr.transfer_date)
$$;

-- what an edit changes, in words («قبل ← بعد»)
CREATE OR REPLACE FUNCTION public._money_transfer_diff(p_tenant uuid, o jsonb, n jsonb) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v text[] := ARRAY[]::text[];
BEGIN
  IF (o->>'amount')::numeric IS DISTINCT FROM (n->>'amount')::numeric THEN v := v || ('المبلغ: ' || (o->>'amount') || ' ← ' || (n->>'amount')); END IF;
  IF (o->>'fee')::numeric IS DISTINCT FROM (n->>'fee')::numeric THEN v := v || ('العمولة: ' || (o->>'fee') || ' ← ' || (n->>'fee')); END IF;
  IF o->>'method' IS DISTINCT FROM n->>'method' THEN
    v := v || ('الوعاء: ' || public.tg_method_label(p_tenant, o->>'method') || ' ← ' || public.tg_method_label(p_tenant, n->>'method'));
  END IF;
  IF coalesce(o->>'from_account', '') IS DISTINCT FROM coalesce(n->>'from_account', '') THEN
    v := v || ('من رقم: ' || coalesce(o->>'from_account', '—') || ' ← ' || coalesce(n->>'from_account', '—'));
  END IF;
  IF o->>'to_branch' IS DISTINCT FROM n->>'to_branch' THEN
    v := v || ('إلى فرع: ' || public.tr_branch((o->>'to_branch')::uuid) || ' ← ' || public.tr_branch((n->>'to_branch')::uuid));
  END IF;
  IF coalesce(o->>'to_account', '') IS DISTINCT FROM coalesce(n->>'to_account', '') THEN
    v := v || ('إلى رقم: ' || coalesce(o->>'to_account', '—') || ' ← ' || coalesce(n->>'to_account', '—'));
  END IF;
  IF coalesce(o->>'note', '') IS DISTINCT FROM coalesce(n->>'note', '') THEN v := v || ('الملاحظات: ' || coalesce(o->>'note', '—') || ' ← ' || coalesce(n->>'note', '—')); END IF;
  IF o->>'date' IS DISTINCT FROM n->>'date' THEN v := v || ('التاريخ: ' || (o->>'date') || ' ← ' || (n->>'date')); END IF;
  RETURN CASE WHEN array_length(v, 1) IS NULL THEN 'لا يوجد تغيير' ELSE array_to_string(v, ' — ') END;
END $$;

-- the receiver's rows (received + money back to the sender) reversed on their day
CREATE OR REPLACE FUNCTION public._money_transfer_unreceive(p_id uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE tr public.treasury_transfers%ROWTYPE; r record;
BEGIN
  SELECT * INTO tr FROM public.treasury_transfers WHERE id = p_id FOR UPDATE;
  PERFORM set_config('app.reverse_on_original_date', '1', true);
  FOR r IN SELECT t.id FROM public.treasury t
            WHERE t.reference_id = tr.id AND t.category = 'transfer' AND t.type = 'income'
              AND t.id IS DISTINCT FROM tr.send_row_id
              AND NOT EXISTS (SELECT 1 FROM public.treasury x WHERE x.reference_id = t.id AND x.category = 'إلغاء سند') LOOP
    PERFORM public.till_cancel_on_original_date(r.id, p_reason);
    PERFORM public.reverse_journal_for_source(tr.tenant_id, 'treasury_row', r.id, p_reason);
  END LOOP;
  PERFORM set_config('app.reverse_on_original_date', '0', true);
END $function$;

-- applies new values to a transfer (internal). A received transfer keeping its branch is received again in full on its day.
CREATE OR REPLACE FUNCTION public._money_transfer_apply(p_id uuid, n jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE tr public.treasury_transfers%ROWTYPE; o jsonb; v_received boolean; v_same_branch boolean; v_fee numeric; v_row uuid;
  v_day date; v_ts timestamptz; v_in text; v_diff text; v_method text; v_amount numeric;
BEGIN
  SELECT * INTO tr FROM public.treasury_transfers WHERE id = p_id FOR UPDATE;
  o := public._money_transfer_values(tr);
  v_received := tr.acknowledged_at IS NOT NULL;
  v_method := coalesce(nullif(n->>'method', ''), 'cash');
  v_amount := round((n->>'amount')::numeric, 2);
  IF coalesce(v_amount, 0) <= 0 THEN RAISE EXCEPTION 'مبلغ غير صحيح'; END IF;
  IF (n->>'to_branch')::uuid = tr.from_branch_id THEN RAISE EXCEPTION 'نفس الفرع؟ استخدم «تحويل بين الأوعية»'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = (n->>'to_branch')::uuid AND tenant_id = tr.tenant_id) THEN RAISE EXCEPTION 'الفرع المستلم غير موجود'; END IF;
  IF NOT public.vessel_is_known(tr.tenant_id, v_method) THEN RAISE EXCEPTION 'الوعاء غير موجود أو موقوف من الإعدادات'; END IF;
  IF EXISTS (SELECT 1 FROM public.vessel_accounts va WHERE va.tenant_id = tr.tenant_id AND va.payment_method = v_method AND va.is_active)
     AND NOT EXISTS (SELECT 1 FROM public.vessel_accounts va WHERE va.tenant_id = tr.tenant_id AND va.payment_method = v_method AND va.is_active
                       AND va.number_key = public.vessel_account_key(n->>'from_account')) THEN
    RAISE EXCEPTION 'اختر الرقم الذي خرجت منه الأموال';
  END IF;
  IF coalesce(n->>'fee_mode', 'none') NOT IN ('none', 'fixed', 'percent') THEN RAISE EXCEPTION 'نوع العمولة غير صحيح'; END IF;
  v_fee := CASE WHEN public.same_vessel_account(n->>'from_account', n->>'to_account') THEN 0
                ELSE public.money_transfer_fee(v_method, v_amount, coalesce(n->>'fee_mode', 'none'), coalesce((n->>'fee_value')::numeric, 0)) END;
  IF v_fee >= v_amount THEN RAISE EXCEPTION 'العمولة أكبر من المبلغ'; END IF;
  n := n || jsonb_build_object('fee', v_fee, 'amount', v_amount);
  v_diff := public._money_transfer_diff(tr.tenant_id, o, n);
  v_same_branch := (n->>'to_branch')::uuid = tr.to_branch_id;
  IF coalesce(tr.approval_status, '') = 'waiting' THEN
    NULL; -- nothing posted yet
  ELSE
    IF v_received THEN PERFORM public._money_transfer_unreceive(tr.id, 'تعديل تحويل لفرع: ' || p_reason); END IF;
    PERFORM public._money_transfer_unpost(tr.id, 'تعديل تحويل لفرع: ' || p_reason);
  END IF;
  UPDATE public.treasury_transfers
     SET amount = v_amount, fee_amount = v_fee, fee_mode = coalesce(n->>'fee_mode', 'none'), fee_value = coalesce((n->>'fee_value')::numeric, 0),
         fee_actually_charged = true, payment_method = v_method, transfer_from_account = nullif(btrim(n->>'from_account'), ''),
         to_branch_id = (n->>'to_branch')::uuid, transfer_to_account = nullif(btrim(n->>'to_account'), ''),
         reason = nullif(btrim(n->>'note'), ''), transfer_date = coalesce((n->>'date')::date, tr.transfer_date), edited_at = now(),
         edit_note = concat_ws(' | ', edit_note, to_char(now() AT TIME ZONE 'Africa/Cairo', 'DD/MM HH24:MI') || ' ' || public.tr_person(auth.uid())
                     || ': ' || v_diff || ' — ' || p_reason),
         -- a new destination receives it again
         acknowledged_at = CASE WHEN v_same_branch THEN acknowledged_at END, acknowledged_by = CASE WHEN v_same_branch THEN acknowledged_by END,
         received_by = CASE WHEN v_same_branch THEN received_by END, dest_credited_at = CASE WHEN v_same_branch THEN dest_credited_at END,
         received_amount = CASE WHEN v_same_branch AND v_received THEN v_amount END, returned_amount = CASE WHEN v_same_branch AND v_received THEN 0 END,
         received_method = CASE WHEN v_same_branch THEN received_method END, rejection_reason = CASE WHEN v_same_branch THEN rejection_reason END
   WHERE id = tr.id;
  IF coalesce(tr.approval_status, '') = 'waiting' THEN
    UPDATE public.approval_requests
       SET entity_label = 'تحويل فلوس ' || public.money_transfer_text(tr.id),
           payload = payload || jsonb_build_object('amount', v_amount, 'fee', v_fee)
     WHERE entity_type = 'treasury_transfer' AND entity_id = tr.id AND status = 'pending';
    RETURN jsonb_build_object('id', tr.id, 'diff', v_diff);
  END IF;
  PERFORM public._money_transfer_post(tr.id);
  IF v_received AND v_same_branch THEN
    SELECT * INTO tr FROM public.treasury_transfers WHERE id = p_id;
    v_in := CASE WHEN tr.received_method IS NULL OR tr.received_method = o->>'method' THEN v_method ELSE tr.received_method END;
    v_day := public.ledger_effective_date(tr.tenant_id, coalesce(tr.transfer_date, (tr.created_at AT TIME ZONE 'Africa/Cairo')::date));
    v_ts := greatest(tr.created_at + interval '1 second', (v_day + time '00:00') AT TIME ZONE 'Africa/Cairo');
    INSERT INTO public.treasury (branch_id, type, category, amount, description, created_by, tenant_id, payment_method,
                                 reference_number, reference_id, transaction_date, created_at, transfer_to_account)
    VALUES (tr.to_branch_id, 'income', 'transfer', v_amount, 'تحويل وارد من ' || public.tr_branch(tr.from_branch_id) || ' (بعد التعديل): ' || coalesce(tr.reason, ''),
            coalesce(auth.uid(), tr.transferred_by), tr.tenant_id, v_in, tr.reference_number, tr.id, v_day, v_ts, tr.transfer_to_account)
    RETURNING id INTO v_row;
    PERFORM public.post_treasury_transfer_leg(v_row);
    UPDATE public.treasury_transfers SET received_method = v_in WHERE id = tr.id;
  END IF;
  RETURN jsonb_build_object('id', tr.id, 'diff', v_diff, 'received_again', NOT v_same_branch AND v_received);
END $function$;

-- «تعديل التحويل» from the sender (or the owner)
CREATE OR REPLACE FUNCTION public.edit_money_transfer_full(p_id uuid, p_amount numeric, p_fee_mode text, p_fee_value numeric, p_method text,
  p_from_account text, p_to_branch uuid, p_to_account text, p_note text, p_date date, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE tr public.treasury_transfers%ROWTYPE; v_uid uuid := auth.uid(); v_owner boolean; v_why text := nullif(btrim(p_reason), '');
  n jsonb; o jsonb; v_res jsonb; v_req uuid; v_diff text; v_grace numeric;
BEGIN
  SELECT * INTO tr FROM public.treasury_transfers WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'التحويل غير موجود'; END IF;
  PERFORM public.assert_same_tenant(tr.tenant_id);
  v_owner := public.is_owner(v_uid) OR public.is_super_admin(v_uid);
  IF NOT v_owner THEN
    PERFORM public.assert_access(tr.from_branch_id, NULL);
    PERFORM public.require_switch('money_transfers.create', tr.from_branch_id, 'تحويل الفلوس بين الفروع ← يبعت / يعدّل / يلغي');
  END IF;
  IF v_why IS NULL THEN RAISE EXCEPTION 'اكتب سبب التعديل'; END IF;
  IF tr.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'التحويل ملغى'; END IF;
  IF tr.rejected_at IS NOT NULL THEN RAISE EXCEPTION 'التحويل مرفوض من الفرع المستلم — سجّل تحويلًا جديدًا'; END IF;
  IF tr.approval_status = 'refused' THEN RAISE EXCEPTION 'المالك رفض هذا التحويل'; END IF;
  o := public._money_transfer_values(tr);
  n := jsonb_build_object('amount', round(p_amount, 2), 'fee_mode', coalesce(p_fee_mode, 'none'), 'fee_value', coalesce(p_fee_value, 0),
    'method', coalesce(nullif(p_method, ''), tr.payment_method, 'cash'), 'from_account', nullif(btrim(coalesce(p_from_account, '')), ''),
    'to_branch', coalesce(p_to_branch, tr.to_branch_id), 'to_account', nullif(btrim(coalesce(p_to_account, '')), ''),
    'note', nullif(btrim(coalesce(p_note, '')), ''), 'date', coalesce(p_date, tr.transfer_date));
  IF (n->>'date')::date IS DISTINCT FROM tr.transfer_date THEN
    IF NOT (v_owner OR public.can_datetime(v_uid, 'doc_backdate.create', tr.from_branch_id)) THEN
      RAISE EXCEPTION 'تغيير تاريخ التحويل يحتاج صلاحية «التاريخ والوقت» من صاحب الشركة';
    END IF;
    IF (n->>'date')::date > public.cairo_today() THEN RAISE EXCEPTION 'لا يمكن أن يكون التاريخ بعد اليوم'; END IF;
  END IF;
  IF tr.acknowledged_at IS NOT NULL AND NOT v_owner THEN
    v_grace := public._transfer_grace_hours(tr.tenant_id);
    IF now() > tr.acknowledged_at + make_interval(secs => v_grace * 3600) THEN
      RAISE EXCEPTION 'انتهت مدة السماح بالتعديل بعد الاستلام (% ساعة) — التعديل الآن لصاحب الشركة فقط', v_grace;
    END IF;
    IF EXISTS (SELECT 1 FROM public.transfer_edit_requests WHERE transfer_id = tr.id AND status = 'pending') THEN
      RAISE EXCEPTION 'يوجد طلب تعديل على هذا التحويل ينتظر الرد';
    END IF;
    v_diff := public._money_transfer_diff(tr.tenant_id, o, n || jsonb_build_object('fee',
      public.money_transfer_fee(n->>'method', (n->>'amount')::numeric, n->>'fee_mode', (n->>'fee_value')::numeric)));
    INSERT INTO public.transfer_edit_requests (tenant_id, transfer_id, requested_by, old_values, new_values, reason)
    VALUES (tr.tenant_id, tr.id, v_uid, o, n, v_why) RETURNING id INTO v_req;
    PERFORM public.transfer_notify(tr.tenant_id, 'money', tr.from_branch_id, tr.to_branch_id, '✏️ طلب تعديل تحويل فلوس — موافق؟',
      public.tr_person(v_uid) || ' يطلب تعديل التحويل ' || coalesce(tr.reference_number, '') || ' (' || public.money_transfer_text(tr.id) || '): '
        || v_diff || ' — السبب: ' || v_why || '. يوافق أو يرفض الفرع المستلم أو المالك، وأول رد هو المعتمد.',
      'transfer_edit_request', v_req);
    RETURN jsonb_build_object('id', tr.id, 'request', v_req, 'diff', v_diff, 'pending', true);
  END IF;
  v_res := public._money_transfer_apply(tr.id, n, v_why);
  PERFORM public.transfer_notify(tr.tenant_id, 'money', tr.from_branch_id, coalesce(p_to_branch, tr.to_branch_id), '✏️ اتعدّل تحويل فلوس',
    public.tr_person(v_uid) || ' عدّل التحويل ' || coalesce(tr.reference_number, '') || ': ' || (v_res->>'diff') || ' — السبب: ' || v_why,
    'treasury_transfer', tr.id);
  IF (n->>'to_branch')::uuid <> tr.to_branch_id THEN
    PERFORM public.transfer_notify(tr.tenant_id, 'money', tr.from_branch_id, tr.to_branch_id, '✏️ التحويل لم يعد لفرعكم',
      public.tr_person(v_uid) || ' غيّر الفرع المستلم للتحويل ' || coalesce(tr.reference_number, '') || ': ' || (v_res->>'diff'), 'treasury_transfer', tr.id);
  END IF;
  RETURN v_res;
END $function$;

-- the receiving branch or the owner answers an edit request; the first answer decides
CREATE OR REPLACE FUNCTION public.decide_transfer_edit(p_request uuid, p_approve boolean, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE q public.transfer_edit_requests%ROWTYPE; tr public.treasury_transfers%ROWTYPE; v_uid uuid := auth.uid(); v_owner boolean; v_res jsonb;
BEGIN
  SELECT * INTO q FROM public.transfer_edit_requests WHERE id = p_request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  PERFORM public.assert_same_tenant(q.tenant_id);
  IF q.status <> 'pending' THEN
    RAISE EXCEPTION 'تم الرد على الطلب قبل ذلك (%)', CASE q.status WHEN 'approved' THEN 'وافق عليه ' WHEN 'rejected' THEN 'رفضه ' ELSE 'أُلغي ' END
      || coalesce(public.tr_person(q.decided_by), '');
  END IF;
  SELECT * INTO tr FROM public.treasury_transfers WHERE id = q.transfer_id FOR UPDATE;
  v_owner := public.is_owner(v_uid) OR public.is_super_admin(v_uid);
  IF NOT v_owner THEN
    PERFORM public.assert_access(tr.to_branch_id, NULL);
    PERFORM public.require_switch('money_transfers.update', tr.to_branch_id, 'تحويل الفلوس بين الفروع ← يستلم / يرفض');
  END IF;
  IF tr.cancelled_at IS NOT NULL THEN
    UPDATE public.transfer_edit_requests SET status = 'cancelled', decided_by = v_uid, decided_at = now(), decision_note = 'التحويل ملغى' WHERE id = q.id;
    RAISE EXCEPTION 'التحويل ملغى';
  END IF;
  IF NOT coalesce(p_approve, false) THEN
    IF coalesce(btrim(p_note), '') = '' THEN RAISE EXCEPTION 'اكتب سبب الرفض'; END IF;
    UPDATE public.transfer_edit_requests SET status = 'rejected', decided_by = v_uid, decided_at = now(), decision_note = btrim(p_note) WHERE id = q.id;
    PERFORM public.transfer_notify(tr.tenant_id, 'money', tr.from_branch_id, tr.to_branch_id, '❌ رُفض تعديل التحويل',
      public.tr_person(v_uid) || ' رفض تعديل التحويل ' || coalesce(tr.reference_number, '') || ' — السبب: ' || btrim(p_note), 'treasury_transfer', tr.id);
    RETURN jsonb_build_object('id', q.id, 'status', 'rejected');
  END IF;
  v_res := public._money_transfer_apply(tr.id, q.new_values, q.reason);
  UPDATE public.transfer_edit_requests SET status = 'approved', decided_by = v_uid, decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), '')
   WHERE id = q.id;
  PERFORM public.transfer_notify(tr.tenant_id, 'money', tr.from_branch_id, tr.to_branch_id, '✅ اعتُمد تعديل التحويل',
    public.tr_person(v_uid) || ' وافق على تعديل التحويل ' || coalesce(tr.reference_number, '') || ': ' || (v_res->>'diff'), 'treasury_transfer', tr.id);
  RETURN v_res || jsonb_build_object('status', 'approved');
END $function$;

-- cancel: before receipt the sender (as before); after receipt the company owner only, both sides reversed on their day
CREATE OR REPLACE FUNCTION public.cancel_money_transfer(p_id uuid, p_reason text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE tr public.treasury_transfers%ROWTYPE; v_why text := nullif(btrim(p_reason), ''); v_txt text; v_after boolean;
BEGIN
  SELECT * INTO tr FROM public.treasury_transfers WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'التحويل غير موجود'; END IF;
  v_after := tr.acknowledged_at IS NOT NULL AND tr.cancelled_at IS NULL;
  IF v_after THEN
    PERFORM public.assert_same_tenant(tr.tenant_id);
    IF NOT (public.is_owner(auth.uid()) OR public.is_super_admin(auth.uid())) THEN
      RAISE EXCEPTION 'إلغاء تحويل تم استلامه لصاحب الشركة فقط' USING ERRCODE = '42501';
    END IF;
  ELSE
    PERFORM public.money_transfer_guard_sender(tr);
  END IF;
  IF v_why IS NULL THEN RAISE EXCEPTION 'اكتب سبب الإلغاء'; END IF;
  v_txt := public.money_transfer_text(tr.id);
  IF v_after THEN PERFORM public._money_transfer_unreceive(tr.id, 'إلغاء تحويل لفرع: ' || v_why); END IF;
  IF coalesce(tr.approval_status, '') <> 'waiting' THEN
    PERFORM public._money_transfer_unpost(tr.id, 'إلغاء تحويل لفرع: ' || v_why);
  END IF;
  UPDATE public.treasury_transfers SET cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = v_why WHERE id = tr.id;
  UPDATE public.approval_requests SET status = 'rejected', admin_note = 'اتلغى من الفرع المرسل: ' || v_why
   WHERE entity_type = 'treasury_transfer' AND entity_id = tr.id AND status = 'pending';
  UPDATE public.transfer_edit_requests SET status = 'cancelled', decided_by = auth.uid(), decided_at = now(), decision_note = 'التحويل أُلغي'
   WHERE transfer_id = tr.id AND status = 'pending';
  PERFORM public.transfer_notify(tr.tenant_id, 'money', tr.from_branch_id, tr.to_branch_id, '🚫 اتلغى تحويل فلوس',
    public.tr_person(auth.uid()) || ' لغى ' || v_txt || CASE WHEN v_after THEN ' بعد الاستلام — رجعت الفلوس للفرع المرسل في يوم التحويل' ELSE '' END
      || ' — السبب: ' || v_why, 'treasury_transfer', tr.id);
  RETURN jsonb_build_object('id', tr.id, 'cancelled', true, 'was_waiting', coalesce(tr.approval_status, '') = 'waiting', 'after_receipt', v_after);
END $function$;

REVOKE ALL ON FUNCTION public._transfer_grace_hours(uuid), public._money_transfer_values(public.treasury_transfers),
  public._money_transfer_diff(uuid, jsonb, jsonb), public._money_transfer_unreceive(uuid, text), public._money_transfer_apply(uuid, jsonb, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.edit_money_transfer_full(uuid, numeric, text, numeric, text, text, uuid, text, text, date, text),
  public.decide_transfer_edit(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_money_transfer_full(uuid, numeric, text, numeric, text, text, uuid, text, text, date, text),
  public.decide_transfer_edit(uuid, boolean, text) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('edit_money_transfer_full', '0359', 'sender / owner: edit every field of a money transfer (after receipt: a request)'),
  ('decide_transfer_edit', '0359', 'receiving branch or owner: approve / reject a transfer edit request')
ON CONFLICT (function_name) DO NOTHING;
