-- 0315 — «البيع بأقل من سعر الشراء» has two ways (owner 2026-12-03 «نفذ»):
--   (أ) `sell_below_cost.create` — he sells at once and the owner / admins get a notification (0303, unchanged);
--   (ب) `sell_below_cost.request` — he asks first: the sale is not saved, the owner gets «موافق / رفض», and once
--       approved the same sale goes through (the owner is still told when it is saved).
-- Both keys are opened by the company owner only, one employee at a time (like `.create`).
-- How (ب) works:
--   * `request_below_cost_sale(branch, items, note)` — the employee with `.request` (and sales.create there): the server
--     works out each line's purchase price itself (never the browser's), keeps only the lines under it, cancels his
--     older pending request in that branch, writes `below_cost_requests` (BC#####) and tells the owner(s).
--   * `decide_below_cost_request(id, approve, note)` — the company owner only: approved / rejected, the employee is told.
--   * `guard_sell_below_cost` lets a line through when the seller has an APPROVED request of that branch, not yet used
--     by another invoice, with the same product, a unit price not lower than the approved one and a quantity not above
--     it; the request is then marked used by that invoice (status 'used').
-- Rows are written only by these functions (no client write); read by the employee himself and the owner / admins.

-- 1) `.request` is an owner-only key like `.create`
DO $mig$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.perm_resolve(uuid,text,uuid)'::regprocedure);
  IF position('sell_below_cost\.(create|request)' IN d) = 0 THEN
    n := replace(d, $s$sell_below_cost\.create|$s$, $s$sell_below_cost\.(create|request)|$s$);
    IF n = d THEN RAISE EXCEPTION '0315: perm_resolve text not found'; END IF;
    EXECUTE n;
  END IF;
END $mig$;

CREATE SEQUENCE IF NOT EXISTS public.below_cost_request_seq;
CREATE TABLE IF NOT EXISTS public.below_cost_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  request_number text NOT NULL,                 -- BC00001
  cashier_id uuid NOT NULL,
  items jsonb NOT NULL,                         -- [{product_id, product_name, quantity, unit, cost}] — lines under the purchase price
  total_loss numeric NOT NULL,                  -- Σ (cost − unit) × quantity
  note text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'used', 'cancelled')),
  decided_by uuid, decided_at timestamptz, decision_note text,
  invoice_id uuid REFERENCES public.invoices(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS below_cost_requests_cashier_idx ON public.below_cost_requests (cashier_id, branch_id, status);
CREATE INDEX IF NOT EXISTS below_cost_requests_tenant_idx ON public.below_cost_requests (tenant_id, status, created_at DESC);

ALTER TABLE public.below_cost_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS own_or_owner_read ON public.below_cost_requests;
CREATE POLICY own_or_owner_read ON public.below_cost_requests FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_tenant_id())
         AND (cashier_id = (SELECT auth.uid()) OR (SELECT public.is_owner((SELECT auth.uid()))) OR (SELECT public.is_admin((SELECT auth.uid())))));
DROP POLICY IF EXISTS suspended_block_write ON public.below_cost_requests;
CREATE POLICY suspended_block_write ON public.below_cost_requests AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.is_super_admin((SELECT auth.uid()))) OR NOT (SELECT public.current_tenant_is_suspended()));
DROP POLICY IF EXISTS branch_paused_read ON public.below_cost_requests;
CREATE POLICY branch_paused_read ON public.below_cost_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (branch_id = ANY ((SELECT public.paused_branch_ids())::uuid[]))
         OR (SELECT public.is_super_admin((SELECT auth.uid()))) OR (SELECT public.is_owner((SELECT auth.uid())))
         OR (SELECT public.is_admin((SELECT auth.uid()))));
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.below_cost_requests FROM authenticated, anon;
GRANT SELECT ON public.below_cost_requests TO authenticated;
DROP TRIGGER IF EXISTS zz_block_hard_delete ON public.below_cost_requests;
CREATE TRIGGER zz_block_hard_delete BEFORE DELETE ON public.below_cost_requests FOR EACH ROW EXECUTE FUNCTION public.block_hard_delete();

-- 2) the employee asks
CREATE OR REPLACE FUNCTION public.request_below_cost_sale(p_branch uuid, p_items jsonb, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_uid uuid := auth.uid(); v_t uuid; e jsonb; p record; b record; v_items jsonb := '[]'::jsonb; v_loss numeric := 0;
  v_id uuid; v_num text; v_who text; v_q numeric; v_price numeric; v_disc numeric;
BEGIN
  PERFORM public.assert_access(p_branch, 'sales.create');
  SELECT tenant_id INTO v_t FROM public.branches WHERE id = p_branch;
  IF v_t IS NULL OR v_t <> public.current_tenant_id() THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  IF NOT public.perm_resolve(v_uid, 'sell_below_cost.request', p_branch) THEN
    RAISE EXCEPTION 'طلب موافقة البيع بأقل من سعر الشراء غير متاح لك — يمنحه صاحب الشركة' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'لا توجد أصناف في الطلب'; END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_q := coalesce((e->>'quantity')::numeric, 0); v_price := coalesce((e->>'selling_price')::numeric, 0); v_disc := coalesce((e->>'line_discount')::numeric, 0);
    IF v_q <= 0 THEN CONTINUE; END IF;
    SELECT id, name, cost_price, avg_cost INTO p FROM public.products WHERE id = (e->>'product_id')::uuid AND branch_id = p_branch;
    IF NOT FOUND THEN CONTINUE; END IF;
    -- the same purchase price the line check reads (cost_price, else the average)
    SELECT * INTO b FROM public.sale_line_below_cost(v_q, v_price, v_disc, p.cost_price, p.avg_cost);
    IF NOT FOUND THEN CONTINUE; END IF;
    v_items := v_items || jsonb_build_array(jsonb_build_object('product_id', p.id, 'product_name', p.name, 'quantity', v_q,
                 'unit', round(b.unit, 2), 'cost', round(b.cost, 2)));
    v_loss := v_loss + (b.cost - b.unit) * v_q;
  END LOOP;
  IF jsonb_array_length(v_items) = 0 THEN RAISE EXCEPTION 'لا يوجد صنف بأقل من سعر الشراء — احفظ الفاتورة بشكل عادي'; END IF;
  -- one waiting request per employee and branch: an older pending one is replaced
  UPDATE public.below_cost_requests SET status = 'cancelled', decision_note = 'أُرسل طلب أحدث'
   WHERE cashier_id = v_uid AND branch_id = p_branch AND status = 'pending';
  v_num := 'BC' || lpad(nextval('public.below_cost_request_seq')::text, 5, '0');
  INSERT INTO public.below_cost_requests (tenant_id, branch_id, request_number, cashier_id, items, total_loss, note)
  VALUES (v_t, p_branch, v_num, v_uid, v_items, round(v_loss, 2), nullif(btrim(coalesce(p_note, '')), ''))
  RETURNING id INTO v_id;
  SELECT coalesce(name, '—') INTO v_who FROM public.profiles WHERE id = v_uid;
  INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  SELECT DISTINCT v_t, ur.user_id, 'طلب موافقة: بيع بأقل من سعر الشراء — ' || v_num,
         v_who || ' يطلب بيع ' || (SELECT string_agg('«' || (x->>'product_name') || '» بـ ' || to_char((x->>'unit')::numeric, 'FM999,999,990.00')
                                                   || ' (سعر الشراء ' || to_char((x->>'cost')::numeric, 'FM999,999,990.00') || ')', '، ')
                                       FROM jsonb_array_elements(v_items) x)
           || ' — خسارة ' || to_char(round(v_loss, 2), 'FM999,999,990.00'),
         'below_cost_request', '/admin/approvals-hub?tab=below_cost', 'below_cost_requests', v_id
    FROM public.user_roles ur WHERE ur.tenant_id = v_t AND ur.role = 'owner' AND ur.user_id IS DISTINCT FROM v_uid;
  RETURN jsonb_build_object('id', v_id, 'number', v_num, 'items', v_items, 'total_loss', round(v_loss, 2));
END $f$;

-- 3) the owner decides
CREATE OR REPLACE FUNCTION public.decide_below_cost_request(p_id uuid, p_approve boolean, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE r public.below_cost_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.below_cost_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.tenant_id <> public.current_tenant_id() THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'الموافقة على البيع بأقل من سعر الشراء لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'تم البت في هذا الطلب من قبل (%)', r.status; END IF;
  UPDATE public.below_cost_requests SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), '')
   WHERE id = p_id;
  INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  VALUES (r.tenant_id, r.cashier_id,
          CASE WHEN p_approve THEN 'وافق المالك — أكمل الفاتورة (' || r.request_number || ')' ELSE 'رفض المالك البيع بأقل من سعر الشراء (' || r.request_number || ')' END,
          coalesce(nullif(btrim(coalesce(p_note, '')), ''), CASE WHEN p_approve THEN 'احفظ الفاتورة بنفس الأصناف والأسعار' ELSE 'عدّل السعر' END),
          'below_cost_decision', '/branch/' || r.branch_id || '/sales/new', 'below_cost_requests', r.id);
  RETURN jsonb_build_object('id', r.id, 'number', r.request_number, 'status', CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END);
END $f$;

-- 4) the line check: an approved request lets the sale through (and is used by it)
DO $g$
DECLARE d text := pg_get_functiondef('public.guard_sell_below_cost()'::regprocedure);
  a text := '    IF NOT public.perm_resolve(auth.uid(), ''sell_below_cost.create'', v_inv.branch_id) THEN
      RAISE EXCEPTION';
  b text := '    -- 0315: an approved request of this seller and branch (not used by another invoice) covers the line
    SELECT r.id INTO v_req FROM public.below_cost_requests r, jsonb_array_elements(r.items) x
     WHERE r.cashier_id = auth.uid() AND r.branch_id = v_inv.branch_id
       AND (r.status = ''approved'' OR (r.status = ''used'' AND r.invoice_id = NEW.invoice_id))
       AND (x->>''product_id'')::uuid = NEW.product_id AND b.unit >= (x->>''unit'')::numeric - 0.01
       AND NEW.quantity <= (x->>''quantity'')::numeric
     ORDER BY r.created_at DESC LIMIT 1;
    IF v_req IS NOT NULL THEN
      UPDATE public.below_cost_requests SET status = ''used'', invoice_id = NEW.invoice_id WHERE id = v_req;
      RETURN NEW;
    END IF;
    IF NOT public.perm_resolve(auth.uid(), ''sell_below_cost.create'', v_inv.branch_id) THEN
      RAISE EXCEPTION';
BEGIN
  IF position('0315' IN d) > 0 THEN RETURN; END IF;
  IF position(a IN d) = 0 THEN RAISE EXCEPTION '0315: guard_sell_below_cost is not the expected version'; END IF;
  d := replace(d, 'DECLARE b record; v_inv record; v_who text;', 'DECLARE b record; v_inv record; v_who text; v_req uuid;');
  EXECUTE replace(d, a, b);
END $g$;

REVOKE ALL ON FUNCTION public.request_below_cost_sale(uuid, jsonb, text), public.decide_below_cost_request(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_below_cost_sale(uuid, jsonb, text), public.decide_below_cost_request(uuid, boolean, text) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('request_below_cost_sale', '0315', 'employee with sell_below_cost.request asks the owner (lines priced on the server)'),
  ('decide_below_cost_request', '0315', 'company owner approves / rejects a below-purchase-price sale')
ON CONFLICT DO NOTHING;
-- the employee's sale screen and the owner's approvals tab update live
DO $rt$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime' AND NOT puballtables)
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'below_cost_requests') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.below_cost_requests;
  END IF;
END $rt$;
DO $chk$
BEGIN
  IF EXISTS (SELECT 1 FROM public.security_exposed_definer_functions()) THEN RAISE EXCEPTION '0315: exposed'; END IF;
END $chk$;
