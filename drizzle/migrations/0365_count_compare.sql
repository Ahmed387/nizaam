-- 0365 (owner «نفذ» 2026-12-10): «قارن مع جرد فرع آخر» on «مراجعة الفروقات».
--   The owner picks one or more branches; the latest OPEN count of each (counting / reviewing / waiting approval — an
--   approved count already settled its differences, so it is not offered) is compared item code by item code with this
--   count; lines «لم يُعد» stay out. Three lists (screen, src/lib/countCompare.ts): a piece short in one branch and over
--   in another = a transfer FROM the short branch TO the over branch; the rest = shortage / surplus of its branch.
--   * transfer: a stock transfer dated the earlier count's day, received at once (the pieces are already there), and
--     both count lines take it into their system quantity, so the approval of each count does not adjust it again
--     (approve_inventory_session applies actual − system to the current quantity).
--   * settle: the decision and its reason go on the count line; the count's own approval adjusts it (5600 / 4300).
--   * the owner does it at once; anybody else with «جرد المخزن ← يعدل» sends an approval request (entity
--     'count_compare') with what the count found, what he wants and the item's moves since its last count — the owner
--     approves it in «طلبات الموافقة» and it runs under his name.

CREATE TABLE IF NOT EXISTS public.count_compare_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  kind text NOT NULL CHECK (kind IN ('transfer', 'settle')),
  code text NOT NULL,
  product_name text,
  from_branch uuid REFERENCES public.branches(id),
  to_branch uuid REFERENCES public.branches(id),
  branch_id uuid REFERENCES public.branches(id),
  from_session uuid REFERENCES public.inventory_sessions(id),
  to_session uuid REFERENCES public.inventory_sessions(id),
  session_id uuid REFERENCES public.inventory_sessions(id),
  qty integer NOT NULL CHECK (qty > 0),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'done')),
  transfer_id uuid REFERENCES public.stock_transfers(id),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  done_by uuid, done_at timestamptz
);
ALTER TABLE public.count_compare_actions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cca_read ON public.count_compare_actions;
CREATE POLICY cca_read ON public.count_compare_actions FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_tenant_id()));
REVOKE INSERT, UPDATE, DELETE ON public.count_compare_actions FROM anon, authenticated;
GRANT SELECT ON public.count_compare_actions TO authenticated;

-- the latest open count of a branch
CREATE OR REPLACE FUNCTION public._cc_open_session(p_branch uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT s.id FROM inventory_sessions s
   WHERE s.branch_id = p_branch AND s.status IN ('counting', 'reviewing', 'pending_approval')
   ORDER BY s.created_at DESC LIMIT 1
$function$;
REVOKE ALL ON FUNCTION public._cc_open_session(uuid) FROM PUBLIC, anon, authenticated;

-- branches to pick: each one's latest count (an approved one is shown but not offered)
CREATE OR REPLACE FUNCTION public.count_compare_candidates(p_session uuid)
RETURNS TABLE(branch_id uuid, branch_name text, session_id uuid, status text, made_at timestamptz,
              counted integer, total integer, selectable boolean, reason text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_s record; v_uid uuid := auth.uid();
BEGIN
  SELECT * INTO v_s FROM inventory_sessions WHERE id = p_session;
  IF v_s IS NULL THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  PERFORM public.assert_read_access(v_s.branch_id, NULL);
  RETURN QUERY
  WITH br AS (
    SELECT b.id, b.name FROM branches b
     WHERE b.tenant_id = v_s.tenant_id AND b.id <> v_s.branch_id AND coalesce(b.is_active, true)
       AND NOT coalesce(b.is_system, false) AND public.user_reads_branch(v_uid, b.id)),
  last AS (
    SELECT DISTINCT ON (s.branch_id) s.branch_id, s.id, s.status, s.created_at
      FROM inventory_sessions s JOIN br ON br.id = s.branch_id
     WHERE s.status <> 'cancelled'
     ORDER BY s.branch_id, s.created_at DESC)
  SELECT br.id, br.name, l.id, l.status, l.created_at,
         coalesce((SELECT count(*) FROM inventory_session_items i WHERE i.session_id = l.id AND NOT coalesce(i.not_counted, false)), 0)::int,
         coalesce((SELECT count(*) FROM inventory_session_items i WHERE i.session_id = l.id), 0)::int,
         l.status IN ('counting', 'reviewing', 'pending_approval'),
         CASE WHEN l.id IS NULL THEN 'لا يوجد جرد'
              WHEN l.status = 'closed' THEN 'معتمد — سُوّيت فروقه، فلا تمكن مقارنته'
              WHEN l.status = 'counting' THEN 'ما زال قيد العدّ — قد تتغير الأرقام'
              ELSE NULL END
    FROM br LEFT JOIN last l ON l.branch_id = br.id
   ORDER BY br.name;
END $function$;

-- the counted lines of this count + the latest open count of each branch picked
CREATE OR REPLACE FUNCTION public.count_compare_lines(p_session uuid, p_with uuid[])
RETURNS TABLE(branch_id uuid, branch_name text, session_id uuid, made_at timestamptz, product_id uuid, code text, name text, unit text,
              system numeric, actual numeric, not_counted boolean, cmp_state text, cmp_note text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_s record; v_uid uuid := auth.uid(); v_ids uuid[];
BEGIN
  SELECT * INTO v_s FROM inventory_sessions WHERE id = p_session;
  IF v_s IS NULL THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  PERFORM public.assert_read_access(v_s.branch_id, NULL);
  SELECT array_agg(x) INTO v_ids FROM (
    SELECT p_session AS x
    UNION SELECT public._cc_open_session(b) FROM unnest(coalesce(p_with, '{}'::uuid[])) b
     WHERE b <> v_s.branch_id AND public.user_reads_branch(v_uid, b)
       AND EXISTS (SELECT 1 FROM branches bb WHERE bb.id = b AND bb.tenant_id = v_s.tenant_id)) q WHERE x IS NOT NULL;
  RETURN QUERY
  SELECT s.branch_id, b.name, s.id, s.created_at, i.product_id, coalesce(nullif(i.product_code, ''), i.product_id::text), i.product_name,
         coalesce(i.unit, 'قطعة'), i.system_quantity, coalesce(i.actual_quantity, 0), coalesce(i.not_counted, false),
         (SELECT CASE WHEN a.status = 'done' THEN 'settled'
                      WHEN EXISTS (SELECT 1 FROM approval_requests r WHERE r.entity_id = a.id AND r.status = 'pending') THEN 'pending' END
            FROM count_compare_actions a
           WHERE a.kind = 'settle' AND a.session_id = s.id AND a.code = coalesce(nullif(i.product_code, ''), i.product_id::text)
           ORDER BY a.created_at DESC LIMIT 1),
         (SELECT a.reason FROM count_compare_actions a
           WHERE a.session_id = s.id AND a.code = coalesce(nullif(i.product_code, ''), i.product_id::text)
           ORDER BY a.created_at DESC LIMIT 1)
    FROM inventory_sessions s JOIN branches b ON b.id = s.branch_id JOIN inventory_session_items i ON i.session_id = s.id
   WHERE s.id = ANY (v_ids);
END $function$;

-- an item's moves in each branch since its last approved count (no count yet: the last 30 days)
CREATE OR REPLACE FUNCTION public.count_compare_moves(p_code text, p_branches uuid[])
RETURNS TABLE(branch_id uuid, branch_name text, last_count_at date, day date, kind text, doc text, qty numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_t uuid := public.current_tenant_id(); v_uid uuid := auth.uid(); b record; v_pid uuid; v_last timestamptz; v_from timestamptz; n int;
BEGIN
  FOR b IN SELECT br.id, br.name FROM branches br WHERE br.id = ANY (coalesce(p_branches, '{}'::uuid[])) AND br.tenant_id = v_t
             AND public.user_reads_branch(v_uid, br.id) LOOP
    SELECT p.id INTO v_pid FROM products p WHERE p.branch_id = b.id AND p.sku = p_code ORDER BY p.archived_at NULLS FIRST LIMIT 1;
    v_last := NULL;
    IF v_pid IS NOT NULL THEN
      SELECT max(s.approved_at) INTO v_last FROM inventory_sessions s JOIN inventory_session_items i ON i.session_id = s.id
       WHERE s.branch_id = b.id AND s.status = 'closed' AND i.product_id = v_pid AND NOT coalesce(i.not_counted, false);
    END IF;
    v_from := coalesce(v_last, now() - interval '30 days');
    n := 0;
    IF v_pid IS NOT NULL THEN
      RETURN QUERY
      SELECT b.id, b.name, (v_last AT TIME ZONE 'Africa/Cairo')::date, (m.movement_date AT TIME ZONE 'Africa/Cairo')::date,
             CASE m.movement_type WHEN 'transfer' THEN CASE WHEN m.quantity < 0 THEN 'transfer_out' ELSE 'transfer_in' END ELSE m.movement_type END,
             CASE m.reference_type
               WHEN 'invoice' THEN (SELECT x.invoice_number FROM invoices x WHERE x.id = m.reference_id)
               WHEN 'shipment' THEN (SELECT x.shipment_number FROM shipments x WHERE x.id = m.reference_id)
               WHEN 'sale_return' THEN (SELECT x.return_number FROM returns x WHERE x.id = m.reference_id)
               WHEN 'purchase_return' THEN (SELECT x.return_number FROM purchase_returns x WHERE x.id = m.reference_id)
               WHEN 'stock_transfer' THEN (SELECT CASE WHEN st.from_branch_id = b.id THEN 'إلى ' || tb.name ELSE 'من ' || fb.name END
                                             FROM stock_transfers st JOIN branches fb ON fb.id = st.from_branch_id JOIN branches tb ON tb.id = st.to_branch_id
                                            WHERE st.id = m.reference_id)
               ELSE NULL END,
             m.quantity::numeric
        FROM stock_movements m
       WHERE m.product_id = v_pid AND m.movement_date > v_from
       ORDER BY m.movement_date, m.created_at
       LIMIT 40;
      GET DIAGNOSTICS n = ROW_COUNT;
    END IF;
    IF n = 0 THEN
      RETURN QUERY SELECT b.id, b.name, (v_last AT TIME ZONE 'Africa/Cairo')::date, NULL::date, NULL::text, NULL::text, 0::numeric;
    END IF;
  END LOOP;
END $function$;

-- the action itself (owner, or the approved request of a manager)
CREATE OR REPLACE FUNCTION public._count_compare_apply(p_action uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE a record; v_uid uuid := auth.uid(); v_pf uuid; v_pt uuid; v_group uuid; v_tid uuid; v_day date; v_today date := (now() AT TIME ZONE 'Africa/Cairo')::date;
  v_if record; v_it record; v_is record;
BEGIN
  SELECT * INTO a FROM count_compare_actions WHERE id = p_action FOR UPDATE;
  IF a IS NULL THEN RAISE EXCEPTION 'الإجراء غير موجود'; END IF;
  IF a.status = 'done' THEN RETURN a.transfer_id; END IF;
  IF NOT (public.is_owner(v_uid) OR public.is_super_admin(v_uid)) THEN RAISE EXCEPTION 'التنفيذ لصاحب الشركة فقط'; END IF;
  IF a.kind = 'transfer' THEN
    SELECT i.* INTO v_if FROM inventory_session_items i WHERE i.session_id = a.from_session AND coalesce(nullif(i.product_code, ''), i.product_id::text) = a.code AND NOT coalesce(i.not_counted, false) LIMIT 1;
    SELECT i.* INTO v_it FROM inventory_session_items i WHERE i.session_id = a.to_session AND coalesce(nullif(i.product_code, ''), i.product_id::text) = a.code AND NOT coalesce(i.not_counted, false) LIMIT 1;
    IF v_if IS NULL OR v_it IS NULL THEN RAISE EXCEPTION 'الصنف لم يعد موجودًا في الجردين'; END IF;
    IF NOT EXISTS (SELECT 1 FROM inventory_sessions s WHERE s.id IN (a.from_session, a.to_session) AND s.status IN ('counting', 'reviewing', 'pending_approval')
                   HAVING count(*) = 2) THEN RAISE EXCEPTION 'أحد الجردين اعتُمد أو أُلغي — المقارنة لم تعد صالحة'; END IF;
    IF a.qty > least(v_if.system_quantity - coalesce(v_if.actual_quantity, 0), coalesce(v_it.actual_quantity, 0) - v_it.system_quantity) THEN
      RAISE EXCEPTION 'الكمية أكبر من العجز / الزيادة الحالية في الجردين';
    END IF;
    SELECT least((s1.created_at AT TIME ZONE 'Africa/Cairo')::date, (s2.created_at AT TIME ZONE 'Africa/Cairo')::date) INTO v_day
      FROM inventory_sessions s1, inventory_sessions s2 WHERE s1.id = a.from_session AND s2.id = a.to_session;
    v_day := least(coalesce(v_day, v_today), v_today);
    v_group := public.transfer_stock_multi_atomic(a.from_branch, a.to_branch,
      jsonb_build_array(jsonb_build_object('product_id', v_if.product_id, 'quantity', a.qty)), 'مقارنة الجرد: ' || a.reason, v_day);
    SELECT id INTO v_tid FROM stock_transfers WHERE group_id = v_group LIMIT 1;
    PERFORM public.partial_confirm_transfer(v_tid, a.qty);
    -- both counts take the transfer into their system quantity → the approval of each count does not adjust it again
    UPDATE inventory_session_items SET system_quantity = system_quantity - a.qty,
           reason = btrim(coalesce(reason, '') || ' [نقل ' || a.qty || ' بمقارنة الجرد: ' || a.reason || ']') WHERE id = v_if.id;
    UPDATE inventory_session_items SET system_quantity = system_quantity + a.qty,
           reason = btrim(coalesce(reason, '') || ' [نقل ' || a.qty || ' بمقارنة الجرد: ' || a.reason || ']') WHERE id = v_it.id;
    UPDATE count_compare_actions SET status = 'done', transfer_id = v_tid, done_by = v_uid, done_at = now() WHERE id = a.id;
    RETURN v_tid;
  END IF;
  SELECT i.* INTO v_is FROM inventory_session_items i WHERE i.session_id = a.session_id AND coalesce(nullif(i.product_code, ''), i.product_id::text) = a.code AND NOT coalesce(i.not_counted, false) LIMIT 1;
  IF v_is IS NULL THEN RAISE EXCEPTION 'الصنف لم يعد موجودًا في الجرد'; END IF;
  UPDATE inventory_session_items SET reason = btrim(coalesce(reason, '') || ' [تسوية بمقارنة الجرد: ' || a.reason || ']') WHERE id = v_is.id;
  UPDATE count_compare_actions SET status = 'done', done_by = v_uid, done_at = now() WHERE id = a.id;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public._count_compare_apply(uuid) FROM PUBLIC, anon, authenticated;

-- the button: owner → done now; anybody else with «جرد المخزن ← يعدل» → an approval request
CREATE OR REPLACE FUNCTION public.count_compare_act(p_session uuid, p_kind text, p_code text, p_from uuid, p_to uuid, p_branch uuid,
                                                    p_qty integer, p_reason text, p_moves text[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_s record; v_owner boolean; v_sf uuid; v_st uuid; v_ss uuid; i1 record; i2 record; v_id uuid;
  v_lines text[] := '{}'; v_label text; v_name text; v_d numeric; bn_f text; bn_t text; bn text; m text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF nullif(btrim(coalesce(p_reason, '')), '') IS NULL THEN RAISE EXCEPTION 'اكتب السبب'; END IF;
  IF coalesce(p_qty, 0) <= 0 THEN RAISE EXCEPTION 'كمية غير صحيحة'; END IF;
  SELECT * INTO v_s FROM inventory_sessions WHERE id = p_session;
  IF v_s IS NULL THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  v_owner := public.is_owner(v_uid) OR public.is_super_admin(v_uid);
  IF NOT v_owner THEN PERFORM public.assert_access(v_s.branch_id, 'stock_count.update'); END IF;
  IF p_kind = 'transfer' THEN
    IF p_from IS NULL OR p_to IS NULL OR p_from = p_to THEN RAISE EXCEPTION 'اختر الفرعين'; END IF;
    v_sf := public._cc_open_session(p_from); v_st := public._cc_open_session(p_to);
    IF v_sf IS NULL OR v_st IS NULL THEN RAISE EXCEPTION 'لا يوجد جرد مفتوح في أحد الفرعين'; END IF;
    IF NOT (p_session IN (v_sf, v_st)) THEN RAISE EXCEPTION 'النقل لازم يكون مع فرع هذا الجرد'; END IF;
    SELECT * INTO i1 FROM inventory_session_items WHERE session_id = v_sf AND coalesce(nullif(product_code, ''), product_id::text) = p_code AND NOT coalesce(not_counted, false) LIMIT 1;
    SELECT * INTO i2 FROM inventory_session_items WHERE session_id = v_st AND coalesce(nullif(product_code, ''), product_id::text) = p_code AND NOT coalesce(not_counted, false) LIMIT 1;
    IF i1 IS NULL OR i2 IS NULL THEN RAISE EXCEPTION 'الصنف لم يُعدّ في أحد الفرعين'; END IF;
    IF i1.system_quantity - coalesce(i1.actual_quantity, 0) <= 0 OR coalesce(i2.actual_quantity, 0) - i2.system_quantity <= 0 THEN
      RAISE EXCEPTION 'النقل من الفرع الناقص إلى الفرع الزائد فقط';
    END IF;
    IF p_qty > least(i1.system_quantity - coalesce(i1.actual_quantity, 0), coalesce(i2.actual_quantity, 0) - i2.system_quantity) THEN
      RAISE EXCEPTION 'الكمية أكبر من العجز / الزيادة';
    END IF;
    SELECT name INTO bn_f FROM branches WHERE id = p_from; SELECT name INTO bn_t FROM branches WHERE id = p_to;
    v_name := i1.product_name;
    v_lines := ARRAY['المطلوب: نقل ' || p_qty || ' من ' || bn_f || ' إلى ' || bn_t || ' بتاريخ الجرد',
      'الجرد — ' || bn_f || ': نظام ' || i1.system_quantity::int || ' ← فعلي ' || coalesce(i1.actual_quantity, 0)::int || ' (' || (coalesce(i1.actual_quantity, 0) - i1.system_quantity)::int || ')',
      'الجرد — ' || bn_t || ': نظام ' || i2.system_quantity::int || ' ← فعلي ' || coalesce(i2.actual_quantity, 0)::int || ' (+' || (coalesce(i2.actual_quantity, 0) - i2.system_quantity)::int || ')'];
    v_label := 'نقل ' || p_qty || ' من ' || bn_f || ' إلى ' || bn_t || ' — ' || v_name || ' (' || p_code || ')';
    INSERT INTO count_compare_actions (tenant_id, kind, code, product_name, from_branch, to_branch, from_session, to_session, qty, reason, created_by)
    VALUES (v_s.tenant_id, 'transfer', p_code, v_name, p_from, p_to, v_sf, v_st, p_qty, btrim(p_reason), v_uid) RETURNING id INTO v_id;
  ELSIF p_kind = 'settle' THEN
    v_ss := public._cc_open_session(p_branch);
    IF v_ss IS NULL THEN RAISE EXCEPTION 'لا يوجد جرد مفتوح في هذا الفرع'; END IF;
    SELECT * INTO i1 FROM inventory_session_items WHERE session_id = v_ss AND coalesce(nullif(product_code, ''), product_id::text) = p_code AND NOT coalesce(not_counted, false) LIMIT 1;
    IF i1 IS NULL THEN RAISE EXCEPTION 'الصنف لم يُعدّ في هذا الفرع'; END IF;
    v_d := coalesce(i1.actual_quantity, 0) - i1.system_quantity;
    IF v_d = 0 OR p_qty > abs(v_d) THEN RAISE EXCEPTION 'الكمية أكبر من الفرق'; END IF;
    SELECT name INTO bn FROM branches WHERE id = p_branch;
    v_name := i1.product_name;
    v_lines := ARRAY['المطلوب: تسوية ' || CASE WHEN v_d < 0 THEN 'عجز ' ELSE 'زيادة ' END || p_qty || ' في ' || bn || ' (مع اعتماد جرده)',
      'الجرد — ' || bn || ': نظام ' || i1.system_quantity::int || ' ← فعلي ' || coalesce(i1.actual_quantity, 0)::int || ' (' || CASE WHEN v_d > 0 THEN '+' ELSE '' END || v_d::int || ')'];
    v_label := 'تسوية ' || CASE WHEN v_d < 0 THEN 'عجز ' ELSE 'زيادة ' END || p_qty || ' في ' || bn || ' — ' || v_name || ' (' || p_code || ')';
    INSERT INTO count_compare_actions (tenant_id, kind, code, product_name, branch_id, session_id, qty, reason, created_by)
    VALUES (v_s.tenant_id, 'settle', p_code, v_name, p_branch, v_ss, p_qty, btrim(p_reason), v_uid) RETURNING id INTO v_id;
  ELSE
    RAISE EXCEPTION 'إجراء غير معروف';
  END IF;
  IF EXISTS (SELECT 1 FROM count_compare_actions a JOIN approval_requests r ON r.entity_id = a.id AND r.status = 'pending'
              WHERE a.code = p_code AND a.id <> v_id AND a.tenant_id = v_s.tenant_id
                AND coalesce(a.from_session, a.session_id) IN (v_sf, v_st, v_ss)) THEN
    RAISE EXCEPTION 'يوجد طلب لنفس الصنف بانتظار موافقة المالك';
  END IF;
  IF v_owner THEN
    PERFORM public._count_compare_apply(v_id);
    RETURN jsonb_build_object('status', 'done', 'id', v_id);
  END IF;
  FOREACH m IN ARRAY coalesce(p_moves[1:6], '{}'::text[]) LOOP v_lines := v_lines || left(m, 200); END LOOP;
  v_lines := v_lines || ('السبب: ' || btrim(p_reason));
  INSERT INTO approval_requests (tenant_id, branch_id, entity_type, entity_id, entity_label, action, payload, reason, requested_by, requested_by_name)
  VALUES (v_s.tenant_id, v_s.branch_id, 'count_compare', v_id, v_label, 'update',
          jsonb_build_object('kind', 'count_compare', 'diff', to_jsonb(v_lines)), btrim(p_reason), v_uid, public.tr_person(v_uid));
  RETURN jsonb_build_object('status', 'pending', 'id', v_id);
END $function$;

REVOKE ALL ON FUNCTION public.count_compare_candidates(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.count_compare_lines(uuid, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.count_compare_moves(text, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.count_compare_act(uuid, text, text, uuid, uuid, uuid, integer, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_compare_candidates(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.count_compare_lines(uuid, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.count_compare_moves(text, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.count_compare_act(uuid, text, text, uuid, uuid, uuid, integer, text, text[]) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('count_compare_candidates', '0365', 'branches to compare a count with'),
  ('count_compare_lines', '0365', 'counted lines of the counts compared'),
  ('count_compare_moves', '0365', 'an item''s moves since its last count'),
  ('count_compare_act', '0365', 'transfer / settle from the count comparison (owner now, others by approval)')
ON CONFLICT (function_name) DO NOTHING;

-- the owner approves a manager's request → it runs under his name
DO $patch$
DECLARE d text; old text := $o$    IF NEW.entity_type IN ('treasury_transfer', 'stock_transfer') THEN$o$;
BEGIN
  d := pg_get_functiondef('public.process_approval_request()'::regprocedure);
  IF position(old IN d) = 0 THEN RAISE EXCEPTION '0365: process_approval_request text not found'; END IF;
  IF position('count_compare' IN d) > 0 THEN RETURN; END IF;
  d := replace(d, old, $n$    IF NEW.entity_type = 'count_compare' THEN
      -- 0365: a transfer / settlement asked from «مقارنة الجرد»
      IF NOT (public.is_owner(auth.uid()) OR public.is_super_admin(auth.uid())) THEN
        RAISE EXCEPTION 'الموافقة على مقارنة الجرد لصاحب الشركة فقط';
      END IF;
      NEW.admin_id := coalesce(NEW.admin_id, auth.uid());
      PERFORM public._count_compare_apply(NEW.entity_id);
    ELSIF NEW.entity_type IN ('treasury_transfer', 'stock_transfer') THEN$n$);
  EXECUTE d;
END $patch$;
