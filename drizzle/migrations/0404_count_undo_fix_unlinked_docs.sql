-- 0404 (owner «نفذ» + «طبّق» 2026-12-17, spec specs/stocktake-review-spec.md, phase 1)
-- 1) «تراجع» عن «نقل بين الأصناف» refused when the item that RECEIVED the pieces was already negative before the move
--    (TNQ-20261216201342: 498 was −1 → 0, undo asked for 1 piece of 0; TNQ-20261216200918: 391 −1 → 1, undo asked for 2 of 1)
--    although nothing moved after it. Now the undo is allowed when it only takes the item back to what it was before the move
--    (its balance before the move is the system_quantity of its line in the move's adjustment), never lower; the negative-stock
--    guard is opened for that one step (app.count_reopen, as «تعديل الجرد» does).
-- 2) «مستندات بعد بداية الجرد مش مربوطة»: a document (sale, purchase, returns, branch transfers) made after the count started,
--    on an item whose difference it would close, and neither linked to the line («اربطه بالجرد» — the existing 0353 link) nor
--    marked «حركة عادية» (a real sale / purchase after the count). If such a document was the FIX of the difference and stays
--    unlinked, the approval applies the difference a second time. «إرسال للاعتماد» and the approval refuse while any is left.
--    Transfers made by «قارن مع جرد فرع آخر» already moved the count lines, so they are never listed.

-- 1) undo -------------------------------------------------------------------------------------------------------------
DO $mig$
DECLARE d text;
  old1 text := $o$DECLARE v_uid uuid := auth.uid(); m record; v_s record; v_adj uuid; v_num text; v_eid uuid; v_cur integer;$o$;
  new1 text := $n$DECLARE v_uid uuid := auth.uid(); m record; v_s record; v_adj uuid; v_num text; v_eid uuid; v_cur integer; v_before numeric;$n$;
  old2 text := $o$  IF v_cur < m.qty THEN
    RAISE EXCEPTION 'رصيد «%» الآن % فقط — بيع أو تحرك منه بعد النقل، فلا يمكن التراجع', m.to_name, v_cur;
  END IF;$o$;
  new2 text := $n$  -- 0404: back to what the item had before the move (it may have been negative), never lower
  SELECT sai.system_quantity INTO v_before FROM stock_adjustment_items sai
   WHERE sai.adjustment_id = m.adjustment_id AND sai.product_id = m.to_product LIMIT 1;
  IF v_cur - m.qty < least(0, coalesce(v_before, 0)) THEN
    RAISE EXCEPTION 'رصيد «%» الآن % فقط (كان % قبل النقل) — بيع أو تحرك منه بعد النقل، فلا يمكن التراجع', m.to_name, v_cur, coalesce(v_before, 0)::int;
  END IF;
  IF v_cur - m.qty < 0 THEN PERFORM set_config('app.count_reopen', '1', true); END IF;$n$;
  old3 text := $o$  PERFORM set_config('app.stocktake_apply', 'off', true);
  v_eid := public._count_item_move_entry(m.tenant_id, m.branch_id, m.out_value - m.in_value,$o$;
  new3 text := $n$  PERFORM set_config('app.stocktake_apply', 'off', true);
  PERFORM set_config('app.count_reopen', '', true);
  v_eid := public._count_item_move_entry(m.tenant_id, m.branch_id, m.out_value - m.in_value,$n$;
BEGIN
  d := pg_get_functiondef('public.count_item_move_undo(uuid,text)'::regprocedure);
  IF position(old1 IN d) = 0 OR position(old2 IN d) = 0 OR position(old3 IN d) = 0 THEN RAISE EXCEPTION '0404: count_item_move_undo text not found'; END IF;
  EXECUTE replace(replace(replace(d, old1, new1), old2, new2), old3, new3);
END $mig$;

-- 2) documents after the count start ----------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.inventory_item_doc_normals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  session_id uuid NOT NULL REFERENCES public.inventory_sessions(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.inventory_session_items(id) ON DELETE CASCADE,
  kind text NOT NULL,
  doc_id uuid NOT NULL,
  doc_number text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_id, kind, doc_id)
);
ALTER TABLE public.inventory_item_doc_normals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS iidn_read ON public.inventory_item_doc_normals;
CREATE POLICY iidn_read ON public.inventory_item_doc_normals FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_tenant_id()));
DROP POLICY IF EXISTS super_support_gate ON public.inventory_item_doc_normals;
CREATE POLICY super_support_gate ON public.inventory_item_doc_normals AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.super_reads_tenant(tenant_id)));
REVOKE ALL ON public.inventory_item_doc_normals FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.inventory_item_doc_normals TO authenticated;

-- the open questions of a count: one row per (line, document)
CREATE OR REPLACE FUNCTION public._count_unlinked_docs(p_session uuid)
RETURNS TABLE (item_id uuid, product_code text, product_name text, difference numeric, kind text, doc_id uuid, doc_number text,
               doc_at timestamptz, effect numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT i.id, i.product_code, i.product_name, i.difference, d.kind, d.doc_id, d.doc_number, d.doc_at, d.effect
    FROM inventory_session_items i
    CROSS JOIN LATERAL public._inv_item_docs(i.id) d
   WHERE i.session_id = p_session AND coalesce(i.difference, 0) <> 0 AND d.effect <> 0
     AND sign(d.effect) = sign(i.difference)                      -- it would close the difference
     AND NOT EXISTS (SELECT 1 FROM inventory_item_doc_links l WHERE l.item_id = i.id AND l.kind = d.kind AND l.doc_id = d.doc_id)
     AND NOT EXISTS (SELECT 1 FROM inventory_item_doc_normals n WHERE n.item_id = i.id AND n.kind = d.kind AND n.doc_id = d.doc_id)
     AND NOT (d.kind IN ('transfer_out', 'transfer_in') AND EXISTS (
           SELECT 1 FROM count_compare_actions a JOIN stock_transfers t ON t.id = a.transfer_id
            WHERE coalesce(t.group_id, t.id) = d.doc_id))
$$;
REVOKE ALL ON FUNCTION public._count_unlinked_docs(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.count_unlinked_docs(p_session uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE s public.inventory_sessions;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'لازم تسجّل دخول'; END IF;
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session;
  IF s.id IS NULL OR s.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN RAISE EXCEPTION 'الجرد مش موجود'; END IF;
  IF NOT (public.is_owner(auth.uid()) OR public.is_super_admin(auth.uid())) THEN PERFORM public.assert_access(s.branch_id, 'stock_count.update'); END IF;
  IF s.status NOT IN ('counting', 'reviewing', 'pending_approval') THEN RETURN '[]'::jsonb; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', u.item_id, 'code', u.product_code, 'name', u.product_name,
            'difference', u.difference, 'kind', u.kind, 'doc_id', u.doc_id, 'number', u.doc_number, 'at', u.doc_at, 'effect', u.effect)
            ORDER BY u.product_name, u.doc_at), '[]'::jsonb)
            FROM public._count_unlinked_docs(p_session) u);
END $$;

-- «حركة عادية»: the document is a real sale / purchase after the count, not the fix of its difference (p_undo → back to the list)
CREATE OR REPLACE FUNCTION public.count_mark_doc_normal(p_item uuid, p_kind text, p_doc uuid, p_undo boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE i public.inventory_session_items%ROWTYPE; s public.inventory_sessions; d record;
BEGIN
  SELECT * INTO i FROM inventory_session_items WHERE id = p_item;
  IF i.id IS NULL THEN RAISE EXCEPTION 'سطر الجرد غير موجود'; END IF;
  SELECT * INTO s FROM inventory_sessions WHERE id = i.session_id;
  IF s.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN RAISE EXCEPTION 'الجرد مش موجود'; END IF;
  IF NOT (public.is_owner(auth.uid()) OR public.is_super_admin(auth.uid())) THEN PERFORM public.assert_access(s.branch_id, 'stock_count.update'); END IF;
  IF s.status NOT IN ('counting', 'reviewing', 'pending_approval') THEN RAISE EXCEPTION 'الجرد اعتُمد أو أُلغي'; END IF;
  IF p_undo THEN
    DELETE FROM inventory_item_doc_normals WHERE item_id = p_item AND kind = p_kind AND doc_id = p_doc;
    RETURN;
  END IF;
  SELECT * INTO d FROM public._inv_item_docs(p_item) x WHERE x.kind = p_kind AND x.doc_id = p_doc;
  IF d.doc_id IS NULL THEN RAISE EXCEPTION 'المستند لا يحتوي هذا الصنف في هذا الفرع، أو صدر قبل بداية الجرد'; END IF;
  INSERT INTO inventory_item_doc_normals (tenant_id, session_id, item_id, kind, doc_id, doc_number, created_by)
  VALUES (s.tenant_id, s.id, p_item, p_kind, p_doc, d.doc_number, auth.uid())
  ON CONFLICT (item_id, kind, doc_id) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public._count_assert_docs_resolved(p_session uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n integer; ex text;
BEGIN
  SELECT count(*), string_agg(coalesce(u.doc_number, u.kind) || ' (' || coalesce(u.product_code, '') || ')', '، ')
    INTO n, ex FROM (SELECT * FROM public._count_unlinked_docs(p_session) LIMIT 5) u;
  IF n > 0 THEN
    SELECT count(*) INTO n FROM public._count_unlinked_docs(p_session);
    RAISE EXCEPTION 'يوجد % مستند صدر بعد بداية الجرد على أصناف فيها فرق ولم يُحدَّد هل هو تصحيح للجرد أم حركة عادية (منها: %) — حدّدها أولًا من «مراجعة الفروقات»', n, ex;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public._count_assert_docs_resolved(uuid) FROM PUBLIC, anon, authenticated;

-- «إرسال للاعتماد» and the approval refuse while a document is open
DO $mig$
DECLARE d text;
  oldr text := $o$  IF s.status <> 'reviewing' THEN RAISE EXCEPTION 'الجرد ده مش مستني مراجعة'; END IF;$o$;
  olda text := $o$  IF v_sess.status NOT IN ('pending_approval', 'reviewing') THEN RAISE EXCEPTION 'الجرد ده مش جاهز للاعتماد'; END IF;$o$;
BEGIN
  d := pg_get_functiondef('public.review_inventory_session(uuid,jsonb,text)'::regprocedure);
  IF position(oldr IN d) = 0 THEN RAISE EXCEPTION '0404: review_inventory_session text not found'; END IF;
  EXECUTE replace(d, oldr, oldr || E'\n  PERFORM public._count_assert_docs_resolved(p_session);   -- 0404');
  d := pg_get_functiondef('public.approve_inventory_session(uuid)'::regprocedure);
  IF position(olda IN d) = 0 THEN RAISE EXCEPTION '0404: approve_inventory_session text not found'; END IF;
  EXECUTE replace(d, olda, olda || E'\n  PERFORM public._count_assert_docs_resolved(p_session_id);   -- 0404');
END $mig$;

REVOKE ALL ON FUNCTION public.count_unlinked_docs(uuid), public.count_mark_doc_normal(uuid, text, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_unlinked_docs(uuid), public.count_mark_doc_normal(uuid, text, uuid, boolean) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('count_unlinked_docs', '0404', 'مراجعة الفروقات: مستندات بعد بداية الجرد مش مربوطة'),
  ('count_mark_doc_normal', '0404', 'مراجعة الفروقات: المستند حركة عادية مش تصليح للجرد')
ON CONFLICT (function_name) DO NOTHING;
