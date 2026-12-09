-- 0347 «تسوية الوعاء بالأرقام» (owner «طبق» 2026-12-09).
-- For a vessel that has numbers (فودافون كاش، إنستاباي، الحساب البنكي…) the settlement window shows one line per number:
-- the person types the actual money in the vessel, then spreads it on the numbers. The save is allowed only when what is on
-- the numbers (typed lines + the untouched numbers at their balance) equals the actual money exactly, at least one number is
-- written and every number below zero is written. One save = the count as before (difference → «تسوية وعاء») + the numbers set
-- to what was typed, as of the count's moment. A non-owner's count waits for the owner; the numbers move when he approves.
-- Cancelling the count (or replacing it by an edit) puts the numbers back. «النقد» has no numbers and is unchanged.

ALTER TABLE public.vessel_counts ADD COLUMN IF NOT EXISTS number_lines jsonb;

-- balance of one number in one branch at a moment (an allocation counts from its count's moment, else from when it was saved)
CREATE OR REPLACE FUNCTION public._vessel_account_balance_at(p_account uuid, p_branch uuid, p_at timestamptz)
RETURNS numeric LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT round(
    coalesce((SELECT sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END) FROM public.treasury t
               WHERE t.vessel_account_id = p_account AND t.branch_id = p_branch AND t.moved_at <= p_at), 0)
  + coalesce((SELECT sum(l.amount) FROM public.vessel_allocation_lines l
               JOIN public.vessel_allocations a ON a.id = l.allocation_id
               LEFT JOIN public.vessel_counts c ON c.id = a.vessel_count_id
               WHERE l.vessel_account_id = p_account AND l.branch_id = p_branch
                 AND coalesce(c.count_at, a.created_at) <= p_at), 0), 2)
$$;

-- the numbers of a vessel in a branch with their balance at the count's moment (for the settlement window)
CREATE OR REPLACE FUNCTION public.vessel_count_numbers(p_branch uuid, p_method text, p_date date DEFAULT NULL, p_time time DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_t uuid; v_uid uuid := auth.uid(); v_at timestamptz;
BEGIN
  PERFORM public.assert_access(p_branch, NULL);
  SELECT tenant_id INTO v_t FROM public.branches WHERE id = p_branch;
  IF NOT (public.is_owner(v_uid) OR public.perm_resolve(v_uid, 'vessel_counts.create', p_branch)) THEN
    RAISE EXCEPTION 'مش مسموحلك تعمل تسوية الوعاء في الفرع ده' USING ERRCODE = '42501';
  END IF;
  IF p_method IS NULL OR p_method = 'cash' THEN RETURN '[]'::jsonb; END IF;
  v_at := public._count_moment(coalesce(p_date, public.cairo_today()), p_time);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'holder', a.holder_name, 'number', a.account_number,
                                     'active', coalesce(a.is_active, true), 'balance', public._vessel_account_balance_at(a.id, p_branch, v_at))
                                     ORDER BY a.sort_order NULLS LAST, a.holder_name), '[]'::jsonb)
            FROM public.vessel_accounts a WHERE a.tenant_id = v_t AND a.payment_method = p_method
             AND (coalesce(a.is_active, true) OR public._vessel_account_balance_at(a.id, p_branch, v_at) <> 0));
END $$;

-- the count + its spread on the numbers, checked together
CREATE OR REPLACE FUNCTION public.submit_vessel_count_split(p_branch uuid, p_method text, p_actual numeric, p_lines jsonb,
  p_note text DEFAULT NULL, p_date date DEFAULT NULL, p_treatment text DEFAULT NULL, p_employee uuid DEFAULT NULL,
  p_reason text DEFAULT NULL, p_time time DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_t uuid; v_at timestamptz; v_actual numeric := round(p_actual, 2); v_total numeric; v_neg text; v_res jsonb;
BEGIN
  PERFORM public.assert_access(p_branch, NULL);
  SELECT tenant_id INTO v_t FROM public.branches WHERE id = p_branch;
  IF v_t IS NULL OR v_t <> public.current_tenant_id() THEN RAISE EXCEPTION 'الفرع مش موجود'; END IF;
  IF p_method IS NULL OR p_method = 'cash' THEN RAISE EXCEPTION 'النقدية مالهاش أرقام — سجّل التسوية العادية'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.vessel_accounts WHERE tenant_id = v_t AND payment_method = p_method) THEN
    RAISE EXCEPTION 'الوعاء ده مالوش أرقام — سجّل التسوية العادية';
  END IF;
  IF v_actual IS NULL OR v_actual < 0 THEN RAISE EXCEPTION 'اكتب الأموال الفعلية (صفر أو أكتر)'; END IF;
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'وزّع الأموال على رقم واحد على الأقل';
  END IF;
  CREATE TEMP TABLE IF NOT EXISTS _vcs_in (acc uuid, target numeric) ON COMMIT DROP;
  DELETE FROM _vcs_in;
  INSERT INTO _vcs_in SELECT (e->>'id')::uuid, round((e->>'target')::numeric, 2) FROM jsonb_array_elements(p_lines) e;
  IF EXISTS (SELECT 1 FROM _vcs_in WHERE acc IS NULL OR target IS NULL) THEN RAISE EXCEPTION 'كل رقم مكتوب لازم يكون له رصيد (صفر أو أكتر)'; END IF;
  IF EXISTS (SELECT 1 FROM _vcs_in WHERE target < 0) THEN RAISE EXCEPTION 'الرصيد على الرقم لا يكون بالسالب'; END IF;
  IF (SELECT count(*) FROM _vcs_in) <> (SELECT count(DISTINCT acc) FROM _vcs_in) THEN RAISE EXCEPTION 'رقم متكرر في التوزيع'; END IF;
  IF EXISTS (SELECT 1 FROM _vcs_in i LEFT JOIN public.vessel_accounts a ON a.id = i.acc AND a.tenant_id = v_t AND a.payment_method = p_method
              WHERE a.id IS NULL) THEN RAISE EXCEPTION 'فيه رقم مش تبع الوعاء ده'; END IF;
  v_at := public._count_moment(coalesce(p_date, public.cairo_today()), p_time);
  SELECT string_agg(coalesce(a.account_number, a.holder_name), '، ') INTO v_neg
    FROM public.vessel_accounts a WHERE a.tenant_id = v_t AND a.payment_method = p_method
     AND a.id NOT IN (SELECT acc FROM _vcs_in) AND public._vessel_account_balance_at(a.id, p_branch, v_at) < 0;
  IF v_neg IS NOT NULL THEN RAISE EXCEPTION 'رصيد الرقم % بالسالب — اكتب رصيده الحقيقي', v_neg; END IF;
  v_total := round((SELECT coalesce(sum(target), 0) FROM _vcs_in)
           + coalesce((SELECT sum(public._vessel_account_balance_at(a.id, p_branch, v_at)) FROM public.vessel_accounts a
                        WHERE a.tenant_id = v_t AND a.payment_method = p_method AND a.id NOT IN (SELECT acc FROM _vcs_in)), 0), 2);
  IF abs(v_total - v_actual) >= 0.01 THEN
    RAISE EXCEPTION 'الموزّع على الأرقام % لا يساوي الأموال الفعلية % — %', v_total, v_actual,
      CASE WHEN v_total < v_actual THEN 'متبقي ' || round(v_actual - v_total, 2) ELSE 'زيادة ' || round(v_total - v_actual, 2) END;
  END IF;
  PERFORM set_config('app.vessel_split_lines', (SELECT jsonb_agg(jsonb_build_object('id', acc, 'target', target)) FROM _vcs_in)::text, true);
  v_res := public.submit_vessel_count(p_branch, p_method, v_actual, p_note, p_date, p_treatment, p_employee, p_reason, p_time);
  PERFORM set_config('app.vessel_split_lines', '', true);
  RETURN v_res;
END $$;

-- set the numbers of an applied count
CREATE OR REPLACE FUNCTION public._apply_vessel_split(p_count uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.vessel_counts%ROWTYPE; v_id uuid; v_num text; v_at timestamptz; e jsonb; v_before numeric;
BEGIN
  SELECT * INTO c FROM public.vessel_counts WHERE id = p_count;
  IF c.id IS NULL OR c.number_lines IS NULL OR jsonb_array_length(c.number_lines) = 0 THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.vessel_allocations WHERE vessel_count_id = c.id) THEN RETURN; END IF;
  v_at := coalesce(c.count_at, c.counted_at, now());
  v_num := 'VA' || lpad(nextval('public.vessel_allocation_seq')::text, 5, '0');
  INSERT INTO public.vessel_allocations (tenant_id, branch_id, alloc_number, payment_method, alloc_date, system_balance, numbers_total,
                                         difference, vessel_count_id, note, created_by)
  VALUES (c.tenant_id, c.branch_id, v_num, c.payment_method, c.count_date, c.system_balance, c.actual_balance, c.difference, c.id,
          'توزيع ضمن تسوية الوعاء ' || c.count_number, coalesce(auth.uid(), c.counted_by))
  RETURNING id INTO v_id;
  FOR e IN SELECT * FROM jsonb_array_elements(c.number_lines) LOOP
    v_before := public._vessel_account_balance_at((e->>'id')::uuid, c.branch_id, v_at);
    INSERT INTO public.vessel_allocation_lines (allocation_id, tenant_id, branch_id, payment_method, vessel_account_id, before_balance, target, amount)
    VALUES (v_id, c.tenant_id, c.branch_id, c.payment_method, (e->>'id')::uuid, v_before, (e->>'target')::numeric,
            round((e->>'target')::numeric - v_before, 2));
  END LOOP;
END $$;

-- a cancelled (or edited) count gives the numbers back
CREATE OR REPLACE FUNCTION public._reverse_vessel_split(p_count uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.vessel_counts%ROWTYPE; a record; v_id uuid; v_num text;
BEGIN
  SELECT * INTO c FROM public.vessel_counts WHERE id = p_count;
  FOR a IN SELECT * FROM public.vessel_allocations WHERE vessel_count_id = c.id AND note NOT LIKE 'إلغاء%' LOOP
    IF EXISTS (SELECT 1 FROM public.vessel_allocations WHERE vessel_count_id = c.id AND note LIKE 'إلغاء توزيع ' || a.alloc_number || '%') THEN CONTINUE; END IF;
    v_num := 'VA' || lpad(nextval('public.vessel_allocation_seq')::text, 5, '0');
    INSERT INTO public.vessel_allocations (tenant_id, branch_id, alloc_number, payment_method, alloc_date, system_balance, numbers_total,
                                           difference, vessel_count_id, note, created_by)
    VALUES (a.tenant_id, a.branch_id, v_num, a.payment_method, a.alloc_date, a.system_balance, a.numbers_total, 0, c.id,
            'إلغاء توزيع ' || a.alloc_number || ' — أُلغيت التسوية ' || c.count_number, coalesce(auth.uid(), c.cancelled_by))
    RETURNING id INTO v_id;
    INSERT INTO public.vessel_allocation_lines (allocation_id, tenant_id, branch_id, payment_method, vessel_account_id, before_balance, target, amount)
    SELECT v_id, l.tenant_id, l.branch_id, l.payment_method, l.vessel_account_id, l.target, l.before_balance, -l.amount
      FROM public.vessel_allocation_lines l WHERE l.allocation_id = a.id;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.trg_vessel_count_split_before()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.number_lines IS NULL AND coalesce(current_setting('app.vessel_split_lines', true), '') <> '' THEN
      NEW.number_lines := current_setting('app.vessel_split_lines', true)::jsonb;
    END IF;
  ELSIF OLD.status = 'pending' AND NEW.status = 'pending' AND NEW.actual_balance IS DISTINCT FROM OLD.actual_balance THEN
    NEW.number_lines := NULL;   -- the amount changed while waiting: the spread no longer adds up
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.trg_vessel_count_split_after()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.status = 'applied' AND OLD.status IS DISTINCT FROM 'applied' AND NEW.number_lines IS NOT NULL THEN
    PERFORM public._apply_vessel_split(NEW.id);
  ELSIF NEW.status = 'cancelled' AND OLD.status = 'applied' THEN
    PERFORM public._reverse_vessel_split(NEW.id);
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS vessel_count_split_before ON public.vessel_counts;
CREATE TRIGGER vessel_count_split_before BEFORE INSERT OR UPDATE ON public.vessel_counts
  FOR EACH ROW EXECUTE FUNCTION public.trg_vessel_count_split_before();
DROP TRIGGER IF EXISTS vessel_count_split_after ON public.vessel_counts;
CREATE TRIGGER vessel_count_split_after AFTER UPDATE OF status ON public.vessel_counts
  FOR EACH ROW EXECUTE FUNCTION public.trg_vessel_count_split_after();

-- the board shows the spread of each count
DO $$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.vessel_count_board(uuid)'::regprocedure);
  IF position('''lines''' IN d) > 0 THEN RETURN; END IF;
  n := replace(d, '''replaced_by'', (SELECT count_number FROM public.vessel_counts WHERE id = c.replaced_by_id))',
    '''replaced_by'', (SELECT count_number FROM public.vessel_counts WHERE id = c.replaced_by_id),
                  ''lines'', (SELECT jsonb_agg(jsonb_build_object(''holder'', a.holder_name, ''number'', a.account_number, ''target'', (e->>''target'')::numeric)
                                               ORDER BY a.sort_order NULLS LAST, a.holder_name)
                              FROM jsonb_array_elements(c.number_lines) e JOIN public.vessel_accounts a ON a.id = (e->>''id'')::uuid))');
  IF n = d THEN RAISE EXCEPTION '0347: vessel_count_board shape changed'; END IF;
  EXECUTE n;
END $$;

REVOKE ALL ON FUNCTION public._vessel_account_balance_at(uuid, uuid, timestamptz), public._apply_vessel_split(uuid),
  public._reverse_vessel_split(uuid), public.trg_vessel_count_split_before(), public.trg_vessel_count_split_after()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.vessel_count_numbers(uuid, text, date, time),
  public.submit_vessel_count_split(uuid, text, numeric, jsonb, text, date, text, uuid, text, time) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vessel_count_numbers(uuid, text, date, time),
  public.submit_vessel_count_split(uuid, text, numeric, jsonb, text, date, text, uuid, text, time) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('vessel_count_numbers', '0347', 'settlement window: the numbers of a vessel with their balance at the count moment'),
  ('submit_vessel_count_split', '0347', 'vessel settlement spread on the numbers (sum = actual, negatives written)')
ON CONFLICT (function_name) DO NOTHING;
