-- 0362 (owner «طبق» 2026-12-09, «اشتغل في الباقي: تعديل تحويل البضاعة» 2026-12-10): the same rules as money (0359) for a
-- goods transfer line. Changeable: the quantity, the receiving branch, the notes (another item = cancel + a new transfer).
--  * not received: applied at once (the sender with «يبعت / يعدّل / يلغي», or the owner); the other branch is told.
--  * received: the owner applies at once; the sender only within `transfer_edit_grace_hours` of the receipt and as a request
--    (`transfer_edit_requests`, kind 'goods') answered by the receiving branch («يستلم / يرفض») or the owner — first answer
--    decides. Applied on the transfer's day: the received pieces move again between the two branches (stock log + batches),
--    then the sales of those items are re-costed (`recost_product_sales`). A new receiving branch = it receives again.
--  * cancel after receipt: the owner only — the received pieces go back to the sender on the transfer's day.

ALTER TABLE public.transfer_edit_requests ALTER COLUMN transfer_id DROP NOT NULL;
ALTER TABLE public.transfer_edit_requests ADD COLUMN IF NOT EXISTS stock_transfer_id uuid REFERENCES public.stock_transfers(id) ON DELETE CASCADE;
ALTER TABLE public.transfer_edit_requests DROP CONSTRAINT IF EXISTS transfer_edit_requests_kind_check;
ALTER TABLE public.transfer_edit_requests ADD CONSTRAINT transfer_edit_requests_kind_check CHECK (
  (kind = 'money' AND transfer_id IS NOT NULL AND stock_transfer_id IS NULL) OR (kind = 'goods' AND stock_transfer_id IS NOT NULL AND transfer_id IS NULL));
CREATE UNIQUE INDEX IF NOT EXISTS transfer_edit_requests_one_pending_goods ON public.transfer_edit_requests (stock_transfer_id) WHERE status = 'pending';

-- the receiving branch's row of the item (same code, else same name — like partial_confirm_transfer)
CREATE OR REPLACE FUNCTION public._stock_dest_product(p_src uuid, p_branch uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT coalesce(
    (SELECT d.id FROM public.products s JOIN public.products d ON d.branch_id = p_branch AND nullif(s.sku, '') IS NOT NULL AND d.sku = s.sku
      WHERE s.id = p_src ORDER BY d.archived_at NULLS FIRST LIMIT 1),
    (SELECT d.id FROM public.products s JOIN public.products d ON d.branch_id = p_branch AND d.name = s.name WHERE s.id = p_src LIMIT 1))
$$;

-- the received pieces move back from the receiving branch to the sender (p_qty > 0) on the transfer's day; batches follow:
-- the receiver's newest «transfer» batches from that sender shrink, the sender gets one batch at their cost
CREATE OR REPLACE FUNCTION public._stock_transfer_unreceive(p_id uuid, p_qty int) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE t public.stock_transfers%ROWTYPE; v_dest uuid; v_at timestamptz; v_left int; b record; v_take int; v_cost numeric := 0; v_val numeric := 0;
BEGIN
  IF coalesce(p_qty, 0) <= 0 THEN RETURN; END IF;
  SELECT * INTO t FROM public.stock_transfers WHERE id = p_id FOR UPDATE;
  v_dest := public._stock_dest_product(t.product_id, t.to_branch_id);
  IF v_dest IS NULL THEN RAISE EXCEPTION 'صنف الفرع المستلم غير موجود'; END IF;
  v_at := (coalesce(t.transfer_date, (t.created_at AT TIME ZONE 'Africa/Cairo')::date) + time '12:00') AT TIME ZONE 'Africa/Cairo';
  PERFORM public.stock_mv_ctx('transfer', 'stock_transfer', t.id, v_dest, v_at);
  UPDATE public.products SET quantity = coalesce(quantity, 0) - p_qty WHERE id = v_dest;
  PERFORM public.stock_mv_ctx('transfer', 'stock_transfer', t.id, t.product_id, v_at);
  UPDATE public.products SET quantity = coalesce(quantity, 0) + p_qty WHERE id = t.product_id;
  v_left := p_qty;
  FOR b IN SELECT id, quantity_remaining, cost_price FROM public.product_batches
            WHERE product_id = v_dest AND branch_id = t.to_branch_id AND quantity_remaining > 0
            ORDER BY (batch_type = 'transfer' AND transferred_from_branch_id = t.from_branch_id) DESC, effective_at DESC, created_at DESC, id DESC FOR UPDATE LOOP
    EXIT WHEN v_left <= 0;
    v_take := least(v_left, b.quantity_remaining)::int;
    UPDATE public.product_batches SET quantity_remaining = quantity_remaining - v_take WHERE id = b.id;
    v_val := v_val + v_take * coalesce(b.cost_price, 0);
    v_left := v_left - v_take;
  END LOOP;
  v_cost := CASE WHEN p_qty - v_left > 0 THEN round(v_val / (p_qty - v_left), 4)
                 ELSE coalesce(t.cost_price_at_transfer, (SELECT coalesce(nullif(avg_cost, 0), cost_price, 0) FROM public.products WHERE id = t.product_id)) END;
  INSERT INTO public.product_batches (product_id, branch_id, quantity_purchased, quantity_remaining, cost_price, base_purchase_price, batch_type,
                                      tenant_id, transferred_from_branch_id, created_at)
  VALUES (t.product_id, t.from_branch_id, p_qty, p_qty, v_cost, v_cost, 'transfer', t.tenant_id, t.to_branch_id, v_at);
END $function$;

-- pieces go from the sender's stock to the receiver (p_qty > 0) like a receipt: no change to the sender's quantity (it left
-- when sent); receiver +qty, batches FIFO from the sender's
CREATE OR REPLACE FUNCTION public._stock_transfer_receive_more(p_id uuid, p_qty int) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE t public.stock_transfers%ROWTYPE; v_dest uuid; v_at timestamptz; v_left int; b record; v_take int; v_fb numeric;
BEGIN
  IF coalesce(p_qty, 0) <= 0 THEN RETURN; END IF;
  SELECT * INTO t FROM public.stock_transfers WHERE id = p_id FOR UPDATE;
  v_dest := public._stock_dest_product(t.product_id, t.to_branch_id);
  v_at := (coalesce(t.transfer_date, (t.created_at AT TIME ZONE 'Africa/Cairo')::date) + time '12:00') AT TIME ZONE 'Africa/Cairo';
  IF v_dest IS NULL THEN
    -- like partial_confirm_transfer (0143): the same code in the receiving branch
    PERFORM public.stock_mv_ctx('transfer', 'stock_transfer', t.id, NULL, v_at);
    INSERT INTO public.products (branch_id, name, sku, category_id, image, cost_price, selling_price, market_price, quantity, low_stock_alert,
                                 tenant_id, brand, model, color, product_type, capacity, size)
    SELECT t.to_branch_id, s.name, coalesce(nullif(s.sku, ''), 'T-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)), s.category_id, s.image,
           s.cost_price, s.selling_price, s.market_price, 0, s.low_stock_alert, t.tenant_id, s.brand, s.model, s.color, s.product_type, s.capacity, s.size
      FROM public.products s WHERE s.id = t.product_id RETURNING id INTO v_dest;
  END IF;
  PERFORM public.stock_mv_ctx('transfer', 'stock_transfer', t.id, v_dest, v_at);
  UPDATE public.products SET quantity = coalesce(quantity, 0) + p_qty WHERE id = v_dest;
  SELECT coalesce(cost_price, 0) INTO v_fb FROM public.products WHERE id = t.product_id;
  v_left := p_qty;
  FOR b IN SELECT id, quantity_remaining, cost_price, base_purchase_price, created_at FROM public.product_batches
            WHERE product_id = t.product_id AND branch_id = t.from_branch_id AND quantity_remaining > 0
            ORDER BY effective_at, created_at, id FOR UPDATE LOOP
    EXIT WHEN v_left <= 0;
    v_take := least(v_left, b.quantity_remaining)::int;
    UPDATE public.product_batches SET quantity_remaining = quantity_remaining - v_take WHERE id = b.id;
    INSERT INTO public.product_batches (product_id, branch_id, quantity_purchased, quantity_remaining, cost_price, base_purchase_price, batch_type,
                                        tenant_id, transferred_from_branch_id, created_at)
    VALUES (v_dest, t.to_branch_id, v_take, v_take, coalesce(b.cost_price, b.base_purchase_price, v_fb), coalesce(b.base_purchase_price, b.cost_price, v_fb),
            'transfer', t.tenant_id, t.from_branch_id, b.created_at);
    v_left := v_left - v_take;
  END LOOP;
  IF v_left > 0 THEN
    INSERT INTO public.product_batches (product_id, branch_id, quantity_purchased, quantity_remaining, cost_price, base_purchase_price, batch_type,
                                        tenant_id, transferred_from_branch_id, created_at)
    VALUES (v_dest, t.to_branch_id, v_left, v_left, v_fb, v_fb, 'transfer', t.tenant_id, t.from_branch_id, now());
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION public._stock_transfer_values(t public.stock_transfers) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT jsonb_build_object('quantity', t.quantity, 'received', t.received_quantity, 'to_branch', t.to_branch_id, 'note', t.reason)
$$;

CREATE OR REPLACE FUNCTION public._stock_transfer_diff(o jsonb, n jsonb) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v text[] := ARRAY[]::text[];
BEGIN
  IF (o->>'quantity')::int IS DISTINCT FROM (n->>'quantity')::int THEN v := v || ('الكمية: ' || (o->>'quantity') || ' ← ' || (n->>'quantity')); END IF;
  IF o->>'to_branch' IS DISTINCT FROM n->>'to_branch' THEN
    v := v || ('إلى فرع: ' || public.tr_branch((o->>'to_branch')::uuid) || ' ← ' || public.tr_branch((n->>'to_branch')::uuid));
  END IF;
  IF coalesce(o->>'note', '') IS DISTINCT FROM coalesce(n->>'note', '') THEN v := v || ('الملاحظات: ' || coalesce(o->>'note', '—') || ' ← ' || coalesce(n->>'note', '—')); END IF;
  RETURN CASE WHEN array_length(v, 1) IS NULL THEN 'لا يوجد تغيير' ELSE array_to_string(v, ' — ') END;
END $$;

-- applies new values to a goods transfer line (internal)
CREATE OR REPLACE FUNCTION public._stock_transfer_apply(p_id uuid, n jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE t public.stock_transfers%ROWTYPE; o jsonb; v_q int; v_to uuid; v_diff text; v_at timestamptz; v_rec int; v_dest_old uuid; v_name text;
BEGIN
  SELECT * INTO t FROM public.stock_transfers WHERE id = p_id FOR UPDATE;
  o := public._stock_transfer_values(t);
  v_q := (n->>'quantity')::int; v_to := coalesce((n->>'to_branch')::uuid, t.to_branch_id);
  IF coalesce(v_q, 0) <= 0 THEN RAISE EXCEPTION 'الكمية يجب أن تكون 1 أو أكثر — ولو تريد تشيله استخدم «إلغاء»'; END IF;
  IF v_to = t.from_branch_id THEN RAISE EXCEPTION 'نفس الفرع المرسل'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = v_to AND tenant_id = t.tenant_id) THEN RAISE EXCEPTION 'الفرع المستلم غير موجود'; END IF;
  v_diff := public._stock_transfer_diff(o, n);
  v_at := (coalesce(t.transfer_date, (t.created_at AT TIME ZONE 'Africa/Cairo')::date) + time '12:00') AT TIME ZONE 'Africa/Cairo';
  SELECT name INTO v_name FROM public.products WHERE id = t.product_id;
  v_dest_old := public._stock_dest_product(t.product_id, t.to_branch_id);
  IF t.status = 'confirmed' THEN
    v_rec := coalesce(t.received_quantity, t.quantity);
    IF v_to = t.to_branch_id THEN
      -- same receiver: what it holds becomes the new quantity; the sender gives / gets the difference
      IF v_q > v_rec THEN
        PERFORM public.stock_mv_ctx('transfer', 'stock_transfer', t.id, t.product_id, v_at);
        UPDATE public.products SET quantity = coalesce(quantity, 0) - (v_q - v_rec) WHERE id = t.product_id;
        PERFORM public._stock_transfer_receive_more(t.id, v_q - v_rec);
      ELSIF v_q < v_rec THEN
        PERFORM public._stock_transfer_unreceive(t.id, v_rec - v_q);
      END IF;
      UPDATE public.stock_transfers SET quantity = v_q, received_quantity = v_q WHERE id = t.id;
    ELSE
      -- another receiver: all of it comes back, the line goes out again as not received
      PERFORM public._stock_transfer_unreceive(t.id, v_rec);
      PERFORM public.stock_mv_ctx('transfer', 'stock_transfer', t.id, t.product_id, v_at);
      UPDATE public.products SET quantity = coalesce(quantity, 0) - v_q WHERE id = t.product_id;
      UPDATE public.stock_transfers SET quantity = v_q, received_quantity = NULL, status = 'pending', to_branch_id = v_to,
             confirmed_by = NULL, confirmed_at = NULL WHERE id = t.id;
    END IF;
    PERFORM public.recost_product_sales(array_remove(ARRAY[t.product_id, v_dest_old, public._stock_dest_product(t.product_id, v_to)], NULL), v_at);
  ELSE
    -- pending / waiting for the owner: the sender's stock follows the quantity
    IF t.status = 'pending' AND v_q <> t.quantity THEN
      PERFORM public.stock_mv_ctx('transfer', 'stock_transfer', t.id, t.product_id, v_at);
      UPDATE public.products SET quantity = coalesce(quantity, 0) - (v_q - t.quantity) WHERE id = t.product_id;
    END IF;
    UPDATE public.stock_transfers SET quantity = v_q, to_branch_id = v_to WHERE id = t.id;
    IF t.status = 'awaiting_approval' THEN
      UPDATE public.approval_requests
         SET entity_label = 'تحويل بضاعة قيمتها ' || to_char(public.stock_transfer_group_value(t.group_id), 'FM999,999,999,990.00') || ' — '
                            || public.stock_transfer_group_text(t.group_id),
             payload = payload || jsonb_build_object('value', public.stock_transfer_group_value(t.group_id))
       WHERE entity_type = 'stock_transfer' AND entity_id = t.group_id AND status = 'pending';
    END IF;
  END IF;
  UPDATE public.stock_transfers
     SET reason = nullif(btrim(coalesce(n->>'note', '')), ''),
         notes = concat_ws(' | ', notes, to_char(now() AT TIME ZONE 'Africa/Cairo', 'DD/MM HH24:MI') || ' ' || public.tr_person(auth.uid())
                 || ': ' || v_diff || ' — ' || p_reason)
   WHERE id = t.id;
  RETURN jsonb_build_object('id', t.id, 'diff', v_diff, 'item', v_name, 'received_again', t.status = 'confirmed' AND v_to <> t.to_branch_id);
END $function$;

-- «تعديل» of a goods transfer line from the sender (or the owner)
CREATE OR REPLACE FUNCTION public.edit_stock_transfer_full(p_id uuid, p_quantity int, p_to_branch uuid, p_note text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE t public.stock_transfers%ROWTYPE; v_uid uuid := auth.uid(); v_owner boolean; v_why text := nullif(btrim(p_reason), '');
  n jsonb; o jsonb; v_res jsonb; v_req uuid; v_diff text; v_grace numeric; v_cur int; v_name text; v_limit numeric; v_unit numeric;
BEGIN
  SELECT * INTO t FROM public.stock_transfers WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'التحويل غير موجود'; END IF;
  PERFORM public.assert_same_tenant(t.tenant_id);
  v_owner := public.is_owner(v_uid) OR public.is_super_admin(v_uid);
  IF NOT v_owner THEN
    PERFORM public.assert_access(t.from_branch_id, NULL);
    PERFORM public.require_switch('transfers.create', t.from_branch_id, 'تحويل البضاعة بين الفروع ← يبعت / يعدّل / يلغي');
  END IF;
  IF v_why IS NULL THEN RAISE EXCEPTION 'اكتب سبب التعديل'; END IF;
  IF t.status::text IN ('cancelled', 'rejected', 'refused') THEN RAISE EXCEPTION 'التحويل ملغى أو مرفوض — سجّل تحويلًا جديدًا'; END IF;
  o := public._stock_transfer_values(t);
  n := jsonb_build_object('quantity', p_quantity, 'to_branch', coalesce(p_to_branch, t.to_branch_id), 'note', nullif(btrim(coalesce(p_note, '')), ''));
  v_diff := public._stock_transfer_diff(o, n);
  IF v_diff = 'لا يوجد تغيير' THEN RAISE EXCEPTION 'لم يتغير شيء'; END IF;
  SELECT quantity, name, coalesce(nullif(avg_cost, 0), cost_price, 0) INTO v_cur, v_name, v_unit FROM public.products WHERE id = t.product_id;
  IF t.status::text <> 'confirmed' THEN
    -- not received: the old checks (stock on hand, the owner's approval limit) for a bigger quantity
    IF NOT v_owner AND t.status = 'pending' AND p_quantity > t.quantity THEN
      v_limit := public.transfer_limit(t.tenant_id, 'goods');
      IF v_limit > 0 AND public.stock_transfer_group_value(t.group_id) + (p_quantity - t.quantity) * v_unit > v_limit THEN
        RAISE EXCEPTION 'الزيادة دي بتعدّي حد موافقة المالك (%) — الغي التحويل ده واعمل تحويل جديد عشان يروح للمالك', v_limit;
      END IF;
      IF coalesce(v_cur, 0) < p_quantity - t.quantity THEN RAISE EXCEPTION '% : الكمية المتاحة غير كافية (متاح: %)', v_name, coalesce(v_cur, 0); END IF;
    END IF;
  ELSIF NOT v_owner THEN
    v_grace := public._transfer_grace_hours(t.tenant_id);
    IF now() > coalesce(t.confirmed_at, t.created_at) + make_interval(secs => v_grace * 3600) THEN
      RAISE EXCEPTION 'انتهت مدة السماح بالتعديل بعد الاستلام (% ساعة) — التعديل الآن لصاحب الشركة فقط', v_grace;
    END IF;
    IF EXISTS (SELECT 1 FROM public.transfer_edit_requests WHERE stock_transfer_id = t.id AND status = 'pending') THEN
      RAISE EXCEPTION 'يوجد طلب تعديل على هذا التحويل ينتظر الرد';
    END IF;
    INSERT INTO public.transfer_edit_requests (tenant_id, kind, stock_transfer_id, requested_by, old_values, new_values, reason)
    VALUES (t.tenant_id, 'goods', t.id, v_uid, o, n, v_why) RETURNING id INTO v_req;
    PERFORM public.transfer_notify(t.tenant_id, 'goods', t.from_branch_id, t.to_branch_id, '✏️ طلب تعديل تحويل بضاعة — موافق؟',
      public.tr_person(v_uid) || ' يطلب تعديل تحويل ' || v_name || ' (' || public.tr_branch(t.from_branch_id) || ' ← ' || public.tr_branch(t.to_branch_id)
        || '): ' || v_diff || ' — السبب: ' || v_why || '. يوافق أو يرفض الفرع المستلم أو المالك، وأول رد هو المعتمد.',
      'transfer_edit_request', v_req);
    RETURN jsonb_build_object('id', t.id, 'request', v_req, 'diff', v_diff, 'pending', true);
  END IF;
  v_res := public._stock_transfer_apply(t.id, n, v_why);
  PERFORM public.transfer_notify(t.tenant_id, 'goods', t.from_branch_id, coalesce(p_to_branch, t.to_branch_id), '✏️ اتعدّل تحويل بضاعة',
    public.tr_person(v_uid) || ' عدّل تحويل ' || v_name || ': ' || v_diff || ' — السبب: ' || v_why, 'stock_transfer', t.id);
  IF coalesce(p_to_branch, t.to_branch_id) <> t.to_branch_id THEN
    PERFORM public.transfer_notify(t.tenant_id, 'goods', t.from_branch_id, t.to_branch_id, '✏️ التحويل لم يعد لفرعكم',
      public.tr_person(v_uid) || ' غيّر الفرع المستلم لتحويل ' || v_name || ': ' || v_diff, 'stock_transfer', t.id);
  END IF;
  RETURN v_res;
END $function$;

-- the request answer covers both kinds now
CREATE OR REPLACE FUNCTION public.decide_transfer_edit(p_request uuid, p_approve boolean, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE q public.transfer_edit_requests%ROWTYPE; tr public.treasury_transfers%ROWTYPE; st public.stock_transfers%ROWTYPE;
  v_uid uuid := auth.uid(); v_owner boolean; v_res jsonb; v_from uuid; v_to uuid; v_tenant uuid; v_label text; v_dead boolean; v_kind text;
BEGIN
  SELECT * INTO q FROM public.transfer_edit_requests WHERE id = p_request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  PERFORM public.assert_same_tenant(q.tenant_id);
  IF q.status <> 'pending' THEN
    RAISE EXCEPTION 'تم الرد على الطلب قبل ذلك (%)', CASE q.status WHEN 'approved' THEN 'وافق عليه ' WHEN 'rejected' THEN 'رفضه ' ELSE 'أُلغي ' END
      || coalesce(public.tr_person(q.decided_by), '');
  END IF;
  IF q.kind = 'goods' THEN
    SELECT * INTO st FROM public.stock_transfers WHERE id = q.stock_transfer_id FOR UPDATE;
    v_from := st.from_branch_id; v_to := st.to_branch_id; v_tenant := st.tenant_id; v_dead := st.status::text = 'cancelled';
    v_label := 'تحويل ' || coalesce((SELECT name FROM public.products WHERE id = st.product_id), 'صنف'); v_kind := 'goods';
  ELSE
    SELECT * INTO tr FROM public.treasury_transfers WHERE id = q.transfer_id FOR UPDATE;
    v_from := tr.from_branch_id; v_to := tr.to_branch_id; v_tenant := tr.tenant_id; v_dead := tr.cancelled_at IS NOT NULL;
    v_label := 'التحويل ' || coalesce(tr.reference_number, ''); v_kind := 'money';
  END IF;
  v_owner := public.is_owner(v_uid) OR public.is_super_admin(v_uid);
  IF NOT v_owner THEN
    PERFORM public.assert_access(v_to, NULL);
    IF v_kind = 'goods' THEN PERFORM public.require_switch('transfers.update', v_to, 'تحويل البضاعة بين الفروع ← يستلم / يرفض');
    ELSE PERFORM public.require_switch('money_transfers.update', v_to, 'تحويل الفلوس بين الفروع ← يستلم / يرفض'); END IF;
  END IF;
  IF v_dead THEN
    UPDATE public.transfer_edit_requests SET status = 'cancelled', decided_by = v_uid, decided_at = now(), decision_note = 'التحويل ملغى' WHERE id = q.id;
    RAISE EXCEPTION 'التحويل ملغى';
  END IF;
  IF NOT coalesce(p_approve, false) THEN
    IF coalesce(btrim(p_note), '') = '' THEN RAISE EXCEPTION 'اكتب سبب الرفض'; END IF;
    UPDATE public.transfer_edit_requests SET status = 'rejected', decided_by = v_uid, decided_at = now(), decision_note = btrim(p_note) WHERE id = q.id;
    PERFORM public.transfer_notify(v_tenant, v_kind, v_from, v_to, '❌ رُفض تعديل التحويل',
      public.tr_person(v_uid) || ' رفض تعديل ' || v_label || ' — السبب: ' || btrim(p_note),
      CASE WHEN v_kind = 'goods' THEN 'stock_transfer' ELSE 'treasury_transfer' END, coalesce(q.stock_transfer_id, q.transfer_id));
    RETURN jsonb_build_object('id', q.id, 'status', 'rejected');
  END IF;
  v_res := CASE WHEN v_kind = 'goods' THEN public._stock_transfer_apply(st.id, q.new_values, q.reason)
                ELSE public._money_transfer_apply(tr.id, q.new_values, q.reason) END;
  UPDATE public.transfer_edit_requests SET status = 'approved', decided_by = v_uid, decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), '')
   WHERE id = q.id;
  PERFORM public.transfer_notify(v_tenant, v_kind, v_from, v_to, '✅ اعتُمد تعديل التحويل',
    public.tr_person(v_uid) || ' وافق على تعديل ' || v_label || ': ' || (v_res->>'diff'),
    CASE WHEN v_kind = 'goods' THEN 'stock_transfer' ELSE 'treasury_transfer' END, coalesce(q.stock_transfer_id, q.transfer_id));
  RETURN v_res || jsonb_build_object('status', 'approved');
END $function$;

-- cancel: not received = the sender (as before); received = the company owner only, the pieces go back on the transfer's day
CREATE OR REPLACE FUNCTION public.cancel_stock_transfer(p_transfer_id uuid, p_reason text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE t public.stock_transfers%ROWTYPE; v_why text := nullif(btrim(p_reason), ''); v_product text; v_was text; v_rec int; v_at timestamptz; v_dest uuid;
BEGIN
  SELECT * INTO t FROM public.stock_transfers WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'التحويل غير موجود'; END IF;
  v_was := t.status::text;
  IF v_was = 'confirmed' THEN
    PERFORM public.assert_same_tenant(t.tenant_id);
    IF NOT (public.is_owner(auth.uid()) OR public.is_super_admin(auth.uid())) THEN
      RAISE EXCEPTION 'إلغاء تحويل تم استلامه لصاحب الشركة فقط' USING ERRCODE = '42501';
    END IF;
  ELSE
    PERFORM public.stock_transfer_guard_sender(t);
  END IF;
  IF v_why IS NULL THEN RAISE EXCEPTION 'اكتب سبب الإلغاء'; END IF;
  IF v_was = 'pending' THEN
    PERFORM public.stock_mv_ctx('transfer', 'stock_transfer', t.id, t.product_id,
      (coalesce(t.transfer_date, (t.created_at AT TIME ZONE 'Africa/Cairo')::date) + time '12:00') AT TIME ZONE 'Africa/Cairo');
    UPDATE public.products SET quantity = coalesce(quantity, 0) + t.quantity WHERE id = t.product_id;
  ELSIF v_was = 'confirmed' THEN
    v_rec := coalesce(t.received_quantity, t.quantity);
    v_dest := public._stock_dest_product(t.product_id, t.to_branch_id);
    v_at := (coalesce(t.transfer_date, (t.created_at AT TIME ZONE 'Africa/Cairo')::date) + time '12:00') AT TIME ZONE 'Africa/Cairo';
    PERFORM public._stock_transfer_unreceive(t.id, v_rec);
  END IF;
  UPDATE public.stock_transfers SET status = 'cancelled', confirmed_by = auth.uid(), received_quantity = 0,
         rejection_reason = CASE WHEN v_was = 'confirmed' THEN 'إلغاء بعد الاستلام (المالك): ' ELSE 'إلغاء من المرسل: ' END || v_why
   WHERE id = t.id;
  IF v_was = 'confirmed' THEN
    PERFORM public.recost_product_sales(array_remove(ARRAY[t.product_id, v_dest], NULL), v_at);
  END IF;
  UPDATE public.transfer_edit_requests SET status = 'cancelled', decided_by = auth.uid(), decided_at = now(), decision_note = 'التحويل أُلغي'
   WHERE stock_transfer_id = t.id AND status = 'pending';
  IF NOT EXISTS (SELECT 1 FROM public.stock_transfers WHERE group_id = t.group_id AND status = 'awaiting_approval') THEN
    UPDATE public.approval_requests SET status = 'rejected', admin_note = 'اتلغى من الفرع المرسل: ' || v_why
     WHERE entity_type = 'stock_transfer' AND entity_id = t.group_id AND status = 'pending';
  END IF;
  SELECT name INTO v_product FROM public.products WHERE id = t.product_id;
  PERFORM public.transfer_notify(t.tenant_id, 'goods', t.from_branch_id, t.to_branch_id, '🚫 اتلغى تحويل بضاعة',
    public.tr_person(auth.uid()) || ' لغى تحويل ' || coalesce(v_product, 'صنف') || ' × ' || t.quantity || ' من ' || public.tr_branch(t.from_branch_id)
    || ' لـ ' || public.tr_branch(t.to_branch_id) || CASE WHEN v_was = 'confirmed' THEN ' بعد الاستلام — رجعت ' || v_rec || ' قطعة للفرع المرسل في يوم التحويل' ELSE '' END
    || ' — السبب: ' || v_why, 'stock_transfer', t.id);
  RETURN jsonb_build_object('id', t.id, 'returned', CASE WHEN v_was = 'pending' THEN t.quantity WHEN v_was = 'confirmed' THEN v_rec ELSE 0 END,
                            'after_receipt', v_was = 'confirmed');
END $function$;

REVOKE ALL ON FUNCTION public._stock_dest_product(uuid, uuid), public._stock_transfer_unreceive(uuid, int), public._stock_transfer_receive_more(uuid, int),
  public._stock_transfer_values(public.stock_transfers), public._stock_transfer_diff(jsonb, jsonb), public._stock_transfer_apply(uuid, jsonb, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.edit_stock_transfer_full(uuid, int, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_stock_transfer_full(uuid, int, uuid, text, text) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note)
VALUES ('edit_stock_transfer_full', '0362', 'sender / owner: edit a goods transfer line (after receipt: a request)')
ON CONFLICT (function_name) DO NOTHING;
