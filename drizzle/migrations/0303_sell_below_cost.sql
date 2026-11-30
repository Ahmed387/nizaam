-- 0303 (owner 2026-11-29): selling below the purchase price.
--  1) «البيع بأقل من سعر الشراء» = permission key sell_below_cost.create — granted by the company owner only, one employee
--     at a time (like doc_edit_*, 0257): no role / template / admin default gives it. The owner always has it.
--  2) The server refuses a sale line whose net unit price (price − line discount) is under its purchase price
--     (cost_price, else unit_cost_at_sale) for anybody without it — new sale, edited sale, approved edit.
--     Only a line whose price / quantity / discount / product changes is checked (re-costing never trips it); the «سهل»
--     import and server jobs (no signed-in user) are not checked.
--     Example: a fridge bought at 12,250 sold at 12,200 → «بيع «تلاجة» بـ 12,200 أقل من سعر الشراء (12,250) — مش مسموحلك».
--  3) The owner and the admins (not the one who did it) get a notification that opens the document, also when they were
--     offline (it waits in the bell): a sale / edited sale below the purchase price, a sale return refunded below the
--     purchase price of the invoice line, a purchase return priced below the purchase invoice's price.

-- 1) owner-granted key
DO $mig$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.perm_resolve(uuid,text,uuid)'::regprocedure);
  n := replace(d, $s$IF _key ~ '^doc_edit_[a-z]+\.update$' THEN$s$, $s$IF _key ~ '^(doc_edit_[a-z]+\.update|sell_below_cost\.create)$' THEN$s$);
  IF n = d THEN RAISE EXCEPTION '0303: perm_resolve text not found'; END IF;
  EXECUTE n;

  d := pg_get_functiondef('public.save_user_permissions(uuid,jsonb)'::regprocedure);
  n := replace(replace(d, $s$permission_key !~ '^doc_edit_'$s$, $s$permission_key !~ '^(doc_edit_|sell_below_cost\.)'$s$),
               $s$(r->>'key') !~ '^doc_edit_'$s$, $s$(r->>'key') !~ '^(doc_edit_|sell_below_cost\.)'$s$);
  IF n = d THEN RAISE EXCEPTION '0303: save_user_permissions text not found'; END IF;
  EXECUTE n;

  d := pg_get_functiondef('public.copy_user_permissions(uuid,uuid,boolean,boolean)'::regprocedure);
  n := replace(d, $s$permission_key !~ '^doc_edit_'$s$, $s$permission_key !~ '^(doc_edit_|sell_below_cost\.)'$s$);
  IF n = d THEN RAISE EXCEPTION '0303: copy_user_permissions text not found'; END IF;
  EXECUTE n;
END
$mig$;

-- the net unit price of a sale line under its purchase price? (NULL when there is nothing to compare)
CREATE OR REPLACE FUNCTION public.sale_line_below_cost(p_qty numeric, p_price numeric, p_discount numeric, p_cost numeric, p_avg numeric)
RETURNS TABLE (unit numeric, cost numeric)
LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $f$
  SELECT u, c FROM (
    SELECT (coalesce(p_qty, 0) * coalesce(p_price, 0) - coalesce(p_discount, 0)) / nullif(p_qty, 0) AS u,
           coalesce(nullif(p_cost, 0), p_avg, 0) AS c
  ) x WHERE coalesce(p_qty, 0) > 0 AND c > 0 AND u < c - 0.01;
$f$;
REVOKE ALL ON FUNCTION public.sale_line_below_cost(numeric, numeric, numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;

-- a notification for the owner and the admins (never the one who did it); one per document and day
CREATE OR REPLACE FUNCTION public._notify_below_cost(p_tenant uuid, p_title text, p_body text, p_link text, p_entity text, p_entity_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
BEGIN
  INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  SELECT DISTINCT p_tenant, ur.user_id, p_title, p_body, 'below_cost', p_link, p_entity, p_entity_id
    FROM public.user_roles ur
   WHERE ur.tenant_id = p_tenant AND ur.role IN ('owner', 'admin')
     AND ur.user_id IS DISTINCT FROM auth.uid()
     AND NOT EXISTS (SELECT 1 FROM public.notifications x
                      WHERE x.user_id = ur.user_id AND x.type = 'below_cost' AND x.related_entity_id = p_entity_id
                        AND x.created_at > now() - interval '20 hours');
END $f$;
REVOKE ALL ON FUNCTION public._notify_below_cost(uuid, text, text, text, text, uuid) FROM PUBLIC, anon, authenticated;

-- 2) + 3) sale lines
CREATE OR REPLACE FUNCTION public.guard_sell_below_cost()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE b record; v_inv record; v_who text;
BEGIN
  IF public.sahl_import_mode() OR auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.selling_price IS NOT DISTINCT FROM OLD.selling_price AND NEW.quantity IS NOT DISTINCT FROM OLD.quantity
     AND NEW.line_discount IS NOT DISTINCT FROM OLD.line_discount AND NEW.product_id IS NOT DISTINCT FROM OLD.product_id THEN
    RETURN NEW;
  END IF;
  SELECT * INTO b FROM public.sale_line_below_cost(NEW.quantity, NEW.selling_price, NEW.line_discount, NEW.cost_price, NEW.unit_cost_at_sale);
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT i.id, i.branch_id, i.invoice_number, i.tenant_id INTO v_inv FROM public.invoices i WHERE i.id = NEW.invoice_id;
  IF TG_WHEN = 'BEFORE' THEN
    IF NOT public.perm_resolve(auth.uid(), 'sell_below_cost.create', v_inv.branch_id) THEN
      RAISE EXCEPTION 'بيع «%» بـ % أقل من سعر الشراء (%) — مش مسموحلك. صلاحية «البيع بأقل من سعر الشراء» بيفتحها المالك',
        coalesce(NEW.product_name, ''), to_char(round(b.unit, 2), 'FM999,999,990.00'), to_char(round(b.cost, 2), 'FM999,999,990.00')
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  SELECT coalesce(p.name, '—') INTO v_who FROM public.profiles p WHERE p.id = auth.uid();
  PERFORM public._notify_below_cost(coalesce(v_inv.tenant_id, NEW.tenant_id),
    'بيع بأقل من سعر الشراء — فاتورة ' || coalesce(v_inv.invoice_number, '—'),
    '«' || coalesce(NEW.product_name, '') || '» اتباع بـ ' || to_char(round(b.unit, 2), 'FM999,999,990.00')
      || ' وسعر شرائه ' || to_char(round(b.cost, 2), 'FM999,999,990.00') || ' • بواسطة: ' || coalesce(v_who, '—'),
    '/branch/' || v_inv.branch_id || '/sales/' || v_inv.id, 'invoices', v_inv.id);
  RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION public.guard_sell_below_cost() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_zb_sell_below_cost ON public.invoice_items;
CREATE TRIGGER trg_zb_sell_below_cost BEFORE INSERT OR UPDATE ON public.invoice_items
  FOR EACH ROW EXECUTE FUNCTION public.guard_sell_below_cost();
DROP TRIGGER IF EXISTS trg_zb_sell_below_cost_notify ON public.invoice_items;
CREATE TRIGGER trg_zb_sell_below_cost_notify AFTER INSERT OR UPDATE ON public.invoice_items
  FOR EACH ROW EXECUTE FUNCTION public.guard_sell_below_cost();

-- 3) sale return refunded below the purchase price of the invoice line
CREATE OR REPLACE FUNCTION public.notify_sale_return_below_cost()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE r record; v_cost numeric; v_unit numeric; v_name text; v_who text;
BEGIN
  IF public.sahl_import_mode() OR auth.uid() IS NULL OR coalesce(NEW.quantity, 0) <= 0 THEN RETURN NULL; END IF;
  SELECT x.id, x.invoice_id, x.branch_id, x.return_number, x.tenant_id INTO r FROM public.returns x WHERE x.id = NEW.return_id;
  IF r.invoice_id IS NULL THEN RETURN NULL; END IF;
  SELECT sum(ii.quantity * coalesce(nullif(ii.cost_price, 0), ii.unit_cost_at_sale, 0)) / nullif(sum(ii.quantity), 0), max(ii.product_name)
    INTO v_cost, v_name
    FROM public.invoice_items ii WHERE ii.invoice_id = r.invoice_id AND ii.product_id = NEW.product_id;
  v_unit := coalesce(NEW.refund, 0) / NEW.quantity;
  IF coalesce(v_cost, 0) <= 0 OR v_unit >= v_cost - 0.01 THEN RETURN NULL; END IF;
  SELECT coalesce(p.name, '—') INTO v_who FROM public.profiles p WHERE p.id = auth.uid();
  PERFORM public._notify_below_cost(coalesce(r.tenant_id, NEW.tenant_id),
    'مرتجع بيع بأقل من سعر الشراء — ' || coalesce(r.return_number, '—'),
    '«' || coalesce(v_name, '') || '» اترد بـ ' || to_char(round(v_unit, 2), 'FM999,999,990.00')
      || ' وسعر شرائه ' || to_char(round(v_cost, 2), 'FM999,999,990.00') || ' • بواسطة: ' || coalesce(v_who, '—'),
    '/branch/' || r.branch_id || '/sale-returns/' || r.id, 'returns', r.id);
  RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION public.notify_sale_return_below_cost() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_zb_sale_return_below_cost ON public.return_items;
CREATE TRIGGER trg_zb_sale_return_below_cost AFTER INSERT ON public.return_items
  FOR EACH ROW EXECUTE FUNCTION public.notify_sale_return_below_cost();

-- 3) purchase return priced below the purchase invoice
CREATE OR REPLACE FUNCTION public.notify_purchase_return_below_cost()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE r record; v_inv numeric; v_unit numeric; v_who text;
BEGIN
  IF public.sahl_import_mode() OR auth.uid() IS NULL OR coalesce(NEW.quantity, 0) <= 0 THEN RETURN NULL; END IF;
  SELECT x.id, x.shipment_id, x.branch_id, x.return_number, x.tenant_id INTO r FROM public.purchase_returns x WHERE x.id = NEW.purchase_return_id;
  IF r.shipment_id IS NULL THEN RETURN NULL; END IF;
  SELECT sum(si.total) / nullif(sum(si.quantity), 0) INTO v_inv
    FROM public.shipment_items si WHERE si.shipment_id = r.shipment_id AND si.product_id = NEW.product_id;
  v_unit := coalesce(NEW.total, NEW.quantity * NEW.unit_cost, 0) / NEW.quantity;
  IF coalesce(v_inv, 0) <= 0 OR v_unit >= v_inv - 0.01 THEN RETURN NULL; END IF;
  SELECT coalesce(p.name, '—') INTO v_who FROM public.profiles p WHERE p.id = auth.uid();
  PERFORM public._notify_below_cost(r.tenant_id,
    'مرتجع شراء بأقل من سعر الشراء — ' || coalesce(r.return_number, '—'),
    '«' || coalesce(NEW.product_name, '') || '» اترجع بـ ' || to_char(round(v_unit, 2), 'FM999,999,990.00')
      || ' وسعره في فاتورة الشراء ' || to_char(round(v_inv, 2), 'FM999,999,990.00') || ' • بواسطة: ' || coalesce(v_who, '—'),
    '/branch/' || r.branch_id || '/purchase-returns/' || r.id, 'purchase_returns', r.id);
  RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION public.notify_purchase_return_below_cost() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_zb_purchase_return_below_cost ON public.purchase_return_items;
CREATE TRIGGER trg_zb_purchase_return_below_cost AFTER INSERT ON public.purchase_return_items
  FOR EACH ROW EXECUTE FUNCTION public.notify_purchase_return_below_cost();
