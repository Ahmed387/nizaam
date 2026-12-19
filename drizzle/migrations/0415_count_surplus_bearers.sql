-- 0415: «من يتحمل الفرق» — a SURPLUS may go to an employee or a partner too (owner 2026-12-19 س3 «ايوا عايز الزيادة كمان ينفع
-- تتحط على موظف أو شريك، و على السنة الحالية أو السنين اللى فاتت»).
--
-- Until now an item / branch given to an employee or a partner sent only its SHORTAGE to him; its surplus stayed in this
-- year's profit (4300). Now the surplus follows the same choice:
--   employee → «مكافأة» (employee_adjustments kind 'bonus', paid with the salary of the approval month). No journal line —
--              the surplus stays in 4300 and the bonus is a salary expense when the salary is paid, the mirror of the penalty.
--   partner  → «تضاف لأرباحه» (partner_transactions 'profit_share', no distribution) + Dr 4300 / Cr 3850: the surplus leaves
--              this year's revenue and becomes the partner's due in his current account.
-- The shortage choice (advance / penalty) is untouched. Surplus records sit in `applied` under their own keys
-- (bonus_id / bonus_amount / bonus_doc / bonus_items, credit_tx_id / credit_amount / credit_doc / credit_items) so a row
-- that has both a shortage and a surplus keeps both.
-- Undo (cancel / reopen) cancels the bonus (refused once a salary paid it) and voids the partner row; «تعديل بعد الاعتماد»
-- reconciles them like the shortage records (same SJ number, amount changed in place, one difference entry).
-- «توزيع الأرباح» checks (partner_capital_setup_info «distributed», partner_edit_info «last distribution») now look only at
-- rows of a real distribution (distribution_id), so a count credit does not lock the partner set-up.

-- 1) the approval
DO $mig$
DECLARE d text;
  o1 text := E'sum(CASE WHEN it.difference < 0 THEN -it.difference ELSE 0 END) AS qty,\n';
  n1 text := E'sum(CASE WHEN it.difference < 0 THEN -it.difference ELSE 0 END) AS qty,\n                 sum(CASE WHEN it.difference > 0 THEN it.difference ELSE 0 END) AS sqty,   -- 0415\n';
  o2 text := 'SELECT x.code, x.name, x.qty,';
  n2 text := 'SELECT x.code, x.name, x.qty, x.sqty,';
  o3 text := 'AS t(bearer text, short numeric) WHERE bearer = ''partner'' AND short > 0) THEN';
  n3 text := 'AS t(bearer text, short numeric, surplus numeric) WHERE bearer = ''partner'' AND (short > 0 OR surplus > 0)) THEN';
  o4 text := E'  PERFORM set_config(''app.partner_money'', '''', true);\n  IF jsonb_array_length(v_lines) > 0 THEN';
  n4 text := $n4$
  -- 0415: the surplus of an employee → a bonus with his salary
  FOR g IN SELECT employee_id, round(sum(surplus), 2) AS amount, count(*) AS n
             FROM jsonb_to_recordset(v_items) AS t(code text, surplus numeric, bearer text, employee_id uuid)
            WHERE bearer = 'employee' AND surplus > 0 GROUP BY employee_id LOOP
    v_doc := CASE WHEN current_setting('app.count_dry_run', true) = '1' THEN 'SJ-(يُرقَّم عند التنفيذ)' ELSE 'SJ-' || lpad(nextval('public.count_bearer_doc_seq')::text, 4, '0') END;
    SELECT coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'name', t.name, 'qty', t.sqty, 'value', round(t.surplus, 2),
             'real', round(t.real_surplus, 2), 'cost', CASE WHEN t.sqty > 0 THEN round(t.surplus / t.sqty, 2) END) ORDER BY t.code), '[]'::jsonb) INTO v_gitems
      FROM jsonb_to_recordset(v_items) AS t(code text, name text, sqty numeric, surplus numeric, real_surplus numeric, bearer text, employee_id uuid)
     WHERE t.bearer = 'employee' AND t.surplus > 0 AND t.employee_id = g.employee_id;
    INSERT INTO employee_adjustments (tenant_id, branch_id, employee_id, month, entry_date, kind, amount, reason, status, created_by)
    VALUES (s.tenant_id, s.branch_id, g.employee_id, v_month, e.entry_date, 'bonus', g.amount,
            'زيادة جرد ' || coalesce(v_bname, '') || ' — سند ' || v_doc || ' — ' || e.entry_number || ' (' || g.n || ' صنف) — مكافأة', 'active', auth.uid())
    RETURNING id INTO v_adj;
    UPDATE count_bearers b SET applied = coalesce(b.applied, '{}'::jsonb) || jsonb_build_object('bonus_id', v_adj, 'bonus_amount', g.amount,
           'bonus_doc', v_doc, 'bonus_items', v_gitems, 'entry', e.entry_number, 'day', e.entry_date)
     WHERE b.id IN (SELECT DISTINCT src FROM jsonb_to_recordset(v_items) AS t(bearer text, employee_id uuid, surplus numeric, src uuid)
                     WHERE bearer = 'employee' AND employee_id = g.employee_id AND surplus > 0);
    v_n := v_n + 1;
  END LOOP;
  -- 0415: the surplus of a partner → added to his profit (his current account)
  FOR g IN SELECT partner_id, round(sum(surplus), 2) AS amount, count(*) AS n
             FROM jsonb_to_recordset(v_items) AS t(code text, surplus numeric, bearer text, partner_id uuid)
            WHERE bearer = 'partner' AND surplus > 0 GROUP BY partner_id LOOP
    v_doc := CASE WHEN current_setting('app.count_dry_run', true) = '1' THEN 'SJ-(يُرقَّم عند التنفيذ)' ELSE 'SJ-' || lpad(nextval('public.count_bearer_doc_seq')::text, 4, '0') END;
    SELECT name INTO v_pname FROM equity_partners WHERE id = g.partner_id;
    SELECT coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'name', t.name, 'qty', t.sqty, 'value', round(t.surplus, 2),
             'real', round(t.real_surplus, 2), 'cost', CASE WHEN t.sqty > 0 THEN round(t.surplus / t.sqty, 2) END) ORDER BY t.code), '[]'::jsonb) INTO v_gitems
      FROM jsonb_to_recordset(v_items) AS t(code text, name text, sqty numeric, surplus numeric, real_surplus numeric, bearer text, partner_id uuid)
     WHERE t.bearer = 'partner' AND t.surplus > 0 AND t.partner_id = g.partner_id;
    INSERT INTO partner_transactions (tenant_id, partner_id, transaction_type, amount, description, month_year, created_by, movement_date, branch_id)
    VALUES (s.tenant_id, g.partner_id, 'profit_share', g.amount,
            'زيادة جرد ' || coalesce(v_bname, '') || ' — سند ' || v_doc || ' — ' || e.entry_number || ' (تضاف لأرباحه)', v_month, auth.uid(), e.entry_date, s.branch_id)
    RETURNING id INTO v_ptx;
    v_lines := v_lines || jsonb_build_array(
      jsonb_build_object('account_id', v_acc4300, 'debit', g.amount, 'credit', 0, 'description', 'زيادة جرد خرجت من إيراد السنة إلى الشريك ' || coalesce(v_pname, '')),
      jsonb_build_object('account_id', v_acc3850, 'debit', 0, 'credit', g.amount, 'description', 'زيادة جرد تضاف لأرباح ' || coalesce(v_pname, '')));
    UPDATE count_bearers b SET applied = coalesce(b.applied, '{}'::jsonb) || jsonb_build_object('credit_tx_id', v_ptx, 'credit_amount', g.amount,
           'credit_doc', v_doc, 'credit_items', v_gitems, 'entry', e.entry_number, 'day', e.entry_date)
     WHERE b.id IN (SELECT DISTINCT src FROM jsonb_to_recordset(v_items) AS t(bearer text, partner_id uuid, surplus numeric, src uuid)
                     WHERE bearer = 'partner' AND partner_id = g.partner_id AND surplus > 0);
    v_n := v_n + 1;
  END LOOP;
  PERFORM set_config('app.partner_money', '', true);
  IF jsonb_array_length(v_lines) > 0 THEN$n4$;
BEGIN
  d := pg_get_functiondef('public._count_apply_bearers'::regproc);
  IF position(o1 in d) = 0 OR position(o2 in d) = 0 OR position(o3 in d) = 0 OR position(o4 in d) = 0 THEN
    RAISE EXCEPTION '0415: _count_apply_bearers is not the expected text';
  END IF;
  EXECUTE replace(replace(replace(replace(d, o1, n1), o2, n2), o3, n3), o4, substr(n4, 2));
END $mig$;

-- 2) cancel / reopen
DO $mig$
DECLARE d text;
  o1 text := E'  END LOOP;\n  UPDATE count_bearers SET applied = NULL WHERE session_id = p_session;';
  n1 text := $n1$
    IF b.applied ? 'bonus_id' THEN   -- 0415
      IF EXISTS (SELECT 1 FROM employee_adjustments a JOIN salaries x ON x.id = a.salary_id AND x.status = 'active'
                  WHERE a.id = (b.applied->>'bonus_id')::uuid) THEN
        SELECT name INTO v_name FROM employees WHERE id = b.employee_id;
        RAISE EXCEPTION 'مكافأة زيادة الجرد لـ% (سند %) صُرفت مع مرتب — ألغِ صرف ذلك المرتب أولاً', coalesce(v_name, 'الموظف'), b.applied->>'bonus_doc';
      END IF;
      UPDATE employee_adjustments SET status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = 'تعديل / إلغاء الجرد'
       WHERE id = (b.applied->>'bonus_id')::uuid AND status = 'active';
    END IF;
    IF b.applied ? 'credit_tx_id' THEN   -- 0415
      UPDATE partner_transactions SET is_void = true, cancel_reason = 'تعديل / إلغاء الجرد', cancelled_by = auth.uid(), cancelled_at = now()
       WHERE id = (b.applied->>'credit_tx_id')::uuid AND NOT coalesce(is_void, false);
    END IF;
  END LOOP;
  UPDATE count_bearers SET applied = NULL WHERE session_id = p_session;$n1$;
BEGIN
  d := pg_get_functiondef('public._count_undo_bearers'::regproc);
  IF position(o1 in d) = 0 THEN RAISE EXCEPTION '0415: _count_undo_bearers is not the expected text'; END IF;
  EXECUTE replace(d, o1, substr(n1, 2));
END $mig$;

-- 3) the checks before a record changes after the approval
CREATE OR REPLACE FUNCTION public._count_rebearer_check(p_kind text, p_rec uuid, p_doc text, p_name text)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  IF p_kind = 'advance' AND (coalesce((SELECT sum(p.amount) FROM advance_payments p WHERE p.advance_id = p_rec), 0) > 0.005
       OR EXISTS (SELECT 1 FROM advances a WHERE a.id = p_rec AND round(coalesce(a.remaining, 0), 2) < round(coalesce(a.amount, 0), 2))) THEN
    RAISE EXCEPTION 'سلفة عجز الجرد على % (سند %) خُصم منها — ألغِ الخصم أولاً (المرتب أو سند رد السلفة)', coalesce(p_name, 'الموظف'), p_doc;
  END IF;
  IF p_kind = 'adjustment' AND EXISTS (SELECT 1 FROM employee_adjustments a JOIN salaries x ON x.id = a.salary_id AND x.status = 'active' WHERE a.id = p_rec) THEN
    RAISE EXCEPTION 'جزاء عجز الجرد على % (سند %) خُصم من مرتب — ألغِ صرف ذلك المرتب أولاً', coalesce(p_name, 'الموظف'), p_doc;
  END IF;
  IF p_kind = 'bonus' AND EXISTS (SELECT 1 FROM employee_adjustments a JOIN salaries x ON x.id = a.salary_id AND x.status = 'active' WHERE a.id = p_rec) THEN
    RAISE EXCEPTION 'مكافأة زيادة الجرد لـ% (سند %) صُرفت مع مرتب — ألغِ صرف ذلك المرتب أولاً', coalesce(p_name, 'الموظف'), p_doc;
  END IF;
  IF p_kind = 'partner_advance' AND coalesce((SELECT sum(x.amount) FROM partner_advance_payments x WHERE x.advance_id = p_rec AND x.status = 'active'), 0) > 0.005 THEN
    RAISE EXCEPTION 'سلفة عجز الجرد على الشريك % (سند %) اتخصم منها من توزيع أرباح — ألغِ التوزيع أولاً', coalesce(p_name, ''), p_doc;
  END IF;
  IF p_kind IN ('partner_tx', 'partner_credit') AND EXISTS (SELECT 1 FROM partner_transactions t WHERE t.id = p_rec AND t.distribution_id IS NOT NULL) THEN
    RAISE EXCEPTION 'سجل الجرد على الشريك % (سند %) دخل في توزيع أرباح — ألغِ التوزيع أولاً', coalesce(p_name, ''), p_doc;
  END IF;
END $fn$;
REVOKE ALL ON FUNCTION public._count_rebearer_check(text, uuid, text, text) FROM PUBLIC, anon, authenticated;

-- 4) «تعديل بعد الاعتماد»: the surplus records are reconciled like the shortage ones
DO $mig$
DECLARE d text;
  o1 text := 'SELECT xi.code, xi.name, xi.qty,';
  n1 text := 'SELECT xi.code, xi.name, xi.qty, xi.sqty,';
  o2 text := 'greatest(-y.net, 0) AS qty,';
  n2 text := 'greatest(-y.net, 0) AS qty, greatest(y.net, 0) AS sqty,';
  o3 text := E'\n  ) z ORDER BY k;';
  n3 text := $n3$
    UNION ALL
    SELECT 'employee:' || a.employee_id || ':bonus', 'bonus', a.id, b.applied->>'bonus_doc', a.amount, a.employee_id, 'bonus'
      FROM count_bearers b JOIN employee_adjustments a ON a.id = (b.applied->>'bonus_id')::uuid AND a.status = 'active' WHERE b.session_id = p_session
    UNION ALL
    SELECT 'partner:' || a.partner_id || ':credit', 'partner_credit', a.id, b.applied->>'credit_doc', a.amount, a.partner_id, 'credit'
      FROM count_bearers b JOIN partner_transactions a ON a.id = (b.applied->>'credit_tx_id')::uuid AND NOT coalesce(a.is_void, false) WHERE b.session_id = p_session
  ) z ORDER BY k;$n3$;
  o4 text := E'  END LOOP;\n\n  FOR x IN SELECT * FROM _cb_have WHERE NOT (k = ANY (v_keep)) LOOP';
  n4 text := $n4$
  END LOOP;

  -- 0415: the surplus of an employee (a bonus) / a partner (added to his profit)
  FOR g IN SELECT t.bearer, coalesce(t.employee_id, t.partner_id) AS holder,
                  CASE WHEN t.bearer = 'employee' THEN 'bonus' ELSE 'credit' END AS mode,
                  t.bearer || ':' || coalesce(t.employee_id, t.partner_id) || ':' || CASE WHEN t.bearer = 'employee' THEN 'bonus' ELSE 'credit' END AS k,
                  round(sum(t.surplus), 2) AS amount, count(*) AS n
             FROM jsonb_to_recordset(v_items) AS t(surplus numeric, bearer text, employee_id uuid, partner_id uuid)
            WHERE t.bearer IN ('employee', 'partner') AND t.surplus > 0 GROUP BY 1, 2, 3, 4 LOOP
    SELECT coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'name', t.name, 'qty', t.sqty, 'value', round(t.surplus, 2),
             'real', round(t.real_surplus, 2), 'cost', CASE WHEN t.sqty > 0 THEN round(t.surplus / t.sqty, 2) END) ORDER BY t.code), '[]'::jsonb) INTO v_gitems
      FROM jsonb_to_recordset(v_items) AS t(code text, name text, sqty numeric, surplus numeric, real_surplus numeric, bearer text, employee_id uuid, partner_id uuid)
     WHERE t.surplus > 0 AND t.bearer = g.bearer AND coalesce(t.employee_id, t.partner_id) = g.holder;
    SELECT * INTO x FROM _cb_have WHERE k = g.k;
    IF g.bearer = 'employee' THEN SELECT name INTO v_name FROM employees WHERE id = g.holder;
    ELSE SELECT name INTO v_name FROM equity_partners WHERE id = g.holder; END IF;
    IF x.rec IS NOT NULL THEN
      v_keep := v_keep || g.k; v_doc := x.doc; v_id := x.rec;
      IF round(x.amount, 2) <> g.amount THEN
        PERFORM public._count_rebearer_check(x.kind, x.rec, x.doc, v_name);
        IF x.kind = 'bonus' THEN
          UPDATE employee_adjustments SET amount = g.amount,
                 reason = btrim(regexp_replace(coalesce(reason, ''), ' — معدّل.*$', '') || ' — معدّل ' || to_char(p_day, 'DD/MM/YYYY')) WHERE id = x.rec;
        ELSE
          UPDATE partner_transactions SET amount = g.amount, edited_by = auth.uid(), edited_at = now(), edit_reason = 'تعديل الجرد بعد الاعتماد'
           WHERE id = x.rec;
        END IF;
        v_changes := v_changes || jsonb_build_object('doc', x.doc, 'who', v_name, 'mode', g.mode, 'bearer', g.bearer, 'from', round(x.amount, 2), 'to', g.amount);
      END IF;
    ELSE
      v_doc := CASE WHEN v_preview THEN 'SJ-(جديد)' ELSE 'SJ-' || lpad(nextval('public.count_bearer_doc_seq')::text, 4, '0') END;
      IF g.bearer = 'employee' THEN
        INSERT INTO employee_adjustments (tenant_id, branch_id, employee_id, month, entry_date, kind, amount, reason, status, created_by)
        VALUES (s.tenant_id, s.branch_id, g.holder, v_month, p_day, 'bonus', g.amount,
                'زيادة جرد ' || coalesce(v_bname, '') || ' — سند ' || v_doc || ' — ' || v_base || ' (' || g.n || ' صنف) — مكافأة — تعديل بعد الاعتماد',
                'active', auth.uid()) RETURNING id INTO v_id;
      ELSE
        INSERT INTO partner_transactions (tenant_id, partner_id, transaction_type, amount, description, month_year, created_by, movement_date, branch_id)
        VALUES (s.tenant_id, g.holder, 'profit_share', g.amount,
                'زيادة جرد ' || coalesce(v_bname, '') || ' — سند ' || v_doc || ' — ' || v_base || ' (تضاف لأرباحه) — تعديل بعد الاعتماد', v_month, auth.uid(), p_day, s.branch_id)
        RETURNING id INTO v_id;
      END IF;
      v_changes := v_changes || jsonb_build_object('doc', v_doc, 'who', v_name, 'mode', g.mode, 'bearer', g.bearer, 'from', 0, 'to', g.amount, 'new', true);
    END IF;
    UPDATE count_bearers b SET applied = coalesce(b.applied, '{}'::jsonb) || CASE WHEN g.bearer = 'employee'
             THEN jsonb_build_object('bonus_id', v_id, 'bonus_amount', g.amount, 'bonus_doc', v_doc, 'bonus_items', v_gitems)
             ELSE jsonb_build_object('credit_tx_id', v_id, 'credit_amount', g.amount, 'credit_doc', v_doc, 'credit_items', v_gitems) END
           || jsonb_build_object('entry', v_base, 'day', p_day)
     WHERE b.id IN (SELECT DISTINCT t.src FROM jsonb_to_recordset(v_items) AS t(surplus numeric, bearer text, employee_id uuid, partner_id uuid, src uuid)
                     WHERE t.surplus > 0 AND t.bearer = g.bearer AND coalesce(t.employee_id, t.partner_id) = g.holder);
    IF g.bearer = 'partner' THEN
      v_want := jsonb_set(v_want, ARRAY[a4300::text], to_jsonb(coalesce((v_want->>a4300::text)::numeric, 0) + g.amount));
      v_want := jsonb_set(v_want, ARRAY[a3850::text], to_jsonb(coalesce((v_want->>a3850::text)::numeric, 0) - g.amount));
    END IF;
  END LOOP;

  FOR x IN SELECT * FROM _cb_have WHERE NOT (k = ANY (v_keep)) LOOP$n4$;
  o5 text := E'    IF x.kind IN (''advance'', ''adjustment'') THEN SELECT name INTO v_name FROM employees WHERE id = x.holder;';
  n5 text := E'    IF x.kind IN (''advance'', ''adjustment'', ''bonus'') THEN SELECT name INTO v_name FROM employees WHERE id = x.holder;';
  o6 text := E'    ELSIF x.kind = ''adjustment'' THEN\n      UPDATE employee_adjustments SET status = ''cancelled''';
  n6 text := E'    ELSIF x.kind IN (''adjustment'', ''bonus'') THEN\n      UPDATE employee_adjustments SET status = ''cancelled''';
BEGIN
  d := pg_get_functiondef('public._count_rebearer'::regproc);
  IF position(o1 in d) = 0 OR position(o2 in d) = 0 OR position(o3 in d) = 0 OR position(o4 in d) = 0
     OR position(o5 in d) = 0 OR position(o6 in d) = 0 THEN
    RAISE EXCEPTION '0415: _count_rebearer is not the expected text';
  END IF;
  EXECUTE replace(replace(replace(replace(replace(replace(d, o1, n1), o2, n2), o3, substr(n3, 1)), o4, substr(n4, 2)), o5, n5), o6, n6);
END $mig$;

-- 5) a count credit is not a profit distribution
DO $mig$
DECLARE d text; f text;
  o1 text := 't.transaction_type = ''profit_share'' AND NOT coalesce(t.is_void, false)';
  n1 text := 't.transaction_type = ''profit_share'' AND NOT coalesce(t.is_void, false) AND t.distribution_id IS NOT NULL';
BEGIN
  FOREACH f IN ARRAY ARRAY['public.partner_capital_setup_info', 'public.partner_edit_info'] LOOP
    d := pg_get_functiondef(f::regproc);
    IF position(o1 in d) = 0 THEN RAISE EXCEPTION '0415: % is not the expected text', f; END IF;
    EXECUTE replace(d, o1, n1);
  END LOOP;
END $mig$;
