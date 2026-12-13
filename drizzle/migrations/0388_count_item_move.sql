-- 0388 «نقل بين الأصناف» inside a count (owner 2026-12-13 «نفذ»).
-- The counter counted the right goods under the WRONG item: 15 «غسالة فريش الشبح 10Kg هاف» are in the store, the system
-- has them as «غسالة فريش 8 ك الشبح اليجانت». Owner's answers:
--   1 (ب) the STOCK itself moves from one item to the other (the system was wrong, not the counter);
--     the cost of what moves is the user's choice each time:
--       'own'    «تبقى زي ما هي» (screen: «بتكلفة الصنف الصحيح») — the item that receives keeps ITS OWN cost; the difference is a count loss / gain,
--       'carry'  «تنقل تكلفتها» (screen: «بتكلفة الصنف الخارج») — the received pieces carry the cost of the pieces that left; no profit, no loss,
--       'custom' «هو يحددها» (screen: «تكلفة أحددها») — the user writes the unit cost; the difference is a count loss / gain;
--   2 (ب) anyone with the count-review permission (stock_count.update) does it directly, in their own name;
--   3 suggestions: similar names (the page does that) + the user can pick any two items himself.
-- How it is recorded (so every report sees it without a special case):
--   * one stock adjustment «نقل بين الأصناف» with two lines: the item that gives −qty (at its count cost), the item that
--     receives +qty (at the chosen cost) → stock balance at a date, the item's cost ledger and its history all read it;
--   * FIFO batches: the giving item's oldest batches are consumed, the receiving item gets one batch at the chosen cost;
--   * the count lines: «النظام» of the giving item −qty, of the receiving item +qty → both differences shrink by qty;
--   * one journal entry only when the two values differ: loss → 5600 / 1300, gain → 1300 / 4300 (count differences);
--   * the average cost of the receiving item follows the moved cost («move_in» in product_cost_ledger: a weighted
--     purchase-like entry, not the «count_in» rule that keeps the old average).
-- Only while the count is open (counting / reviewing / pending_approval), the receiving item counted and over, the giving one
-- short or «لم يُعد» (its whole system quantity can move — the counter put its pieces under the other item), and
-- qty ≤ both and ≤ what the giving item has NOW, never below zero even where negative stock is allowed (pieces sold after
-- the count started cannot move: شلبى 1613 lacks 15 but has 5 → 5). Dry-run 2026-12-13: 5 «carry» → 1613 qty 0, 183 qty 5
-- avg 6,349, no entry; 5 «own» → 5600 / 1300 3,745; undo → 1300 back to the same; سكة fans 3 «carry»; a manager of سكة refused on شلبى.
-- «تراجع» (count_item_move_undo) while the count is still open: a reverse adjustment + a reverse entry (never 'reversed');
-- an undone move and its undo leave product_cost_ledger (183's average back to 5,600 after move + undo). APPLIED 2026-12-13.

CREATE TABLE IF NOT EXISTS public.count_item_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  session_id uuid NOT NULL REFERENCES public.inventory_sessions(id),
  from_product uuid NOT NULL REFERENCES public.products(id),
  to_product uuid NOT NULL REFERENCES public.products(id),
  from_code text NOT NULL, to_code text NOT NULL,
  from_name text, to_name text,
  qty integer NOT NULL CHECK (qty > 0),
  cost_mode text NOT NULL CHECK (cost_mode IN ('own', 'carry', 'custom')),
  out_unit_cost numeric NOT NULL DEFAULT 0, in_unit_cost numeric NOT NULL DEFAULT 0,
  out_value numeric NOT NULL DEFAULT 0, in_value numeric NOT NULL DEFAULT 0,
  reason text NOT NULL,
  adjustment_id uuid REFERENCES public.stock_adjustments(id),
  entry_id uuid REFERENCES public.journal_entries(id),
  status text NOT NULL DEFAULT 'done' CHECK (status IN ('done', 'undone')),
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  undone_by uuid, undone_at timestamptz, undo_reason text,
  undo_adjustment_id uuid REFERENCES public.stock_adjustments(id),
  undo_entry_id uuid REFERENCES public.journal_entries(id)
);
CREATE INDEX IF NOT EXISTS count_item_moves_session_idx ON public.count_item_moves (session_id);
CREATE INDEX IF NOT EXISTS count_item_moves_adj_idx ON public.count_item_moves (adjustment_id);
ALTER TABLE public.count_item_moves ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cim_read ON public.count_item_moves;
CREATE POLICY cim_read ON public.count_item_moves FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_tenant_id()));
REVOKE INSERT, UPDATE, DELETE ON public.count_item_moves FROM anon, authenticated;
GRANT SELECT ON public.count_item_moves TO authenticated;

-- the item's cost ledger: a move's «in» line is weighted into the average like a purchase (its cost was chosen on purpose);
-- a move that was undone leaves the ledger altogether (its adjustment and the undo's adjustment net to zero pieces)
DO $mig$
DECLARE d text;
  old1 text := $o$SELECT sa.created_at, 1, 'count_in', sa.id,$o$;
  new1 text := $n$SELECT sa.created_at, 1, CASE WHEN EXISTS (SELECT 1 FROM count_item_moves m WHERE m.adjustment_id = sa.id) THEN 'move_in' ELSE 'count_in' END, sa.id,$n$;
  old2 text := $o$WHERE sai.product_id = p_product AND sai.difference > 0$o$;
  old3 text := $o$WHERE sai.product_id = p_product AND sai.difference < 0$o$;
  skip text := $n$ AND NOT EXISTS (SELECT 1 FROM count_item_moves m WHERE m.status = 'undone' AND sa.id IN (m.adjustment_id, m.undo_adjustment_id))$n$;
BEGIN
  d := pg_get_functiondef('public.product_cost_ledger(uuid,timestamp with time zone,uuid)'::regprocedure);
  IF position(old1 IN d) = 0 OR position(old2 IN d) = 0 OR position(old3 IN d) = 0 THEN RAISE EXCEPTION '0388: product_cost_ledger text not found'; END IF;
  EXECUTE replace(replace(replace(d, old1, new1), old2, old2 || skip), old3, old3 || skip);
END $mig$;

-- one stock line of a move: −qty (FIFO batches) or +qty (one batch at p_unit); context for stock_movements
CREATE OR REPLACE FUNCTION public._count_item_move_line(p_adj uuid, p_tenant uuid, p_branch uuid, p_product uuid, p_name text,
  p_delta integer, p_unit numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_cur integer; b record; v_left numeric; v_take numeric;
BEGIN
  SELECT coalesce(quantity, 0) INTO v_cur FROM products WHERE id = p_product FOR UPDATE;
  INSERT INTO stock_adjustment_items (adjustment_id, product_id, product_name, system_quantity, actual_quantity, difference, unit_cost)
  VALUES (p_adj, p_product, p_name, v_cur, v_cur + p_delta, p_delta, round(p_unit, 4));
  PERFORM public.stock_mv_ctx('adjustment', 'stock_adjustment', p_adj, p_product, now());
  UPDATE products SET quantity = v_cur + p_delta WHERE id = p_product;
  IF p_delta > 0 THEN
    INSERT INTO product_batches (tenant_id, branch_id, product_id, quantity_purchased, quantity_remaining,
                                 cost_price, base_purchase_price, true_unit_cost, batch_type)
    VALUES (p_tenant, p_branch, p_product, p_delta, p_delta, round(p_unit, 4), round(p_unit, 4), round(p_unit, 4), 'adjustment');
  ELSE
    v_left := -p_delta;
    FOR b IN SELECT id, quantity_remaining FROM product_batches
              WHERE product_id = p_product AND branch_id = p_branch AND quantity_remaining > 0
              ORDER BY effective_at ASC, created_at ASC, id ASC FOR UPDATE LOOP
      EXIT WHEN v_left <= 0;
      v_take := least(b.quantity_remaining, v_left);
      UPDATE product_batches SET quantity_remaining = quantity_remaining - v_take WHERE id = b.id;
      v_left := v_left - v_take;
    END LOOP;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public._count_item_move_line(uuid, uuid, uuid, uuid, text, integer, numeric) FROM PUBLIC, anon, authenticated;

-- the journal of a move's value difference: p_diff = in_value − out_value (<0 loss, >0 gain); p_undo swaps the sides
CREATE OR REPLACE FUNCTION public._count_item_move_entry(p_tenant uuid, p_branch uuid, p_diff numeric, p_text text, p_source text, p_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_eid uuid; v_d numeric := round(abs(p_diff), 2);
BEGIN
  IF v_d = 0 THEN RETURN NULL; END IF;
  PERFORM public.ensure_count_variance_accounts(p_tenant);
  v_eid := public.post_journal(p_tenant, public.ledger_effective_date(p_tenant, (now() AT TIME ZONE 'Africa/Cairo')::date), p_text, p_source, p_id,
    CASE WHEN p_diff < 0 THEN jsonb_build_array(
           jsonb_build_object('account_code', '5600', 'debit', v_d, 'credit', 0, 'description', 'فرق تكلفة نقل بين الأصناف (عجز جرد)'),
           jsonb_build_object('account_code', '1300', 'debit', 0, 'credit', v_d, 'description', 'تخفيض المخزون — نقل بين الأصناف'))
         ELSE jsonb_build_array(
           jsonb_build_object('account_code', '1300', 'debit', v_d, 'credit', 0, 'description', 'زيادة المخزون — نقل بين الأصناف'),
           jsonb_build_object('account_code', '4300', 'debit', 0, 'credit', v_d, 'description', 'فرق تكلفة نقل بين الأصناف (فروقات جرد)')) END);
  IF v_eid IS NOT NULL THEN UPDATE journal_entries SET branch_id = p_branch WHERE id = v_eid; END IF;
  RETURN v_eid;
END $function$;
REVOKE ALL ON FUNCTION public._count_item_move_entry(uuid, uuid, numeric, text, text, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.count_item_move(p_session uuid, p_from_code text, p_to_code text, p_qty integer,
  p_cost_mode text, p_unit_cost numeric, p_reason text, p_preview boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_s record; i1 record; i2 record; p1 record; p2 record;
  v_short numeric; v_over numeric; v_max integer; v_q integer;
  v_out_unit numeric; v_own numeric; v_in_unit numeric; v_out numeric; v_in numeric;
  v_id uuid := gen_random_uuid(); v_adj uuid; v_num text; v_eid uuid; v_note text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  SELECT * INTO v_s FROM inventory_sessions WHERE id = p_session;
  IF v_s IS NULL THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  IF NOT (public.is_owner(v_uid) OR public.is_super_admin(v_uid)) THEN PERFORM public.assert_access(v_s.branch_id, 'stock_count.update'); END IF;
  IF v_s.status NOT IN ('counting', 'reviewing', 'pending_approval') THEN RAISE EXCEPTION 'الجرد معتمد أو ملغى — النقل بين الأصناف أثناء الجرد فقط'; END IF;
  IF coalesce(p_from_code, '') = '' OR coalesce(p_to_code, '') = '' OR p_from_code = p_to_code THEN RAISE EXCEPTION 'اختر صنفين مختلفين'; END IF;
  IF p_cost_mode NOT IN ('own', 'carry', 'custom') THEN RAISE EXCEPTION 'اختر طريقة التكلفة'; END IF;
  -- the giving item may be «لم يُعد»: the counter wrote its pieces under the other item and skipped it (شلبى 1613)
  SELECT * INTO i1 FROM inventory_session_items WHERE session_id = p_session AND coalesce(nullif(product_code, ''), product_id::text) = p_from_code LIMIT 1;
  SELECT * INTO i2 FROM inventory_session_items WHERE session_id = p_session AND coalesce(nullif(product_code, ''), product_id::text) = p_to_code
     AND NOT coalesce(not_counted, false) LIMIT 1;
  IF i1 IS NULL THEN RAISE EXCEPTION 'الصنف الناقص غير موجود في هذا الجرد'; END IF;
  IF i2 IS NULL THEN RAISE EXCEPTION 'الصنف الزائد يجب أن يكون معدودًا في هذا الجرد'; END IF;
  IF i1.product_id = i2.product_id THEN RAISE EXCEPTION 'اختر صنفين مختلفين'; END IF;
  SELECT * INTO p1 FROM products WHERE id = i1.product_id;
  SELECT * INTO p2 FROM products WHERE id = i2.product_id;
  v_short := i1.system_quantity - CASE WHEN coalesce(i1.not_counted, false) THEN 0 ELSE coalesce(i1.actual_quantity, 0) END;
  v_over := coalesce(i2.actual_quantity, 0) - i2.system_quantity;
  IF v_short <= 0 THEN RAISE EXCEPTION 'الصنف «%» ليس فيه عجز — النقل يكون من الصنف الناقص', i1.product_name; END IF;
  IF v_over <= 0 THEN RAISE EXCEPTION 'الصنف «%» ليس فيه زيادة — النقل يكون إلى الصنف الزائد', i2.product_name; END IF;
  -- never below zero, even in a branch that allows negative stock: pieces sold after the count started do not move
  v_max := floor(least(v_short, v_over, greatest(coalesce(p1.quantity, 0), 0)))::int;
  v_out_unit := round(coalesce(nullif(i1.unit_cost, 0), nullif(p1.avg_cost, 0), p1.cost_price, 0), 4);
  v_own := round(coalesce(nullif(i2.unit_cost, 0), nullif(p2.avg_cost, 0), p2.cost_price, 0), 4);
  v_in_unit := CASE p_cost_mode WHEN 'own' THEN v_own WHEN 'carry' THEN v_out_unit ELSE round(coalesce(p_unit_cost, 0), 4) END;
  v_q := CASE WHEN p_preview THEN least(greatest(coalesce(p_qty, v_max), 0), v_max) ELSE coalesce(p_qty, 0) END;
  v_out := round(v_q * v_out_unit, 2); v_in := round(v_q * v_in_unit, 2);
  IF p_preview THEN
    RETURN jsonb_build_object('qty', v_q, 'max_qty', v_max, 'short', v_short, 'over', v_over,
      'from_now', coalesce(p1.quantity, 0), 'sold_since', greatest(least(v_short, v_over) - greatest(coalesce(p1.quantity, 0), 0), 0),
      'out_unit', v_out_unit, 'own_unit', v_own, 'in_unit', v_in_unit, 'out_value', v_out, 'in_value', v_in, 'diff', v_in - v_out,
      'from_not_counted', coalesce(i1.not_counted, false), 'from_name', i1.product_name, 'to_name', i2.product_name, 'from_system', i1.system_quantity, 'from_actual', coalesce(i1.actual_quantity, 0),
      'to_system', i2.system_quantity, 'to_actual', coalesce(i2.actual_quantity, 0));
  END IF;
  IF nullif(btrim(coalesce(p_reason, '')), '') IS NULL THEN RAISE EXCEPTION 'اكتب السبب'; END IF;
  IF v_q <= 0 THEN RAISE EXCEPTION 'كمية غير صحيحة'; END IF;
  IF v_q > least(v_short, v_over) THEN RAISE EXCEPTION 'الكمية أكبر من العجز / الزيادة (الحد % )', floor(least(v_short, v_over))::int; END IF;
  IF v_q > v_max THEN
    RAISE EXCEPTION 'رصيد «%» الآن % فقط — بيع أو تحرك منه بعد بداية الجرد، فلا يُنقل أكثر من %', i1.product_name, coalesce(p1.quantity, 0), v_max;
  END IF;
  IF p_cost_mode = 'own' AND v_own <= 0 THEN RAISE EXCEPTION 'الصنف «%» ليس له تكلفة — اختر «بتكلفة الصنف الخارج» أو اكتب التكلفة', i2.product_name; END IF;
  IF p_cost_mode = 'custom' AND coalesce(p_unit_cost, 0) <= 0 THEN RAISE EXCEPTION 'اكتب تكلفة القطعة'; END IF;
  -- a second click / two users at once: re-read the lines under lock
  PERFORM 1 FROM inventory_session_items WHERE id IN (i1.id, i2.id) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM products WHERE id IN (i1.product_id, i2.product_id) ORDER BY id FOR UPDATE;
  IF (SELECT system_quantity - CASE WHEN coalesce(not_counted, false) THEN 0 ELSE coalesce(actual_quantity, 0) END FROM inventory_session_items WHERE id = i1.id) < v_q
     OR (SELECT coalesce(actual_quantity, 0) - system_quantity FROM inventory_session_items WHERE id = i2.id) < v_q THEN
    RAISE EXCEPTION 'تغيّرت أرقام الجرد — حدّث الصفحة وحاول مرة أخرى';
  END IF;

  v_num := public._count_free_number('TNQ-' || to_char(now() AT TIME ZONE 'Africa/Cairo', 'YYYYMMDDHH24MISS'), v_s.tenant_id);
  INSERT INTO stock_adjustments (branch_id, adjustment_number, reason, notes, created_by, tenant_id)
  VALUES (v_s.branch_id, v_num, 'نقل بين الأصناف (جرد)',
          v_q || ' من «' || i1.product_name || '» إلى «' || i2.product_name || '» — ' || btrim(p_reason), v_uid, v_s.tenant_id)
  RETURNING id INTO v_adj;
  INSERT INTO count_item_moves (id, tenant_id, branch_id, session_id, from_product, to_product, from_code, to_code, from_name, to_name,
    qty, cost_mode, out_unit_cost, in_unit_cost, out_value, in_value, reason, adjustment_id, created_by)
  VALUES (v_id, v_s.tenant_id, v_s.branch_id, p_session, i1.product_id, i2.product_id, p_from_code, p_to_code, i1.product_name, i2.product_name,
    v_q, p_cost_mode, v_out_unit, v_in_unit, v_out, v_in, btrim(p_reason), v_adj, v_uid);
  PERFORM set_config('app.stocktake_apply', 'on', true);   -- the adjustment trigger must not post / move again
  PERFORM public._count_item_move_line(v_adj, v_s.tenant_id, v_s.branch_id, i1.product_id, i1.product_name, -v_q, v_out_unit);
  PERFORM public._count_item_move_line(v_adj, v_s.tenant_id, v_s.branch_id, i2.product_id, i2.product_name, v_q, v_in_unit);
  PERFORM set_config('app.stocktake_apply', 'off', true);
  v_eid := public._count_item_move_entry(v_s.tenant_id, v_s.branch_id, v_in - v_out,
    'نقل بين الأصناف ' || v_num || ': ' || v_q || ' من «' || i1.product_name || '» إلى «' || i2.product_name || '»', 'count_item_move', v_id);
  UPDATE count_item_moves SET entry_id = v_eid WHERE id = v_id;
  v_note := ' [نقل ' || v_q || ' بين الأصناف: ';
  UPDATE inventory_session_items SET system_quantity = system_quantity - v_q,
         reason = btrim(coalesce(reason, '') || v_note || 'إلى ' || p_to_code || ' — ' || btrim(p_reason) || ']') WHERE id = i1.id;
  UPDATE inventory_session_items SET system_quantity = system_quantity + v_q,
         reason = btrim(coalesce(reason, '') || v_note || 'من ' || p_from_code || ' — ' || btrim(p_reason) || ']') WHERE id = i2.id;
  PERFORM public.refresh_product_avg_cost(i1.product_id);
  PERFORM public.refresh_product_avg_cost(i2.product_id);
  RETURN jsonb_build_object('id', v_id, 'number', v_num, 'qty', v_q, 'out_value', v_out, 'in_value', v_in, 'diff', v_in - v_out, 'entry_id', v_eid);
END $function$;

CREATE OR REPLACE FUNCTION public.count_item_move_undo(p_move uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); m record; v_s record; v_adj uuid; v_num text; v_eid uuid; v_cur integer;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  SELECT * INTO m FROM count_item_moves WHERE id = p_move FOR UPDATE;
  IF m IS NULL THEN RAISE EXCEPTION 'النقل غير موجود'; END IF;
  IF NOT (public.is_owner(v_uid) OR public.is_super_admin(v_uid)) THEN PERFORM public.assert_access(m.branch_id, 'stock_count.update'); END IF;
  IF m.status <> 'done' THEN RAISE EXCEPTION 'تم التراجع عن هذا النقل من قبل'; END IF;
  IF nullif(btrim(coalesce(p_reason, '')), '') IS NULL THEN RAISE EXCEPTION 'اكتب السبب'; END IF;
  SELECT * INTO v_s FROM inventory_sessions WHERE id = m.session_id;
  IF v_s.status NOT IN ('counting', 'reviewing', 'pending_approval') THEN RAISE EXCEPTION 'الجرد اعتُمد أو أُلغي — لا يمكن التراجع عن النقل الآن'; END IF;
  PERFORM 1 FROM products WHERE id IN (m.from_product, m.to_product) ORDER BY id FOR UPDATE;
  SELECT coalesce(quantity, 0) INTO v_cur FROM products WHERE id = m.to_product;
  IF v_cur < m.qty THEN
    RAISE EXCEPTION 'رصيد «%» الآن % فقط — بيع أو تحرك منه بعد النقل، فلا يمكن التراجع', m.to_name, v_cur;
  END IF;
  v_num := public._count_free_number('TNQ-R-' || to_char(now() AT TIME ZONE 'Africa/Cairo', 'YYYYMMDDHH24MISS'), m.tenant_id);
  INSERT INTO stock_adjustments (branch_id, adjustment_number, reason, notes, created_by, tenant_id)
  VALUES (m.branch_id, v_num, 'تراجع عن نقل بين الأصناف (جرد)',
          'تراجع: ' || m.qty || ' من «' || m.to_name || '» إلى «' || m.from_name || '» — ' || btrim(p_reason), v_uid, m.tenant_id)
  RETURNING id INTO v_adj;
  -- the move leaves the cost ledger before the lines are written, so the averages are refreshed without it
  UPDATE count_item_moves SET status = 'undone', undone_by = v_uid, undone_at = now(), undo_reason = btrim(p_reason),
         undo_adjustment_id = v_adj WHERE id = m.id;
  PERFORM set_config('app.stocktake_apply', 'on', true);
  PERFORM public._count_item_move_line(v_adj, m.tenant_id, m.branch_id, m.to_product, m.to_name, -m.qty, m.in_unit_cost);
  PERFORM public._count_item_move_line(v_adj, m.tenant_id, m.branch_id, m.from_product, m.from_name, m.qty, m.out_unit_cost);
  PERFORM set_config('app.stocktake_apply', 'off', true);
  v_eid := public._count_item_move_entry(m.tenant_id, m.branch_id, m.out_value - m.in_value,
    'تراجع عن نقل بين الأصناف ' || v_num || ': ' || m.qty || ' من «' || m.to_name || '» إلى «' || m.from_name || '»', 'count_item_move_undo', m.id);
  UPDATE count_item_moves SET undo_entry_id = v_eid WHERE id = m.id;
  UPDATE inventory_session_items SET system_quantity = system_quantity + m.qty,
         reason = btrim(coalesce(reason, '') || ' [تراجع عن نقل ' || m.qty || ' بين الأصناف: ' || btrim(p_reason) || ']')
   WHERE session_id = m.session_id AND product_id = m.from_product;
  UPDATE inventory_session_items SET system_quantity = system_quantity - m.qty,
         reason = btrim(coalesce(reason, '') || ' [تراجع عن نقل ' || m.qty || ' بين الأصناف: ' || btrim(p_reason) || ']')
   WHERE session_id = m.session_id AND product_id = m.to_product;
  PERFORM public.refresh_product_avg_cost(m.from_product);
  PERFORM public.refresh_product_avg_cost(m.to_product);
  RETURN jsonb_build_object('id', m.id, 'number', v_num, 'entry_id', v_eid);
END $function$;

-- the moves of the counts on the page (any status), newest first
CREATE OR REPLACE FUNCTION public.count_item_moves_of(p_sessions uuid[])
RETURNS TABLE(id uuid, session_id uuid, branch_id uuid, from_code text, to_code text, from_name text, to_name text, qty integer,
  cost_mode text, out_unit_cost numeric, in_unit_cost numeric, out_value numeric, in_value numeric, reason text, status text,
  created_at timestamptz, created_by_name text, undone_at timestamptz, undone_by_name text, undo_reason text, number text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  RETURN QUERY
  SELECT m.id, m.session_id, m.branch_id, m.from_code, m.to_code, m.from_name, m.to_name, m.qty, m.cost_mode, m.out_unit_cost, m.in_unit_cost,
         m.out_value, m.in_value, m.reason, m.status, m.created_at, public.tr_person(m.created_by), m.undone_at,
         CASE WHEN m.undone_by IS NOT NULL THEN public.tr_person(m.undone_by) END, m.undo_reason,
         (SELECT a.adjustment_number FROM stock_adjustments a WHERE a.id = m.adjustment_id)
    FROM count_item_moves m
   WHERE m.session_id = ANY (coalesce(p_sessions, '{}'::uuid[]))
     AND m.tenant_id = public.current_tenant_id() AND public.user_reads_branch(v_uid, m.branch_id)
   ORDER BY m.created_at DESC;
END $function$;

REVOKE ALL ON FUNCTION public.count_item_move(uuid, text, text, integer, text, numeric, text, boolean),
  public.count_item_move_undo(uuid, text), public.count_item_moves_of(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_item_move(uuid, text, text, integer, text, numeric, text, boolean),
  public.count_item_move_undo(uuid, text), public.count_item_moves_of(uuid[]) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('count_item_move', '0388', 'نقل بين الأصناف أثناء الجرد — مراجع الجرد'),
  ('count_item_move_undo', '0388', 'تراجع عن نقل بين الأصناف أثناء الجرد'),
  ('count_item_moves_of', '0388', 'قائمة النقل بين الأصناف لجرد مفتوح')
ON CONFLICT DO NOTHING;
