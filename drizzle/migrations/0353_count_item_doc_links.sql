-- 0353 «⋮ إجراءات» on «مراجعة الفروقات» (owner «طبق» 2026-12-09): a count line with a difference is fixed by an ordinary
-- document (surplus: purchase / sale return / goods received from a branch; shortage: sale / goods sent to a branch /
-- purchase return) or left as «تسوية». A document made AFTER the count started for that product in that branch is linked to
-- the line: its effect on stock moves the line's system quantity (the count's starting snapshot), so the approval —
-- which applies counted − snapshot to the current quantity — does not count it twice.
-- Example: snapshot 5, counted 3 (−2); a sale of 2 → snapshot 3, difference 0, the approval changes nothing.

CREATE TABLE IF NOT EXISTS public.inventory_item_doc_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  session_id uuid NOT NULL REFERENCES public.inventory_sessions(id),
  item_id uuid NOT NULL REFERENCES public.inventory_session_items(id),
  kind text NOT NULL CHECK (kind IN ('sale', 'purchase', 'sale_return', 'purchase_return', 'transfer_out', 'transfer_in')),
  doc_id uuid NOT NULL,
  doc_number text,
  effect numeric NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_id, kind, doc_id)
);
ALTER TABLE public.inventory_item_doc_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS inventory_item_doc_links_read ON public.inventory_item_doc_links;
CREATE POLICY inventory_item_doc_links_read ON public.inventory_item_doc_links FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_tenant_id()));
REVOKE ALL ON public.inventory_item_doc_links FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.inventory_item_doc_links TO authenticated;

-- the documents of the line's product in the session's branch made since the count started, with their effect on stock
CREATE OR REPLACE FUNCTION public._inv_item_docs(p_item uuid)
RETURNS TABLE (kind text, doc_id uuid, doc_number text, doc_at timestamptz, effect numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH it AS (SELECT i.id, i.product_id, i.product_code, s.branch_id, s.created_at AS since
                FROM inventory_session_items i JOIN inventory_sessions s ON s.id = i.session_id WHERE i.id = p_item)
  SELECT 'sale', d.id, d.invoice_number, d.created_at, -sum(l.quantity)::numeric
    FROM it JOIN invoices d ON d.branch_id = it.branch_id AND d.created_at >= it.since AND d.status::text <> 'cancelled'
    JOIN invoice_items l ON l.invoice_id = d.id AND l.product_id = it.product_id GROUP BY d.id
  UNION ALL
  SELECT 'purchase', d.id, d.shipment_number, d.created_at, sum(l.quantity)::numeric
    FROM it JOIN shipments d ON d.branch_id = it.branch_id AND d.created_at >= it.since AND coalesce(d.status, 'active') = 'active'
    JOIN shipment_items l ON l.shipment_id = d.id AND l.product_id = it.product_id GROUP BY d.id
  UNION ALL
  SELECT 'sale_return', d.id, d.return_number, d.created_at, sum(l.quantity)::numeric
    FROM it JOIN returns d ON d.branch_id = it.branch_id AND d.created_at >= it.since AND coalesce(d.status, 'active') <> 'cancelled'
    JOIN return_items l ON l.return_id = d.id AND l.product_id = it.product_id GROUP BY d.id
  UNION ALL
  SELECT 'purchase_return', d.id, d.return_number, d.created_at, -sum(l.quantity)::numeric
    FROM it JOIN purchase_returns d ON d.branch_id = it.branch_id AND d.created_at >= it.since AND coalesce(d.status, 'active') <> 'cancelled'
    JOIN purchase_return_items l ON l.purchase_return_id = d.id AND l.product_id = it.product_id GROUP BY d.id
  UNION ALL
  SELECT 'transfer_out', coalesce(t.group_id, t.id), NULL, min(t.created_at),
         -sum(CASE WHEN t.status = 'confirmed' THEN coalesce(t.received_quantity, t.quantity) ELSE t.quantity END)::numeric
    FROM it JOIN stock_transfers t ON t.from_branch_id = it.branch_id AND t.product_id = it.product_id AND t.created_at >= it.since
     AND t.status IN ('pending', 'confirmed') GROUP BY coalesce(t.group_id, t.id)
  UNION ALL
  SELECT 'transfer_in', coalesce(t.group_id, t.id), NULL, max(t.confirmed_at), sum(coalesce(t.received_quantity, t.quantity))::numeric
    FROM it JOIN stock_transfers t ON t.to_branch_id = it.branch_id AND t.status = 'confirmed' AND t.confirmed_at >= it.since
    JOIN products sp ON sp.id = t.product_id AND sp.sku IS NOT DISTINCT FROM it.product_code
   GROUP BY coalesce(t.group_id, t.id)
$$;

-- what can still be linked to a line (not linked yet, effect ≠ 0)
CREATE OR REPLACE FUNCTION public.inventory_item_candidates(p_item uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_session uuid;
BEGIN
  SELECT session_id INTO v_session FROM inventory_session_items WHERE id = p_item;
  IF v_session IS NULL THEN RAISE EXCEPTION 'سطر الجرد غير موجود'; END IF;
  PERFORM public.inv_count_session_for(v_session, 'stock_count.update');
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', d.kind, 'doc_id', d.doc_id, 'number', d.doc_number, 'at', d.doc_at, 'effect', d.effect)
                                    ORDER BY d.doc_at DESC), '[]'::jsonb)
            FROM public._inv_item_docs(p_item) d
           WHERE d.effect <> 0 AND NOT EXISTS (SELECT 1 FROM inventory_item_doc_links l WHERE l.item_id = p_item AND l.kind = d.kind AND l.doc_id = d.doc_id));
END $$;

-- link a document to a line: the line's system quantity moves by the document's effect
CREATE OR REPLACE FUNCTION public.inventory_item_link_doc(p_item uuid, p_kind text, p_doc uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE i public.inventory_session_items%ROWTYPE; s public.inventory_sessions; d record;
BEGIN
  SELECT * INTO i FROM inventory_session_items WHERE id = p_item FOR UPDATE;
  IF i.id IS NULL THEN RAISE EXCEPTION 'سطر الجرد غير موجود'; END IF;
  s := public.inv_count_session_for(i.session_id, 'stock_count.update');
  IF s.status NOT IN ('reviewing', 'pending_approval') THEN RAISE EXCEPTION 'هذا الجرد ليس في المراجعة'; END IF;
  IF EXISTS (SELECT 1 FROM inventory_item_doc_links WHERE item_id = p_item AND kind = p_kind AND doc_id = p_doc) THEN
    RAISE EXCEPTION 'هذا المستند مربوط بالسطر من قبل';
  END IF;
  SELECT * INTO d FROM public._inv_item_docs(p_item) x WHERE x.kind = p_kind AND x.doc_id = p_doc;
  IF d.doc_id IS NULL OR d.effect = 0 THEN
    RAISE EXCEPTION 'المستند لا يحتوي هذا الصنف في هذا الفرع، أو صدر قبل بداية الجرد';
  END IF;
  INSERT INTO inventory_item_doc_links (tenant_id, session_id, item_id, kind, doc_id, doc_number, effect, created_by)
  VALUES (s.tenant_id, s.id, p_item, p_kind, p_doc, d.doc_number, d.effect, auth.uid());
  UPDATE inventory_session_items SET system_quantity = system_quantity + d.effect, updated_at = now() WHERE id = p_item;
  RETURN jsonb_build_object('effect', d.effect, 'number', d.doc_number,
    'difference', (SELECT difference FROM inventory_session_items WHERE id = p_item));
END $$;

REVOKE ALL ON FUNCTION public._inv_item_docs(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inventory_item_candidates(uuid), public.inventory_item_link_doc(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_item_candidates(uuid), public.inventory_item_link_doc(uuid, text, uuid) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('inventory_item_candidates', '0353', 'count review: documents of the line''s product since the count started, not linked yet'),
  ('inventory_item_link_doc', '0353', 'count review: link a document to a line — the line''s system quantity moves by its effect')
ON CONFLICT (function_name) DO NOTHING;
