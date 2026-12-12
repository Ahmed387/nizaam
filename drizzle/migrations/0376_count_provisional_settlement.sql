-- 0376 «تسوية مؤقتة» للجرد (owner 2026-12-12 «زرار تسوية مؤقت بيعمل تسوية فعلية … ارجعلها تاني واقوله تاكيد نهائي ولا هعدل»,
-- «(أ) يرجّع عادي والمخزن يبقى −1»، «الزرار للمالك بس»).
-- A provisional settlement IS the approval of the count (quantities, batches, «فروقات الجرد» entry) — only marked
-- `provisional` so the owner comes back to it: «تأكيد نهائي» (nothing moves, the mark goes) or «تعديل الجرد» (everything
-- the approval did is put back and the count opens again for editing). «تعديل الجرد» never refuses because pieces were sold
-- meanwhile: the item goes below zero and the owner is told which items.

ALTER TABLE public.inventory_sessions
  ADD COLUMN IF NOT EXISTS provisional boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS provisional_at timestamptz,
  ADD COLUMN IF NOT EXISTS provisional_by uuid,
  ADD COLUMN IF NOT EXISTS finalized_at timestamptz,
  ADD COLUMN IF NOT EXISTS reopened_at timestamptz;

-- «تعديل الجرد» may take an item below zero even in a branch that does not allow negative stock (owner's answer أ)
CREATE OR REPLACE FUNCTION public.guard_product_negative_qty()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
BEGIN
  IF NEW.quantity < 0 AND coalesce(current_setting('app.count_reopen', true), '') <> '1'
     AND NOT public.branch_allows_negative_stock(NEW.branch_id) THEN
    RAISE EXCEPTION 'رصيد % لا يمكن أن يكون بالسالب في هذا الفرع', NEW.name USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public._count_is_owner(p_tenant uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT auth.uid() IS NOT NULL AND p_tenant = public.current_tenant_id() AND (
    EXISTS (SELECT 1 FROM tenants t WHERE t.id = p_tenant AND t.owner_user_id = auth.uid())
    OR EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = auth.uid() AND ur.role = 'owner' AND ur.tenant_id = p_tenant));
$function$;
REVOKE ALL ON FUNCTION public._count_is_owner(uuid) FROM PUBLIC, anon, authenticated;

-- 1) «تسوية مؤقتة»: approve the count now, marked provisional, with a notice to the owners
CREATE OR REPLACE FUNCTION public.count_settle_provisional(p_session uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s public.inventory_sessions; v_branch text; u record;
BEGIN
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session;
  IF s.id IS NULL THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  IF NOT public._count_is_owner(s.tenant_id) THEN RAISE EXCEPTION 'التسوية المؤقتة متاحة لمالك الشركة فقط'; END IF;
  PERFORM public.approve_inventory_session(p_session);
  UPDATE inventory_sessions SET provisional = true, provisional_at = now(), provisional_by = auth.uid(), finalized_at = NULL
   WHERE id = p_session;
  SELECT name INTO v_branch FROM branches WHERE id = s.branch_id;
  FOR u IN SELECT t.owner_user_id AS uid FROM tenants t WHERE t.id = s.tenant_id AND t.owner_user_id IS NOT NULL
           UNION SELECT ur.user_id FROM user_roles ur WHERE ur.role = 'owner' AND ur.tenant_id = s.tenant_id LOOP
    INSERT INTO notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
    VALUES (s.tenant_id, u.uid, 'تسوية جرد مؤقتة تنتظر قرارك',
            'تمت تسوية جرد ' || coalesce(v_branch, 'الفرع') || ' تسوية مؤقتة: الكميات تعدّلت وفروقات الجرد سُجّلت. ارجع إليها واختر «تأكيد نهائي» أو «تعديل الجرد».',
            'count_provisional', '/admin/inbox?cat=count_provisional', 'inventory_session', p_session);
  END LOOP;
  RETURN jsonb_build_object('session', p_session, 'provisional', true);
END $function$;

-- 2) what waits for the owner (the side tab, the inbox). Anybody else gets an empty list.
CREATE OR REPLACE FUNCTION public.count_provisional_list()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_tenant uuid := public.current_tenant_id();
BEGIN
  IF v_tenant IS NULL OR NOT public._count_is_owner(v_tenant) THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(x ORDER BY x.provisional_at) FROM (
      SELECT s.id, s.branch_id, b.name AS branch, s.provisional_at, s.approved_at,
             (SELECT count(*) FROM inventory_adjustments a WHERE a.session_id = s.id) AS items,
             coalesce((SELECT sum(l.debit) FROM journal_entries e JOIN journal_entry_lines l ON l.entry_id = e.id
                        JOIN chart_of_accounts c ON c.id = l.account_id
                       WHERE e.source_type = 'inventory_session' AND e.source_id = s.id AND e.status = 'posted' AND c.code = '5600'), 0) AS shortage,
             coalesce((SELECT sum(l.credit) FROM journal_entries e JOIN journal_entry_lines l ON l.entry_id = e.id
                        JOIN chart_of_accounts c ON c.id = l.account_id
                       WHERE e.source_type = 'inventory_session' AND e.source_id = s.id AND e.status = 'posted' AND c.code = '4300'), 0) AS surplus,
             -- items of the settlement sold after it: «تعديل الجرد» may take these below zero
             (SELECT count(DISTINCT ii.product_id) FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
               WHERE i.branch_id = s.branch_id AND i.created_at > s.approved_at AND i.status <> 'cancelled'
                 AND ii.product_id IN (SELECT a.product_id FROM inventory_adjustments a WHERE a.session_id = s.id)) AS sold_after
        FROM inventory_sessions s JOIN branches b ON b.id = s.branch_id
       WHERE s.tenant_id = v_tenant AND s.provisional AND s.status = 'closed'
    ) x), '[]'::jsonb);
END $function$;

-- 3) «تأكيد نهائي»
CREATE OR REPLACE FUNCTION public.count_provisional_confirm(p_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s public.inventory_sessions;
BEGIN
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  IF NOT public._count_is_owner(s.tenant_id) THEN RAISE EXCEPTION 'التأكيد النهائي متاح لمالك الشركة فقط'; END IF;
  IF NOT s.provisional OR s.status <> 'closed' THEN RAISE EXCEPTION 'هذه التسوية ليست مؤقتة'; END IF;
  UPDATE inventory_sessions SET provisional = false, finalized_at = now() WHERE id = p_session;
  UPDATE notifications SET is_read = true WHERE related_entity = 'inventory_session' AND related_entity_id = p_session AND type = 'count_provisional';
END $function$;

-- 4) «تعديل الجرد»: put back everything the provisional settlement did and open the count for editing
CREATE OR REPLACE FUNCTION public.count_provisional_reopen(p_session uuid, p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  s public.inventory_sessions; a record; m record; e record; b record; u record;
  v_cur integer; v_new integer; v_adj uuid; v_num text; v_rem numeric; v_take numeric; v_sum numeric; v_target numeric;
  v_neg jsonb := '[]'::jsonb; v_total numeric := 0; v_new_entry uuid; v_day date; v_branch text; v_name text; v_items int := 0; v_touched uuid[] := '{}';
BEGIN
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  IF NOT public._count_is_owner(s.tenant_id) THEN RAISE EXCEPTION 'تعديل التسوية المؤقتة متاح لمالك الشركة فقط'; END IF;
  IF NOT s.provisional OR s.status <> 'closed' THEN RAISE EXCEPTION 'هذه التسوية ليست مؤقتة — التسوية النهائية تُلغى من «إلغاء الجرد»'; END IF;

  PERFORM set_config('app.stocktake_apply', 'on', true);
  PERFORM set_config('app.count_reopen', '1', true);
  v_num := 'JRDR-' || to_char(clock_timestamp() AT TIME ZONE 'Africa/Cairo', 'YYYYMMDDHH24MISSMS');
  INSERT INTO stock_adjustments (branch_id, adjustment_number, reason, notes, created_by, tenant_id)
  VALUES (s.branch_id, v_num, 'عكس تسوية جرد مؤقتة', coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'تعديل الجرد بعد تسوية مؤقتة'), auth.uid(), s.tenant_id)
  RETURNING id INTO v_adj;

  -- quantities back (below zero when pieces were sold meanwhile — owner's answer أ)
  FOR a IN SELECT ia.product_id, sum(ia.adjustment_amount)::int AS amount FROM inventory_adjustments ia
            WHERE ia.session_id = p_session GROUP BY ia.product_id LOOP
    SELECT coalesce(quantity, 0), name INTO v_cur, v_name FROM products WHERE id = a.product_id FOR UPDATE;
    IF v_cur IS NULL OR a.amount = 0 THEN CONTINUE; END IF;
    v_new := v_cur - a.amount;
    PERFORM public.stock_mv_ctx('adjustment', 'inventory_session', p_session, a.product_id, now());
    UPDATE products SET quantity = v_new WHERE id = a.product_id;
    INSERT INTO stock_adjustment_items (adjustment_id, product_id, product_name, system_quantity, actual_quantity, difference, unit_cost)
    VALUES (v_adj, a.product_id, v_name, v_cur, v_new, -a.amount, 0);
    v_items := v_items + 1;
    IF v_new < 0 THEN v_neg := v_neg || jsonb_build_object('product_id', a.product_id, 'name', v_name, 'quantity', v_new); END IF;
  END LOOP;

  -- batches back: a surplus batch nobody touched goes away; a touched one loses what is left of it; a shortage is given back
  FOR m IN SELECT * FROM inventory_count_batch_moves WHERE session_id = p_session ORDER BY created_at DESC LOOP
    IF m.created_batch THEN
      SELECT quantity_remaining INTO v_rem FROM product_batches WHERE id = m.batch_id FOR UPDATE;
      IF v_rem IS NULL THEN CONTINUE; END IF;
      IF v_rem >= m.delta THEN DELETE FROM product_batches WHERE id = m.batch_id;
      ELSE UPDATE product_batches SET quantity_remaining = 0 WHERE id = m.batch_id; v_touched := v_touched || m.product_id; END IF;
    ELSE
      UPDATE product_batches SET quantity_remaining = quantity_remaining - m.delta WHERE id = m.batch_id;
    END IF;
  END LOOP;
  DELETE FROM inventory_count_batch_moves WHERE session_id = p_session;
  -- the batches hold what is on the shelf: Σ remaining = greatest(quantity, 0) (rule 0187), taken oldest first
  FOR a IN SELECT DISTINCT ia.product_id FROM inventory_adjustments ia WHERE ia.session_id = p_session
            AND (ia.product_id = ANY (v_touched) OR EXISTS (SELECT 1 FROM products p WHERE p.id = ia.product_id AND p.quantity < 0)) LOOP
    SELECT greatest(coalesce(quantity, 0), 0) INTO v_target FROM products WHERE id = a.product_id;
    SELECT coalesce(sum(quantity_remaining), 0) INTO v_sum FROM product_batches WHERE product_id = a.product_id AND branch_id = s.branch_id;
    v_take := v_sum - v_target;
    IF v_take > 0 THEN
      FOR b IN SELECT id, quantity_remaining FROM product_batches WHERE product_id = a.product_id AND branch_id = s.branch_id AND quantity_remaining > 0
                ORDER BY effective_at ASC, created_at ASC, id ASC FOR UPDATE LOOP
        EXIT WHEN v_take <= 0;
        UPDATE product_batches SET quantity_remaining = quantity_remaining - least(b.quantity_remaining, v_take) WHERE id = b.id;
        v_take := v_take - least(b.quantity_remaining, v_take);
      END LOOP;
    END IF;
  END LOOP;

  -- «فروقات الجرد» entry reversed on ITS day (a closed period → the first open day)
  FOR e IN SELECT * FROM journal_entries WHERE tenant_id = s.tenant_id AND source_type = 'inventory_session'
              AND source_id = p_session AND status = 'posted' AND reversed_by IS NULL LOOP
    v_day := public.ledger_effective_date(s.tenant_id, e.entry_date);
    INSERT INTO journal_entries (tenant_id, branch_id, entry_number, entry_date, description, source_type, source_id, status, total_debit, total_credit)
    VALUES (s.tenant_id, e.branch_id, 'JRDX-' || to_char(clock_timestamp() AT TIME ZONE 'Africa/Cairo', 'YYYYMMDDHH24MISSMS'), v_day,
            'عكس قيد فروقات جرد (تسوية مؤقتة) — ' || e.entry_number, 'inventory_session_reversal', p_session, 'posted', e.total_debit, e.total_credit)
    RETURNING id INTO v_new_entry;
    INSERT INTO journal_entry_lines (tenant_id, entry_id, account_id, debit, credit, description, line_order)
    SELECT s.tenant_id, v_new_entry, l.account_id, l.credit, l.debit, 'عكس: ' || coalesce(l.description, ''), l.line_order
      FROM journal_entry_lines l WHERE l.entry_id = e.id;
    UPDATE journal_entries SET status = 'reversed', reversed_by = v_new_entry WHERE id = e.id;
    v_total := v_total + coalesce(e.total_debit, 0);
  END LOOP;

  INSERT INTO audit_log (user_id, user_name, branch_id, action, entity, entity_id, details, tenant_id)
  VALUES (auth.uid(), coalesce((SELECT coalesce(name, username) FROM profiles WHERE id = auth.uid()), 'مستخدم'), s.branch_id, 'reopen', 'inventory_session', p_session::text,
          jsonb_build_object('reason', p_reason, 'reverted_value', v_total, 'items', v_items, 'negative', v_neg, 'approved_at', s.approved_at,
            'adjustments', (SELECT jsonb_agg(jsonb_build_object('product_id', product_id, 'amount', adjustment_amount, 'reason', reason)) FROM inventory_adjustments WHERE session_id = p_session)),
          s.tenant_id);
  -- the count will be approved again: its old applied differences must not be counted twice
  DELETE FROM inventory_adjustments WHERE session_id = p_session;

  UPDATE inventory_sessions
     SET status = 'reviewing', provisional = false, reopened_at = now(), approved_by = NULL, approved_at = NULL, closed_at = NULL,
         notes = concat_ws(E'\n', notes, '[رجعت للتعديل بعد تسوية مؤقتة] ' || coalesce(nullif(btrim(coalesce(p_reason, '')), ''), ''))
   WHERE id = p_session;
  UPDATE notifications SET is_read = true WHERE related_entity = 'inventory_session' AND related_entity_id = p_session AND type = 'count_provisional';

  IF jsonb_array_length(v_neg) > 0 THEN
    SELECT name INTO v_branch FROM branches WHERE id = s.branch_id;
    FOR u IN SELECT t.owner_user_id AS uid FROM tenants t WHERE t.id = s.tenant_id AND t.owner_user_id IS NOT NULL
             UNION SELECT ur.user_id FROM user_roles ur WHERE ur.role = 'owner' AND ur.tenant_id = s.tenant_id LOOP
      INSERT INTO notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
      VALUES (s.tenant_id, u.uid, 'أصناف أصبحت بالسالب بعد تعديل التسوية المؤقتة',
              jsonb_array_length(v_neg)::text || ' صنف في ' || coalesce(v_branch, 'الفرع') || ' بِيع منه بعد التسوية المؤقتة فأصبح رصيده بالسالب: ' ||
              (SELECT string_agg((x->>'name') || ' (' || (x->>'quantity') || ')', '، ') FROM jsonb_array_elements(v_neg) x) || '. راجعها في الجرد.',
              'general', '/branch/' || s.branch_id::text || '/inventory-count/' || p_session::text || '/review', 'inventory_session', p_session);
    END LOOP;
  END IF;
  PERFORM set_config('app.count_reopen', '', true);
  PERFORM set_config('app.stocktake_apply', 'off', true);
  RETURN jsonb_build_object('session', p_session, 'items', v_items, 'reverted_value', v_total, 'negative', v_neg);
END $function$;

REVOKE ALL ON FUNCTION public.count_settle_provisional(uuid), public.count_provisional_list(), public.count_provisional_confirm(uuid),
  public.count_provisional_reopen(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_settle_provisional(uuid), public.count_provisional_list(), public.count_provisional_confirm(uuid),
  public.count_provisional_reopen(uuid, text) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('count_settle_provisional', '0376', 'تسوية جرد مؤقتة — المالك'),
  ('count_provisional_list', '0376', 'التسويات المؤقتة المنتظرة — المالك'),
  ('count_provisional_confirm', '0376', 'تأكيد نهائي لتسوية مؤقتة — المالك'),
  ('count_provisional_reopen', '0376', 'تعديل الجرد بعد تسوية مؤقتة — المالك')
ON CONFLICT DO NOTHING;

-- a final cancel of a count that is still provisional goes through «تعديل الجرد», never both
DO $$
DECLARE d text; d0 text;
BEGIN
  d := pg_get_functiondef('public.cancel_inventory_session(uuid,text)'::regprocedure); d0 := d;
  d := replace(d, $a$  IF v_sess.status <> 'closed' OR v_sess.approved_at IS NULL THEN$a$,
    $b$  IF v_sess.provisional THEN
    RAISE EXCEPTION 'هذا الجرد تسويته مؤقتة — اختر «تأكيد نهائي» أو «تعديل الجرد» أولاً';
  END IF;
  IF v_sess.status <> 'closed' OR v_sess.approved_at IS NULL THEN$b$);
  IF d = d0 THEN RAISE EXCEPTION '0376: cancel_inventory_session text not found'; END IF;
  EXECUTE d;
END $$;
