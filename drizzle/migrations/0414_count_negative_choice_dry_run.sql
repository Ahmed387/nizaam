-- 0414: «تسوية جماعية» — items below zero at the opening + «راجع قبل التنفيذ» with everything (owner 2026-12-19 س1 «انا احدد» + س2 «تمام ونفذ»)
--
-- 1) An item sold before its purchase was recorded is below zero. The count used to write it as 0 at the opening
--    (create_inventory_session floors), so the settlement lost the gap: 1239 was −11, counted 2, bought 3 after → the rule
--    «what was counted + what moved after» says 5, the settlement gave 0. Now each line keeps the hidden part
--    (`open_negative` ≤ 0) and the owner decides per item (`negative_mode`):
--      real = from its real opening figure (1239 → 5) · keep = stays below zero waiting for its purchases (1239 → −6)
--      zero = brought to 0 (the old result).
--    A counted line below zero at the opening must have a choice before the approval; a «لم يُعدّ» line may have one.
--    «تحديث بالحالي» writes the real figure into system_quantity, so it clears open_negative.
-- 2) ONE formula for the preview and the approval (`_count_line_new_qty`): the preview showed 142 as 0 (+1) while the
--    approval left it at −1.
-- 3) `count_settle_dry_run(session)`: the approval itself, run and rolled back, returning exactly what it would write —
--    the stock document lines, every journal entry with its accounts, and the advances / penalties / partner rows of
--    «من يتحمل الفرق». The bearer document number is not taken from its sequence during the dry run.

ALTER TABLE public.inventory_session_items
  ADD COLUMN IF NOT EXISTS open_negative integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS negative_mode text;
DO $c$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_session_items_open_negative_check') THEN
    ALTER TABLE public.inventory_session_items ADD CONSTRAINT inventory_session_items_open_negative_check CHECK (open_negative <= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_session_items_negative_mode_check') THEN
    ALTER TABLE public.inventory_session_items ADD CONSTRAINT inventory_session_items_negative_mode_check
      CHECK (negative_mode IS NULL OR negative_mode IN ('real', 'keep', 'zero'));
  END IF;
END $c$;

-- the open counts that were never refreshed: the hidden part = the stock now − the movements since the opening, below 0
UPDATE public.inventory_session_items i SET open_negative = z.q
  FROM (SELECT i2.id,
               least(coalesce(p.quantity, 0) - coalesce((SELECT sum(m.quantity) FROM public.stock_movements m
                                                          WHERE m.product_id = i2.product_id AND m.created_at > s.created_at), 0), 0)::int AS q
          FROM public.inventory_session_items i2
          JOIN public.inventory_sessions s ON s.id = i2.session_id
          JOIN public.products p ON p.id = i2.product_id
         WHERE s.status IN ('counting', 'reviewing', 'pending_approval') AND s.system_refreshed_at IS NULL
           AND i2.system_quantity = 0) z
 WHERE i.id = z.id AND z.q < 0;

-- new counts keep the hidden part; «تحديث بالحالي» clears it
DO $mig$
DECLARE d text; n text; f text;
  o1 text := 'INSERT INTO inventory_session_items (session_id, product_id, product_name, product_code, unit, system_quantity, unit_cost)';
  n1 text := 'INSERT INTO inventory_session_items (session_id, product_id, product_name, product_code, unit, system_quantity, unit_cost, open_negative)';
  o2 text := E'coalesce(nullif(p.avg_cost, 0), p.cost_price, 0)\n    FROM products p';
  n2 text := E'coalesce(nullif(p.avg_cost, 0), p.cost_price, 0), least(coalesce(p.quantity, 0), 0)\n    FROM products p';
  o3 text := E'  GET DIAGNOSTICS n = ROW_COUNT;\n  UPDATE public.inventory_sessions SET system_refreshed_at';
  n3 text := E'  GET DIAGNOSTICS n = ROW_COUNT;\n  UPDATE public.inventory_session_items SET open_negative = 0 WHERE session_id = s.id AND open_negative <> 0;   -- 0414\n  UPDATE public.inventory_sessions SET system_refreshed_at';
BEGIN
  FOREACH f IN ARRAY ARRAY['public.create_inventory_session', 'public.create_partial_inventory_session'] LOOP
    d := pg_get_functiondef(f::regproc);
    IF position(o1 in d) = 0 OR position(o2 in d) = 0 THEN RAISE EXCEPTION '0414: % is not the expected text', f; END IF;
    EXECUTE replace(replace(d, o1, n1), o2, n2);
  END LOOP;
  d := pg_get_functiondef('public.count_refresh_system'::regproc);
  IF position(o3 in d) = 0 THEN RAISE EXCEPTION '0414: count_refresh_system is not the expected text'; END IF;
  EXECUTE replace(d, o3, n3);
END $mig$;

-- the quantity after the settlement of one line, with the owner's choice for an item below zero at the opening
CREATE OR REPLACE FUNCTION public._count_line_new_qty(p_item uuid, p_cur integer, p_pre numeric, p_mode text DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE i public.inventory_session_items; v_base integer; v_mode text;
BEGIN
  SELECT * INTO i FROM inventory_session_items WHERE id = p_item;
  IF i.id IS NULL OR i.actual_quantity IS NULL THEN RETURN p_cur; END IF;
  v_base := (i.actual_quantity::int - i.system_quantity::int) - coalesce(p_pre, 0)::int;
  v_mode := CASE WHEN i.open_negative < 0 THEN coalesce(p_mode, i.negative_mode) END;
  IF v_mode = 'real' THEN RETURN greatest(p_cur + v_base - i.open_negative, 0); END IF;
  IF v_mode = 'keep' THEN RETURN p_cur + v_base; END IF;
  RETURN greatest(p_cur + v_base, 0);
END $fn$;

-- does the approval touch this line?
CREATE OR REPLACE FUNCTION public._count_line_in_play(p_item uuid, p_pre numeric)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
  SELECT i.actual_quantity IS NOT NULL
         AND (i.actual_quantity <> i.system_quantity OR coalesce(p_pre, 0) <> 0
              OR (i.open_negative < 0 AND i.negative_mode IN ('real', 'zero')))
    FROM inventory_session_items i WHERE i.id = p_item
$fn$;

CREATE OR REPLACE FUNCTION public._count_assert_negatives_chosen(p_session uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE n int; ex text;
BEGIN
  SELECT count(*), string_agg(c, '، ') INTO n, ex FROM (
    SELECT coalesce(nullif(product_code, ''), product_name) AS c FROM inventory_session_items
     WHERE session_id = p_session AND open_negative < 0 AND NOT coalesce(not_counted, false)
       AND actual_quantity IS NOT NULL AND negative_mode IS NULL
     ORDER BY product_code) z;
  IF n > 0 THEN
    RAISE EXCEPTION 'حدد ما يحدث لـ% صنف كان رصيده بالسالب وقت فتح الجرد (%)', n, left(ex, 120);
  END IF;
END $fn$;

-- the owner's choice, one or many lines at once
CREATE OR REPLACE FUNCTION public.count_set_negative_mode(p_session uuid, p_items uuid[], p_mode text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE s public.inventory_sessions; v_user uuid := auth.uid(); n int;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session;
  IF NOT FOUND OR s.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  IF NOT (public.is_super_admin(v_user)
          OR EXISTS (SELECT 1 FROM tenants t WHERE t.id = s.tenant_id AND t.owner_user_id = v_user)
          OR EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = v_user AND ur.role = 'owner' AND ur.tenant_id = s.tenant_id)
          OR public.perm_resolve(v_user, 'stock_count_approve.update', s.branch_id)) THEN
    RAISE EXCEPTION 'الاختيار لمالك الشركة أو لمن معه صلاحية «جرد المخزن ← يعتمد الجرد» في هذا الفرع' USING ERRCODE = '42501';
  END IF;
  IF s.status NOT IN ('pending_approval', 'reviewing') THEN RAISE EXCEPTION 'الجرد ليس في المراجعة'; END IF;
  IF p_mode IS NOT NULL AND p_mode NOT IN ('real', 'keep', 'zero') THEN RAISE EXCEPTION 'اختيار غير معروف'; END IF;
  UPDATE inventory_session_items SET negative_mode = p_mode
   WHERE session_id = p_session AND id = ANY (p_items) AND open_negative < 0;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $fn$;

-- the approval: the choice must be made, and the one formula decides the new quantity
DO $mig$
DECLARE d text;
  o1 text := E'  PERFORM public._count_assert_confirms_closed(p_session_id);   -- 0411\n';
  n1 text := E'  PERFORM public._count_assert_confirms_closed(p_session_id);   -- 0411\n  PERFORM public._count_assert_negatives_chosen(p_session_id);   -- 0414\n';
  o2 text := 'WHERE z.actual_quantity <> z.system_quantity OR z.pre <> 0 LOOP';
  n2 text := 'WHERE public._count_line_in_play(z.id, z.pre) LOOP   -- 0414';
  o3 text := E'    v_delta := (r.actual_quantity::int - r.system_quantity::int) - r.pre::int;   -- 0412: moves before the count are not a variance\n    v_new_qty := greatest(v_cur + v_delta, 0);';
  n3 text := E'    v_new_qty := public._count_line_new_qty(r.id, v_cur, r.pre);   -- 0412 moves before the count + 0414 the owner''s choice below zero';
BEGIN
  d := pg_get_functiondef('public.approve_inventory_session(uuid)'::regprocedure);
  IF position(o1 in d) = 0 OR position(o2 in d) = 0 OR position(o3 in d) = 0 THEN
    RAISE EXCEPTION '0414: approve_inventory_session is not the expected text';
  END IF;
  EXECUTE replace(replace(replace(d, o1, n1), o2, n2), o3, n3);
END $mig$;

-- the bearer document number is not taken during a dry run
DO $mig$
DECLARE d text;
  o1 text := E'v_doc := ''SJ-'' || lpad(nextval(''public.count_bearer_doc_seq'')::text, 4, ''0'');';
  n1 text := E'v_doc := CASE WHEN current_setting(''app.count_dry_run'', true) = ''1'' THEN ''SJ-(يُرقَّم عند التنفيذ)'' ELSE ''SJ-'' || lpad(nextval(''public.count_bearer_doc_seq'')::text, 4, ''0'') END;';
BEGIN
  d := pg_get_functiondef('public._count_apply_bearers'::regproc);
  IF position(o1 in d) = 0 THEN RAISE EXCEPTION '0414: _count_apply_bearers is not the expected text'; END IF;
  EXECUTE replace(d, o1, n1);
END $mig$;

-- the preview: same formula, the items below zero at the opening with the three results, and the new block
CREATE OR REPLACE FUNCTION public.count_settle_preview(p_session uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE s public.inventory_sessions; v_user uuid := auth.uid(); v_snap timestamptz; v_block jsonb := '[]'::jsonb; out jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session;
  IF NOT FOUND OR s.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  IF NOT (public.is_super_admin(v_user)
          OR EXISTS (SELECT 1 FROM tenants t WHERE t.id = s.tenant_id AND t.owner_user_id = v_user)
          OR EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = v_user AND ur.role = 'owner' AND ur.tenant_id = s.tenant_id)
          OR public.perm_resolve(v_user, 'stock_count_approve.update', s.branch_id)) THEN
    RAISE EXCEPTION 'التسوية لمالك الشركة أو لمن معه صلاحية «جرد المخزن ← يعتمد الجرد» في هذا الفرع' USING ERRCODE = '42501';
  END IF;
  v_snap := public._count_snapshot_at(p_session);
  IF s.status NOT IN ('pending_approval', 'reviewing') THEN
    v_block := v_block || to_jsonb('الجرد ليس في المراجعة'::text);
  END IF;
  BEGIN PERFORM public._count_assert_docs_resolved(p_session); EXCEPTION WHEN others THEN v_block := v_block || to_jsonb(SQLERRM); END;
  BEGIN PERFORM public._count_assert_confirms_closed(p_session); EXCEPTION WHEN others THEN v_block := v_block || to_jsonb(SQLERRM); END;
  BEGIN PERFORM public._count_assert_negatives_chosen(p_session); EXCEPTION WHEN others THEN v_block := v_block || to_jsonb(SQLERRM); END;
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'product_name'), '[]'::jsonb) INTO out FROM (
    SELECT jsonb_build_object(
             'item_id', i.id, 'product_id', i.product_id, 'product_code', i.product_code, 'product_name', i.product_name, 'unit', i.unit,
             'system', i.system_quantity, 'actual', i.actual_quantity, 'counted_at', t.cat, 'recorded', i.counted_at IS NOT NULL,
             'not_counted', coalesce(i.not_counted, false),
             'open_negative', i.open_negative, 'negative_mode', i.negative_mode,
             'outcomes', CASE WHEN i.open_negative < 0 THEN jsonb_build_object(
                           'real', public._count_line_new_qty(i.id, coalesce(p.quantity, 0), t.pre, 'real'),
                           'keep', public._count_line_new_qty(i.id, coalesce(p.quantity, 0), t.pre, 'keep'),
                           'zero', public._count_line_new_qty(i.id, coalesce(p.quantity, 0), t.pre, 'zero')) END,
             'before', coalesce(m.before, '[]'::jsonb), 'before_sum', coalesce(m.before_sum, 0),
             'after', coalesce(m.after, '[]'::jsonb), 'after_sum', coalesce(m.after_sum, 0),
             'current', coalesce(p.quantity, 0),
             'delta', CASE WHEN public._count_line_in_play(i.id, t.pre)
                           THEN public._count_line_new_qty(i.id, coalesce(p.quantity, 0), t.pre) - coalesce(p.quantity, 0) ELSE 0 END,
             'unit_cost', coalesce(nullif(i.unit_cost, 0), nullif(p.avg_cost, 0), p.cost_price, 0),
             'now_cost', coalesce(nullif(p.avg_cost, 0), p.cost_price, 0)) AS x
      FROM inventory_session_items i
      JOIN products p ON p.id = i.product_id
      CROSS JOIN LATERAL (SELECT public._count_settle_counted_at(i.id) AS cat, public._count_moves_before_count(i.id) AS pre) t
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('kind', d.kind, 'doc_number', d.doc_number, 'doc_at', d.doc_at, 'effect', d.effect) ORDER BY d.doc_at)
                 FILTER (WHERE d.doc_at < t.cat) AS before,
               sum(d.effect) FILTER (WHERE d.doc_at < t.cat) AS before_sum,
               jsonb_agg(jsonb_build_object('kind', d.kind, 'doc_number', d.doc_number, 'doc_at', d.doc_at, 'effect', d.effect) ORDER BY d.doc_at)
                 FILTER (WHERE d.doc_at >= t.cat) AS after,
               sum(d.effect) FILTER (WHERE d.doc_at >= t.cat) AS after_sum
          FROM public._count_moves_since(i.id, v_snap) d) m ON true
     WHERE i.session_id = p_session AND i.actual_quantity IS NOT NULL
       AND (i.actual_quantity <> i.system_quantity OR m.before_sum IS NOT NULL OR m.after_sum IS NOT NULL OR i.open_negative < 0)
  ) q;
  RETURN jsonb_build_object('status', s.status, 'snapshot_at', v_snap, 'blocked', v_block, 'items', out);
END $fn$;

-- «راجع قبل التنفيذ»: the approval run and rolled back — exactly what it would write
CREATE OR REPLACE FUNCTION public.count_settle_dry_run(p_session uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE s public.inventory_sessions; out jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session;
  IF NOT FOUND OR s.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  PERFORM set_config('app.count_dry_run', '1', true);
  BEGIN
    PERFORM public.approve_inventory_session(p_session);   -- checks the rights and every block itself
    SELECT jsonb_build_object(
      'number', sa.adjustment_number,
      'items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                   'code', coalesce(nullif(si.product_code, ''), it.product_id::text), 'name', it.product_name,
                   'before', it.system_quantity, 'after', it.actual_quantity, 'diff', it.difference,
                   'unit_cost', it.unit_cost, 'value', round(it.difference * it.unit_cost, 2)) ORDER BY it.product_name), '[]'::jsonb)
                  FROM stock_adjustment_items it
                  LEFT JOIN LATERAL (SELECT i.product_code FROM inventory_session_items i
                                      WHERE i.session_id = p_session AND i.product_id = it.product_id LIMIT 1) si ON true
                 WHERE it.adjustment_id = sa.id),
      'entries', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                     'number', je.entry_number, 'date', je.entry_date, 'description', je.description,
                     'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', a.code, 'account', coalesce(nullif(a.name_ar, ''), a.name),
                                        'debit', l.debit, 'credit', l.credit, 'description', l.description)
                                      ORDER BY l.line_order NULLS LAST, l.debit DESC), '[]'::jsonb)
                                 FROM journal_entry_lines l JOIN chart_of_accounts a ON a.id = l.account_id WHERE l.entry_id = je.id))
                   ORDER BY je.created_at, je.entry_number), '[]'::jsonb)
                    FROM journal_entries je
                   WHERE je.tenant_id = s.tenant_id AND je.source_type = 'inventory_session' AND je.source_id = p_session
                     AND je.reversed_by IS NULL AND je.created_at >= now()),
      'bearers', (SELECT coalesce(jsonb_agg(jsonb_build_object('bearer', b.bearer, 'code', b.code, 'mode', b.mode,
                     'employee', e.name, 'partner', q.name, 'applied', b.applied)), '[]'::jsonb)
                    FROM count_bearers b LEFT JOIN employees e ON e.id = b.employee_id LEFT JOIN equity_partners q ON q.id = b.partner_id
                   WHERE b.session_id = p_session AND b.applied IS NOT NULL)) INTO out
      FROM stock_adjustments sa
     WHERE sa.branch_id = s.branch_id AND sa.created_at >= now() AND sa.reason = 'جرد مخزن'
     ORDER BY sa.created_at DESC LIMIT 1;
    RAISE EXCEPTION USING ERRCODE = 'P0D01', MESSAGE = 'count dry run';
  EXCEPTION WHEN SQLSTATE 'P0D01' THEN NULL;
  END;
  PERFORM set_config('app.count_dry_run', '', true);
  RETURN coalesce(out, jsonb_build_object('number', NULL, 'items', '[]'::jsonb, 'entries', '[]'::jsonb, 'bearers', '[]'::jsonb));
END $fn$;

REVOKE ALL ON FUNCTION public._count_line_new_qty(uuid, integer, numeric, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._count_line_in_play(uuid, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._count_assert_negatives_chosen(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.count_set_negative_mode(uuid, uuid[], text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.count_settle_dry_run(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_set_negative_mode(uuid, uuid[], text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.count_settle_dry_run(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.count_settle_preview(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.count_settle_preview(uuid) FROM PUBLIC, anon;

INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('count_set_negative_mode', '0414', 'تسوية جماعية: اختيار المالك لصنف كان بالسالب وقت فتح الجرد'),
  ('count_settle_dry_run', '0414', 'راجع قبل التنفيذ: الاعتماد يُجرَّب ويُرجَع')
ON CONFLICT (function_name) DO NOTHING;
