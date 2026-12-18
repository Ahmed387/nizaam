-- 0407 — stocktake review phase 4 (spec stocktake-review §5.2, owner «ابدأ المرحلة 4 و5» 2026-12-17):
--  (أ) a PARTNER may bear a count SHORTAGE, like an employee (answer س5): «سلفة» = a partner advance (Dr 1400) paid back from
--      his next profit share by the distribution, or «خصم مرة واحدة» = taken from his profit now (Dr 3850, a profit_withdrawal
--      row with no till row). Both credit 5600 in the count's «من يتحملها» entry, like the employee part.
--  (ب) «القيمة المعتمدة» (owner only, reason required): per item the value a non-company bearer is charged, at most the real
--      value. Quantities and the stock value never change (pieces leave at their real cost); the owner picks per item where the
--      gap between the real and the approved value goes (card 2026-12-17 «اختار كل مرة»): «السنة» = stays in this year's
--      «فروقات الجرد», «سنين فاتت» = moves to 3800 in the same «من يتحملها» entry.
-- Nothing changes for a count whose bearers are all «السنة» / «سنين فاتت» with no approved value.

-- 1) count_bearers: the partner ------------------------------------------------------------------------------------------
ALTER TABLE public.count_bearers ADD COLUMN IF NOT EXISTS partner_id uuid REFERENCES public.equity_partners(id);
ALTER TABLE public.count_bearers DROP CONSTRAINT IF EXISTS count_bearers_bearer_check;
ALTER TABLE public.count_bearers ADD CONSTRAINT count_bearers_bearer_check CHECK (bearer IN ('year', 'prior', 'employee', 'partner'));
ALTER TABLE public.count_bearers DROP CONSTRAINT IF EXISTS count_bearers_check1;            -- «advance needs a monthly» = employees only
ALTER TABLE public.count_bearers ADD CONSTRAINT count_bearers_check1 CHECK (bearer <> 'employee' OR mode <> 'advance' OR monthly IS NOT NULL);
ALTER TABLE public.count_bearers DROP CONSTRAINT IF EXISTS count_bearers_partner_check;
ALTER TABLE public.count_bearers ADD CONSTRAINT count_bearers_partner_check CHECK (bearer <> 'partner' OR (partner_id IS NOT NULL AND mode IS NOT NULL));

-- 2) «القيمة المعتمدة» ------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.count_value_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.inventory_sessions(id) ON DELETE CASCADE,
  code text NOT NULL,
  real_value numeric(14,2) NOT NULL CHECK (real_value >= 0),
  approved numeric(14,2) NOT NULL CHECK (approved >= 0),
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  gap_to text NOT NULL DEFAULT 'year' CHECK (gap_to IN ('year', 'prior')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, code)
);
ALTER TABLE public.count_value_overrides ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cvo_read ON public.count_value_overrides;
CREATE POLICY cvo_read ON public.count_value_overrides FOR SELECT TO authenticated USING (tenant_id = (SELECT public.current_tenant_id()));
DROP POLICY IF EXISTS super_support_gate ON public.count_value_overrides;
CREATE POLICY super_support_gate ON public.count_value_overrides AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.super_reads_tenant(tenant_id)));
DROP POLICY IF EXISTS suspended_block_write ON public.count_value_overrides;
CREATE POLICY suspended_block_write ON public.count_value_overrides AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.is_super_admin((SELECT auth.uid()))) OR NOT (SELECT public.current_tenant_is_suspended()))
  WITH CHECK ((SELECT public.is_super_admin((SELECT auth.uid()))) OR NOT (SELECT public.current_tenant_is_suspended()));
REVOKE ALL ON public.count_value_overrides FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.count_value_overrides TO authenticated;

-- the item's real value of its difference before the approval (same cost the approval uses)
CREATE OR REPLACE FUNCTION public._count_item_value(p_session uuid, p_code text)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT round(coalesce(sum(abs(i.difference) * coalesce(nullif(i.unit_cost, 0), nullif(p.avg_cost, 0), p.cost_price, 0)), 0), 2)
    FROM inventory_session_items i LEFT JOIN products p ON p.id = i.product_id
   WHERE i.session_id = p_session AND coalesce(nullif(i.product_code, ''), i.product_id::text) = p_code
     AND NOT coalesce(i.not_counted, false);
$function$;
REVOKE ALL ON FUNCTION public._count_item_value(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.count_set_value(p_session uuid, p_code text, p_approved numeric, p_reason text, p_gap_to text DEFAULT 'year')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s record; v_real numeric;
BEGIN
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session;
  IF s.id IS NULL OR s.tenant_id <> public.current_tenant_id() THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  IF NOT public._count_is_owner(s.tenant_id) THEN RAISE EXCEPTION 'القيمة المعتمدة لمالك الشركة فقط'; END IF;
  IF s.status IN ('closed', 'cancelled') THEN RAISE EXCEPTION 'الجرد معتمد أو ملغي — لتغيير القيمة اختر «تعديل الجرد» أولاً'; END IF;
  IF p_approved IS NULL THEN                                   -- back to the real value
    DELETE FROM count_value_overrides WHERE session_id = p_session AND code = p_code;
    RETURN jsonb_build_object('cleared', true);
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN RAISE EXCEPTION 'اكتب سبب القيمة المعتمدة'; END IF;
  IF coalesce(p_gap_to, '') NOT IN ('year', 'prior') THEN RAISE EXCEPTION 'اختر الفرق بين القيمتين يروح على السنة الحالية أم أرباح السنوات السابقة'; END IF;
  v_real := public._count_item_value(p_session, p_code);
  IF v_real <= 0 THEN RAISE EXCEPTION 'الصنف ليس فيه فرق بقيمة'; END IF;
  IF p_approved < 0 OR round(p_approved, 2) > v_real THEN
    RAISE EXCEPTION 'القيمة المعتمدة من 0 حتى القيمة الحقيقية (%)', to_char(v_real, 'FM999,999,990.00');
  END IF;
  INSERT INTO count_value_overrides AS o (tenant_id, session_id, code, real_value, approved, reason, gap_to, created_by)
  VALUES (s.tenant_id, p_session, p_code, v_real, round(p_approved, 2), btrim(p_reason), p_gap_to, auth.uid())
  ON CONFLICT (session_id, code) DO UPDATE SET real_value = EXCLUDED.real_value, approved = EXCLUDED.approved, reason = EXCLUDED.reason,
    gap_to = EXCLUDED.gap_to, created_by = EXCLUDED.created_by, created_at = now();
  RETURN jsonb_build_object('real', v_real, 'approved', round(p_approved, 2), 'gap_to', p_gap_to);
END $function$;

-- 3) the choice: + the partner ---------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.count_set_bearer(uuid, text, text, uuid, text, numeric);
CREATE OR REPLACE FUNCTION public.count_set_bearer(p_session uuid, p_code text, p_bearer text, p_employee uuid DEFAULT NULL,
  p_mode text DEFAULT NULL, p_monthly numeric DEFAULT NULL, p_partner uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s record;
BEGIN
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session;
  IF s.id IS NULL THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  IF NOT public._count_is_owner(s.tenant_id) THEN RAISE EXCEPTION 'اختيار من يتحمل الفرق لمالك الشركة فقط'; END IF;
  IF s.status = 'closed' THEN RAISE EXCEPTION 'الجرد معتمد بالفعل — لتغيير من يتحمل الفرق اختر «تعديل الجرد» أولاً'; END IF;
  IF p_bearer NOT IN ('year', 'prior', 'employee', 'partner') THEN RAISE EXCEPTION 'اختيار غير معروف'; END IF;
  IF p_bearer = 'employee' THEN
    IF p_employee IS NULL OR NOT EXISTS (SELECT 1 FROM employees e WHERE e.id = p_employee AND e.tenant_id = s.tenant_id) THEN RAISE EXCEPTION 'اختر الموظف'; END IF;
    IF p_mode NOT IN ('advance', 'penalty') THEN RAISE EXCEPTION 'اختر: سلفة بأقساط أو جزاء مرة واحدة'; END IF;
    IF p_mode = 'advance' AND coalesce(p_monthly, 0) <= 0 THEN RAISE EXCEPTION 'اكتب القسط الشهري'; END IF;
  END IF;
  IF p_bearer = 'partner' THEN
    IF p_partner IS NULL OR NOT EXISTS (SELECT 1 FROM equity_partners q WHERE q.id = p_partner AND q.tenant_id = s.tenant_id AND q.is_active) THEN
      RAISE EXCEPTION 'اختر الشريك'; END IF;
    IF p_mode NOT IN ('advance', 'penalty') THEN RAISE EXCEPTION 'اختر: سلفة تُخصم من أرباحه أو خصم مرة واحدة من أرباحه'; END IF;
  END IF;
  IF p_code IS NOT NULL AND NOT EXISTS (SELECT 1 FROM inventory_session_items i WHERE i.session_id = p_session
                                         AND coalesce(nullif(i.product_code, ''), i.product_id::text) = p_code) THEN
    RAISE EXCEPTION 'الصنف ليس في هذا الجرد';
  END IF;
  INSERT INTO count_bearers AS b (tenant_id, session_id, code, bearer, employee_id, partner_id, mode, monthly, created_by)
  VALUES (s.tenant_id, p_session, p_code, p_bearer, CASE WHEN p_bearer = 'employee' THEN p_employee END,
          CASE WHEN p_bearer = 'partner' THEN p_partner END,
          CASE WHEN p_bearer IN ('employee', 'partner') THEN p_mode END,
          CASE WHEN p_bearer = 'employee' AND p_mode = 'advance' THEN round(p_monthly, 2) END, auth.uid())
  ON CONFLICT (session_id, code) DO UPDATE SET bearer = EXCLUDED.bearer, employee_id = EXCLUDED.employee_id, partner_id = EXCLUDED.partner_id,
    mode = EXCLUDED.mode, monthly = EXCLUDED.monthly, created_by = EXCLUDED.created_by, created_at = now(), applied = NULL;
END $function$;

-- 4) applied at the approval: + partners, + the approved value ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._count_apply_bearers(p_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s record; e record; g record; v_lines jsonb := '[]'::jsonb; v_n int := 0;
  v_prior_short numeric := 0; v_prior_sur numeric := 0; v_acc5600 uuid; v_acc4300 uuid; v_acc3800 uuid; v_acc1450 uuid; v_acc1400 uuid; v_acc3850 uuid;
  v_adv uuid; v_adj uuid; v_ptx uuid; v_month text; v_bname text; v_applied jsonb; v_items jsonb; v_doc text; v_gitems jsonb; v_pname text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM count_bearers WHERE session_id = p_session AND bearer <> 'year') THEN RETURN; END IF;
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session;
  SELECT * INTO e FROM journal_entries WHERE source_type = 'inventory_session' AND source_id = p_session AND status = 'posted'
     AND reversed_by IS NULL AND entry_number LIKE 'JRD-%' ORDER BY created_at DESC LIMIT 1;
  IF e.id IS NULL THEN RETURN; END IF;
  v_month := to_char(e.entry_date, 'YYYY-MM');
  SELECT name INTO v_bname FROM branches WHERE id = s.branch_id;
  v_acc5600 := (SELECT id FROM chart_of_accounts WHERE tenant_id = s.tenant_id AND code = '5600');
  v_acc4300 := (SELECT id FROM chart_of_accounts WHERE tenant_id = s.tenant_id AND code = '4300');
  v_acc3800 := public.ensure_account(s.tenant_id, '3800', 'Retained Earnings', 'equity'::account_type);
  v_acc1450 := public.ensure_account(s.tenant_id, '1450', 'Employee Advances', 'asset'::account_type);

  -- each item's booked value (the approval's adjustment = the entry number), then the approved value caps what is MOVED
  SELECT coalesce(jsonb_agg(to_jsonb(q)), '[]'::jsonb) INTO v_items FROM (
  SELECT x.code, x.name, x.qty,
         CASE WHEN o.id IS NOT NULL AND x.short > 0 THEN least(o.approved, x.short) ELSE x.short END AS short,
         CASE WHEN o.id IS NOT NULL AND x.surplus > 0 THEN least(o.approved, x.surplus) ELSE x.surplus END AS surplus,
         x.short AS real_short, x.surplus AS real_surplus, coalesce(o.gap_to, 'year') AS gap_to,
         coalesce(bi.bearer, bb.bearer, 'year') AS bearer,
         coalesce(bi.employee_id, CASE WHEN bi.id IS NULL THEN bb.employee_id END) AS employee_id,
         coalesce(bi.partner_id, CASE WHEN bi.id IS NULL THEN bb.partner_id END) AS partner_id,
         coalesce(bi.mode, CASE WHEN bi.id IS NULL THEN bb.mode END) AS mode,
         coalesce(bi.monthly, CASE WHEN bi.id IS NULL THEN bb.monthly END) AS monthly, coalesce(bi.id, bb.id) AS src
    FROM (SELECT coalesce(nullif(si.product_code, ''), it.product_id::text) AS code, max(it.product_name) AS name,
                 sum(CASE WHEN it.difference < 0 THEN -it.difference ELSE 0 END) AS qty,
                 sum(CASE WHEN it.difference < 0 THEN -it.difference * it.unit_cost ELSE 0 END) AS short,
                 sum(CASE WHEN it.difference > 0 THEN it.difference * it.unit_cost ELSE 0 END) AS surplus
            FROM stock_adjustments sa JOIN stock_adjustment_items it ON it.adjustment_id = sa.id
            LEFT JOIN LATERAL (SELECT i.product_code FROM inventory_session_items i WHERE i.session_id = p_session AND i.product_id = it.product_id LIMIT 1) si ON true
           WHERE sa.adjustment_number = e.entry_number AND sa.branch_id = s.branch_id
           GROUP BY 1) x
    LEFT JOIN count_value_overrides o ON o.session_id = p_session AND o.code = x.code
    LEFT JOIN count_bearers bi ON bi.session_id = p_session AND bi.code = x.code
    LEFT JOIN count_bearers bb ON bb.session_id = p_session AND bb.code IS NULL) q;

  -- prior years: shortage and surplus both move to 3800; + the gap of an approved value the owner sent to prior years
  SELECT round(coalesce(sum(CASE WHEN bearer = 'prior' THEN short ELSE 0 END)
                      + sum(CASE WHEN bearer <> 'year' AND gap_to = 'prior' THEN real_short - short ELSE 0 END), 0), 2),
         round(coalesce(sum(CASE WHEN bearer = 'prior' THEN surplus ELSE 0 END)
                      + sum(CASE WHEN bearer <> 'year' AND gap_to = 'prior' THEN real_surplus - surplus ELSE 0 END), 0), 2)
    INTO v_prior_short, v_prior_sur
    FROM jsonb_to_recordset(v_items) AS t(code text, short numeric, surplus numeric, real_short numeric, real_surplus numeric, bearer text, gap_to text);
  IF v_prior_short > 0 THEN
    v_lines := v_lines || jsonb_build_array(
      jsonb_build_object('account_id', v_acc3800, 'debit', v_prior_short, 'credit', 0, 'description', 'عجز جرد على أرباح السنوات السابقة'),
      jsonb_build_object('account_id', v_acc5600, 'debit', 0, 'credit', v_prior_short, 'description', 'العجز خرج من مصروف السنة'));
  END IF;
  IF v_prior_sur > 0 THEN
    v_lines := v_lines || jsonb_build_array(
      jsonb_build_object('account_id', v_acc4300, 'debit', v_prior_sur, 'credit', 0, 'description', 'الزيادة خرجت من إيراد السنة'),
      jsonb_build_object('account_id', v_acc3800, 'debit', 0, 'credit', v_prior_sur, 'description', 'زيادة جرد لأرباح السنوات السابقة'));
  END IF;

  -- employees: the shortage only, one advance / one penalty per employee and way
  FOR g IN SELECT employee_id, mode, max(monthly) AS monthly, round(sum(short), 2) AS amount, array_agg(code) AS codes
             FROM jsonb_to_recordset(v_items) AS t(code text, short numeric, bearer text, employee_id uuid, mode text, monthly numeric)
            WHERE bearer = 'employee' AND short > 0 GROUP BY employee_id, mode LOOP
    v_doc := 'SJ-' || lpad(nextval('public.count_bearer_doc_seq')::text, 4, '0');
    SELECT coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'name', t.name, 'qty', t.qty, 'value', round(t.short, 2),
             'real', round(t.real_short, 2), 'cost', CASE WHEN t.qty > 0 THEN round(t.short / t.qty, 2) END) ORDER BY t.code), '[]'::jsonb) INTO v_gitems
      FROM jsonb_to_recordset(v_items) AS t(code text, name text, qty numeric, short numeric, real_short numeric, bearer text, employee_id uuid, mode text)
     WHERE t.bearer = 'employee' AND t.short > 0 AND t.employee_id = g.employee_id AND t.mode = g.mode;
    IF g.mode = 'advance' THEN
      INSERT INTO advances (employee_id, amount, remaining, monthly_deduct, reason, tenant_id, status, doc_number, count_session_id)
      VALUES (g.employee_id, g.amount, g.amount, least(g.monthly, g.amount),
              'عجز جرد ' || coalesce(v_bname, '') || ' — سند ' || v_doc || ' — ' || e.entry_number || ' (' || array_length(g.codes, 1) || ' صنف)', s.tenant_id, 'active',
              v_doc, p_session)
      RETURNING id INTO v_adv;
      v_lines := v_lines || jsonb_build_array(
        jsonb_build_object('account_id', v_acc1450, 'debit', g.amount, 'credit', 0, 'description', 'عجز جرد على موظف — سلفة بأقساط'),
        jsonb_build_object('account_id', v_acc5600, 'debit', 0, 'credit', g.amount, 'description', 'العجز يتحمله الموظف'));
      v_applied := jsonb_build_object('advance_id', v_adv);
    ELSE
      INSERT INTO employee_adjustments (tenant_id, branch_id, employee_id, month, entry_date, kind, amount, reason, status, created_by)
      VALUES (s.tenant_id, s.branch_id, g.employee_id, v_month, e.entry_date, 'penalty', g.amount,
              'عجز جرد ' || coalesce(v_bname, '') || ' — سند ' || v_doc || ' — ' || e.entry_number || ' (' || array_length(g.codes, 1) || ' صنف)', 'active', auth.uid())
      RETURNING id INTO v_adj;
      v_applied := jsonb_build_object('adjustment_id', v_adj);
    END IF;
    UPDATE count_bearers b SET applied = coalesce(b.applied, '{}'::jsonb) || v_applied || jsonb_build_object('amount', g.amount, 'entry', e.entry_number, 'doc', v_doc, 'day', e.entry_date,
           'monthly', CASE WHEN g.mode = 'advance' THEN least(g.monthly, g.amount) END, 'items', v_gitems)
     WHERE b.id IN (SELECT DISTINCT src FROM jsonb_to_recordset(v_items) AS t(bearer text, employee_id uuid, mode text, src uuid)
                     WHERE bearer = 'employee' AND employee_id = g.employee_id AND mode = g.mode);
    v_n := v_n + 1;
  END LOOP;

  -- partners (0407): the shortage only; «advance» = a partner advance paid back from his next profit share,
  -- «penalty» = taken from his profit now. No till row (app.partner_money keeps the old journal triggers out).
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(v_items) AS t(bearer text, short numeric) WHERE bearer = 'partner' AND short > 0) THEN
    v_acc1400 := public.ensure_account(s.tenant_id, '1400', 'Partner Advances', 'asset'::account_type);
    v_acc3850 := public.ensure_account(s.tenant_id, '3850', 'Partners Current Account', 'equity'::account_type);
    PERFORM set_config('app.partner_money', '1', true);
  END IF;
  FOR g IN SELECT partner_id, mode, round(sum(short), 2) AS amount, array_agg(code) AS codes
             FROM jsonb_to_recordset(v_items) AS t(code text, short numeric, bearer text, partner_id uuid, mode text)
            WHERE bearer = 'partner' AND short > 0 GROUP BY partner_id, mode LOOP
    v_doc := 'SJ-' || lpad(nextval('public.count_bearer_doc_seq')::text, 4, '0');
    SELECT name INTO v_pname FROM equity_partners WHERE id = g.partner_id;
    SELECT coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'name', t.name, 'qty', t.qty, 'value', round(t.short, 2),
             'real', round(t.real_short, 2), 'cost', CASE WHEN t.qty > 0 THEN round(t.short / t.qty, 2) END) ORDER BY t.code), '[]'::jsonb) INTO v_gitems
      FROM jsonb_to_recordset(v_items) AS t(code text, name text, qty numeric, short numeric, real_short numeric, bearer text, partner_id uuid, mode text)
     WHERE t.bearer = 'partner' AND t.short > 0 AND t.partner_id = g.partner_id AND t.mode = g.mode;
    IF g.mode = 'advance' THEN
      INSERT INTO partner_advances (tenant_id, partner_id, amount, remaining_amount, advance_date, installments_count, monthly_deduction,
                                    status, reason, created_by, repay_mode)
      VALUES (s.tenant_id, g.partner_id, g.amount, g.amount, e.entry_date, 1, g.amount, 'active',
              'عجز جرد ' || coalesce(v_bname, '') || ' — سند ' || v_doc || ' — ' || e.entry_number || ' — يُخصم من أرباحه', auth.uid(), 'profit')
      RETURNING id INTO v_adv;
      v_lines := v_lines || jsonb_build_array(
        jsonb_build_object('account_id', v_acc1400, 'debit', g.amount, 'credit', 0, 'description', 'عجز جرد على الشريك ' || coalesce(v_pname, '') || ' — سلفة من أرباحه'),
        jsonb_build_object('account_id', v_acc5600, 'debit', 0, 'credit', g.amount, 'description', 'العجز يتحمله الشريك'));
      v_applied := jsonb_build_object('partner_advance_id', v_adv);
    ELSE
      INSERT INTO partner_transactions (tenant_id, partner_id, transaction_type, amount, description, month_year, created_by, movement_date, branch_id)
      VALUES (s.tenant_id, g.partner_id, 'profit_withdrawal', g.amount,
              'عجز جرد ' || coalesce(v_bname, '') || ' — سند ' || v_doc || ' — ' || e.entry_number || ' (خصم من الربح)', v_month, auth.uid(), e.entry_date, s.branch_id)
      RETURNING id INTO v_ptx;
      v_lines := v_lines || jsonb_build_array(
        jsonb_build_object('account_id', v_acc3850, 'debit', g.amount, 'credit', 0, 'description', 'عجز جرد خُصم من ربح ' || coalesce(v_pname, '')),
        jsonb_build_object('account_id', v_acc5600, 'debit', 0, 'credit', g.amount, 'description', 'العجز يتحمله الشريك'));
      v_applied := jsonb_build_object('partner_tx_id', v_ptx);
    END IF;
    UPDATE count_bearers b SET applied = coalesce(b.applied, '{}'::jsonb) || v_applied || jsonb_build_object('amount', g.amount, 'entry', e.entry_number,
           'doc', v_doc, 'day', e.entry_date, 'items', v_gitems)
     WHERE b.id IN (SELECT DISTINCT src FROM jsonb_to_recordset(v_items) AS t(bearer text, partner_id uuid, mode text, src uuid)
                     WHERE bearer = 'partner' AND partner_id = g.partner_id AND mode = g.mode);
    v_n := v_n + 1;
  END LOOP;
  PERFORM set_config('app.partner_money', '', true);

  IF jsonb_array_length(v_lines) > 0 THEN
    PERFORM public.post_journal_lines(s.tenant_id, e.entry_date, 'فروقات جرد — من يتحملها — ' || e.entry_number, 'inventory_session', p_session, v_lines, s.branch_id);
  END IF;
  UPDATE count_bearers b SET applied = coalesce(b.applied, '{}'::jsonb) || jsonb_build_object('entry', e.entry_number, 'prior_short', v_prior_short, 'prior_surplus', v_prior_sur)
   WHERE b.session_id = p_session AND b.bearer = 'prior';
END $function$;
REVOKE ALL ON FUNCTION public._count_apply_bearers(uuid) FROM PUBLIC, anon, authenticated;

-- 5) undone with the approval («تعديل الجرد» / «إلغاء الجرد» reverse the entry): + the partner part -----------------------
CREATE OR REPLACE FUNCTION public._count_undo_bearers(p_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE b record; v_name text;
BEGIN
  FOR b IN SELECT * FROM count_bearers WHERE session_id = p_session AND applied IS NOT NULL LOOP
    IF b.applied ? 'advance_id' THEN
      IF coalesce((SELECT sum(p.amount) FROM advance_payments p WHERE p.advance_id = (b.applied->>'advance_id')::uuid), 0) > 0.005
         OR EXISTS (SELECT 1 FROM advances a WHERE a.id = (b.applied->>'advance_id')::uuid AND a.status <> 'cancelled'
                     AND round(coalesce(a.remaining, 0), 2) < round(coalesce(a.amount, 0), 2)) THEN
        SELECT name INTO v_name FROM employees WHERE id = b.employee_id;
        RAISE EXCEPTION 'سلفة عجز الجرد على % (سند %) خُصم منها — ألغِ الخصم أولاً (المرتب أو سند رد السلفة)', coalesce(v_name, 'الموظف'), b.applied->>'doc';
      END IF;
      UPDATE advances SET status = 'cancelled', remaining = 0, cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = 'تعديل / إلغاء الجرد'
       WHERE id = (b.applied->>'advance_id')::uuid AND status <> 'cancelled';
    END IF;
    IF b.applied ? 'adjustment_id' THEN
      IF EXISTS (SELECT 1 FROM employee_adjustments a JOIN salaries x ON x.id = a.salary_id AND x.status = 'active'
                  WHERE a.id = (b.applied->>'adjustment_id')::uuid) THEN
        SELECT name INTO v_name FROM employees WHERE id = b.employee_id;
        RAISE EXCEPTION 'جزاء عجز الجرد على % (سند %) خُصم من مرتب — ألغِ صرف ذلك المرتب أولاً', coalesce(v_name, 'الموظف'), b.applied->>'doc';
      END IF;
      UPDATE employee_adjustments SET status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = 'تعديل / إلغاء الجرد'
       WHERE id = (b.applied->>'adjustment_id')::uuid AND status = 'active';
    END IF;
    IF b.applied ? 'partner_advance_id' THEN                    -- 0407
      IF coalesce((SELECT sum(x.amount) FROM partner_advance_payments x WHERE x.advance_id = (b.applied->>'partner_advance_id')::uuid AND x.status = 'active'), 0) > 0.005 THEN
        SELECT name INTO v_name FROM equity_partners WHERE id = b.partner_id;
        RAISE EXCEPTION 'سلفة عجز الجرد على الشريك % (سند %) اتخصم منها من توزيع أرباح — ألغِ التوزيع أولاً', coalesce(v_name, ''), b.applied->>'doc';
      END IF;
      PERFORM set_config('app.partner_money', '1', true);
      UPDATE partner_advances SET status = 'cancelled', remaining_amount = 0, notes = btrim(coalesce(notes, '') || ' اتلغت مع تعديل / إلغاء الجرد')
       WHERE id = (b.applied->>'partner_advance_id')::uuid AND status <> 'cancelled';
      PERFORM set_config('app.partner_money', '', true);
    END IF;
    IF b.applied ? 'partner_tx_id' THEN                         -- 0407
      UPDATE partner_transactions SET is_void = true, cancel_reason = 'تعديل / إلغاء الجرد', cancelled_by = auth.uid(), cancelled_at = now()
       WHERE id = (b.applied->>'partner_tx_id')::uuid AND NOT coalesce(is_void, false);
    END IF;
  END LOOP;
  UPDATE count_bearers SET applied = NULL WHERE session_id = p_session;
END $function$;
REVOKE ALL ON FUNCTION public._count_undo_bearers(uuid) FROM PUBLIC, anon, authenticated;

-- 6) readers: the partner's name ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.count_bearers_of(p_session uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('code', b.code, 'bearer', b.bearer, 'employee_id', b.employee_id, 'employee', e.name,
           'partner_id', b.partner_id, 'partner', q.name, 'mode', b.mode, 'monthly', b.monthly, 'applied', b.applied) ORDER BY b.code NULLS FIRST), '[]'::jsonb)
    FROM count_bearers b LEFT JOIN employees e ON e.id = b.employee_id LEFT JOIN equity_partners q ON q.id = b.partner_id
   WHERE b.session_id = p_session AND b.tenant_id = public.current_tenant_id();
$function$;

CREATE OR REPLACE FUNCTION public._count_bearer_summary(p_session uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT jsonb_build_object(
    'prior_short', coalesce((SELECT max((b.applied->>'prior_short')::numeric) FROM count_bearers b
                              WHERE b.session_id = p_session AND b.bearer = 'prior' AND b.applied IS NOT NULL), 0),
    'prior_surplus', coalesce((SELECT max((b.applied->>'prior_surplus')::numeric) FROM count_bearers b
                              WHERE b.session_id = p_session AND b.bearer = 'prior' AND b.applied IS NOT NULL), 0),
    'employees', coalesce((SELECT jsonb_agg(jsonb_build_object('name', em.name, 'mode', d.mode, 'amount', d.amount, 'doc', d.doc,
                                 'monthly', d.monthly) ORDER BY d.doc)
                             FROM (SELECT DISTINCT ON (b.applied->>'doc') b.employee_id, b.mode, (b.applied->>'amount')::numeric AS amount,
                                          b.applied->>'doc' AS doc, (b.applied->>'monthly')::numeric AS monthly
                                     FROM count_bearers b
                                    WHERE b.session_id = p_session AND b.bearer = 'employee' AND b.applied ? 'doc'
                                    ORDER BY b.applied->>'doc') d
                             JOIN employees em ON em.id = d.employee_id), '[]'::jsonb),
    'partners', coalesce((SELECT jsonb_agg(jsonb_build_object('name', q.name, 'mode', d.mode, 'amount', d.amount, 'doc', d.doc) ORDER BY d.doc)
                             FROM (SELECT DISTINCT ON (b.applied->>'doc') b.partner_id, b.mode, (b.applied->>'amount')::numeric AS amount, b.applied->>'doc' AS doc
                                     FROM count_bearers b
                                    WHERE b.session_id = p_session AND b.bearer = 'partner' AND b.applied ? 'doc'
                                    ORDER BY b.applied->>'doc') d
                             JOIN equity_partners q ON q.id = d.partner_id), '[]'::jsonb));
$function$;
REVOKE ALL ON FUNCTION public._count_bearer_summary(uuid) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.count_set_bearer(uuid, text, text, uuid, text, numeric, uuid), public.count_set_value(uuid, text, numeric, text, text),
  public.count_bearers_of(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_set_bearer(uuid, text, text, uuid, text, numeric, uuid), public.count_set_value(uuid, text, numeric, text, text),
  public.count_bearers_of(uuid) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('count_set_value', '0407', 'القيمة المعتمدة لفرق صنف في الجرد — المالك')
ON CONFLICT (function_name) DO NOTHING;

-- 7) fix found in the dry run: «إلغاء الجرد» reverses EVERY entry of the count in one loop, and each reversal took the number
--    'JRDX-' + now() to the second → a count with a «من يتحملها» entry (0379) failed with a duplicate number. Same body,
--    the number now carries clock_timestamp() to the microsecond (like count_provisional_reopen).
DO $patch$
DECLARE d text; v_old text := $q$v_num := 'JRDX-' || to_char(now(),'YYYYMMDDHH24MISS');$q$;
BEGIN
  d := pg_get_functiondef('public.cancel_inventory_session(uuid,text)'::regprocedure);
  IF position(v_old IN d) = 0 THEN RAISE EXCEPTION '0407: cancel_inventory_session body changed — patch by hand'; END IF;
  d := replace(d, v_old, $q$v_num := 'JRDX-' || to_char(clock_timestamp() AT TIME ZONE 'Africa/Cairo', 'YYYYMMDDHH24MISSUS');$q$);
  EXECUTE d;
END $patch$;
