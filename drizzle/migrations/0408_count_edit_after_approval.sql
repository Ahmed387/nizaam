-- 0408 — stocktake review phase 5 (spec specs/stocktake-phase5-spec.md, approved by the owner 2026-12-17 with answers):
--  The owner edits an APPROVED count from «تقرير فروقات الجرد», without reopening it. Each edit asks «له تأثير على الأرقام؟»:
--   * no  («للعلم بس») → one row in the owner's log (count_edits.impact = false), read by the owner only; nothing else moves.
--   * yes → the numbers move on the EFFECT DATE the owner picks (from the count's day to today, never in a closed period),
--           tied to a COUNT DATE (one of the branch's approved counts, this one by default). The log row is read by anyone
--           who can read the count (س4 أ).
--  Edits that move numbers:
--   * qty   — the counted quantity of an item: its line changes IN PLACE; the stock difference goes in a stock document
--             numbered like the approval + «/1», «/2»… on the effect date (س1 أ), with its own entry (5600 / 4300 ↔ 1300).
--             A back-dated edit recosts the later sales of that item (س3).
--   * link  — a document marked «حركة عادية» was in fact the fix of the difference: it is linked to the line (its system
--             quantity moves, as 0353 does before approval) and the stock difference goes the same way as «qty».
--   * bearer / value — who bears the item's difference / its approved value: the advances, penalties and partner records the
--             count made are changed IN PLACE (same SJ number) or cancelled / created; the «من يتحملها» accounts move by ONE
--             entry holding only the difference, on the effect date. No reversal rows (owner 2026-12-17: «مش حركة عكسية»).
--   * note  — always «للعلم بس».
--   * move / transfer (س2 أ, «بس مش حركة عكسية»): the phase 2 tools as a NEW operation on the effect date, tied to the count:
--       move     — «نقل بين الأصناف»: the short item's line and the over item's line change in place (each its «/n» document,
--                  like «qty»), then one move document «TNQ-…» (0388's numbering) takes the pieces from one item to the other at the chosen cost
--                  (own / carry / custom, as 0388) with the value difference entry on the effect date;
--       transfer — «تحويل من / لفرع»: this line changes in place («/n»), the other branch's APPROVED count line too when the
--                  owner picks it («/n» of THAT count, its bearers follow), or its OPEN count line like 0405; then one
--                  ordinary stock transfer dated the effect date, received at once.
--     Both are real movements after the approval: «إلغاء الجرد» refuses them like any later movement.
--  «إلغاء الجرد» still undoes everything (its loop reverses every entry of the count, the edits' entries included); its check
--  «حركة بعد الاعتماد» no longer counts the edits' own stock documents.

-- 1) the log --------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.count_edits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.inventory_sessions(id) ON DELETE CASCADE,
  code text NOT NULL,
  product_name text,
  kind text NOT NULL CHECK (kind IN ('qty', 'link', 'bearer', 'value', 'note', 'move', 'transfer')),
  impact boolean NOT NULL,
  before jsonb NOT NULL DEFAULT '{}'::jsonb,
  after jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  effect_date date,
  count_session_id uuid REFERENCES public.inventory_sessions(id),
  doc_number text,
  adjustment_id uuid REFERENCES public.stock_adjustments(id),
  result jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT impact OR (effect_date IS NOT NULL AND count_session_id IS NOT NULL)),
  CHECK (kind <> 'note' OR NOT impact)
);
CREATE INDEX IF NOT EXISTS count_edits_session_idx ON public.count_edits (session_id, created_at);
ALTER TABLE public.count_edits ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS count_edits_read ON public.count_edits;
CREATE POLICY count_edits_read ON public.count_edits FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_tenant_id()) AND (impact OR public._count_is_owner(tenant_id)));
DROP POLICY IF EXISTS super_support_gate ON public.count_edits;
CREATE POLICY super_support_gate ON public.count_edits AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.super_reads_tenant(tenant_id)));
DROP POLICY IF EXISTS suspended_block_write ON public.count_edits;
CREATE POLICY suspended_block_write ON public.count_edits AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.is_super_admin((SELECT auth.uid()))) OR NOT (SELECT public.current_tenant_is_suspended()))
  WITH CHECK ((SELECT public.is_super_admin((SELECT auth.uid()))) OR NOT (SELECT public.current_tenant_is_suspended()));
REVOKE ALL ON public.count_edits FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.count_edits TO authenticated;

-- 2) the approval's stock document number (the base of «/1», «/2»…) -------------------------------------------------------
CREATE OR REPLACE FUNCTION public._count_base_number(p_session uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT coalesce(
    (SELECT sa.adjustment_number FROM stock_adjustments sa JOIN inventory_sessions s ON s.id = p_session
      WHERE sa.branch_id = s.branch_id AND sa.created_at = s.approved_at AND sa.adjustment_number LIKE 'JRD-%'
        AND position('/' IN sa.adjustment_number) = 0 ORDER BY sa.adjustment_number LIMIT 1),
    (SELECT 'JRD-' || to_char(s.approved_at AT TIME ZONE 'Africa/Cairo', 'YYYYMMDDHH24MISS') FROM inventory_sessions s WHERE s.id = p_session));
$function$;
REVOKE ALL ON FUNCTION public._count_base_number(uuid) FROM PUBLIC, anon, authenticated;

-- the next free «/n» number of a count's approval document
CREATE OR REPLACE FUNCTION public._count_next_doc(p_session uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s record; v_base text := public._count_base_number(p_session); v_n int; v_doc text;
BEGIN
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session;
  SELECT count(*) INTO v_n FROM stock_adjustments WHERE branch_id = s.branch_id AND adjustment_number LIKE v_base || '/%';
  LOOP
    v_n := v_n + 1; v_doc := v_base || '/' || v_n;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM stock_adjustments WHERE tenant_id = s.tenant_id AND adjustment_number = v_doc)
          AND NOT EXISTS (SELECT 1 FROM journal_entries WHERE tenant_id = s.tenant_id AND entry_number = v_doc);
  END LOOP;
  RETURN v_doc;
END $function$;
REVOKE ALL ON FUNCTION public._count_next_doc(uuid) FROM PUBLIC, anon, authenticated;

-- 3) one line's difference moves (qty / link): stock, batches, the «/n» document and its entry --------------------------------
CREATE OR REPLACE FUNCTION public._count_edit_line(p_item uuid, p_new_actual numeric, p_new_system numeric, p_at timestamptz,
  p_day date, p_doc text, p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE i record; s record; v_cost numeric; v_old_d numeric; v_new_d numeric; v_delta integer; v_cur integer; v_adj uuid; v_batch uuid;
  b record; v_take numeric; v_rem numeric; d_short numeric; d_sur numeric; v_lines jsonb := '[]'::jsonb; v_entry uuid; v_tot numeric := 0;
  a5600 uuid; a4300 uuid; a1300 uuid;
BEGIN
  SELECT it.*, coalesce(nullif(it.unit_cost, 0), nullif(p.avg_cost, 0), p.cost_price, 0) AS cost INTO i
    FROM inventory_session_items it JOIN products p ON p.id = it.product_id WHERE it.id = p_item FOR UPDATE OF it;
  SELECT * INTO s FROM inventory_sessions WHERE id = i.session_id;
  v_cost := i.cost;
  v_old_d := coalesce(i.actual_quantity, 0) - i.system_quantity;
  v_new_d := coalesce(p_new_actual, i.actual_quantity, 0) - coalesce(p_new_system, i.system_quantity);
  v_delta := (v_new_d - v_old_d)::int;
  IF v_delta = 0 THEN RAISE EXCEPTION 'لا يوجد تغيير في فرق الصنف'; END IF;
  SELECT coalesce(quantity, 0) INTO v_cur FROM products WHERE id = i.product_id FOR UPDATE;
  IF v_cur + v_delta < 0 THEN
    RAISE EXCEPTION 'رصيد «%» الآن % فقط — لا يمكن خصم % منه', i.product_name, v_cur, -v_delta;
  END IF;

  PERFORM set_config('app.stocktake_apply', 'on', true);
  INSERT INTO stock_adjustments (branch_id, adjustment_number, reason, notes, created_by, tenant_id)
  VALUES (s.branch_id, p_doc, 'تعديل جرد بعد الاعتماد', p_note, auth.uid(), s.tenant_id) RETURNING id INTO v_adj;
  PERFORM public.stock_mv_ctx('adjustment', 'inventory_session', s.id, i.product_id, p_at);
  UPDATE products SET quantity = v_cur + v_delta WHERE id = i.product_id;
  IF v_delta > 0 THEN
    INSERT INTO product_batches (tenant_id, branch_id, product_id, quantity_purchased, quantity_remaining, cost_price,
                                 base_purchase_price, true_unit_cost, batch_type, effective_at)
    VALUES (s.tenant_id, s.branch_id, i.product_id, v_delta, v_delta, v_cost, v_cost, v_cost, 'adjustment', p_at)
    RETURNING id INTO v_batch;
    INSERT INTO inventory_count_batch_moves (tenant_id, session_id, product_id, batch_id, delta, created_batch)
    VALUES (s.tenant_id, s.id, i.product_id, v_batch, v_delta, true);
  ELSE
    v_rem := -v_delta;
    FOR b IN SELECT id, quantity_remaining FROM product_batches
              WHERE product_id = i.product_id AND branch_id = s.branch_id AND quantity_remaining > 0
              ORDER BY effective_at ASC, created_at ASC, id ASC FOR UPDATE LOOP
      EXIT WHEN v_rem <= 0;
      v_take := least(b.quantity_remaining, v_rem);
      UPDATE product_batches SET quantity_remaining = quantity_remaining - v_take WHERE id = b.id;
      INSERT INTO inventory_count_batch_moves (tenant_id, session_id, product_id, batch_id, delta, created_batch)
      VALUES (s.tenant_id, s.id, i.product_id, b.id, -v_take, false);
      v_rem := v_rem - v_take;
    END LOOP;
  END IF;
  INSERT INTO stock_adjustment_items (adjustment_id, product_id, product_name, system_quantity, actual_quantity, difference, unit_cost)
  VALUES (v_adj, i.product_id, i.product_name, v_cur, v_cur + v_delta, v_delta, v_cost);
  INSERT INTO inventory_adjustments (session_id, product_id, adjustment_amount, reason, created_by)
  VALUES (s.id, i.product_id, v_delta, '[تعديل بعد الاعتماد ' || p_doc || '] ' || coalesce(p_note, ''), auth.uid());
  UPDATE inventory_session_items
     SET actual_quantity = coalesce(p_new_actual, actual_quantity), system_quantity = coalesce(p_new_system, system_quantity),
         reason = btrim(coalesce(reason, '') || ' [معدّل بعد الاعتماد ' || p_doc || ']')
   WHERE id = p_item;
  PERFORM set_config('app.stocktake_apply', 'off', true);

  -- the entry: the shortage part and the surplus part of the line each move by their change
  d_short := round((greatest(-v_new_d, 0) - greatest(-v_old_d, 0)) * v_cost, 2);
  d_sur   := round((greatest(v_new_d, 0) - greatest(v_old_d, 0)) * v_cost, 2);
  IF d_short <> 0 OR d_sur <> 0 THEN
    PERFORM public.ensure_count_variance_accounts(s.tenant_id);
    a5600 := (SELECT id FROM chart_of_accounts WHERE tenant_id = s.tenant_id AND code = '5600');
    a4300 := (SELECT id FROM chart_of_accounts WHERE tenant_id = s.tenant_id AND code = '4300');
    a1300 := (SELECT id FROM chart_of_accounts WHERE tenant_id = s.tenant_id AND code = '1300');
    IF d_short > 0 THEN
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('a', a5600, 'd', d_short, 'c', 0, 't', 'عجز جرد — تعديل بعد الاعتماد'),
                                              jsonb_build_object('a', a1300, 'd', 0, 'c', d_short, 't', 'تخفيض المخزون — تعديل جرد'));
    ELSIF d_short < 0 THEN
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('a', a1300, 'd', -d_short, 'c', 0, 't', 'رجوع للمخزون — العجز قلّ'),
                                              jsonb_build_object('a', a5600, 'd', 0, 'c', -d_short, 't', 'عجز جرد قلّ — تعديل بعد الاعتماد'));
    END IF;
    IF d_sur > 0 THEN
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('a', a1300, 'd', d_sur, 'c', 0, 't', 'زيادة المخزون — تعديل جرد'),
                                              jsonb_build_object('a', a4300, 'd', 0, 'c', d_sur, 't', 'زيادة جرد — تعديل بعد الاعتماد'));
    ELSIF d_sur < 0 THEN
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('a', a4300, 'd', -d_sur, 'c', 0, 't', 'زيادة جرد قلّت — تعديل بعد الاعتماد'),
                                              jsonb_build_object('a', a1300, 'd', 0, 'c', -d_sur, 't', 'تخفيض المخزون — تعديل جرد'));
    END IF;
    SELECT sum((x->>'d')::numeric) INTO v_tot FROM jsonb_array_elements(v_lines) x;
    INSERT INTO journal_entries (tenant_id, branch_id, entry_number, entry_date, description, source_type, source_id, status, total_debit, total_credit)
    VALUES (s.tenant_id, s.branch_id, p_doc, p_day, 'تعديل فروقات جرد بعد الاعتماد — ' || p_doc, 'inventory_session', s.id, 'posted', v_tot, v_tot)
    RETURNING id INTO v_entry;
    INSERT INTO journal_entry_lines (tenant_id, entry_id, account_id, debit, credit, description, line_order)
    SELECT s.tenant_id, v_entry, (x->>'a')::uuid, (x->>'d')::numeric, (x->>'c')::numeric, x->>'t', o::int
      FROM jsonb_array_elements(v_lines) WITH ORDINALITY AS t(x, o);
  END IF;
  RETURN jsonb_build_object('adjustment_id', v_adj, 'delta', v_delta, 'unit_cost', round(v_cost, 2), 'stock_before', v_cur,
    'stock_after', v_cur + v_delta, 'short_change', d_short, 'surplus_change', d_sur, 'entry', v_entry IS NOT NULL);
END $function$;
REVOKE ALL ON FUNCTION public._count_edit_line(uuid, numeric, numeric, timestamptz, date, text, text) FROM PUBLIC, anon, authenticated;

-- 4) «من يتحملها» brought to what the count says NOW: records changed in place, one entry with only the difference ----------
CREATE OR REPLACE FUNCTION public._count_rebearer(p_session uuid, p_day date, p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s record; v_base text; v_items jsonb; v_bname text; g record; x record; v_doc text; v_id uuid; v_month text := to_char(p_day, 'YYYY-MM');
  v_prior_short numeric; v_prior_sur numeric; v_name text; v_changes jsonb := '[]'::jsonb; v_lines jsonb := '[]'::jsonb;
  v_want jsonb := '{}'::jsonb; v_gitems jsonb; v_applied jsonb; v_keep text[] := '{}';
  a5600 uuid; a4300 uuid; a3800 uuid; a1450 uuid; a1400 uuid; a3850 uuid; v_preview boolean := current_setting('app.count_preview', true) = '1';
BEGIN
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session;
  v_base := public._count_base_number(p_session);
  SELECT name INTO v_bname FROM branches WHERE id = s.branch_id;

  -- the items as they stand now: the approval's document and every «/n» document
  SELECT coalesce(jsonb_agg(to_jsonb(q)), '[]'::jsonb) INTO v_items FROM (
  SELECT xi.code, xi.name, xi.qty,
         CASE WHEN o.id IS NOT NULL AND xi.short > 0 THEN least(o.approved, xi.short) ELSE xi.short END AS short,
         xi.short AS real_short,
         CASE WHEN o.id IS NOT NULL AND xi.surplus > 0 THEN least(o.approved, xi.surplus) ELSE xi.surplus END AS surplus,
         xi.surplus AS real_surplus, coalesce(o.gap_to, 'year') AS gap_to,
         coalesce(bi.bearer, bb.bearer, 'year') AS bearer,
         coalesce(bi.employee_id, CASE WHEN bi.id IS NULL THEN bb.employee_id END) AS employee_id,
         coalesce(bi.partner_id, CASE WHEN bi.id IS NULL THEN bb.partner_id END) AS partner_id,
         coalesce(bi.mode, CASE WHEN bi.id IS NULL THEN bb.mode END) AS mode,
         coalesce(bi.monthly, CASE WHEN bi.id IS NULL THEN bb.monthly END) AS monthly, coalesce(bi.id, bb.id) AS src
    FROM (SELECT y.code, y.name, greatest(-y.net, 0) AS qty, greatest(-y.val, 0) AS short, greatest(y.val, 0) AS surplus
            FROM (SELECT coalesce(nullif(si.product_code, ''), it.product_id::text) AS code, max(it.product_name) AS name,
                         sum(it.difference) AS net, sum(it.difference * it.unit_cost) AS val
                    FROM stock_adjustments sa JOIN stock_adjustment_items it ON it.adjustment_id = sa.id
                    LEFT JOIN LATERAL (SELECT i.product_code FROM inventory_session_items i WHERE i.session_id = p_session AND i.product_id = it.product_id LIMIT 1) si ON true
                   WHERE sa.branch_id = s.branch_id AND (sa.adjustment_number = v_base OR sa.adjustment_number LIKE v_base || '/%')
                   GROUP BY 1) y) xi
    LEFT JOIN count_value_overrides o ON o.session_id = p_session AND o.code = xi.code
    LEFT JOIN count_bearers bi ON bi.session_id = p_session AND bi.code = xi.code
    LEFT JOIN count_bearers bb ON bb.session_id = p_session AND bb.code IS NULL) q;

  SELECT round(coalesce(sum(CASE WHEN bearer = 'prior' THEN short ELSE 0 END)
                      + sum(CASE WHEN bearer <> 'year' AND gap_to = 'prior' THEN real_short - short ELSE 0 END), 0), 2),
         round(coalesce(sum(CASE WHEN bearer = 'prior' THEN surplus ELSE 0 END)
                      + sum(CASE WHEN bearer <> 'year' AND gap_to = 'prior' THEN real_surplus - surplus ELSE 0 END), 0), 2)
    INTO v_prior_short, v_prior_sur
    FROM jsonb_to_recordset(v_items) AS t(short numeric, surplus numeric, real_short numeric, real_surplus numeric, bearer text, gap_to text);

  a5600 := (SELECT id FROM chart_of_accounts WHERE tenant_id = s.tenant_id AND code = '5600');
  a4300 := (SELECT id FROM chart_of_accounts WHERE tenant_id = s.tenant_id AND code = '4300');
  a3800 := public.ensure_account(s.tenant_id, '3800', 'Retained Earnings', 'equity'::account_type);
  a1450 := public.ensure_account(s.tenant_id, '1450', 'Employee Advances', 'asset'::account_type);
  a1400 := public.ensure_account(s.tenant_id, '1400', 'Partner Advances', 'asset'::account_type);
  a3850 := public.ensure_account(s.tenant_id, '3850', 'Partners Current Account', 'equity'::account_type);

  -- the records the count holds now (from what was applied: their holder and way come from the record itself)
  CREATE TEMP TABLE IF NOT EXISTS _cb_have (k text, kind text, rec uuid, doc text, amount numeric, holder uuid, mode text) ON COMMIT DROP;
  TRUNCATE _cb_have;
  INSERT INTO _cb_have
  SELECT DISTINCT ON (k) * FROM (
    SELECT 'employee:' || a.employee_id || ':advance' AS k, 'advance' AS kind, a.id, b.applied->>'doc', a.amount, a.employee_id, 'advance'
      FROM count_bearers b JOIN advances a ON a.id = (b.applied->>'advance_id')::uuid AND a.status <> 'cancelled' WHERE b.session_id = p_session
    UNION ALL
    SELECT 'employee:' || a.employee_id || ':penalty', 'adjustment', a.id, b.applied->>'doc', a.amount, a.employee_id, 'penalty'
      FROM count_bearers b JOIN employee_adjustments a ON a.id = (b.applied->>'adjustment_id')::uuid AND a.status = 'active' WHERE b.session_id = p_session
    UNION ALL
    SELECT 'partner:' || a.partner_id || ':advance', 'partner_advance', a.id, b.applied->>'doc', a.amount, a.partner_id, 'advance'
      FROM count_bearers b JOIN partner_advances a ON a.id = (b.applied->>'partner_advance_id')::uuid AND a.status <> 'cancelled' WHERE b.session_id = p_session
    UNION ALL
    SELECT 'partner:' || a.partner_id || ':penalty', 'partner_tx', a.id, b.applied->>'doc', a.amount, a.partner_id, 'penalty'
      FROM count_bearers b JOIN partner_transactions a ON a.id = (b.applied->>'partner_tx_id')::uuid AND NOT coalesce(a.is_void, false) WHERE b.session_id = p_session
  ) z ORDER BY k;

  UPDATE count_bearers SET applied = NULL WHERE session_id = p_session;
  PERFORM set_config('app.partner_money', '1', true);

  FOR g IN SELECT t.bearer, coalesce(t.employee_id, t.partner_id) AS holder, t.mode, t.bearer || ':' || coalesce(t.employee_id, t.partner_id) || ':' || t.mode AS k,
                  max(t.monthly) AS monthly, round(sum(t.short), 2) AS amount, count(*) AS n
             FROM jsonb_to_recordset(v_items) AS t(short numeric, bearer text, employee_id uuid, partner_id uuid, mode text, monthly numeric)
            WHERE t.bearer IN ('employee', 'partner') AND t.short > 0 GROUP BY 1, 2, 3, 4 LOOP
    SELECT coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'name', t.name, 'qty', t.qty, 'value', round(t.short, 2),
             'real', round(t.real_short, 2), 'cost', CASE WHEN t.qty > 0 THEN round(t.short / t.qty, 2) END) ORDER BY t.code), '[]'::jsonb) INTO v_gitems
      FROM jsonb_to_recordset(v_items) AS t(code text, name text, qty numeric, short numeric, real_short numeric, bearer text, employee_id uuid, partner_id uuid, mode text)
     WHERE t.short > 0 AND t.bearer || ':' || coalesce(t.employee_id, t.partner_id) || ':' || t.mode = g.k;
    SELECT * INTO x FROM _cb_have WHERE k = g.k;
    IF g.bearer = 'employee' THEN SELECT name INTO v_name FROM employees WHERE id = g.holder;
    ELSE SELECT name INTO v_name FROM equity_partners WHERE id = g.holder; END IF;
    IF x.rec IS NOT NULL THEN                                      -- the same holder and way: the same record, its amount in place
      v_keep := v_keep || g.k; v_doc := x.doc; v_id := x.rec;
      IF round(x.amount, 2) <> g.amount THEN
        PERFORM public._count_rebearer_check(x.kind, x.rec, x.doc, v_name);
        IF x.kind = 'advance' THEN
          UPDATE advances SET amount = g.amount, remaining = g.amount, monthly_deduct = least(coalesce(g.monthly, monthly_deduct), g.amount),
                 reason = btrim(regexp_replace(coalesce(reason, ''), ' — معدّل.*$', '') || ' — معدّل ' || to_char(p_day, 'DD/MM/YYYY')) WHERE id = x.rec;
        ELSIF x.kind = 'adjustment' THEN
          UPDATE employee_adjustments SET amount = g.amount,
                 reason = btrim(regexp_replace(coalesce(reason, ''), ' — معدّل.*$', '') || ' — معدّل ' || to_char(p_day, 'DD/MM/YYYY')) WHERE id = x.rec;
        ELSIF x.kind = 'partner_advance' THEN
          UPDATE partner_advances SET amount = g.amount, remaining_amount = g.amount, monthly_deduction = g.amount,
                 notes = btrim(coalesce(notes, '') || ' معدّل ' || to_char(p_day, 'DD/MM/YYYY')) WHERE id = x.rec;
        ELSE
          UPDATE partner_transactions SET amount = g.amount, edited_by = auth.uid(), edited_at = now(), edit_reason = 'تعديل الجرد بعد الاعتماد'
           WHERE id = x.rec;
        END IF;
        v_changes := v_changes || jsonb_build_object('doc', x.doc, 'who', v_name, 'mode', g.mode, 'bearer', g.bearer, 'from', round(x.amount, 2), 'to', g.amount);
      END IF;
    ELSE                                                           -- a new holder or way: a new record on the effect date
      v_doc := CASE WHEN v_preview THEN 'SJ-(جديد)' ELSE 'SJ-' || lpad(nextval('public.count_bearer_doc_seq')::text, 4, '0') END;
      IF g.bearer = 'employee' AND g.mode = 'advance' THEN
        INSERT INTO advances (employee_id, amount, remaining, monthly_deduct, reason, tenant_id, status, doc_number, count_session_id)
        VALUES (g.holder, g.amount, g.amount, least(g.monthly, g.amount),
                'عجز جرد ' || coalesce(v_bname, '') || ' — سند ' || v_doc || ' — ' || v_base || ' (' || g.n || ' صنف) — تعديل بعد الاعتماد',
                s.tenant_id, 'active', v_doc, p_session) RETURNING id INTO v_id;
        x := ROW('', 'advance', v_id, v_doc, 0, g.holder, g.mode);
      ELSIF g.bearer = 'employee' THEN
        INSERT INTO employee_adjustments (tenant_id, branch_id, employee_id, month, entry_date, kind, amount, reason, status, created_by)
        VALUES (s.tenant_id, s.branch_id, g.holder, v_month, p_day, 'penalty', g.amount,
                'عجز جرد ' || coalesce(v_bname, '') || ' — سند ' || v_doc || ' — ' || v_base || ' (' || g.n || ' صنف) — تعديل بعد الاعتماد',
                'active', auth.uid()) RETURNING id INTO v_id;
      ELSIF g.mode = 'advance' THEN
        INSERT INTO partner_advances (tenant_id, partner_id, amount, remaining_amount, advance_date, installments_count, monthly_deduction,
                                      status, reason, created_by, repay_mode)
        VALUES (s.tenant_id, g.holder, g.amount, g.amount, p_day, 1, g.amount, 'active',
                'عجز جرد ' || coalesce(v_bname, '') || ' — سند ' || v_doc || ' — ' || v_base || ' — يُخصم من أرباحه', auth.uid(), 'profit')
        RETURNING id INTO v_id;
      ELSE
        INSERT INTO partner_transactions (tenant_id, partner_id, transaction_type, amount, description, month_year, created_by, movement_date, branch_id)
        VALUES (s.tenant_id, g.holder, 'profit_withdrawal', g.amount,
                'عجز جرد ' || coalesce(v_bname, '') || ' — سند ' || v_doc || ' — ' || v_base || ' (خصم من الربح)', v_month, auth.uid(), p_day, s.branch_id)
        RETURNING id INTO v_id;
      END IF;
      v_changes := v_changes || jsonb_build_object('doc', v_doc, 'who', v_name, 'mode', g.mode, 'bearer', g.bearer, 'from', 0, 'to', g.amount, 'new', true);
    END IF;
    v_applied := jsonb_build_object(CASE WHEN g.bearer = 'employee' AND g.mode = 'advance' THEN 'advance_id'
                                         WHEN g.bearer = 'employee' THEN 'adjustment_id'
                                         WHEN g.mode = 'advance' THEN 'partner_advance_id' ELSE 'partner_tx_id' END, v_id,
                   'amount', g.amount, 'entry', v_base, 'doc', v_doc, 'day', p_day, 'items', v_gitems,
                   'monthly', CASE WHEN g.bearer = 'employee' AND g.mode = 'advance' THEN least(g.monthly, g.amount) END);
    UPDATE count_bearers b SET applied = v_applied
     WHERE b.id IN (SELECT DISTINCT t.src FROM jsonb_to_recordset(v_items) AS t(short numeric, bearer text, employee_id uuid, partner_id uuid, mode text, src uuid)
                     WHERE t.short > 0 AND t.bearer || ':' || coalesce(t.employee_id, t.partner_id) || ':' || t.mode = g.k);
    -- the accounts these records stand for
    IF g.bearer = 'employee' AND g.mode = 'advance' THEN
      v_want := jsonb_set(v_want, ARRAY[a1450::text], to_jsonb(coalesce((v_want->>a1450::text)::numeric, 0) + g.amount));
      v_want := jsonb_set(v_want, ARRAY[a5600::text], to_jsonb(coalesce((v_want->>a5600::text)::numeric, 0) - g.amount));
    ELSIF g.bearer = 'partner' THEN
      v_want := jsonb_set(v_want, ARRAY[CASE WHEN g.mode = 'advance' THEN a1400 ELSE a3850 END::text],
                          to_jsonb(coalesce((v_want->>(CASE WHEN g.mode = 'advance' THEN a1400 ELSE a3850 END)::text)::numeric, 0) + g.amount));
      v_want := jsonb_set(v_want, ARRAY[a5600::text], to_jsonb(coalesce((v_want->>a5600::text)::numeric, 0) - g.amount));
    END IF;
  END LOOP;

  -- the records no item points to any more: cancelled (never deleted)
  FOR x IN SELECT * FROM _cb_have WHERE NOT (k = ANY (v_keep)) LOOP
    IF x.kind IN ('advance', 'adjustment') THEN SELECT name INTO v_name FROM employees WHERE id = x.holder;
    ELSE SELECT name INTO v_name FROM equity_partners WHERE id = x.holder; END IF;
    PERFORM public._count_rebearer_check(x.kind, x.rec, x.doc, v_name);
    IF x.kind = 'advance' THEN
      UPDATE advances SET status = 'cancelled', remaining = 0, cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = 'تعديل الجرد بعد الاعتماد' WHERE id = x.rec;
    ELSIF x.kind = 'adjustment' THEN
      UPDATE employee_adjustments SET status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = 'تعديل الجرد بعد الاعتماد' WHERE id = x.rec;
    ELSIF x.kind = 'partner_advance' THEN
      UPDATE partner_advances SET status = 'cancelled', remaining_amount = 0, notes = btrim(coalesce(notes, '') || ' اتلغت مع تعديل الجرد بعد الاعتماد') WHERE id = x.rec;
    ELSE
      UPDATE partner_transactions SET is_void = true, cancel_reason = 'تعديل الجرد بعد الاعتماد', cancelled_by = auth.uid(), cancelled_at = now() WHERE id = x.rec;
    END IF;
    v_changes := v_changes || jsonb_build_object('doc', x.doc, 'who', v_name, 'mode', x.mode, 'bearer', CASE WHEN x.kind LIKE 'partner%' THEN 'partner' ELSE 'employee' END,
                                                 'from', round(x.amount, 2), 'to', 0, 'cancelled', true);
  END LOOP;
  PERFORM set_config('app.partner_money', '', true);

  UPDATE count_bearers b SET applied = coalesce(b.applied, '{}'::jsonb) || jsonb_build_object('entry', v_base, 'prior_short', v_prior_short, 'prior_surplus', v_prior_sur)
   WHERE b.session_id = p_session AND b.bearer = 'prior';
  IF v_prior_short <> 0 THEN
    v_want := jsonb_set(v_want, ARRAY[a3800::text], to_jsonb(coalesce((v_want->>a3800::text)::numeric, 0) + v_prior_short));
    v_want := jsonb_set(v_want, ARRAY[a5600::text], to_jsonb(coalesce((v_want->>a5600::text)::numeric, 0) - v_prior_short));
  END IF;
  IF v_prior_sur <> 0 THEN
    v_want := jsonb_set(v_want, ARRAY[a4300::text], to_jsonb(coalesce((v_want->>a4300::text)::numeric, 0) + v_prior_sur));
    v_want := jsonb_set(v_want, ARRAY[a3800::text], to_jsonb(coalesce((v_want->>a3800::text)::numeric, 0) - v_prior_sur));
  END IF;

  -- what the «من يتحملها» entries hold now vs what they should: one entry with the difference only
  FOR x IN
    SELECT k::uuid AS acc, round(coalesce(w, 0) - coalesce(h, 0), 2) AS d
      FROM (SELECT coalesce(a.k, b.acc::text) AS k, a.w, b.h
              FROM (SELECT key AS k, value::numeric AS w FROM jsonb_each_text(v_want)) a
              FULL JOIN (SELECT l.account_id AS acc, sum(l.debit - l.credit) AS h
                           FROM journal_entries e JOIN journal_entry_lines l ON l.entry_id = e.id
                          WHERE e.source_type = 'inventory_session' AND e.source_id = p_session AND e.status = 'posted'
                            AND e.reversed_by IS NULL AND e.description LIKE 'فروقات جرد — من يتحملها%'
                          GROUP BY l.account_id) b ON b.acc::text = a.k) z
  LOOP
    CONTINUE WHEN x.d = 0;
    v_lines := v_lines || jsonb_build_object('account_id', x.acc, 'debit', greatest(x.d, 0), 'credit', greatest(-x.d, 0),
                 'description', 'تعديل «من يتحملها» — ' || coalesce(p_note, ''));
  END LOOP;
  IF jsonb_array_length(v_lines) > 0 THEN
    PERFORM public.post_journal_lines(s.tenant_id, p_day, 'فروقات جرد — من يتحملها — تعديل بعد الاعتماد — ' || coalesce(p_note, v_base),
                                      'inventory_session', p_session, v_lines, s.branch_id);
  END IF;
  RETURN jsonb_build_object('records', v_changes, 'prior_short', v_prior_short, 'prior_surplus', v_prior_sur,
    'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'name', c.name, 'debit', (l->>'debit')::numeric, 'credit', (l->>'credit')::numeric)), '[]'::jsonb)
                FROM jsonb_array_elements(v_lines) l JOIN chart_of_accounts c ON c.id = (l->>'account_id')::uuid));
END $function$;
REVOKE ALL ON FUNCTION public._count_rebearer(uuid, date, text) FROM PUBLIC, anon, authenticated;

-- a record the count made may change only while nothing was taken from it (same rule as «إلغاء الجرد», 0379 / 0407)
CREATE OR REPLACE FUNCTION public._count_rebearer_check(p_kind text, p_rec uuid, p_doc text, p_name text)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF p_kind = 'advance' AND (coalesce((SELECT sum(p.amount) FROM advance_payments p WHERE p.advance_id = p_rec), 0) > 0.005
       OR EXISTS (SELECT 1 FROM advances a WHERE a.id = p_rec AND round(coalesce(a.remaining, 0), 2) < round(coalesce(a.amount, 0), 2))) THEN
    RAISE EXCEPTION 'سلفة عجز الجرد على % (سند %) خُصم منها — ألغِ الخصم أولاً (المرتب أو سند رد السلفة)', coalesce(p_name, 'الموظف'), p_doc;
  END IF;
  IF p_kind = 'adjustment' AND EXISTS (SELECT 1 FROM employee_adjustments a JOIN salaries x ON x.id = a.salary_id AND x.status = 'active' WHERE a.id = p_rec) THEN
    RAISE EXCEPTION 'جزاء عجز الجرد على % (سند %) خُصم من مرتب — ألغِ صرف ذلك المرتب أولاً', coalesce(p_name, 'الموظف'), p_doc;
  END IF;
  IF p_kind = 'partner_advance' AND coalesce((SELECT sum(x.amount) FROM partner_advance_payments x WHERE x.advance_id = p_rec AND x.status = 'active'), 0) > 0.005 THEN
    RAISE EXCEPTION 'سلفة عجز الجرد على الشريك % (سند %) اتخصم منها من توزيع أرباح — ألغِ التوزيع أولاً', coalesce(p_name, ''), p_doc;
  END IF;
  IF p_kind = 'partner_tx' AND EXISTS (SELECT 1 FROM partner_transactions t WHERE t.id = p_rec AND t.distribution_id IS NOT NULL) THEN
    RAISE EXCEPTION 'خصم عجز الجرد من ربح الشريك % (سند %) دخل في توزيع أرباح — ألغِ التوزيع أولاً', coalesce(p_name, ''), p_doc;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public._count_rebearer_check(text, uuid, text, text) FROM PUBLIC, anon, authenticated;

-- 5) the edit ------------------------------------------------------------------------------------------------------------
-- p_payload: qty {actual} · link {doc_kind, doc_id} · bearer {bearer, employee_id, partner_id, mode, monthly} ·
--            value {approved (null = back to the real value), gap_to} · note {note}
-- p_preview: the whole edit is done and rolled back (SQLSTATE CEAPV) so «ما سيحدث» shows the real result.
-- 4b) «نقل بين الأصناف» after the approval (س2): both lines in place + one dated move document --------------------------------
CREATE OR REPLACE FUNCTION public._count_edit_move(p_session uuid, p_item uuid, p_p jsonb, p_at timestamptz, p_day date, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s record; i record; j record; a record; b record; pa record; pb record; v_q int := (p_p->>'qty')::int; v_mode text := p_p->>'cost_mode';
  v_short numeric; v_over numeric; v_out_unit numeric; v_own numeric; v_in_unit numeric; v_out numeric; v_in numeric;
  v_d1 text; v_d2 text; v_d3 text; l1 jsonb; l2 jsonb; v_adj uuid; v_eid uuid; v_id uuid := gen_random_uuid(); v_recost jsonb;
  v_today date := (now() AT TIME ZONE 'Africa/Cairo')::date;
BEGIN
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session;
  SELECT * INTO i FROM inventory_session_items WHERE id = p_item;
  SELECT * INTO j FROM inventory_session_items WHERE session_id = p_session AND coalesce(nullif(product_code, ''), product_id::text) = p_p->>'other_code'
     AND id <> p_item LIMIT 1;
  IF j.id IS NULL THEN RAISE EXCEPTION 'اختر الصنف الآخر من نفس الجرد'; END IF;
  -- a = the short item (gives), b = the over item (receives); the owner may open either line
  IF coalesce(i.actual_quantity, 0) - i.system_quantity < 0 THEN a := i; b := j; ELSE a := j; b := i; END IF;
  v_short := a.system_quantity - coalesce(a.actual_quantity, 0);
  v_over := coalesce(b.actual_quantity, 0) - b.system_quantity;
  IF v_short <= 0 OR v_over <= 0 THEN RAISE EXCEPTION 'النقل يكون من صنف فيه عجز إلى صنف فيه زيادة'; END IF;
  IF coalesce(v_q, 0) <= 0 THEN RAISE EXCEPTION 'كمية غير صحيحة'; END IF;
  IF v_q > least(v_short, v_over) THEN RAISE EXCEPTION 'الكمية أكبر من العجز / الزيادة (الحد %)', floor(least(v_short, v_over))::int; END IF;
  IF coalesce(v_mode, '') NOT IN ('own', 'carry', 'custom') THEN RAISE EXCEPTION 'اختر طريقة التكلفة'; END IF;
  SELECT * INTO pa FROM products WHERE id = a.product_id;
  SELECT * INTO pb FROM products WHERE id = b.product_id;
  v_out_unit := round(coalesce(nullif(a.unit_cost, 0), nullif(pa.avg_cost, 0), pa.cost_price, 0), 4);
  v_own := round(coalesce(nullif(b.unit_cost, 0), nullif(pb.avg_cost, 0), pb.cost_price, 0), 4);
  v_in_unit := CASE v_mode WHEN 'own' THEN v_own WHEN 'carry' THEN v_out_unit ELSE round(coalesce((p_p->>'unit_cost')::numeric, 0), 4) END;
  IF v_in_unit <= 0 THEN RAISE EXCEPTION 'اكتب تكلفة القطعة'; END IF;
  v_out := round(v_q * v_out_unit, 2); v_in := round(v_q * v_in_unit, 2);

  -- the two lines: each difference shrinks by q, in place (their «/n» documents)
  v_d1 := public._count_next_doc(p_session);
  l1 := public._count_edit_line(a.id, NULL, a.system_quantity - v_q, p_at, p_day, v_d1, p_reason || ' (نقل ' || v_q || ' إلى ' || b.product_code || ')');
  v_d2 := public._count_next_doc(p_session);
  l2 := public._count_edit_line(b.id, NULL, b.system_quantity + v_q, p_at, p_day, v_d2, p_reason || ' (نقل ' || v_q || ' من ' || a.product_code || ')');

  -- the move itself, on the effect date
  -- the move keeps 0388's own «TNQ-» number: it is not a count line, so «من يتحملها» (which sums the «/n» documents) never reads it
  v_d3 := public._count_free_number('TNQ-' || to_char(now() AT TIME ZONE 'Africa/Cairo', 'YYYYMMDDHH24MISS'), s.tenant_id);
  PERFORM set_config('app.stocktake_apply', 'on', true);
  INSERT INTO stock_adjustments (branch_id, adjustment_number, reason, notes, created_by, tenant_id)
  VALUES (s.branch_id, v_d3, 'نقل بين الأصناف (جرد)', v_q || ' من «' || a.product_name || '» إلى «' || b.product_name || '» — ' || p_reason, auth.uid(), s.tenant_id)
  RETURNING id INTO v_adj;
  PERFORM public._count_move_line_at(v_adj, s.tenant_id, s.branch_id, a.product_id, a.product_name, -v_q, v_out_unit, p_at);
  PERFORM public._count_move_line_at(v_adj, s.tenant_id, s.branch_id, b.product_id, b.product_name, v_q, v_in_unit, p_at);
  PERFORM set_config('app.stocktake_apply', 'off', true);
  IF round(v_in - v_out, 2) <> 0 THEN
    PERFORM public.ensure_count_variance_accounts(s.tenant_id);
    v_eid := public.post_journal(s.tenant_id, p_day, 'نقل بين الأصناف ' || v_d3 || ': ' || v_q || ' من «' || a.product_name || '» إلى «' || b.product_name || '»',
      'count_item_move', v_id,
      CASE WHEN v_in < v_out THEN jsonb_build_array(
             jsonb_build_object('account_code', '5600', 'debit', round(v_out - v_in, 2), 'credit', 0, 'description', 'فرق تكلفة نقل بين الأصناف (عجز جرد)'),
             jsonb_build_object('account_code', '1300', 'debit', 0, 'credit', round(v_out - v_in, 2), 'description', 'تخفيض المخزون — نقل بين الأصناف'))
           ELSE jsonb_build_array(
             jsonb_build_object('account_code', '1300', 'debit', round(v_in - v_out, 2), 'credit', 0, 'description', 'زيادة المخزون — نقل بين الأصناف'),
             jsonb_build_object('account_code', '4300', 'debit', 0, 'credit', round(v_in - v_out, 2), 'description', 'فرق تكلفة نقل بين الأصناف (فروقات جرد)')) END);
    IF v_eid IS NOT NULL THEN UPDATE journal_entries SET branch_id = s.branch_id, entry_number = v_d3 WHERE id = v_eid; END IF;
  END IF;
  INSERT INTO count_item_moves (id, tenant_id, branch_id, session_id, from_product, to_product, from_code, to_code, from_name, to_name,
    qty, cost_mode, out_unit_cost, in_unit_cost, out_value, in_value, reason, adjustment_id, entry_id, created_by)
  VALUES (v_id, s.tenant_id, s.branch_id, p_session, a.product_id, b.product_id, a.product_code, b.product_code, a.product_name, b.product_name,
    v_q, v_mode, v_out_unit, v_in_unit, v_out, v_in, p_reason || ' [بعد الاعتماد]', v_adj, v_eid, auth.uid());
  PERFORM public.refresh_product_avg_cost(a.product_id);
  PERFORM public.refresh_product_avg_cost(b.product_id);
  IF p_day < v_today THEN v_recost := public.recost_product_sales(ARRAY[a.product_id, b.product_id], p_at); END IF;
  RETURN jsonb_build_object('doc', v_d1, 'docs', jsonb_build_array(v_d1, v_d2, v_d3), 'adjustment_id', l1->>'adjustment_id',
    'from', l1, 'to', l2, 'move', jsonb_build_object('doc', v_d3, 'qty', v_q, 'out_unit', v_out_unit, 'in_unit', v_in_unit,
      'out_value', v_out, 'in_value', v_in, 'diff', v_in - v_out, 'entry', v_eid IS NOT NULL), 'recost', v_recost,
    'after', jsonb_build_object('qty', v_q, 'from_code', a.product_code, 'from_name', a.product_name, 'to_code', b.product_code, 'to_name', b.product_name,
      'cost_mode', v_mode, 'difference', (SELECT difference FROM inventory_session_items WHERE id = p_item)));
END $function$;
REVOKE ALL ON FUNCTION public._count_edit_move(uuid, uuid, jsonb, timestamptz, date, text) FROM PUBLIC, anon, authenticated;

-- one line of a dated move document (0388's _count_item_move_line, on the effect date)
CREATE OR REPLACE FUNCTION public._count_move_line_at(p_adj uuid, p_tenant uuid, p_branch uuid, p_product uuid, p_name text,
  p_delta integer, p_unit numeric, p_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_cur integer; b record; v_left numeric; v_take numeric;
BEGIN
  SELECT coalesce(quantity, 0) INTO v_cur FROM products WHERE id = p_product FOR UPDATE;
  IF v_cur + p_delta < 0 THEN RAISE EXCEPTION 'رصيد «%» الآن % فقط — لا يمكن نقل % منه', p_name, v_cur, -p_delta; END IF;
  INSERT INTO stock_adjustment_items (adjustment_id, product_id, product_name, system_quantity, actual_quantity, difference, unit_cost)
  VALUES (p_adj, p_product, p_name, v_cur, v_cur + p_delta, p_delta, round(p_unit, 4));
  PERFORM public.stock_mv_ctx('adjustment', 'stock_adjustment', p_adj, p_product, p_at);
  UPDATE products SET quantity = v_cur + p_delta WHERE id = p_product;
  IF p_delta > 0 THEN
    INSERT INTO product_batches (tenant_id, branch_id, product_id, quantity_purchased, quantity_remaining,
                                 cost_price, base_purchase_price, true_unit_cost, batch_type, effective_at)
    VALUES (p_tenant, p_branch, p_product, p_delta, p_delta, round(p_unit, 4), round(p_unit, 4), round(p_unit, 4), 'adjustment', p_at);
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
REVOKE ALL ON FUNCTION public._count_move_line_at(uuid, uuid, uuid, uuid, text, integer, numeric, timestamptz) FROM PUBLIC, anon, authenticated;

-- 4c) «تحويل من / لفرع» after the approval (س2): this line in place, the other side's count line, one dated transfer ----------
CREATE OR REPLACE FUNCTION public._count_edit_transfer(p_session uuid, p_item uuid, p_p jsonb, p_at timestamptz, p_day date, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s record; i record; v_other record; os record; oi record; v_q int := (p_p->>'qty')::int; v_d numeric; v_code text;
  v_from uuid; v_to uuid; v_from_pid uuid; v_d1 text; v_do text; l1 jsonb; lo jsonb; rbo jsonb; v_os uuid; v_osid uuid; v_group uuid; v_tid uuid;
  v_recost jsonb; v_today date := (now() AT TIME ZONE 'Africa/Cairo')::date; v_here text;
BEGIN
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session;
  SELECT * INTO i FROM inventory_session_items WHERE id = p_item;
  IF coalesce(i.not_counted, false) THEN RAISE EXCEPTION 'الصنف لم يُعدّ'; END IF;
  SELECT id, name INTO v_other FROM branches WHERE id = (p_p->>'branch_id')::uuid AND tenant_id = s.tenant_id;
  IF v_other.id IS NULL OR v_other.id = s.branch_id THEN RAISE EXCEPTION 'اختر فرعًا آخر'; END IF;
  v_here := (SELECT name FROM branches WHERE id = s.branch_id);
  v_d := coalesce(i.actual_quantity, 0) - i.system_quantity;
  IF v_d = 0 THEN RAISE EXCEPTION 'لا يوجد فرق في هذا الصنف'; END IF;
  IF coalesce(v_q, 0) <= 0 THEN RAISE EXCEPTION 'كمية غير صحيحة'; END IF;
  IF v_q > abs(v_d) THEN RAISE EXCEPTION 'الكمية أكبر من الفرق (%)', abs(v_d)::int; END IF;
  v_code := coalesce(nullif(i.product_code, ''), (SELECT sku FROM products WHERE id = i.product_id));
  -- shortage here: this branch sent the pieces; surplus here: the other branch sent them
  IF v_d < 0 THEN v_from := s.branch_id; v_to := v_other.id; ELSE v_from := v_other.id; v_to := s.branch_id; END IF;
  IF v_from = s.branch_id THEN v_from_pid := i.product_id;
  ELSE SELECT id INTO v_from_pid FROM products WHERE branch_id = v_from AND sku = v_code ORDER BY archived_at NULLS FIRST LIMIT 1; END IF;
  IF v_from_pid IS NULL THEN RAISE EXCEPTION 'الصنف «%» غير موجود في «%»', i.product_name, v_other.name; END IF;

  -- this line: the difference shrinks by q, in place (shortage: system −q, surplus: system +q)
  v_d1 := public._count_next_doc(p_session);
  l1 := public._count_edit_line(i.id, NULL, i.system_quantity + sign(v_d) * v_q, p_at, p_day, v_d1,
          p_reason || ' (تحويل ' || v_q || CASE WHEN v_d < 0 THEN ' إلى ' ELSE ' من ' END || v_other.name || ')');

  -- the other branch: its approved count the owner picked (its line in place, its bearers follow), or its open count
  IF nullif(p_p->>'other_session', '') IS NOT NULL THEN
    SELECT * INTO os FROM inventory_sessions WHERE id = (p_p->>'other_session')::uuid AND tenant_id = s.tenant_id;
    IF os.id IS NULL OR os.branch_id <> v_other.id OR os.status <> 'closed' OR os.approved_at IS NULL OR coalesce(os.provisional, false) THEN
      RAISE EXCEPTION 'اختر جردًا معتمدًا لفرع «%»', v_other.name;
    END IF;
    v_osid := os.id;
    SELECT * INTO oi FROM inventory_session_items WHERE session_id = os.id AND coalesce(nullif(product_code, ''), product_id::text) = v_code
       AND NOT coalesce(not_counted, false) LIMIT 1;
    IF oi.id IS NULL THEN RAISE EXCEPTION 'الصنف ليس في جرد «%» المختار', v_other.name; END IF;
    -- the other side's difference is the opposite one: a surplus there when we are short, a shortage there when we are over
    IF sign(coalesce(oi.actual_quantity, 0) - oi.system_quantity) <> -sign(v_d) OR abs(coalesce(oi.actual_quantity, 0) - oi.system_quantity) < v_q THEN
      RAISE EXCEPTION 'جرد «%» ليس فيه % مقابل بهذه الكمية', v_other.name, CASE WHEN v_d < 0 THEN 'زيادة' ELSE 'عجز' END;
    END IF;
    v_do := public._count_next_doc(os.id);
    lo := public._count_edit_line(oi.id, NULL, oi.system_quantity - sign(v_d) * v_q, p_at, p_day, v_do,
            p_reason || ' (تحويل ' || v_q || CASE WHEN v_d < 0 THEN ' من ' ELSE ' إلى ' END || v_here || ')');
    rbo := public._count_rebearer(os.id, p_day, v_do);
    INSERT INTO count_edits (tenant_id, session_id, code, product_name, kind, impact, before, after, reason, effect_date, count_session_id,
                             doc_number, adjustment_id, result, created_by)
    VALUES (s.tenant_id, os.id, v_code, oi.product_name, 'transfer', true,
            jsonb_build_object('system', oi.system_quantity, 'actual', oi.actual_quantity, 'difference', oi.difference),
            jsonb_build_object('qty', v_q, 'branch', v_here, 'direction', CASE WHEN v_d < 0 THEN 'in' ELSE 'out' END,
                               'difference', (SELECT difference FROM inventory_session_items WHERE id = oi.id)),
            p_reason, p_day, os.id, v_do, (lo->>'adjustment_id')::uuid, jsonb_build_object('line', lo, 'bearers', rbo), auth.uid());
  ELSE
    v_os := public._cc_open_session(v_other.id);
    IF v_os IS NOT NULL THEN
      UPDATE inventory_session_items SET system_quantity = system_quantity - sign(v_d) * v_q,
             reason = btrim(coalesce(reason, '') || ' [تحويل ' || v_q || CASE WHEN v_d < 0 THEN ' من ' ELSE ' إلى ' END || v_here || ': ' || p_reason || ']'),
             updated_at = now()
       WHERE session_id = v_os AND coalesce(nullif(product_code, ''), product_id::text) = v_code AND NOT coalesce(not_counted, false);
    END IF;
  END IF;

  -- the transfer itself, dated the effect date, received at once
  v_group := public.transfer_stock_multi_atomic(v_from, v_to,
    jsonb_build_array(jsonb_build_object('product_id', v_from_pid, 'quantity', v_q)), 'من الجرد (بعد الاعتماد): ' || p_reason, p_day);
  SELECT id INTO v_tid FROM stock_transfers WHERE group_id = v_group LIMIT 1;
  PERFORM public.partial_confirm_transfer(v_tid, v_q);
  INSERT INTO count_compare_actions (tenant_id, kind, code, product_name, from_branch, to_branch, from_session, to_session, qty, reason,
    status, transfer_id, created_by, done_by, done_at)
  VALUES (s.tenant_id, 'transfer', v_code, i.product_name, v_from, v_to,
    CASE WHEN v_from = s.branch_id THEN s.id ELSE coalesce(v_osid, v_os) END, CASE WHEN v_to = s.branch_id THEN s.id ELSE coalesce(v_osid, v_os) END,
    v_q, p_reason || ' [بعد الاعتماد]', 'done', v_tid, auth.uid(), auth.uid(), now());
  IF p_day < v_today THEN v_recost := public.recost_product_sales(ARRAY[i.product_id], p_at); END IF;
  RETURN jsonb_build_object('doc', v_d1, 'docs', jsonb_build_array(v_d1) || CASE WHEN v_do IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(v_do) END,
    'adjustment_id', l1->>'adjustment_id', 'line', l1, 'other_line', lo, 'other_bearers', rbo, 'other_open_count', v_os IS NOT NULL,
    'transfer_id', v_tid, 'recost', v_recost,
    'after', jsonb_build_object('qty', v_q, 'branch', v_other.name, 'direction', CASE WHEN v_d < 0 THEN 'out' ELSE 'in' END,
      'other_doc', v_do, 'difference', (SELECT difference FROM inventory_session_items WHERE id = p_item)));
END $function$;
REVOKE ALL ON FUNCTION public._count_edit_transfer(uuid, uuid, jsonb, timestamptz, date, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.count_edit_after_approval(p_session uuid, p_code text, p_kind text, p_payload jsonb, p_impact boolean,
  p_effect_date date, p_count_session uuid, p_reason text, p_preview boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s record; i record; v_today date := (now() AT TIME ZONE 'Africa/Cairo')::date; v_day date; v_at timestamptz; v_base text; v_doc text;
  v_n int := 0; v_before jsonb := '{}'::jsonb; v_after jsonb := '{}'::jsonb; v_line jsonb; v_rb jsonb; v_recost jsonb; v_cs record; d record;
  v_impact boolean; v_new numeric; v_real numeric; v_old record; v_res jsonb; v_id uuid; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_p jsonb := coalesce(p_payload, '{}'::jsonb);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session FOR UPDATE;
  IF s.id IS NULL OR s.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  IF NOT public._count_is_owner(s.tenant_id) THEN RAISE EXCEPTION 'التعديل بعد الاعتماد لمالك الشركة فقط'; END IF;
  IF s.status <> 'closed' OR s.approved_at IS NULL THEN RAISE EXCEPTION 'الجرد غير معتمد — عدّله من مراجعة الفروقات'; END IF;
  IF coalesce(s.provisional, false) THEN RAISE EXCEPTION 'تسوية هذا الجرد مؤقتة — استخدم «تعديل الجرد» أو «تأكيد نهائي» أولاً'; END IF;
  IF p_kind NOT IN ('qty', 'link', 'bearer', 'value', 'note', 'move', 'transfer') THEN RAISE EXCEPTION 'نوع تعديل غير معروف'; END IF;
  IF p_kind IN ('move', 'transfer') AND NOT coalesce(p_impact, false) THEN RAISE EXCEPTION 'النقل والتحويل يحركان الأرقام دائمًا — اختر «نعم»'; END IF;
  IF p_kind = 'note' THEN v_reason := coalesce(v_reason, nullif(btrim(coalesce(v_p->>'note', '')), '')); END IF;
  IF v_reason IS NULL AND NOT p_preview THEN RAISE EXCEPTION 'اكتب سبب التعديل'; END IF;
  SELECT * INTO i FROM inventory_session_items WHERE session_id = p_session AND coalesce(nullif(product_code, ''), product_id::text) = p_code
   ORDER BY not_counted NULLS FIRST, id LIMIT 1;
  IF i.id IS NULL THEN RAISE EXCEPTION 'الصنف ليس في هذا الجرد'; END IF;
  v_impact := coalesce(p_impact, false) AND p_kind <> 'note';

  -- the dates of an edit that moves numbers
  IF v_impact THEN
    v_day := coalesce(p_effect_date, v_today);
    IF v_day > v_today THEN RAISE EXCEPTION 'تاريخ التأثير لا يمكن أن يكون في المستقبل'; END IF;
    IF v_day < (s.created_at AT TIME ZONE 'Africa/Cairo')::date THEN
      RAISE EXCEPTION 'تاريخ التأثير قبل يوم الجرد (%)', to_char(s.created_at AT TIME ZONE 'Africa/Cairo', 'DD/MM/YYYY');
    END IF;
    IF EXISTS (SELECT 1 FROM fiscal_periods fp WHERE fp.tenant_id = s.tenant_id AND fp.status = 'closed' AND v_day BETWEEN fp.period_start AND fp.period_end) THEN
      RAISE EXCEPTION 'الفترة المحاسبية لتاريخ % مقفولة — اختر تاريخًا بعدها', to_char(v_day, 'DD/MM/YYYY');
    END IF;
    SELECT id, branch_id, status INTO v_cs FROM inventory_sessions WHERE id = coalesce(p_count_session, p_session) AND tenant_id = s.tenant_id;
    IF v_cs.id IS NULL OR v_cs.branch_id <> s.branch_id OR v_cs.status <> 'closed' THEN RAISE EXCEPTION 'اختر جردًا معتمدًا لنفس الفرع'; END IF;
    v_at := CASE WHEN v_day = v_today THEN now() ELSE (v_day + (now() AT TIME ZONE 'Africa/Cairo')::time) AT TIME ZONE 'Africa/Cairo' END;
    v_base := public._count_base_number(p_session);
  END IF;

  IF p_preview THEN PERFORM set_config('app.count_preview', '1', true); END IF;
  BEGIN
    -- what it was / what it becomes
    IF p_kind IN ('qty', 'link') THEN
      v_before := jsonb_build_object('system', i.system_quantity, 'actual', i.actual_quantity, 'difference', i.difference);
      IF p_kind = 'qty' THEN
        v_new := (v_p->>'actual')::numeric;
        IF v_new IS NULL OR v_new < 0 OR v_new <> trunc(v_new) THEN RAISE EXCEPTION 'اكتب الكمية الفعلية الجديدة'; END IF;
        IF v_new = coalesce(i.actual_quantity, 0) THEN RAISE EXCEPTION 'الكمية الجديدة هي نفس المعدودة'; END IF;
        v_after := jsonb_build_object('system', i.system_quantity, 'actual', v_new, 'difference', v_new - i.system_quantity);
      ELSE
        SELECT x.* INTO d FROM public._inv_item_docs(i.id) x WHERE x.kind = v_p->>'doc_kind' AND x.doc_id = (v_p->>'doc_id')::uuid;
        IF d.doc_id IS NULL OR d.effect = 0 THEN RAISE EXCEPTION 'المستند لا يحتوي هذا الصنف في هذا الفرع، أو صدر قبل بداية الجرد'; END IF;
        IF EXISTS (SELECT 1 FROM inventory_item_doc_links l WHERE l.item_id = i.id AND l.kind = d.kind AND l.doc_id = d.doc_id) THEN
          RAISE EXCEPTION 'المستند % مربوط بالجرد بالفعل', d.doc_number;
        END IF;
        v_after := jsonb_build_object('system', i.system_quantity + d.effect, 'actual', i.actual_quantity,
                                      'difference', coalesce(i.actual_quantity, 0) - i.system_quantity - d.effect, 'doc', d.doc_number, 'effect', d.effect);
      END IF;
    ELSIF p_kind = 'bearer' THEN
      SELECT b.bearer, b.employee_id, b.partner_id, b.mode, b.monthly INTO v_old FROM count_bearers b
       WHERE b.session_id = p_session AND (b.code = p_code OR b.code IS NULL) ORDER BY b.code NULLS LAST LIMIT 1;
      v_before := jsonb_build_object('bearer', coalesce(v_old.bearer, 'year'), 'employee_id', v_old.employee_id, 'partner_id', v_old.partner_id,
                                     'mode', v_old.mode, 'monthly', v_old.monthly,
                                     'who', coalesce((SELECT name FROM employees WHERE id = v_old.employee_id), (SELECT name FROM equity_partners WHERE id = v_old.partner_id)));
      IF coalesce(v_p->>'bearer', '') NOT IN ('year', 'prior', 'employee', 'partner') THEN RAISE EXCEPTION 'اختر من يتحمل الفرق'; END IF;
      IF v_p->>'bearer' = 'employee' THEN
        IF NOT EXISTS (SELECT 1 FROM employees e WHERE e.id = (v_p->>'employee_id')::uuid AND e.tenant_id = s.tenant_id) THEN RAISE EXCEPTION 'اختر الموظف'; END IF;
        IF coalesce(v_p->>'mode', '') NOT IN ('advance', 'penalty') THEN RAISE EXCEPTION 'اختر: سلفة بأقساط أو جزاء مرة واحدة'; END IF;
        IF v_p->>'mode' = 'advance' AND coalesce((v_p->>'monthly')::numeric, 0) <= 0 THEN RAISE EXCEPTION 'اكتب القسط الشهري'; END IF;
      ELSIF v_p->>'bearer' = 'partner' THEN
        IF NOT EXISTS (SELECT 1 FROM equity_partners q WHERE q.id = (v_p->>'partner_id')::uuid AND q.tenant_id = s.tenant_id AND q.is_active) THEN RAISE EXCEPTION 'اختر الشريك'; END IF;
        IF coalesce(v_p->>'mode', '') NOT IN ('advance', 'penalty') THEN RAISE EXCEPTION 'اختر: سلفة تُخصم من أرباحه أو خصم مرة واحدة من أرباحه'; END IF;
      END IF;
      v_after := jsonb_build_object('bearer', v_p->>'bearer',
        'employee_id', CASE WHEN v_p->>'bearer' = 'employee' THEN v_p->>'employee_id' END,
        'partner_id', CASE WHEN v_p->>'bearer' = 'partner' THEN v_p->>'partner_id' END,
        'mode', CASE WHEN v_p->>'bearer' IN ('employee', 'partner') THEN v_p->>'mode' END,
        'monthly', CASE WHEN v_p->>'bearer' = 'employee' AND v_p->>'mode' = 'advance' THEN round((v_p->>'monthly')::numeric, 2) END,
        'who', coalesce((SELECT name FROM employees WHERE id = CASE WHEN v_p->>'bearer' = 'employee' THEN (v_p->>'employee_id')::uuid END),
                        (SELECT name FROM equity_partners WHERE id = CASE WHEN v_p->>'bearer' = 'partner' THEN (v_p->>'partner_id')::uuid END)));
    ELSIF p_kind = 'value' THEN
      SELECT o.approved, o.gap_to, o.real_value INTO v_old FROM count_value_overrides o WHERE o.session_id = p_session AND o.code = p_code;
      v_real := public._count_item_value(p_session, p_code);
      v_before := jsonb_build_object('real', v_real, 'approved', v_old.approved, 'gap_to', v_old.gap_to);
      IF v_p->>'approved' IS NOT NULL THEN
        IF coalesce(v_p->>'gap_to', '') NOT IN ('year', 'prior') THEN RAISE EXCEPTION 'اختر الفرق بين القيمتين يروح على السنة الحالية أم أرباح السنوات السابقة'; END IF;
        IF v_real <= 0 THEN RAISE EXCEPTION 'الصنف ليس فيه فرق بقيمة'; END IF;
        IF (v_p->>'approved')::numeric < 0 OR round((v_p->>'approved')::numeric, 2) > v_real THEN
          RAISE EXCEPTION 'القيمة المعتمدة من 0 حتى القيمة الحقيقية (%)', to_char(v_real, 'FM999,999,990.00');
        END IF;
      ELSIF v_old.approved IS NULL THEN RAISE EXCEPTION 'الصنف بقيمته الحقيقية بالفعل';
      END IF;
      v_after := jsonb_build_object('real', v_real, 'approved', round((v_p->>'approved')::numeric, 2), 'gap_to', v_p->>'gap_to');
    ELSIF p_kind IN ('move', 'transfer') THEN
      v_before := jsonb_build_object('system', i.system_quantity, 'actual', i.actual_quantity, 'difference', i.difference);
    ELSE
      IF nullif(btrim(coalesce(v_p->>'note', '')), '') IS NULL AND v_reason IS NULL THEN RAISE EXCEPTION 'اكتب الملاحظة'; END IF;
      v_after := jsonb_build_object('note', btrim(coalesce(v_p->>'note', v_reason)));
    END IF;

    -- the numbers move only with «له تأثير»
    IF v_impact THEN
      IF p_kind IN ('qty', 'link') THEN
        v_doc := public._count_next_doc(p_session);
        IF p_kind = 'qty' THEN
          v_line := public._count_edit_line(i.id, v_new, NULL, v_at, v_day, v_doc, v_reason);
        ELSE
          v_line := public._count_edit_line(i.id, NULL, i.system_quantity + d.effect, v_at, v_day, v_doc, v_reason || ' (ربط ' || coalesce(d.doc_number, '') || ')');
          DELETE FROM inventory_item_doc_normals WHERE item_id = i.id AND kind = d.kind AND doc_id = d.doc_id;
          INSERT INTO inventory_item_doc_links (tenant_id, session_id, item_id, kind, doc_id, doc_number, effect, created_by)
          VALUES (s.tenant_id, s.id, i.id, d.kind, d.doc_id, d.doc_number, d.effect, auth.uid());
        END IF;
        IF v_day < v_today THEN v_recost := public.recost_product_sales(ARRAY[i.product_id], v_at); END IF;
      ELSIF p_kind = 'move' THEN
        v_line := public._count_edit_move(p_session, i.id, v_p, v_at, v_day, coalesce(v_reason, '-'));
        v_doc := v_line->>'doc'; v_after := v_line->'after'; v_recost := v_line->'recost';
      ELSIF p_kind = 'transfer' THEN
        v_line := public._count_edit_transfer(p_session, i.id, v_p, v_at, v_day, coalesce(v_reason, '-'));
        v_doc := v_line->>'doc'; v_after := v_line->'after'; v_recost := v_line->'recost';
      ELSIF p_kind = 'bearer' THEN
        IF EXISTS (SELECT 1 FROM count_bearers WHERE session_id = p_session AND code = p_code) THEN
          UPDATE count_bearers SET bearer = v_after->>'bearer', employee_id = (v_after->>'employee_id')::uuid, partner_id = (v_after->>'partner_id')::uuid,
                 mode = v_after->>'mode', monthly = (v_after->>'monthly')::numeric
           WHERE session_id = p_session AND code = p_code;
        ELSE
          INSERT INTO count_bearers (tenant_id, session_id, code, bearer, employee_id, partner_id, mode, monthly, created_by)
          VALUES (s.tenant_id, p_session, p_code, v_after->>'bearer', (v_after->>'employee_id')::uuid, (v_after->>'partner_id')::uuid,
                  v_after->>'mode', (v_after->>'monthly')::numeric, auth.uid());
        END IF;
      ELSIF p_kind = 'value' THEN
        IF v_after->>'approved' IS NULL THEN
          DELETE FROM count_value_overrides WHERE session_id = p_session AND code = p_code;
        ELSE
          INSERT INTO count_value_overrides AS o (tenant_id, session_id, code, real_value, approved, reason, gap_to, created_by)
          VALUES (s.tenant_id, p_session, p_code, v_real, (v_after->>'approved')::numeric, v_reason, v_after->>'gap_to', auth.uid())
          ON CONFLICT (session_id, code) DO UPDATE SET real_value = EXCLUDED.real_value, approved = EXCLUDED.approved, reason = EXCLUDED.reason,
            gap_to = EXCLUDED.gap_to, created_by = EXCLUDED.created_by, created_at = now();
        END IF;
      END IF;
      v_rb := public._count_rebearer(p_session, v_day, coalesce(v_doc, v_base));
    END IF;

    v_res := jsonb_build_object('kind', p_kind, 'impact', v_impact, 'doc', v_doc, 'effect_date', v_day, 'before', v_before, 'after', v_after,
                                'line', v_line, 'bearers', v_rb, 'recost', v_recost);
    IF p_preview THEN RAISE EXCEPTION USING ERRCODE = 'CEAPV', MESSAGE = v_res::text; END IF;
  EXCEPTION WHEN SQLSTATE 'CEAPV' THEN
    PERFORM set_config('app.count_preview', '', true);
    RETURN SQLERRM::jsonb;
  END;

  INSERT INTO count_edits (tenant_id, session_id, code, product_name, kind, impact, before, after, reason, effect_date, count_session_id,
                           doc_number, adjustment_id, result, created_by)
  VALUES (s.tenant_id, p_session, p_code, i.product_name, p_kind, v_impact, v_before, v_after, coalesce(v_reason, v_after->>'note'),
          CASE WHEN v_impact THEN v_day END, CASE WHEN v_impact THEN coalesce(p_count_session, p_session) END, v_doc, (v_line->>'adjustment_id')::uuid,
          jsonb_build_object('line', v_line, 'bearers', v_rb, 'recost', v_recost), auth.uid())
  RETURNING id INTO v_id;
  RETURN v_res || jsonb_build_object('id', v_id);
END $function$;

-- 6) the log for the page: the owner's log («للعلم بس») for the owner only --------------------------------------------------
CREATE OR REPLACE FUNCTION public.count_edits_of(p_session uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'code', e.code, 'name', e.product_name, 'kind', e.kind, 'impact', e.impact,
           'before', e.before, 'after', e.after, 'reason', e.reason, 'effect_date', e.effect_date, 'count_session_id', e.count_session_id,
           'doc', e.doc_number, 'by', coalesce(p.name, p.username), 'at', e.created_at) ORDER BY e.created_at DESC), '[]'::jsonb)
    FROM count_edits e LEFT JOIN profiles p ON p.id = e.created_by
   WHERE e.session_id = p_session AND e.tenant_id = public.current_tenant_id()
     AND (e.impact OR public._count_is_owner(e.tenant_id));
$function$;

REVOKE ALL ON FUNCTION public.count_edit_after_approval(uuid, text, text, jsonb, boolean, date, uuid, text, boolean), public.count_edits_of(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_edit_after_approval(uuid, text, text, jsonb, boolean, date, uuid, text, boolean), public.count_edits_of(uuid) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('count_edit_after_approval', '0408', 'تعديل جرد معتمد — المالك: كمية / ربط مستند / من يتحمل / القيمة المعتمدة / ملاحظة'),
  ('count_edits_of', '0408', 'سجل تعديلات الجرد بعد الاعتماد — سجل المالك للمالك فقط')
ON CONFLICT (function_name) DO NOTHING;

-- 7) «إلغاء الجرد»: the edits' own stock documents are not «حركة بعد الاعتماد» (their entries are reversed with the rest) -----
DO $patch$
DECLARE d text; v_old text := $q$     WHERE sa.branch_id = v_sess.branch_id AND sa.created_at > v_sess.approved_at$q$;
BEGIN
  d := pg_get_functiondef('public.cancel_inventory_session(uuid,text)'::regprocedure);
  IF position(v_old IN d) = 0 THEN RAISE EXCEPTION '0408: cancel_inventory_session body changed — patch by hand'; END IF;
  d := replace(d, v_old, v_old || $q$
       AND NOT EXISTS (SELECT 1 FROM public.count_edits ce WHERE ce.adjustment_id = sa.id)$q$);
  EXECUTE d;
END $patch$;
