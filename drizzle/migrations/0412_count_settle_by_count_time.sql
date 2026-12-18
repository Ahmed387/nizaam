-- 0412 «تسوية جماعية» (owner 2026-12-19: س1 = the approval itself, from «تقرير فروقات الجرد», for whoever may approve;
-- س2 = the quantity after settlement = what was counted at the time the item was counted + what moved after it;
-- س3 = closed while a confirmation or a document waits; «نفذ»).
-- Until now the approval treated every line as counted at the moment the count's system figures were taken (opening, or
-- the last «تحديث بالحالي»): a sale made after the opening but BEFORE the item was counted was counted twice (system 5,
-- one sold, the counter finds 4 → «عجز 1» and the stock went to 3). Now the documents dated between that moment and the
-- item's RECORDED count time (`inventory_session_items.counted_at`, 0411; older lines keep the old rule) are taken out of its difference: they are moves, not a variance.
-- The same documents as «تأكيد بعد الحركة» (`_count_moves_since`: sales, purchases, returns, transfers; never the ones
-- linked to the line or made by «قارن مع جرد فرع آخر»). Nothing else in the approval changes.

-- when the count's system figures were taken
CREATE OR REPLACE FUNCTION public._count_snapshot_at(p_session uuid)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(system_refreshed_at, created_at) FROM inventory_sessions WHERE id = p_session
$$;
REVOKE ALL ON FUNCTION public._count_snapshot_at(uuid) FROM PUBLIC, anon, authenticated;

-- the time an item was counted, for the settlement: the recorded one (0411); a line counted before 0411 has none and keeps
-- the old rule (counted when the system figures were taken) — its estimate (last touch of the line) can be days late
-- (a count sent back and handed in again touches every line), and a late guess would undo real purchases / sales.
CREATE OR REPLACE FUNCTION public._count_settle_counted_at(p_item uuid)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT greatest(coalesce(i.counted_at, public._count_snapshot_at(i.session_id)), public._count_snapshot_at(i.session_id))
    FROM inventory_session_items i WHERE i.id = p_item
$$;
REVOKE ALL ON FUNCTION public._count_settle_counted_at(uuid) FROM PUBLIC, anon, authenticated;

-- Σ of the moves between the system figures and the item's count (they already left / reached the shelf before it was counted)
CREATE OR REPLACE FUNCTION public._count_moves_before_count(p_item uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(sum(d.effect), 0)
    FROM inventory_session_items i
    CROSS JOIN LATERAL (SELECT public._count_snapshot_at(i.session_id) AS snap, public._count_settle_counted_at(i.id) AS cat) t
    CROSS JOIN LATERAL public._count_moves_since(i.id, t.snap) d
   WHERE i.id = p_item AND i.counted_at IS NOT NULL AND d.doc_at < t.cat
$$;
REVOKE ALL ON FUNCTION public._count_moves_before_count(uuid) FROM PUBLIC, anon, authenticated;

-- the approval: difference − moves before the count
DO $mig$
DECLARE d text;
  oldf text := $o$  FOR r IN SELECT i.*, coalesce(nullif(i.unit_cost, 0), nullif(p.avg_cost, 0), p.cost_price, 0) AS cost
             FROM inventory_session_items i JOIN products p ON p.id = i.product_id
            WHERE i.session_id = p_session_id AND i.actual_quantity IS NOT NULL AND i.actual_quantity <> i.system_quantity LOOP$o$;
  newf text := $n$  FOR r IN SELECT * FROM (
             SELECT i.*, coalesce(nullif(i.unit_cost, 0), nullif(p.avg_cost, 0), p.cost_price, 0) AS cost,
                    public._count_moves_before_count(i.id) AS pre   -- 0412
               FROM inventory_session_items i JOIN products p ON p.id = i.product_id
              WHERE i.session_id = p_session_id AND i.actual_quantity IS NOT NULL) z
            WHERE z.actual_quantity <> z.system_quantity OR z.pre <> 0 LOOP$n$;
  oldd text := $o$    v_delta := (r.actual_quantity::int - r.system_quantity::int);$o$;
  newd text := $n$    v_delta := (r.actual_quantity::int - r.system_quantity::int) - r.pre::int;   -- 0412: moves before the count are not a variance$n$;
BEGIN
  d := pg_get_functiondef('public.approve_inventory_session(uuid)'::regprocedure);
  IF position(oldf IN d) = 0 THEN RAISE EXCEPTION '0412: approve_inventory_session (loop) text not found'; END IF;
  IF position(oldd IN d) = 0 THEN RAISE EXCEPTION '0412: approve_inventory_session (delta) text not found'; END IF;
  EXECUTE replace(replace(d, oldf, newf), oldd, newd);
END $mig$;

-- «تسوية جماعية»: what the approval will do, item by item, before it runs
CREATE OR REPLACE FUNCTION public.count_settle_preview(p_session uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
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
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'product_name'), '[]'::jsonb) INTO out FROM (
    SELECT jsonb_build_object(
             'item_id', i.id, 'product_id', i.product_id, 'product_code', i.product_code, 'product_name', i.product_name, 'unit', i.unit,
             'system', i.system_quantity, 'actual', i.actual_quantity, 'counted_at', t.cat, 'recorded', i.counted_at IS NOT NULL,
             'before', coalesce(m.before, '[]'::jsonb), 'before_sum', coalesce(m.before_sum, 0),
             'after', coalesce(m.after, '[]'::jsonb), 'after_sum', coalesce(m.after_sum, 0),
             'current', coalesce(p.quantity, 0),
             'delta', greatest(coalesce(p.quantity, 0) + (i.actual_quantity - i.system_quantity - coalesce(m.before_sum, 0)), 0) - coalesce(p.quantity, 0),
             'unit_cost', coalesce(nullif(i.unit_cost, 0), nullif(p.avg_cost, 0), p.cost_price, 0),
             'now_cost', coalesce(nullif(p.avg_cost, 0), p.cost_price, 0)) AS x
      FROM inventory_session_items i
      JOIN products p ON p.id = i.product_id
      CROSS JOIN LATERAL (SELECT public._count_settle_counted_at(i.id) AS cat) t
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('kind', d.kind, 'doc_number', d.doc_number, 'doc_at', d.doc_at, 'effect', d.effect) ORDER BY d.doc_at)
                 FILTER (WHERE d.doc_at < t.cat) AS before,
               sum(d.effect) FILTER (WHERE d.doc_at < t.cat) AS before_sum,
               jsonb_agg(jsonb_build_object('kind', d.kind, 'doc_number', d.doc_number, 'doc_at', d.doc_at, 'effect', d.effect) ORDER BY d.doc_at)
                 FILTER (WHERE d.doc_at >= t.cat) AS after,
               sum(d.effect) FILTER (WHERE d.doc_at >= t.cat) AS after_sum
          FROM public._count_moves_since(i.id, v_snap) d) m ON true
     WHERE i.session_id = p_session AND i.actual_quantity IS NOT NULL
       AND (i.actual_quantity <> i.system_quantity OR m.before_sum IS NOT NULL OR m.after_sum IS NOT NULL)
  ) q;
  RETURN jsonb_build_object('status', s.status, 'snapshot_at', v_snap, 'blocked', v_block, 'items', out);
END $$;
REVOKE ALL ON FUNCTION public.count_settle_preview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_settle_preview(uuid) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('count_settle_preview', '0412', 'تسوية جماعية: ما سيحدث لكل صنف قبل الاعتماد')
ON CONFLICT (function_name) DO NOTHING;
