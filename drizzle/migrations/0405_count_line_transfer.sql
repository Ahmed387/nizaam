-- 0405 «تحويل من / لفرع» from a count line (owner «ابدأ المرحلة 2» 2026-12-17, specs/stocktake-review-spec.md 2.2 أ, س4 «بتاريخ اختاره»).
-- Goods a branch took from another and nobody recorded (سكة تلة took from عبدالمنعم): from the line of THIS count —
--   * a SURPLUS line  → «تحويل من فرع»: the other branch sends qty to this branch;
--   * a SHORTAGE line → «تحويل لفرع»:  this branch sends qty to the other branch;
-- one ordinary stock transfer (transfer_stock_multi_atomic: the sender's stock and its balance on the chosen day are checked,
-- valued at the sender's moving average like every transfer) dated the day the owner picks, received at once
-- (partial_confirm_transfer: the pieces are already there). Then the count lines take it into «النظام»: this line, and the
-- other branch's line when that branch has an OPEN count (its approval must not apply it again) — the other branch needs no
-- open count. Kept in count_compare_actions (kind 'transfer'), so 0404 never lists it as an unlinked document.
-- Owner only (the other branch is touched; a manager uses «قارن مع جرد فرع آخر», which asks the owner).

CREATE OR REPLACE FUNCTION public.count_line_transfer(p_item uuid, p_other_branch uuid, p_qty integer, p_date date, p_reason text,
  p_preview boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); i record; s record; v_code text; v_other record; v_os uuid; v_oi uuid; v_oi_sys numeric; v_oi_act numeric;
  v_from uuid; v_to uuid; v_from_pid uuid; v_from_now numeric; v_hist numeric; v_max numeric; v_d numeric;
  v_today date := (now() AT TIME ZONE 'Africa/Cairo')::date; v_day date; v_group uuid; v_tid uuid; v_id uuid; v_avg numeric;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  SELECT * INTO i FROM inventory_session_items WHERE id = p_item;
  IF i.id IS NULL THEN RAISE EXCEPTION 'سطر الجرد غير موجود'; END IF;
  SELECT * INTO s FROM inventory_sessions WHERE id = i.session_id;
  IF s.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  IF NOT (public.is_owner(v_uid) OR public.is_super_admin(v_uid)) THEN
    RAISE EXCEPTION 'التحويل من سطر الجرد لصاحب الشركة — استخدم «قارن مع جرد فرع آخر» لإرسال طلب له';
  END IF;
  IF s.status NOT IN ('counting', 'reviewing', 'pending_approval') THEN RAISE EXCEPTION 'الجرد معتمد أو ملغى'; END IF;
  IF coalesce(i.not_counted, false) THEN RAISE EXCEPTION 'الصنف لم يُعدّ — اعدّه أو احسبه أولًا'; END IF;
  IF p_other_branch IS NULL OR p_other_branch = s.branch_id THEN RAISE EXCEPTION 'اختر فرعًا آخر'; END IF;
  SELECT id, name INTO v_other FROM branches WHERE id = p_other_branch AND tenant_id = s.tenant_id;
  IF v_other.id IS NULL THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  v_d := coalesce(i.actual_quantity, 0) - i.system_quantity;
  IF v_d = 0 THEN RAISE EXCEPTION 'لا يوجد فرق في هذا الصنف'; END IF;
  v_day := coalesce(p_date, v_today);
  IF v_day > v_today THEN RAISE EXCEPTION 'لا يمكن تسجيل تحويل بتاريخ في المستقبل'; END IF;
  v_code := coalesce(nullif(i.product_code, ''), (SELECT sku FROM products WHERE id = i.product_id));
  -- surplus here: the other branch sends; shortage here: this branch sends
  IF v_d > 0 THEN v_from := p_other_branch; v_to := s.branch_id;
  ELSE v_from := s.branch_id; v_to := p_other_branch; END IF;
  IF v_from = s.branch_id THEN v_from_pid := i.product_id;
  ELSE
    SELECT id INTO v_from_pid FROM products WHERE branch_id = v_from AND nullif(v_code, '') IS NOT NULL AND sku = v_code
     ORDER BY archived_at NULLS FIRST LIMIT 1;
  END IF;
  IF v_from_pid IS NULL THEN RAISE EXCEPTION 'الصنف «%» غير موجود في «%»', i.product_name, v_other.name; END IF;
  SELECT coalesce(quantity, 0), coalesce(nullif(avg_cost, 0), cost_price, 0) INTO v_from_now, v_avg FROM products WHERE id = v_from_pid;
  v_hist := CASE WHEN v_day = v_today THEN v_from_now ELSE public.stock_balance_as_of(v_from, v_from_pid, v_day) END;
  v_max := floor(greatest(least(abs(v_d), v_from_now, v_hist), 0));
  -- the other branch's open count (its line moves with the transfer)
  v_os := public._cc_open_session(p_other_branch);
  IF v_os IS NOT NULL THEN
    SELECT id, system_quantity, actual_quantity INTO v_oi, v_oi_sys, v_oi_act FROM inventory_session_items WHERE session_id = v_os
       AND coalesce(nullif(product_code, ''), product_id::text) = v_code AND NOT coalesce(not_counted, false) LIMIT 1;
  END IF;
  IF p_preview THEN
    RETURN jsonb_build_object('direction', CASE WHEN v_d > 0 THEN 'in' ELSE 'out' END, 'difference', v_d, 'max_qty', v_max,
      'sender_now', v_from_now, 'sender_on_day', v_hist, 'unit_cost', round(v_avg, 2), 'other_name', v_other.name,
      'other_count', v_os IS NOT NULL, 'other_line', CASE WHEN v_oi IS NULL THEN NULL ELSE jsonb_build_object(
        'system', v_oi_sys, 'actual', v_oi_act) END);
  END IF;
  IF nullif(btrim(coalesce(p_reason, '')), '') IS NULL THEN RAISE EXCEPTION 'اكتب السبب'; END IF;
  IF coalesce(p_qty, 0) <= 0 THEN RAISE EXCEPTION 'كمية غير صحيحة'; END IF;
  IF p_qty > abs(v_d) THEN RAISE EXCEPTION 'الكمية أكبر من الفرق (%)', abs(v_d)::int; END IF;
  PERFORM 1 FROM inventory_session_items WHERE id IN (i.id, v_oi) ORDER BY id FOR UPDATE;

  v_group := public.transfer_stock_multi_atomic(v_from, v_to,
    jsonb_build_array(jsonb_build_object('product_id', v_from_pid, 'quantity', p_qty)), 'من الجرد: ' || btrim(p_reason), v_day);
  SELECT id INTO v_tid FROM stock_transfers WHERE group_id = v_group LIMIT 1;
  PERFORM public.partial_confirm_transfer(v_tid, p_qty);

  -- this count: the pieces are now in «النظام» (surplus +, shortage −); the other open count the other way
  UPDATE inventory_session_items SET system_quantity = system_quantity + sign(v_d) * p_qty,
         reason = btrim(coalesce(reason, '') || ' [تحويل ' || p_qty || CASE WHEN v_d > 0 THEN ' من ' ELSE ' إلى ' END || v_other.name
                  || ' بتاريخ ' || to_char(v_day, 'DD/MM') || ': ' || btrim(p_reason) || ']'), updated_at = now()
   WHERE id = i.id;
  IF v_oi IS NOT NULL THEN
    UPDATE inventory_session_items SET system_quantity = system_quantity - sign(v_d) * p_qty,
           reason = btrim(coalesce(reason, '') || ' [تحويل ' || p_qty || CASE WHEN v_d > 0 THEN ' إلى ' ELSE ' من ' END
                    || (SELECT name FROM branches WHERE id = s.branch_id) || ' من جرده: ' || btrim(p_reason) || ']'), updated_at = now()
     WHERE id = v_oi;
  END IF;
  INSERT INTO count_compare_actions (tenant_id, kind, code, product_name, from_branch, to_branch, from_session, to_session, qty, reason,
    status, transfer_id, created_by, done_by, done_at)
  VALUES (s.tenant_id, 'transfer', v_code, i.product_name, v_from, v_to,
    CASE WHEN v_from = s.branch_id THEN s.id ELSE v_os END, CASE WHEN v_to = s.branch_id THEN s.id ELSE v_os END,
    p_qty, btrim(p_reason), 'done', v_tid, v_uid, v_uid, now())
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'transfer_id', v_tid, 'qty', p_qty, 'date', v_day,
    'difference', (SELECT difference FROM inventory_session_items WHERE id = i.id));
END $function$;

REVOKE ALL ON FUNCTION public.count_line_transfer(uuid, uuid, integer, date, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_line_transfer(uuid, uuid, integer, date, text, boolean) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('count_line_transfer', '0405', 'مراجعة الفروقات: تحويل من / لفرع من سطر الجرد بتاريخ يختاره المالك')
ON CONFLICT (function_name) DO NOTHING;
