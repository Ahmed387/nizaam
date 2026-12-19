-- 0416 «مسح الجرد» + «إلغاء الجرد» في قائمة الإجراءات + «الجرود النشطة / الملغاة» (owner «نفذ» 2026-12-19):
--   مسح الجرد  = an APPROVED count (final or provisional), owner only, EVEN when sales / purchases happened on its items after the
--                approval: only what the approval did is taken back (quantities by its difference, may go below zero; its
--                «فروقات الجرد» entries reversed on their day; advances / penalties / bonuses / partner rows of «على مَن يقع الفرق»
--                cancelled). What a salary or a profit distribution already paid is given back in the other direction:
--                  employee advance, P deducted → the rest cancelled, P back to him as a bonus with this month's salary
--                                                  (Dr 1450 P / Cr 5200 P, so the bonus adds no expense);
--                  employee penalty paid P      → a bonus P with this month's salary;
--                  employee bonus paid B        → a penalty B with this month's salary;
--                  partner advance, P deducted   → the rest cancelled, P added back to his profit (profit_share, Dr 1400 / Cr 3850).
--                The screen warns twice before: «فيه عمليات حصلت على الجرد ده» (the list), then «راجع قبل التنفيذ» (the dry run).
--   إلغاء الجرد = a count not approved yet (as before: the manager too); the one who opened it is told in the bell.
--   Both keep who / when / why (cancelled_at, cancelled_by, cancel_reason, cancel_kind) for the «الجرود الملغاة» tab.

ALTER TABLE public.inventory_sessions
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_by uuid,
  ADD COLUMN IF NOT EXISTS cancel_reason text,
  ADD COLUMN IF NOT EXISTS cancel_kind text;
DO $c$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_sessions_cancel_kind_check') THEN
    ALTER TABLE public.inventory_sessions ADD CONSTRAINT inventory_sessions_cancel_kind_check CHECK (cancel_kind IS NULL OR cancel_kind IN ('cancelled', 'deleted'));
  END IF;
END $c$;
-- the counts cancelled before: who and when from the audit log when it has it
UPDATE public.inventory_sessions s SET cancel_kind = 'cancelled',
       cancelled_at = (SELECT max(l.created_at) FROM public.audit_log l WHERE l.entity = 'inventory_session' AND l.entity_id = s.id::text AND l.action = 'cancel'),
       cancelled_by = (SELECT l.user_id FROM public.audit_log l WHERE l.entity = 'inventory_session' AND l.entity_id = s.id::text AND l.action = 'cancel' ORDER BY l.created_at DESC LIMIT 1)
 WHERE s.status = 'cancelled' AND s.cancel_kind IS NULL;

-- «إلغاء الجرد» (open count): who / when / why + the bell of the one who opened it
CREATE OR REPLACE FUNCTION public.cancel_open_inventory_session(p_session uuid, p_reason text DEFAULT NULL::text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s public.inventory_sessions; v_who text; v_branch text;
BEGIN
  s := public.inv_count_session_for(p_session, 'stock_count.update');
  IF s.status NOT IN ('counting', 'reviewing', 'pending_approval') THEN RAISE EXCEPTION 'هذا الجرد ليس مفتوحًا'; END IF;
  UPDATE inventory_sessions
     SET status = 'cancelled', cancel_kind = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
         cancel_reason = nullif(btrim(coalesce(p_reason, '')), ''),
         notes = concat_ws(E'\n', notes, '[أُلغي قبل الاعتماد] ' || coalesce(nullif(btrim(p_reason), ''), ''))
   WHERE id = p_session;
  IF s.created_by IS NOT NULL AND s.created_by IS DISTINCT FROM auth.uid() THEN
    SELECT coalesce(name, username, 'المالك') INTO v_who FROM profiles WHERE id = auth.uid();
    SELECT name INTO v_branch FROM branches WHERE id = s.branch_id;
    INSERT INTO notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
    VALUES (s.tenant_id, s.created_by, 'تم إلغاء جرد فتحته',
            coalesce(v_who, 'المالك') || ' ألغى جرد ' || coalesce(v_branch, 'الفرع') || ' الذي فتحته يوم '
              || to_char(s.created_at AT TIME ZONE 'Africa/Cairo', 'DD/MM/YYYY') || '.'
              || CASE WHEN nullif(btrim(coalesce(p_reason, '')), '') IS NOT NULL THEN ' السبب: ' || btrim(p_reason) ELSE '' END,
            'general', '/branch/' || s.branch_id::text || '/inventory-count', 'inventory_session', p_session);
  END IF;
END $function$;

-- the bearers of an approved count taken back; what a salary / distribution already paid is given back the other way
CREATE OR REPLACE FUNCTION public._count_undo_bearers_paid(p_session uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s public.inventory_sessions; b record; v_paid numeric; v_name text; v_month text; v_day date; v_lines jsonb := '[]'::jsonb;
  v_out jsonb := '[]'::jsonb; v_amount numeric; v_branch text;
BEGIN
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session;
  v_day := (now() AT TIME ZONE 'Africa/Cairo')::date;
  v_month := to_char(v_day, 'YYYY-MM');
  SELECT name INTO v_branch FROM branches WHERE id = s.branch_id;
  FOR b IN SELECT * FROM count_bearers WHERE session_id = p_session AND applied IS NOT NULL LOOP
    IF b.applied ? 'advance_id' THEN
      SELECT a.amount - coalesce(a.remaining, 0) INTO v_paid FROM advances a WHERE a.id = (b.applied->>'advance_id')::uuid AND a.status <> 'cancelled';
      v_paid := greatest(round(coalesce(v_paid, 0), 2),
                         round(coalesce((SELECT sum(p.amount) FROM advance_payments p WHERE p.advance_id = (b.applied->>'advance_id')::uuid), 0), 2));
      SELECT name INTO v_name FROM employees WHERE id = b.employee_id;
      UPDATE advances SET status = 'cancelled', remaining = 0, cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = 'مسح الجرد'
       WHERE id = (b.applied->>'advance_id')::uuid AND status <> 'cancelled';
      IF v_paid > 0.005 THEN
        INSERT INTO employee_adjustments (tenant_id, branch_id, employee_id, month, entry_date, kind, amount, reason, status, created_by)
        VALUES (s.tenant_id, s.branch_id, b.employee_id, v_month, v_day, 'bonus', v_paid,
                'استرداد ما خُصم من سلفة عجز جرد ' || coalesce(v_branch, '') || ' (سند ' || coalesce(b.applied->>'doc', '') || ') — مُسح الجرد', 'active', auth.uid());
        v_lines := v_lines || jsonb_build_array(
          jsonb_build_object('account_id', public.ensure_account(s.tenant_id, '1450', 'Employee Advances', 'asset'::account_type), 'debit', v_paid, 'credit', 0,
                             'description', 'ما خُصم من سلفة عجز الجرد يرجع لـ' || coalesce(v_name, 'الموظف')),
          jsonb_build_object('account_id', public.ensure_account(s.tenant_id, '5200', 'Salaries Expense', 'expense'::account_type), 'debit', 0, 'credit', v_paid,
                             'description', 'يقابل مكافأة الاسترداد مع المرتب — لا مصروف'));
        v_out := v_out || jsonb_build_object('kind', 'advance_refund', 'who', v_name, 'doc', b.applied->>'doc', 'amount', v_paid,
                                             'text', 'سلفة عجز الجرد على ' || coalesce(v_name, 'الموظف') || ' (سند ' || coalesce(b.applied->>'doc', '') || ') خُصم منها '
                                                     || to_char(v_paid, 'FM999,999,990.00') || ' — يُلغى باقيها، ويُرد المخصوم مكافأة مع مرتب ' || v_month);
      ELSE
        v_out := v_out || jsonb_build_object('kind', 'advance_cancel', 'who', v_name, 'doc', b.applied->>'doc', 'amount', (b.applied->>'amount')::numeric,
                                             'text', 'سلفة عجز الجرد على ' || coalesce(v_name, 'الموظف') || ' (سند ' || coalesce(b.applied->>'doc', '') || ') تُلغى');
      END IF;
    END IF;
    IF b.applied ? 'adjustment_id' THEN
      SELECT name INTO v_name FROM employees WHERE id = b.employee_id;
      IF EXISTS (SELECT 1 FROM employee_adjustments a JOIN salaries x ON x.id = a.salary_id AND x.status = 'active' WHERE a.id = (b.applied->>'adjustment_id')::uuid) THEN
        SELECT amount INTO v_amount FROM employee_adjustments WHERE id = (b.applied->>'adjustment_id')::uuid;
        INSERT INTO employee_adjustments (tenant_id, branch_id, employee_id, month, entry_date, kind, amount, reason, status, created_by)
        VALUES (s.tenant_id, s.branch_id, b.employee_id, v_month, v_day, 'bonus', v_amount,
                'استرداد جزاء عجز جرد ' || coalesce(v_branch, '') || ' (سند ' || coalesce(b.applied->>'doc', '') || ') — مُسح الجرد', 'active', auth.uid());
        v_out := v_out || jsonb_build_object('kind', 'penalty_refund', 'who', v_name, 'doc', b.applied->>'doc', 'amount', v_amount,
                                             'text', 'جزاء عجز الجرد على ' || coalesce(v_name, 'الموظف') || ' (سند ' || coalesce(b.applied->>'doc', '') || ') خُصم من المرتب — يُرد له '
                                                     || to_char(v_amount, 'FM999,999,990.00') || ' مكافأة مع مرتب ' || v_month);
      ELSE
        UPDATE employee_adjustments SET status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = 'مسح الجرد'
         WHERE id = (b.applied->>'adjustment_id')::uuid AND status = 'active';
        v_out := v_out || jsonb_build_object('kind', 'penalty_cancel', 'who', v_name, 'doc', b.applied->>'doc', 'amount', (b.applied->>'amount')::numeric,
                                             'text', 'جزاء عجز الجرد على ' || coalesce(v_name, 'الموظف') || ' (سند ' || coalesce(b.applied->>'doc', '') || ') يُلغى');
      END IF;
    END IF;
    IF b.applied ? 'bonus_id' THEN
      SELECT name INTO v_name FROM employees WHERE id = b.employee_id;
      IF EXISTS (SELECT 1 FROM employee_adjustments a JOIN salaries x ON x.id = a.salary_id AND x.status = 'active' WHERE a.id = (b.applied->>'bonus_id')::uuid) THEN
        SELECT amount INTO v_amount FROM employee_adjustments WHERE id = (b.applied->>'bonus_id')::uuid;
        INSERT INTO employee_adjustments (tenant_id, branch_id, employee_id, month, entry_date, kind, amount, reason, status, created_by)
        VALUES (s.tenant_id, s.branch_id, b.employee_id, v_month, v_day, 'penalty', v_amount,
                'استرجاع مكافأة زيادة جرد ' || coalesce(v_branch, '') || ' (سند ' || coalesce(b.applied->>'bonus_doc', '') || ') — مُسح الجرد', 'active', auth.uid());
        v_out := v_out || jsonb_build_object('kind', 'bonus_back', 'who', v_name, 'doc', b.applied->>'bonus_doc', 'amount', v_amount,
                                             'text', 'مكافأة زيادة الجرد لـ' || coalesce(v_name, 'الموظف') || ' (سند ' || coalesce(b.applied->>'bonus_doc', '') || ') صُرفت — تُخصم منه '
                                                     || to_char(v_amount, 'FM999,999,990.00') || ' جزاء مع مرتب ' || v_month);
      ELSE
        UPDATE employee_adjustments SET status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = 'مسح الجرد'
         WHERE id = (b.applied->>'bonus_id')::uuid AND status = 'active';
        v_out := v_out || jsonb_build_object('kind', 'bonus_cancel', 'who', v_name, 'doc', b.applied->>'bonus_doc', 'amount', (b.applied->>'bonus_amount')::numeric,
                                             'text', 'مكافأة زيادة الجرد لـ' || coalesce(v_name, 'الموظف') || ' (سند ' || coalesce(b.applied->>'bonus_doc', '') || ') تُلغى');
      END IF;
    END IF;
    IF b.applied ? 'partner_advance_id' THEN
      SELECT name INTO v_name FROM equity_partners WHERE id = b.partner_id;
      v_paid := round(coalesce((SELECT sum(x.amount) FROM partner_advance_payments x WHERE x.advance_id = (b.applied->>'partner_advance_id')::uuid AND x.status = 'active'), 0), 2);
      PERFORM set_config('app.partner_money', '1', true);
      UPDATE partner_advances SET status = 'cancelled', remaining_amount = 0, notes = btrim(coalesce(notes, '') || ' أُلغيت مع مسح الجرد')
       WHERE id = (b.applied->>'partner_advance_id')::uuid AND status <> 'cancelled';
      IF v_paid > 0.005 THEN
        INSERT INTO partner_transactions (tenant_id, partner_id, transaction_type, amount, description, month_year, created_by, movement_date, branch_id)
        VALUES (s.tenant_id, b.partner_id, 'profit_share', v_paid,
                'استرداد ما خُصم من سلفة عجز جرد ' || coalesce(v_branch, '') || ' (سند ' || coalesce(b.applied->>'doc', '') || ') — مُسح الجرد', v_month, auth.uid(), v_day, s.branch_id);
        v_lines := v_lines || jsonb_build_array(
          jsonb_build_object('account_id', public.ensure_account(s.tenant_id, '1400', 'Partner Advances', 'asset'::account_type), 'debit', v_paid, 'credit', 0,
                             'description', 'ما خُصم من سلفة عجز الجرد يرجع للشريك ' || coalesce(v_name, '')),
          jsonb_build_object('account_id', public.ensure_account(s.tenant_id, '3850', 'Partners Current Account', 'equity'::account_type), 'debit', 0, 'credit', v_paid,
                             'description', 'يضاف لأرباح ' || coalesce(v_name, 'الشريك')));
        v_out := v_out || jsonb_build_object('kind', 'partner_refund', 'who', v_name, 'doc', b.applied->>'doc', 'amount', v_paid,
                                             'text', 'سلفة عجز الجرد على الشريك ' || coalesce(v_name, '') || ' (سند ' || coalesce(b.applied->>'doc', '') || ') خُصم منها '
                                                     || to_char(v_paid, 'FM999,999,990.00') || ' من توزيع أرباح — يُلغى باقيها، ويُرد المخصوم لأرباحه');
      ELSE
        v_out := v_out || jsonb_build_object('kind', 'partner_advance_cancel', 'who', v_name, 'doc', b.applied->>'doc', 'amount', (b.applied->>'amount')::numeric,
                                             'text', 'سلفة عجز الجرد على الشريك ' || coalesce(v_name, '') || ' (سند ' || coalesce(b.applied->>'doc', '') || ') تُلغى');
      END IF;
      PERFORM set_config('app.partner_money', '', true);
    END IF;
    IF b.applied ? 'partner_tx_id' OR b.applied ? 'credit_tx_id' THEN
      SELECT name INTO v_name FROM equity_partners WHERE id = b.partner_id;
      UPDATE partner_transactions SET is_void = true, cancel_reason = 'مسح الجرد', cancelled_by = auth.uid(), cancelled_at = now()
       WHERE id IN (nullif(b.applied->>'partner_tx_id', '')::uuid, nullif(b.applied->>'credit_tx_id', '')::uuid) AND NOT coalesce(is_void, false);
      v_out := v_out || jsonb_build_object('kind', 'partner_tx_void', 'who', v_name, 'doc', coalesce(b.applied->>'doc', b.applied->>'credit_doc'),
                                           'amount', coalesce((b.applied->>'amount')::numeric, (b.applied->>'credit_amount')::numeric),
                                           'text', CASE WHEN b.applied ? 'credit_tx_id' THEN 'زيادة الجرد المضافة لأرباح ' ELSE 'خصم عجز الجرد من أرباح ' END
                                                   || coalesce(v_name, 'الشريك') || ' يُلغى');
    END IF;
  END LOOP;
  UPDATE count_bearers SET applied = NULL WHERE session_id = p_session;
  IF jsonb_array_length(v_lines) > 0 THEN
    PERFORM public.post_journal_lines(s.tenant_id, v_day, 'مسح جرد — رد ما خُصم أو صُرف', 'inventory_session_reversal', p_session, v_lines, s.branch_id);
  END IF;
  RETURN v_out;
END $function$;

-- «مسح الجرد»: an approved count taken back whole, whatever happened after it; owner only
CREATE OR REPLACE FUNCTION public.count_delete_session(p_session uuid, p_reason text DEFAULT NULL::text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  s public.inventory_sessions; a record; m record; e record; b record;
  v_cur integer; v_new integer; v_adj uuid; v_num text; v_rem numeric; v_take numeric; v_sum numeric; v_target numeric;
  v_neg jsonb := '[]'::jsonb; v_total numeric := 0; v_new_entry uuid; v_day date; v_name text; v_items jsonb := '[]'::jsonb;
  v_touched uuid[] := '{}'; v_people jsonb; v_code text;
BEGIN
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session FOR UPDATE;
  IF s.id IS NULL OR s.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  IF NOT public._count_is_owner(s.tenant_id) THEN RAISE EXCEPTION 'مسح الجرد متاح لصاحب الشركة فقط'; END IF;
  IF s.status <> 'closed' THEN RAISE EXCEPTION 'مسح الجرد للجرد المعتمد فقط — الجرد المفتوح يُلغى من «إلغاء الجرد»'; END IF;

  v_people := public._count_undo_bearers_paid(p_session);
  PERFORM set_config('app.stocktake_apply', 'on', true);
  PERFORM set_config('app.count_reopen', '1', true);
  v_num := 'JRDR-' || to_char(clock_timestamp() AT TIME ZONE 'Africa/Cairo', 'YYYYMMDDHH24MISSMS');
  INSERT INTO stock_adjustments (branch_id, adjustment_number, reason, notes, created_by, tenant_id)
  VALUES (s.branch_id, v_num, 'مسح جرد', coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'مسح الجرد بواسطة المالك'), auth.uid(), s.tenant_id)
  RETURNING id INTO v_adj;

  -- quantities back by what the approval (and its edits) changed; below zero when pieces were sold meanwhile
  FOR a IN SELECT ia.product_id, sum(ia.adjustment_amount)::int AS amount FROM inventory_adjustments ia
            WHERE ia.session_id = p_session GROUP BY ia.product_id LOOP
    SELECT coalesce(quantity, 0), name INTO v_cur, v_name FROM products WHERE id = a.product_id FOR UPDATE;
    IF v_cur IS NULL OR a.amount = 0 THEN CONTINUE; END IF;
    v_new := v_cur - a.amount;
    SELECT i.product_code INTO v_code FROM inventory_session_items i WHERE i.session_id = p_session AND i.product_id = a.product_id LIMIT 1;
    PERFORM public.stock_mv_ctx('adjustment', 'inventory_session', p_session, a.product_id, now());
    UPDATE products SET quantity = v_new WHERE id = a.product_id;
    INSERT INTO stock_adjustment_items (adjustment_id, product_id, product_name, system_quantity, actual_quantity, difference, unit_cost)
    VALUES (v_adj, a.product_id, v_name, v_cur, v_new, -a.amount, 0);
    v_items := v_items || jsonb_build_object('code', v_code, 'name', v_name, 'before', v_cur, 'after', v_new, 'change', -a.amount);
    IF v_new < 0 THEN v_neg := v_neg || jsonb_build_object('code', v_code, 'name', v_name, 'quantity', v_new); END IF;
  END LOOP;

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

  -- every entry of this count reversed on ITS day (a closed period → the first open day)
  FOR e IN SELECT * FROM journal_entries WHERE tenant_id = s.tenant_id AND source_type = 'inventory_session'
              AND source_id = p_session AND status = 'posted' AND reversed_by IS NULL ORDER BY created_at LOOP
    v_day := public.ledger_effective_date(s.tenant_id, e.entry_date);
    INSERT INTO journal_entries (tenant_id, branch_id, entry_number, entry_date, description, source_type, source_id, status, total_debit, total_credit)
    VALUES (s.tenant_id, e.branch_id, 'JRDX-' || to_char(clock_timestamp() AT TIME ZONE 'Africa/Cairo', 'YYYYMMDDHH24MISSUS'), v_day,
            'عكس قيد جرد ممسوح — ' || e.entry_number, 'inventory_session_reversal', p_session, 'posted', e.total_debit, e.total_credit)
    RETURNING id INTO v_new_entry;
    INSERT INTO journal_entry_lines (tenant_id, entry_id, account_id, debit, credit, description, line_order)
    SELECT s.tenant_id, v_new_entry, l.account_id, l.credit, l.debit, 'عكس: ' || coalesce(l.description, ''), l.line_order
      FROM journal_entry_lines l WHERE l.entry_id = e.id;
    UPDATE journal_entries SET status = 'reversed', reversed_by = v_new_entry WHERE id = e.id;
    v_total := v_total + coalesce(e.total_debit, 0);
  END LOOP;

  INSERT INTO audit_log (user_id, user_name, branch_id, action, entity, entity_id, details, tenant_id)
  VALUES (auth.uid(), coalesce((SELECT coalesce(name, username) FROM profiles WHERE id = auth.uid()), 'مستخدم'), s.branch_id, 'delete', 'inventory_session', p_session::text,
          jsonb_build_object('reason', p_reason, 'reverted_value', v_total, 'items', v_items, 'negative', v_neg, 'people', v_people, 'approved_at', s.approved_at,
            'provisional', s.provisional), s.tenant_id);

  UPDATE inventory_sessions
     SET status = 'cancelled', cancel_kind = 'deleted', cancelled_at = now(), cancelled_by = auth.uid(),
         cancel_reason = nullif(btrim(coalesce(p_reason, '')), ''), provisional = false,
         notes = concat_ws(E'\n', notes, '[مُسح بعد الاعتماد] ' || coalesce(nullif(btrim(coalesce(p_reason, '')), ''), ''))
   WHERE id = p_session;
  UPDATE notifications SET is_read = true WHERE related_entity = 'inventory_session' AND related_entity_id = p_session AND type = 'count_provisional';
  PERFORM set_config('app.count_reopen', '', true);
  PERFORM set_config('app.stocktake_apply', 'off', true);
  RETURN jsonb_build_object('session', p_session, 'number', v_num, 'items', v_items, 'reverted_value', v_total, 'negative', v_neg, 'people', v_people);
END $function$;

-- what happened on this count's items after its approval (the first warning) + the dry run of the delete (the review)
CREATE OR REPLACE FUNCTION public.count_delete_preview(p_session uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s public.inventory_sessions; v_ops jsonb; v_paid jsonb; v_dry jsonb; v_entries jsonb; v_res jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session;
  IF NOT FOUND OR s.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  IF NOT public._count_is_owner(s.tenant_id) THEN RAISE EXCEPTION 'مسح الجرد متاح لصاحب الشركة فقط'; END IF;
  IF s.status <> 'closed' THEN RAISE EXCEPTION 'مسح الجرد للجرد المعتمد فقط'; END IF;

  WITH prods AS (SELECT DISTINCT product_id FROM inventory_adjustments WHERE session_id = p_session),
  ops AS (
    SELECT 'بيع' AS kind, i.invoice_number AS doc, i.created_at AS at, ii.product_name AS item, -ii.quantity::numeric AS qty
      FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
     WHERE i.branch_id = s.branch_id AND i.created_at > s.approved_at AND ii.product_id IN (SELECT product_id FROM prods)
    UNION ALL
    SELECT 'مرتجع بيع', rt.return_number, rt.created_at, (SELECT p2.name FROM products p2 WHERE p2.id = ri.product_id), ri.quantity::numeric
      FROM return_items ri JOIN returns rt ON rt.id = ri.return_id
     WHERE rt.branch_id = s.branch_id AND rt.created_at > s.approved_at AND ri.product_id IN (SELECT product_id FROM prods)
    UNION ALL
    SELECT 'شراء', NULL, sh.created_at, si.product_name, si.quantity::numeric
      FROM shipment_items si JOIN shipments sh ON sh.id = si.shipment_id
     WHERE sh.branch_id = s.branch_id AND sh.created_at > s.approved_at AND si.product_id IN (SELECT product_id FROM prods)
    UNION ALL
    SELECT 'مرتجع شراء', pr.return_number, pr.created_at, pri.product_name, -pri.quantity::numeric
      FROM purchase_return_items pri JOIN purchase_returns pr ON pr.id = pri.purchase_return_id
     WHERE pr.branch_id = s.branch_id AND pr.created_at > s.approved_at AND pri.product_id IN (SELECT product_id FROM prods)
    UNION ALL
    SELECT 'تحويل', NULL, st.created_at, (SELECT p3.name FROM products p3 WHERE p3.id = st.product_id),
           CASE WHEN st.to_branch_id = s.branch_id THEN st.quantity ELSE -st.quantity END::numeric
      FROM stock_transfers st
     WHERE (st.from_branch_id = s.branch_id OR st.to_branch_id = s.branch_id) AND st.created_at > s.approved_at
       AND st.product_id IN (SELECT product_id FROM prods)
    UNION ALL
    SELECT 'تسوية', sa.adjustment_number, sa.created_at, sai.product_name, sai.difference::numeric
      FROM stock_adjustment_items sai JOIN stock_adjustments sa ON sa.id = sai.adjustment_id
     WHERE sa.branch_id = s.branch_id AND sa.created_at > s.approved_at
       AND NOT EXISTS (SELECT 1 FROM count_edits ce WHERE ce.adjustment_id = sa.id)
       AND sai.product_id IN (SELECT product_id FROM prods))
  SELECT coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'doc', doc, 'at', at, 'item', item, 'qty', qty) ORDER BY at), '[]'::jsonb) INTO v_ops
    FROM (SELECT * FROM ops ORDER BY at LIMIT 200) o;

  -- what a salary / distribution already paid of this count's people
  SELECT coalesce(jsonb_agg(x), '[]'::jsonb) INTO v_paid FROM (
    SELECT jsonb_build_object('who', e.name, 'doc', b.applied->>'doc', 'text', 'سلفة عجز جرد خُصم منها ' || to_char(a.amount - coalesce(a.remaining, 0), 'FM999,999,990.00')) AS x
      FROM count_bearers b JOIN advances a ON a.id = (b.applied->>'advance_id')::uuid LEFT JOIN employees e ON e.id = b.employee_id
     WHERE b.session_id = p_session AND a.status <> 'cancelled' AND round(coalesce(a.remaining, 0), 2) < round(coalesce(a.amount, 0), 2)
    UNION ALL
    SELECT jsonb_build_object('who', e.name, 'doc', b.applied->>'doc', 'text', 'جزاء عجز جرد خُصم من مرتب ' || x.month)
      FROM count_bearers b JOIN employee_adjustments ad ON ad.id = (b.applied->>'adjustment_id')::uuid
      JOIN salaries x ON x.id = ad.salary_id AND x.status = 'active' LEFT JOIN employees e ON e.id = b.employee_id WHERE b.session_id = p_session
    UNION ALL
    SELECT jsonb_build_object('who', e.name, 'doc', b.applied->>'bonus_doc', 'text', 'مكافأة زيادة جرد صُرفت مع مرتب ' || x.month)
      FROM count_bearers b JOIN employee_adjustments ad ON ad.id = (b.applied->>'bonus_id')::uuid
      JOIN salaries x ON x.id = ad.salary_id AND x.status = 'active' LEFT JOIN employees e ON e.id = b.employee_id WHERE b.session_id = p_session
    UNION ALL
    SELECT jsonb_build_object('who', q.name, 'doc', b.applied->>'doc', 'text', 'سلفة عجز جرد على الشريك خُصم منها من توزيع أرباح')
      FROM count_bearers b LEFT JOIN equity_partners q ON q.id = b.partner_id
     WHERE b.session_id = p_session AND b.applied ? 'partner_advance_id'
       AND EXISTS (SELECT 1 FROM partner_advance_payments p WHERE p.advance_id = (b.applied->>'partner_advance_id')::uuid AND p.status = 'active')) q;

  PERFORM set_config('app.count_dry_run', '1', true);
  BEGIN
    v_res := public.count_delete_session(p_session, 'تجربة');
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'number', je.entry_number, 'date', je.entry_date, 'description', je.description,
             'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', a.code, 'account', coalesce(nullif(a.name_ar, ''), a.name),
                                'debit', l.debit, 'credit', l.credit, 'description', l.description)
                              ORDER BY l.line_order NULLS LAST, l.debit DESC), '[]'::jsonb)
                         FROM journal_entry_lines l JOIN chart_of_accounts a ON a.id = l.account_id WHERE l.entry_id = je.id))
           ORDER BY je.created_at, je.entry_number), '[]'::jsonb) INTO v_entries
      FROM journal_entries je
     WHERE je.tenant_id = s.tenant_id AND je.source_type = 'inventory_session_reversal' AND je.source_id = p_session AND je.created_at >= now();
    v_dry := v_res || jsonb_build_object('entries', v_entries);
    RAISE EXCEPTION USING ERRCODE = 'P0D02', MESSAGE = 'count delete dry run';
  EXCEPTION WHEN SQLSTATE 'P0D02' THEN NULL;
  END;
  PERFORM set_config('app.count_dry_run', '', true);
  RETURN jsonb_build_object('approved_at', s.approved_at, 'provisional', s.provisional, 'ops', v_ops, 'paid', v_paid, 'dry', v_dry);
END $function$;

REVOKE ALL ON FUNCTION public._count_undo_bearers_paid(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.count_delete_session(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.count_delete_preview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_delete_session(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.count_delete_preview(uuid) TO authenticated;

INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('count_delete_session', '0416', 'مسح الجرد المعتمد — للمالك، حتى لو فيه حركات بعده'),
  ('count_delete_preview', '0416', 'مسح الجرد: العمليات بعد الاعتماد + تجربة المسح')
ON CONFLICT (function_name) DO NOTHING;
