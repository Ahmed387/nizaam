-- 0379 «الفرق على مين؟» في تسوية الجرد (owner «نفذ» 2026-12-12: «لكل فرع لان دى تسوية جماعية، ولو لكل صنف لوحده يبقي في
-- المراجعة»؛ «سلفة بأقساط شهرية او جزاء يتخصم مرة واحدة علي حسب ما نقرر خلي في الامكانية اننا نختار»).
-- Who bears a count difference, chosen per BRANCH in the bulk settlement and per ITEM when an item is settled alone:
--   year     — this year's profit and loss (as before: shortage Dr 5600 / Cr 1300, surplus Dr 1300 / Cr 4300);
--   prior    — prior years' profit (3800): a second entry on the same day moves it there (shortage Dr 3800 / Cr 5600,
--              surplus Dr 4300 / Cr 3800), 2026 profit untouched;
--   employee — the SHORTAGE is his (a surplus stays with the year): 'advance' = an employee advance with a monthly
--              instalment, no cash (Dr 1450 / Cr 5600; salaries deduct it like any advance); 'penalty' = a «جزاء» of the
--              approval month on him (employee_adjustments), taken once from his next salary.
-- A choice is a row in count_bearers (item row wins over the branch row; no row or 'year' = the year). It is applied when the count is
-- approved (normal or provisional) by trigger, and undone when the count is reopened («تعديل الجرد») or cancelled — refused
-- once a salary already deducted the advance / the penalty (cancel that salary first).
-- Owner «نفذ» 2026-12-12 23:24: (1) the waiting provisional settlement says how much went to the year, to prior years and to
-- employees (count_provisional_list → «moved»); (2) every employee advance / penalty made by a count has its own document
-- «سند عجز جرد» SJ-<n> (number on the advance, items + values printable by count_doc), and «إلغاء السلفة» refuses it
-- (it goes with «تعديل الجرد» / «إلغاء الجرد», which also reverse its entry).

CREATE TABLE IF NOT EXISTS public.count_bearers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.inventory_sessions(id) ON DELETE CASCADE,
  code text,                                   -- NULL = the branch's choice; else one item of the count
  bearer text NOT NULL CHECK (bearer IN ('year', 'prior', 'employee')),
  employee_id uuid REFERENCES public.employees(id),
  mode text CHECK (mode IN ('advance', 'penalty')),
  monthly numeric(12,2) CHECK (monthly IS NULL OR monthly > 0),
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  applied jsonb,                               -- what the approval did: {entry, advances[], adjustments[], prior, employee}
  CHECK (bearer <> 'employee' OR (employee_id IS NOT NULL AND mode IS NOT NULL)),
  CHECK (mode <> 'advance' OR monthly IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_count_bearers ON public.count_bearers (session_id, code) NULLS NOT DISTINCT;
ALTER TABLE public.count_bearers ENABLE ROW LEVEL SECURITY;
DO $p$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'count_bearers' AND policyname = 'company_read') THEN
    CREATE POLICY company_read ON public.count_bearers FOR SELECT TO authenticated USING (tenant_id = (SELECT public.current_tenant_id()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'count_bearers' AND policyname = 'suspended_block_write') THEN
    CREATE POLICY suspended_block_write ON public.count_bearers AS RESTRICTIVE FOR ALL TO authenticated
      USING ((SELECT public.is_super_admin((SELECT auth.uid()))) OR NOT (SELECT public.current_tenant_is_suspended()))
      WITH CHECK ((SELECT public.is_super_admin((SELECT auth.uid()))) OR NOT (SELECT public.current_tenant_is_suspended()));
  END IF;
END $p$;
REVOKE ALL ON public.count_bearers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.count_bearers TO authenticated;

-- «سند عجز جرد» numbers and the advance's link to its count
CREATE SEQUENCE IF NOT EXISTS public.count_bearer_doc_seq;
REVOKE ALL ON SEQUENCE public.count_bearer_doc_seq FROM PUBLIC, anon, authenticated;
ALTER TABLE public.advances ADD COLUMN IF NOT EXISTS doc_number text;
ALTER TABLE public.advances ADD COLUMN IF NOT EXISTS count_session_id uuid REFERENCES public.inventory_sessions(id);

-- the owner's choice (a money decision: owner only, like the approval itself)
CREATE OR REPLACE FUNCTION public.count_set_bearer(p_session uuid, p_code text, p_bearer text, p_employee uuid DEFAULT NULL,
  p_mode text DEFAULT NULL, p_monthly numeric DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s record;
BEGIN
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session;
  IF s.id IS NULL THEN RAISE EXCEPTION 'الجرد غير موجود'; END IF;
  IF NOT public._count_is_owner(s.tenant_id) THEN RAISE EXCEPTION 'اختيار من يتحمل الفرق لمالك الشركة فقط'; END IF;
  IF s.status = 'closed' THEN RAISE EXCEPTION 'الجرد معتمد بالفعل — لتغيير من يتحمل الفرق اختر «تعديل الجرد» أولاً'; END IF;
  IF p_bearer NOT IN ('year', 'prior', 'employee') THEN RAISE EXCEPTION 'اختيار غير معروف'; END IF;
  IF p_bearer = 'employee' THEN
    IF p_employee IS NULL OR NOT EXISTS (SELECT 1 FROM employees e WHERE e.id = p_employee AND e.tenant_id = s.tenant_id) THEN RAISE EXCEPTION 'اختر الموظف'; END IF;
    IF p_mode NOT IN ('advance', 'penalty') THEN RAISE EXCEPTION 'اختر: سلفة بأقساط أو جزاء مرة واحدة'; END IF;
    IF p_mode = 'advance' AND coalesce(p_monthly, 0) <= 0 THEN RAISE EXCEPTION 'اكتب القسط الشهري'; END IF;
  END IF;
  IF p_code IS NOT NULL AND NOT EXISTS (SELECT 1 FROM inventory_session_items i WHERE i.session_id = p_session
                                         AND coalesce(nullif(i.product_code, ''), i.product_id::text) = p_code) THEN
    RAISE EXCEPTION 'الصنف ليس في هذا الجرد';
  END IF;
  -- one row per (count, item) — the branch's row has no item; a new choice replaces the old one
  INSERT INTO count_bearers AS b (tenant_id, session_id, code, bearer, employee_id, mode, monthly, created_by)
  VALUES (s.tenant_id, p_session, p_code, p_bearer, CASE WHEN p_bearer = 'employee' THEN p_employee END,
          CASE WHEN p_bearer = 'employee' THEN p_mode END,
          CASE WHEN p_bearer = 'employee' AND p_mode = 'advance' THEN round(p_monthly, 2) END, auth.uid())
  ON CONFLICT (session_id, code) DO UPDATE SET bearer = EXCLUDED.bearer, employee_id = EXCLUDED.employee_id, mode = EXCLUDED.mode,
    monthly = EXCLUDED.monthly, created_by = EXCLUDED.created_by, created_at = now(), applied = NULL;
END $function$;

-- applied when the count is approved: the approval's own entry stays; a second entry moves what is not the year's
CREATE OR REPLACE FUNCTION public._count_apply_bearers(p_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s record; e record; r record; g record; v_lines jsonb := '[]'::jsonb; v_entry uuid; v_n int := 0;
  v_prior_short numeric := 0; v_prior_sur numeric := 0; v_acc5600 uuid; v_acc4300 uuid; v_acc3800 uuid; v_acc1450 uuid;
  v_adv uuid; v_adj uuid; v_month text; v_bname text; v_applied jsonb; v_items jsonb; v_doc text; v_gitems jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM count_bearers WHERE session_id = p_session AND bearer <> 'year') THEN RETURN; END IF;
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session;
  SELECT * INTO e FROM journal_entries WHERE source_type = 'inventory_session' AND source_id = p_session AND status = 'posted'
     AND reversed_by IS NULL AND entry_number LIKE 'JRD-%' ORDER BY created_at DESC LIMIT 1;
  IF e.id IS NULL THEN RETURN; END IF;                         -- nothing was posted (no money difference)
  v_month := to_char(e.entry_date, 'YYYY-MM');
  SELECT name INTO v_bname FROM branches WHERE id = s.branch_id;
  v_acc5600 := (SELECT id FROM chart_of_accounts WHERE tenant_id = s.tenant_id AND code = '5600');
  v_acc4300 := (SELECT id FROM chart_of_accounts WHERE tenant_id = s.tenant_id AND code = '4300');
  v_acc3800 := public.ensure_account(s.tenant_id, '3800', 'Retained Earnings', 'equity'::account_type);
  v_acc1450 := public.ensure_account(s.tenant_id, '1450', 'Employee Advances', 'asset'::account_type);

  -- the value of each item's difference, as the approval booked it (its adjustment document = the entry number)
  SELECT coalesce(jsonb_agg(to_jsonb(q)), '[]'::jsonb) INTO v_items FROM (
  SELECT x.code, x.name, x.qty, x.short, x.surplus, coalesce(bi.bearer, bb.bearer, 'year') AS bearer, coalesce(bi.employee_id, CASE WHEN bi.id IS NULL THEN bb.employee_id END) AS employee_id,
         coalesce(bi.mode, CASE WHEN bi.id IS NULL THEN bb.mode END) AS mode, coalesce(bi.monthly, CASE WHEN bi.id IS NULL THEN bb.monthly END) AS monthly, coalesce(bi.id, bb.id) AS src
    FROM (SELECT coalesce(nullif(si.product_code, ''), it.product_id::text) AS code, max(it.product_name) AS name,
                 sum(CASE WHEN it.difference < 0 THEN -it.difference ELSE 0 END) AS qty,
                 sum(CASE WHEN it.difference < 0 THEN -it.difference * it.unit_cost ELSE 0 END) AS short,
                 sum(CASE WHEN it.difference > 0 THEN it.difference * it.unit_cost ELSE 0 END) AS surplus
            FROM stock_adjustments sa JOIN stock_adjustment_items it ON it.adjustment_id = sa.id
            LEFT JOIN LATERAL (SELECT i.product_code FROM inventory_session_items i WHERE i.session_id = p_session AND i.product_id = it.product_id LIMIT 1) si ON true
           WHERE sa.adjustment_number = e.entry_number AND sa.branch_id = s.branch_id
           GROUP BY 1) x
    LEFT JOIN count_bearers bi ON bi.session_id = p_session AND bi.code = x.code
    LEFT JOIN count_bearers bb ON bb.session_id = p_session AND bb.code IS NULL) q;

  -- prior years: shortage and surplus both move to 3800
  SELECT round(coalesce(sum(short), 0), 2), round(coalesce(sum(surplus), 0), 2) INTO v_prior_short, v_prior_sur FROM jsonb_to_recordset(v_items) AS t(code text, name text, qty numeric, short numeric, surplus numeric, bearer text, employee_id uuid, mode text, monthly numeric, src uuid) WHERE bearer = 'prior';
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
             FROM jsonb_to_recordset(v_items) AS t(code text, name text, qty numeric, short numeric, surplus numeric, bearer text, employee_id uuid, mode text, monthly numeric, src uuid) WHERE bearer = 'employee' AND short > 0 GROUP BY employee_id, mode LOOP
    v_doc := 'SJ-' || lpad(nextval('public.count_bearer_doc_seq')::text, 4, '0');
    SELECT coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'name', t.name, 'qty', t.qty, 'value', round(t.short, 2),
             'cost', CASE WHEN t.qty > 0 THEN round(t.short / t.qty, 2) END) ORDER BY t.code), '[]'::jsonb) INTO v_gitems
      FROM jsonb_to_recordset(v_items) AS t(code text, name text, qty numeric, short numeric, surplus numeric, bearer text, employee_id uuid, mode text, monthly numeric, src uuid)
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
     WHERE b.id IN (SELECT DISTINCT src FROM jsonb_to_recordset(v_items) AS t(code text, name text, qty numeric, short numeric, surplus numeric, bearer text, employee_id uuid, mode text, monthly numeric, src uuid) WHERE bearer = 'employee' AND employee_id = g.employee_id AND mode = g.mode);
    v_n := v_n + 1;
  END LOOP;

  IF jsonb_array_length(v_lines) > 0 THEN
    PERFORM public.post_journal_lines(s.tenant_id, e.entry_date, 'فروقات جرد — من يتحملها — ' || e.entry_number, 'inventory_session', p_session, v_lines, s.branch_id);
  END IF;
  UPDATE count_bearers b SET applied = coalesce(b.applied, '{}'::jsonb) || jsonb_build_object('entry', e.entry_number, 'prior_short', v_prior_short, 'prior_surplus', v_prior_sur)
   WHERE b.session_id = p_session AND b.bearer = 'prior';
END $function$;
REVOKE ALL ON FUNCTION public._count_apply_bearers(uuid) FROM PUBLIC, anon, authenticated;

-- undone with the approval: the entries go with «تعديل الجرد» / «إلغاء الجرد»; the advance / penalty are cancelled here
CREATE OR REPLACE FUNCTION public._count_undo_bearers(p_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE b record; v_name text;
BEGIN
  FOR b IN SELECT * FROM count_bearers WHERE session_id = p_session AND applied IS NOT NULL LOOP
    IF b.applied ? 'advance_id' THEN
      -- same rule as «إلغاء السلفة»: nothing taken from it yet (a salary, a daily wage or a repayment voucher)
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
  END LOOP;
  UPDATE count_bearers SET applied = NULL WHERE session_id = p_session;
END $function$;
REVOKE ALL ON FUNCTION public._count_undo_bearers(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_count_apply_bearers()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF NEW.status = 'closed' AND OLD.status IS DISTINCT FROM 'closed' AND NEW.approved_at IS NOT NULL THEN
    PERFORM public._count_apply_bearers(NEW.id);
  END IF;
  RETURN NULL;
END $function$;
CREATE OR REPLACE TRIGGER zz_count_apply_bearers AFTER UPDATE OF status ON public.inventory_sessions
  FOR EACH ROW EXECUTE FUNCTION public.trg_count_apply_bearers();

-- «تعديل الجرد» and «إلغاء الجرد» undo the employee part first (they already reverse every entry of the count)
DO $$
DECLARE d text; d0 text;
BEGIN
  d := pg_get_functiondef('public.count_provisional_reopen(uuid,text)'::regprocedure); d0 := d;
  d := replace(d, $a$  PERFORM set_config('app.stocktake_apply', 'on', true);
  PERFORM set_config('app.count_reopen', '1', true);$a$,
    $b$  PERFORM public._count_undo_bearers(p_session);   -- 0379
  PERFORM set_config('app.stocktake_apply', 'on', true);
  PERFORM set_config('app.count_reopen', '1', true);$b$);
  IF d = d0 THEN RAISE EXCEPTION '0379: count_provisional_reopen text not found'; END IF;
  EXECUTE d;

  d := pg_get_functiondef('public.cancel_inventory_session(uuid,text)'::regprocedure); d0 := d;
  d := replace(d, $a$    RAISE EXCEPTION 'الجرد ده مش معتمد أصلاً';
  END IF;
$a$, $b$    RAISE EXCEPTION 'الجرد ده مش معتمد أصلاً';
  END IF;
  PERFORM public._count_undo_bearers(p_session_id);   -- 0379
$b$);
  IF d = d0 THEN RAISE EXCEPTION '0379: cancel_inventory_session text not found'; END IF;
  EXECUTE d;
END $$;

-- «إلغاء السلفة» of an advance made by a count: refused — it goes with «تعديل الجرد» / «إلغاء الجرد» (they reverse its entry too)
DO $$
DECLARE d text; d0 text;
BEGIN
  d := pg_get_functiondef('public.cancel_employee_advance(uuid,text)'::regprocedure); d0 := d;
  d := replace(d, $a$  IF a.status = 'cancelled' THEN RAISE EXCEPTION 'السلفة ملغية قبل كده'; END IF;$a$,
    $b$  IF a.status = 'cancelled' THEN RAISE EXCEPTION 'السلفة ملغية قبل كده'; END IF;
  IF a.count_session_id IS NOT NULL THEN   -- 0379
    RAISE EXCEPTION 'هذه السلفة من عجز جرد (سند %) — تُلغى من الجرد نفسه: «تعديل الجرد» أو «إلغاء الجرد»', coalesce(a.doc_number, '');
  END IF;$b$);
  IF d = d0 THEN RAISE EXCEPTION '0379: cancel_employee_advance text not found'; END IF;
  EXECUTE d;
END $$;

-- what moved away from the year (prior years, employees) — once the count is approved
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
                             JOIN employees em ON em.id = d.employee_id), '[]'::jsonb));
$function$;
REVOKE ALL ON FUNCTION public._count_bearer_summary(uuid) FROM PUBLIC, anon, authenticated;

-- the owner's waiting provisional settlements now also say what went where (0376 + «moved»)
CREATE OR REPLACE FUNCTION public.count_provisional_list()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_tenant uuid := public.current_tenant_id();
BEGIN
  IF v_tenant IS NULL OR NOT public._count_is_owner(v_tenant) THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(x ORDER BY x.provisional_at) FROM (
      SELECT s.id, s.branch_id, b.name AS branch, s.provisional_at, s.approved_at,
             (SELECT count(*) FROM inventory_adjustments a WHERE a.session_id = s.id) AS items,
             -- the approval's own entries (JRD-…): the gross shortage / surplus
             coalesce((SELECT sum(l.debit) FROM journal_entries e JOIN journal_entry_lines l ON l.entry_id = e.id
                        JOIN chart_of_accounts c ON c.id = l.account_id
                       WHERE e.source_type = 'inventory_session' AND e.source_id = s.id AND e.status = 'posted' AND c.code = '5600'), 0) AS shortage,
             coalesce((SELECT sum(l.credit) FROM journal_entries e JOIN journal_entry_lines l ON l.entry_id = e.id
                        JOIN chart_of_accounts c ON c.id = l.account_id
                       WHERE e.source_type = 'inventory_session' AND e.source_id = s.id AND e.status = 'posted' AND c.code = '4300'), 0) AS surplus,
             public._count_bearer_summary(s.id) AS moved,
             (SELECT count(DISTINCT ii.product_id) FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
               WHERE i.branch_id = s.branch_id AND i.created_at > s.approved_at AND i.status <> 'cancelled'
                 AND ii.product_id IN (SELECT a.product_id FROM inventory_adjustments a WHERE a.session_id = s.id)) AS sold_after
        FROM inventory_sessions s JOIN branches b ON b.id = s.branch_id
       WHERE s.tenant_id = v_tenant AND s.provisional AND s.status = 'closed'
    ) x), '[]'::jsonb);
END $function$;

-- «سند عجز جرد» to print: who, how much, which items, the count's adjustment number
CREATE OR REPLACE FUNCTION public.count_doc(p_doc text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE b record; v_uid uuid := auth.uid(); v_status text;
BEGIN
  SELECT cb.*, e.name AS employee, e.branch_id AS emp_branch, s.branch_id, br.name AS branch, s.tenant_id AS t
    INTO b FROM count_bearers cb JOIN inventory_sessions s ON s.id = cb.session_id JOIN branches br ON br.id = s.branch_id
    LEFT JOIN employees e ON e.id = cb.employee_id
   WHERE cb.applied->>'doc' = p_doc AND cb.tenant_id = public.current_tenant_id() LIMIT 1;
  IF b.id IS NULL THEN RAISE EXCEPTION 'السند غير موجود'; END IF;
  IF NOT (public._count_is_owner(b.t) OR public.is_admin(v_uid) OR public.is_super_admin(v_uid)) THEN
    PERFORM public.assert_access(coalesce(b.emp_branch, b.branch_id), 'advances.view');
  END IF;
  v_status := CASE WHEN b.applied ? 'advance_id' THEN (SELECT status FROM advances WHERE id = (b.applied->>'advance_id')::uuid)
                   ELSE (SELECT status FROM employee_adjustments WHERE id = (b.applied->>'adjustment_id')::uuid) END;
  RETURN jsonb_build_object('doc', p_doc, 'kind', b.mode, 'employee', b.employee, 'branch', b.branch, 'entry', b.applied->>'entry',
    'day', b.applied->>'day', 'amount', (b.applied->>'amount')::numeric, 'monthly', (b.applied->>'monthly')::numeric,
    'items', coalesce(b.applied->'items', '[]'::jsonb), 'status', v_status);
END $function$;

-- the list of the owner's waiting provisional settlements says who bears what
CREATE OR REPLACE FUNCTION public.count_bearers_of(p_session uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('code', b.code, 'bearer', b.bearer, 'employee_id', b.employee_id, 'employee', e.name,
           'mode', b.mode, 'monthly', b.monthly, 'applied', b.applied) ORDER BY b.code NULLS FIRST), '[]'::jsonb)
    FROM count_bearers b LEFT JOIN employees e ON e.id = b.employee_id
   WHERE b.session_id = p_session AND b.tenant_id = public.current_tenant_id();
$function$;

REVOKE ALL ON FUNCTION public.count_set_bearer(uuid, text, text, uuid, text, numeric), public.count_bearers_of(uuid), public.count_doc(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_set_bearer(uuid, text, text, uuid, text, numeric), public.count_bearers_of(uuid), public.count_doc(text) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('count_doc', '0379', 'سند عجز جرد على موظف — طباعة'),
  ('count_set_bearer', '0379', 'من يتحمل فرق الجرد — المالك'),
  ('count_bearers_of', '0379', 'اختيارات من يتحمل فرق الجرد — قراءة')
ON CONFLICT DO NOTHING;
REVOKE ALL ON FUNCTION public.trg_count_apply_bearers() FROM PUBLIC, anon, authenticated;
