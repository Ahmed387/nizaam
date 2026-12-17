-- 0406 «صنف غلط وفرع غلط» in one step (owner «ابدأ المرحلة 2» 2026-12-17, specs/stocktake-review-spec.md 2.2 ب):
-- the system says item X sits in branch A, the counters found it in branch B under item Y (1255 short in عبدالمنعم, 1259 over in
-- سكة تلة). One transaction = (1) «تحويل لفرع» of X from A to B on the day the owner picks (0405 count_line_transfer: A's line −q,
-- B's X line +q), then (2) «نقل بين الأصناف» X → Y in B's count (0388 count_item_move with the cost he picks: carry / own / custom —
-- «بسعر فاتورة شراء» is sent as custom). Both parts stay ordinary records (a stock transfer + a TNQ move), each undone on its own page.
-- Needs B's open count to hold a line of X (every product has a row in every branch, 0119). Owner only (count_line_transfer).
-- p_preview: both previews, the transfer done and rolled back inside (SQLSTATE CXMPV) so the move preview sees it.

CREATE OR REPLACE FUNCTION public.count_cross_move(p_short_item uuid, p_over_item uuid, p_qty integer, p_date date,
  p_cost_mode text, p_unit_cost numeric, p_reason text, p_preview boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); a record; b record; sa record; sb record; v_code text; v_xb uuid;
  v_tr jsonb; v_mv jsonb; v_reason text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF NOT (public.is_owner(v_uid) OR public.is_super_admin(v_uid)) THEN RAISE EXCEPTION 'هذه العملية لصاحب الشركة'; END IF;
  SELECT * INTO a FROM inventory_session_items WHERE id = p_short_item;
  SELECT * INTO b FROM inventory_session_items WHERE id = p_over_item;
  IF a.id IS NULL OR b.id IS NULL THEN RAISE EXCEPTION 'سطر الجرد غير موجود'; END IF;
  SELECT * INTO sa FROM inventory_sessions WHERE id = a.session_id;
  SELECT * INTO sb FROM inventory_sessions WHERE id = b.session_id;
  IF sa.tenant_id IS DISTINCT FROM public.current_tenant_id() OR sb.tenant_id IS DISTINCT FROM sa.tenant_id THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  IF sa.branch_id = sb.branch_id THEN RAISE EXCEPTION 'الصنفان في نفس الفرع — استخدم «نقل بين الأصناف»'; END IF;
  IF sb.status NOT IN ('counting', 'reviewing', 'pending_approval') THEN RAISE EXCEPTION 'جرد الفرع الآخر معتمد أو ملغى'; END IF;
  IF coalesce(a.actual_quantity, 0) - a.system_quantity >= 0 THEN RAISE EXCEPTION 'الصنف «%» ليس فيه عجز', a.product_name; END IF;
  IF coalesce(b.not_counted, false) OR coalesce(b.actual_quantity, 0) - b.system_quantity <= 0 THEN
    RAISE EXCEPTION 'الصنف «%» ليس فيه زيادة', b.product_name;
  END IF;
  v_code := coalesce(nullif(a.product_code, ''), (SELECT sku FROM products WHERE id = a.product_id));
  IF v_code = coalesce(nullif(b.product_code, ''), (SELECT sku FROM products WHERE id = b.product_id)) THEN
    RAISE EXCEPTION 'نفس الصنف — استخدم «تحويل لفرع» وحده';
  END IF;
  SELECT id INTO v_xb FROM inventory_session_items WHERE session_id = sb.id
     AND coalesce(nullif(product_code, ''), product_id::text) = v_code AND NOT coalesce(not_counted, false) LIMIT 1;
  IF v_xb IS NULL THEN RAISE EXCEPTION 'الصنف «%» غير موجود في جرد الفرع الآخر — سجّل التحويل ثم النقل كلًّا على حدة', a.product_name; END IF;
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');

  IF p_preview THEN
    BEGIN
      v_tr := public.count_line_transfer(a.id, sb.branch_id, p_qty, p_date, coalesce(v_reason, 'معاينة'), true);
      PERFORM public.count_line_transfer(a.id, sb.branch_id, p_qty, p_date, coalesce(v_reason, 'معاينة'), false);
      v_mv := public.count_item_move(sb.id, v_code, coalesce(nullif(b.product_code, ''), b.product_id::text), p_qty, p_cost_mode, p_unit_cost, NULL, true);
      RAISE EXCEPTION USING ERRCODE = 'CXMPV', MESSAGE = jsonb_build_object('transfer', v_tr, 'move', v_mv)::text;
    EXCEPTION WHEN SQLSTATE 'CXMPV' THEN
      RETURN SQLERRM::jsonb;
    END;
  END IF;

  IF v_reason IS NULL THEN RAISE EXCEPTION 'اكتب السبب'; END IF;
  v_tr := public.count_line_transfer(a.id, sb.branch_id, p_qty, p_date, v_reason || ' (وكان تحت صنف «' || b.product_name || '»)', false);
  v_mv := public.count_item_move(sb.id, v_code, coalesce(nullif(b.product_code, ''), b.product_id::text), p_qty, p_cost_mode, p_unit_cost,
    v_reason || ' (محوّل من فرع آخر)', false);
  RETURN jsonb_build_object('transfer', v_tr, 'move', v_mv);
END $function$;

REVOKE ALL ON FUNCTION public.count_cross_move(uuid, uuid, integer, date, text, numeric, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_cross_move(uuid, uuid, integer, date, text, numeric, text, boolean) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('count_cross_move', '0406', 'مراجعة الفروقات: صنف غلط وفرع غلط = تحويل + نقل بين الأصناف في عملية واحدة')
ON CONFLICT (function_name) DO NOTHING;
