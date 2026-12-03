-- 0311 — «أرصدة الأوعية بالأرقام» (owner 2026-12-03: «نفذ» — tab in «الأرصدة الافتتاحية», each branch its share of a number,
--        «المتاح للإرسال» = the branch's share, (أ)).
-- Why: the money of a vessel (فودافون كاش, إنستاباي, باي موب, البنك…) is right in total, but no till row says WHICH number holds it
--   (every «سهل» import row carries «سهل» as its number), so every number shows 0.
-- What: the owner writes, for one branch and one vessel, how much of that branch's money is on each number TODAY.
--   * It moves money between «غير موزّع على رقم» and the numbers: no till row, no voucher, no journal entry — the vessel total,
--     the till, the books and the profit do not change.
--   * When the numbers (+ the numbers he did not touch) do not add up to the vessel in the system, the difference is a normal
--     «تسوية الوعاء» (submit_vessel_count, owner → booked at once with the treatment he chooses) — the same rules and accounts.
--   * Writing again later puts each number to the new figure (the line keeps before → after), so a mistake is fixed by a new save.
-- Number balances (vessel_account_balances per branch, vessel_account_usage in the whole company) add these lines; the vessel's
-- «من غير حساب» row loses what was moved. Rollback: drop the two tables and re-create the two functions from 0282 / 0310.

CREATE SEQUENCE IF NOT EXISTS public.vessel_allocation_seq;

CREATE TABLE IF NOT EXISTS public.vessel_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  alloc_number text NOT NULL,                  -- VA00001
  payment_method text NOT NULL,
  alloc_date date NOT NULL,
  system_balance numeric NOT NULL,             -- the vessel in the system before (this branch)
  numbers_total numeric NOT NULL,              -- what the numbers hold after (written + untouched numbers)
  difference numeric NOT NULL,                 -- numbers_total − system_balance (booked by the count)
  vessel_count_id uuid REFERENCES public.vessel_counts(id),
  note text,
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vessel_allocations_branch_idx ON public.vessel_allocations (branch_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.vessel_allocation_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  allocation_id uuid NOT NULL REFERENCES public.vessel_allocations(id),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  payment_method text NOT NULL,
  vessel_account_id uuid NOT NULL REFERENCES public.vessel_accounts(id),
  before_balance numeric NOT NULL,             -- the number's balance in this branch before
  target numeric NOT NULL,                     -- what the owner wrote
  amount numeric NOT NULL                      -- target − before: added to the number, taken from «غير موزّع»
);
CREATE INDEX IF NOT EXISTS vessel_allocation_lines_acc_idx ON public.vessel_allocation_lines (vessel_account_id, branch_id);
CREATE INDEX IF NOT EXISTS vessel_allocation_lines_branch_idx ON public.vessel_allocation_lines (branch_id, payment_method);
CREATE INDEX IF NOT EXISTS vessel_allocation_lines_alloc_idx ON public.vessel_allocation_lines (allocation_id);

DO $rls$
DECLARE tb text;
BEGIN
  FOREACH tb IN ARRAY ARRAY['vessel_allocations', 'vessel_allocation_lines'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tb);
    EXECUTE format('DROP POLICY IF EXISTS owner_read ON public.%I', tb);
    EXECUTE format($p$CREATE POLICY owner_read ON public.%I FOR SELECT TO authenticated
      USING (tenant_id = (SELECT public.current_tenant_id()) AND (SELECT public.is_owner((SELECT auth.uid()))))$p$, tb);
    EXECUTE format('DROP POLICY IF EXISTS suspended_block_write ON public.%I', tb);
    EXECUTE format($p$CREATE POLICY suspended_block_write ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
      USING ((SELECT public.is_super_admin((SELECT auth.uid()))) OR NOT (SELECT public.current_tenant_is_suspended()))$p$, tb);
    EXECUTE format('DROP POLICY IF EXISTS branch_paused_read ON public.%I', tb);
    EXECUTE format($p$CREATE POLICY branch_paused_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated
      USING (NOT (branch_id = ANY ((SELECT public.paused_branch_ids())::uuid[]))
             OR (SELECT public.is_super_admin((SELECT auth.uid()))) OR (SELECT public.is_owner((SELECT auth.uid())))
             OR (SELECT public.is_admin((SELECT auth.uid()))))$p$, tb);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM authenticated, anon', tb);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', tb);
    EXECUTE format('DROP TRIGGER IF EXISTS zz_block_hard_delete ON public.%I', tb);
    EXECUTE format('CREATE TRIGGER zz_block_hard_delete BEFORE DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.block_hard_delete()', tb);
  END LOOP;
END $rls$;

-- a number's money in one branch (NULL branch = the whole company): its till rows + what was moved onto it
CREATE OR REPLACE FUNCTION public._vessel_account_balance(p_account uuid, p_branch uuid)
RETURNS numeric LANGUAGE sql STABLE SET search_path TO 'public' AS $function$
  SELECT round(
    coalesce((SELECT sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END) FROM public.treasury t
               WHERE t.vessel_account_id = p_account AND (p_branch IS NULL OR t.branch_id = p_branch)), 0)
  + coalesce((SELECT sum(l.amount) FROM public.vessel_allocation_lines l
               WHERE l.vessel_account_id = p_account AND (p_branch IS NULL OR l.branch_id = p_branch)), 0), 2)
$function$;
REVOKE ALL ON FUNCTION public._vessel_account_balance(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ===== balances per branch: + the moved money on the number, − on the vessel's «من غير حساب» row =====
CREATE OR REPLACE FUNCTION public.vessel_account_balances(p_branch uuid DEFAULT NULL::uuid)
 RETURNS TABLE(payment_method text, vessel_account_id uuid, holder_name text, account_number text, is_active boolean, balance numeric, movements bigint, last_at timestamp with time zone)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_t uuid; v_hm text[] := public.my_hidden_methods(); v_ha uuid[] := public.my_hidden_accounts(); v_oa uuid[] := public.my_open_accounts();
BEGIN
  v_t := public.assert_company_access(NULL);
  IF p_branch IS NOT NULL THEN
    PERFORM public.assert_access(p_branch, NULL);
    IF NOT EXISTS (SELECT 1 FROM branches WHERE id = p_branch AND tenant_id = v_t) THEN RAISE EXCEPTION 'الفرع مش موجود'; END IF;
  END IF;
  RETURN QUERY
  WITH src AS (
    SELECT t.payment_method AS pm, t.vessel_account_id AS acc,
           CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END AS v, 1 AS n, t.created_at AS at
      FROM treasury t
     WHERE t.tenant_id = v_t AND t.payment_method IS NOT NULL AND t.payment_method <> 'cash'
       AND (p_branch IS NULL OR t.branch_id = p_branch)
    UNION ALL
    SELECT l.payment_method, l.vessel_account_id, l.amount, 0, NULL::timestamptz
      FROM vessel_allocation_lines l WHERE l.tenant_id = v_t AND (p_branch IS NULL OR l.branch_id = p_branch)
    UNION ALL
    SELECT l.payment_method, NULL::uuid, -l.amount, 0, NULL::timestamptz
      FROM vessel_allocation_lines l WHERE l.tenant_id = v_t AND (p_branch IS NULL OR l.branch_id = p_branch)),
  m AS (
    SELECT s.pm, s.acc, sum(s.v) AS bal, sum(s.n)::bigint AS n, max(s.at) AS last_at
      FROM src s
     WHERE NOT (coalesce(s.acc = ANY (v_ha), false)
                OR (s.pm = ANY (v_hm) AND NOT coalesce(s.acc = ANY (v_oa), false)))
     GROUP BY 1, 2)
  SELECT coalesce(a.payment_method, m.pm), coalesce(a.id, m.acc), a.holder_name, a.account_number, coalesce(a.is_active, true),
         round(coalesce(m.bal, 0), 2), coalesce(m.n, 0), m.last_at
    FROM (SELECT * FROM vessel_accounts WHERE tenant_id = v_t) a
    FULL JOIN m ON m.acc = a.id
   WHERE (a.id IS NOT NULL OR m.acc IS NULL)
     AND NOT (coalesce(coalesce(a.id, m.acc) = ANY (v_ha), false)
              OR (coalesce(a.payment_method, m.pm) = ANY (v_hm) AND NOT coalesce(coalesce(a.id, m.acc) = ANY (v_oa), false)))
   ORDER BY 1, a.sort_order NULLS LAST, a.holder_name NULLS LAST;
END $function$;

-- ===== the whole company's balance of a number (its one wallet) also counts the moved money =====
CREATE OR REPLACE FUNCTION public.vessel_account_usage(p_ids uuid[] DEFAULT NULL)
 RETURNS TABLE (id uuid, payment_method text, holder_name text, account_number text, is_active boolean,
                daily_limit numeric, monthly_limit numeric, sent_today numeric, sent_month numeric, balance numeric,
                sent_count_today integer, last_sent_at timestamptz)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_t uuid; v_day date := public.cairo_today(); v_m0 date := date_trunc('month', public.cairo_today())::date;
BEGIN
  v_t := public.assert_company_access(NULL);
  RETURN QUERY
  SELECT a.id, a.payment_method, a.holder_name, a.account_number, a.is_active, a.daily_limit, a.monthly_limit,
         vessel_account_sent(a.id, v_day, v_day),
         vessel_account_sent(a.id, v_m0, (v_m0 + interval '1 month' - interval '1 day')::date),
         public._vessel_account_balance(a.id, NULL),
         (SELECT count(*)::int FROM treasury t WHERE t.vessel_account_id = a.id AND t.type = 'expense'
             AND NOT coalesce(t.is_fee, false) AND t.transaction_date = v_day),
         (SELECT max(t.created_at) FROM treasury t WHERE t.vessel_account_id = a.id AND t.type = 'expense'
             AND NOT coalesce(t.is_fee, false))
    FROM vessel_accounts a
   WHERE a.tenant_id = v_t AND (p_ids IS NULL OR a.id = ANY (p_ids))
   ORDER BY a.payment_method, a.sort_order, a.holder_name;
END $$;

-- ===== the screen: every branch × money vessel with its numbers (this branch's share), + the last splits =====
CREATE OR REPLACE FUNCTION public.vessel_allocation_board()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid; v_day date := public.cairo_today();
BEGIN
  v_t := public.assert_company_access(NULL);
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'أرصدة الأوعية بالأرقام للمالك بس' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'branches', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name,
      'vessels', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'method', q.m, 'label', public._vessel_label(v_t, q.m),
          'system', public._vessel_balance(b.id, q.m, v_day),
          'pending_count', EXISTS (SELECT 1 FROM vessel_counts c WHERE c.branch_id = b.id AND c.payment_method = q.m AND c.status = 'pending'),
          'numbers', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'holder', a.holder_name, 'number', a.account_number,
                                  'active', a.is_active, 'balance', public._vessel_account_balance(a.id, b.id),
                                  'company_balance', public._vessel_account_balance(a.id, NULL))
                                  ORDER BY a.sort_order NULLS LAST, a.holder_name), '[]'::jsonb)
                        FROM vessel_accounts a WHERE a.tenant_id = v_t AND a.payment_method = q.m
                         AND (coalesce(a.is_active, true) OR public._vessel_account_balance(a.id, b.id) <> 0))) ORDER BY q.m), '[]'::jsonb)
        FROM (SELECT DISTINCT x.m FROM (
                SELECT a.payment_method AS m FROM vessel_accounts a WHERE a.tenant_id = v_t
                UNION SELECT t.payment_method FROM treasury t WHERE t.branch_id = b.id AND coalesce(t.payment_method, '') NOT IN ('', 'cash')) x
               WHERE x.m <> 'cash'
                 AND NOT EXISTS (SELECT 1 FROM transfer_fees f WHERE f.tenant_id = v_t AND f.payment_method = x.m AND f.kind = 'virtual')) q)
      ) ORDER BY b.code NULLS LAST, b.name), '[]'::jsonb)
      FROM branches b WHERE b.tenant_id = v_t AND coalesce(b.is_active, true)
       AND (coalesce(b.code, '') NOT IN ('MAIN-TREASURY', 'PARTNER-CASH')
            OR EXISTS (SELECT 1 FROM treasury t WHERE t.branch_id = b.id AND coalesce(t.payment_method, '') NOT IN ('', 'cash')))),
    'history', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', h.id, 'number', h.alloc_number, 'date', h.alloc_date, 'branch', (SELECT name FROM branches WHERE id = h.branch_id),
        'method', h.payment_method, 'label', public._vessel_label(v_t, h.payment_method),
        'system', h.system_balance, 'total', h.numbers_total, 'difference', h.difference,
        'count_number', (SELECT count_number FROM vessel_counts WHERE id = h.vessel_count_id),
        'by', (SELECT name FROM profiles WHERE id = h.created_by), 'at', h.created_at, 'note', h.note,
        'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('holder', a.holder_name, 'number', a.account_number,
                                    'before', l.before_balance, 'target', l.target) ORDER BY a.sort_order NULLS LAST, a.holder_name), '[]'::jsonb)
                    FROM vessel_allocation_lines l JOIN vessel_accounts a ON a.id = l.vessel_account_id WHERE l.allocation_id = h.id))
        ORDER BY h.created_at DESC, h.alloc_number DESC), '[]'::jsonb)
      FROM (SELECT * FROM vessel_allocations WHERE tenant_id = v_t ORDER BY created_at DESC, alloc_number DESC LIMIT 100) h));
END $function$;

-- ===== save one split: p_lines = [{"id": <vessel account>, "target": <amount on it today in this branch>}, …] =====
CREATE OR REPLACE FUNCTION public.save_vessel_allocation(p_branch uuid, p_method text, p_lines jsonb,
  p_treatment text DEFAULT NULL, p_employee uuid DEFAULT NULL, p_reason text DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_uid uuid := auth.uid(); v_t uuid; v_day date := public.cairo_today(); v_sys numeric; v_total numeric; v_diff numeric;
  v_id uuid; v_num text; v_count jsonb; v_count_id uuid; r record; v_changed int := 0; v_note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  PERFORM public.assert_access(p_branch, NULL);
  SELECT tenant_id INTO v_t FROM public.branches WHERE id = p_branch;
  IF v_t IS NULL OR v_t <> public.current_tenant_id() THEN RAISE EXCEPTION 'الفرع مش موجود'; END IF;
  IF NOT public.is_owner(v_uid) THEN RAISE EXCEPTION 'أرصدة الأوعية بالأرقام للمالك بس' USING ERRCODE = '42501'; END IF;
  IF p_method IS NULL OR p_method = 'cash' OR NOT public.vessel_is_known(v_t, p_method) THEN RAISE EXCEPTION 'الوعاء مش موجود'; END IF;
  IF EXISTS (SELECT 1 FROM public.transfer_fees WHERE tenant_id = v_t AND payment_method = p_method AND kind = 'virtual') THEN
    RAISE EXCEPTION 'ده وعاء دفتري — مفيش فيه فلوس على أرقام';
  END IF;
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) = 0 THEN RAISE EXCEPTION 'اكتب رصيد رقم واحد على الأقل'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('vessel_allocation:' || p_branch || ':' || p_method));

  CREATE TEMP TABLE IF NOT EXISTS _va_in (acc uuid, target numeric) ON COMMIT DROP;
  DELETE FROM _va_in;
  INSERT INTO _va_in SELECT (e->>'id')::uuid, round((e->>'target')::numeric, 2) FROM jsonb_array_elements(p_lines) e;
  IF EXISTS (SELECT 1 FROM _va_in WHERE acc IS NULL OR target IS NULL) THEN RAISE EXCEPTION 'كل رقم لازم يكون له رصيد (صفر أو أكتر)'; END IF;
  IF EXISTS (SELECT 1 FROM _va_in WHERE target < 0) THEN RAISE EXCEPTION 'الرصيد على الرقم مينفعش يبقى بالسالب'; END IF;
  IF (SELECT count(*) FROM _va_in) <> (SELECT count(DISTINCT acc) FROM _va_in) THEN RAISE EXCEPTION 'رقم متكرر في التوزيع'; END IF;
  IF EXISTS (SELECT 1 FROM _va_in i LEFT JOIN public.vessel_accounts a ON a.id = i.acc AND a.tenant_id = v_t AND a.payment_method = p_method
              WHERE a.id IS NULL) THEN RAISE EXCEPTION 'فيه رقم مش تبع الوعاء ده'; END IF;

  v_sys := public._vessel_balance(p_branch, p_method, v_day);
  -- the numbers after = what was written + the numbers of this vessel not in the list (they keep their balance)
  v_total := round((SELECT coalesce(sum(target), 0) FROM _va_in)
           + coalesce((SELECT sum(public._vessel_account_balance(a.id, p_branch)) FROM public.vessel_accounts a
                        WHERE a.tenant_id = v_t AND a.payment_method = p_method AND a.id NOT IN (SELECT acc FROM _va_in)), 0), 2);
  v_diff := round(v_total - v_sys, 2);
  SELECT count(*) INTO v_changed FROM _va_in i WHERE abs(i.target - public._vessel_account_balance(i.acc, p_branch)) >= 0.01;
  IF v_changed = 0 AND abs(v_diff) < 0.01 THEN RAISE EXCEPTION 'مفيش تغيير — الأرقام مكتوبة بنفس رصيدها'; END IF;

  v_num := 'VA' || lpad(nextval('public.vessel_allocation_seq')::text, 5, '0');
  IF abs(v_diff) >= 0.01 THEN
    -- the vessel itself is not what the numbers hold → a normal «تسوية الوعاء» to the numbers' total (owner: booked now)
    v_count := public.submit_vessel_count(p_branch, p_method, v_total, 'توزيع على الأرقام ' || v_num, NULL, p_treatment, p_employee,
                                          coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'توزيع رصيد الوعاء على الأرقام ' || v_num));
    v_count_id := (v_count->>'id')::uuid;
  END IF;

  INSERT INTO public.vessel_allocations (tenant_id, branch_id, alloc_number, payment_method, alloc_date, system_balance, numbers_total,
                                         difference, vessel_count_id, note, created_by)
  VALUES (v_t, p_branch, v_num, p_method, v_day, v_sys, v_total, v_diff, v_count_id, v_note, v_uid)
  RETURNING id INTO v_id;
  FOR r IN SELECT i.acc, i.target, public._vessel_account_balance(i.acc, p_branch) AS before FROM _va_in i LOOP
    INSERT INTO public.vessel_allocation_lines (allocation_id, tenant_id, branch_id, payment_method, vessel_account_id, before_balance, target, amount)
    VALUES (v_id, v_t, p_branch, p_method, r.acc, r.before, r.target, round(r.target - r.before, 2));
  END LOOP;
  INSERT INTO public.audit_log (tenant_id, user_id, user_name, branch_id, action, entity, entity_id, details, source)
  VALUES (v_t, v_uid, (SELECT name FROM public.profiles WHERE id = v_uid), p_branch, 'vessel_allocation', 'vessel_allocations', v_id::text,
          jsonb_build_object('number', v_num, 'branch', p_branch, 'method', p_method, 'system', v_sys, 'total', v_total, 'difference', v_diff,
                             'count', v_count->>'number', 'lines', p_lines), 'server');
  RETURN jsonb_build_object('id', v_id, 'number', v_num, 'system', v_sys, 'total', v_total, 'difference', v_diff,
                            'count_number', v_count->>'number');
END $function$;

REVOKE ALL ON FUNCTION public.vessel_allocation_board() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vessel_allocation_board() TO authenticated;
REVOKE ALL ON FUNCTION public.save_vessel_allocation(uuid, text, jsonb, text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_vessel_allocation(uuid, text, jsonb, text, uuid, text, text) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('vessel_allocation_board', '0311', 'owner: branches × vessels × numbers (branch share) + last splits'),
  ('save_vessel_allocation', '0311', 'owner: split a vessel of a branch on its numbers (difference = a vessel count)')
ON CONFLICT DO NOTHING;
DO $chk$
BEGIN
  IF EXISTS (SELECT 1 FROM public.security_exposed_definer_functions()) THEN RAISE EXCEPTION '0311: exposed'; END IF;
END $chk$;
