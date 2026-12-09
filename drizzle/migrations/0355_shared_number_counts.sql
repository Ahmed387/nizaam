-- 0355 (owner «طبق» 2026-12-09): a SHARED vessel number (vessel_accounts.branch_id IS NULL) is ONE wallet for every branch —
-- «محفظة واحدة لكل الفروع … لما تسوّيها من أي فرع، جزء الفروع التانية على نفس الرقم يتصفّر في فرعه بنفس طريقة تسجيل الفرق».
--  * The settlement window shows, per shared number, the WHOLE wallet at the count moment (`whole`) and the other branches'
--    parts (`others`); a shared number whose whole wallet is below zero must be written (a dedicated one: its branch part).
--  * When a count with number lines is APPLIED (owner at once, or the owner's approval later), every other branch that has a part
--    on a written shared number gets its own «child» count at the same moment (`parent_count_id`): its lines set those numbers
--    to 0 there, its difference (= − its parts) is booked like the parent's — «على السنين التي فاتت» stays that; a P&L parent
--    (loss / gain) → loss or gain by the child's sign; «على موظف» → the same employee for a shortage, gain for a surplus.
--    So the wallet as a whole = what was counted. Nothing else moves; each branch's till and books follow its own count.
--  * Cancelling / editing the parent cancels its children on their day; a child is never cancelled or edited alone.
--  * «تعديل» of a count with numbers = the same window as creating one: `edit_vessel_count_split` (owner) — applied: cancel +
--    a new count at the same moment with the new lines (children follow); pending: new amount + lines, still pending.

ALTER TABLE public.vessel_counts ADD COLUMN IF NOT EXISTS parent_count_id uuid REFERENCES public.vessel_counts(id);
COMMENT ON COLUMN public.vessel_counts.parent_count_id IS '0355: the count (in another branch) whose shared numbers zeroed this branch''s part';

-- a shared number's whole wallet at a moment = its parts in every branch
CREATE OR REPLACE FUNCTION public._vessel_account_whole_at(p_account uuid, p_at timestamptz)
RETURNS numeric LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT round(coalesce(sum(public._vessel_account_balance_at(p_account, b.id, p_at)), 0), 2)
    FROM public.branches b JOIN public.vessel_accounts a ON a.id = p_account AND a.tenant_id = b.tenant_id
   WHERE NOT coalesce(b.is_system, false)
$$;

-- the settlement window: + shared / whole / others
CREATE OR REPLACE FUNCTION public.vessel_count_numbers(p_branch uuid, p_method text, p_date date DEFAULT NULL::date, p_time time DEFAULT NULL::time)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid; v_uid uuid := auth.uid(); v_at timestamptz;
BEGIN
  PERFORM public.assert_access(p_branch, NULL);
  SELECT tenant_id INTO v_t FROM public.branches WHERE id = p_branch;
  IF NOT (public.is_owner(v_uid) OR public.perm_resolve(v_uid, 'vessel_counts.create', p_branch)) THEN
    RAISE EXCEPTION 'ليس لديك صلاحية تسوية الوعاء في هذا الفرع' USING ERRCODE = '42501';
  END IF;
  IF p_method IS NULL OR p_method = 'cash' THEN RETURN '[]'::jsonb; END IF;
  v_at := public._count_moment(coalesce(p_date, public.cairo_today()), p_time);
  RETURN (SELECT coalesce(jsonb_agg(x.j ORDER BY x.so NULLS LAST, x.holder), '[]'::jsonb) FROM (
    SELECT a.sort_order so, a.holder_name holder,
           jsonb_build_object('id', a.id, 'holder', a.holder_name, 'number', a.account_number, 'active', coalesce(a.is_active, true),
             'balance', public._vessel_account_balance_at(a.id, p_branch, v_at),
             'shared', a.branch_id IS NULL,
             'whole', CASE WHEN a.branch_id IS NULL THEN public._vessel_account_whole_at(a.id, v_at) END,
             'others', CASE WHEN a.branch_id IS NULL THEN (
                SELECT coalesce(jsonb_agg(jsonb_build_object('branch_id', o.id, 'branch', o.name, 'balance', o.bal) ORDER BY o.name), '[]'::jsonb)
                  FROM (SELECT b.id, b.name, public._vessel_account_balance_at(a.id, b.id, v_at) bal FROM public.branches b
                         WHERE b.tenant_id = v_t AND b.id <> p_branch AND NOT coalesce(b.is_system, false)) o
                 WHERE abs(o.bal) >= 0.01) END) j
      FROM public.vessel_accounts a WHERE a.tenant_id = v_t AND a.payment_method = p_method
       AND (coalesce(a.is_active, true) OR public._vessel_account_balance_at(a.id, p_branch, v_at) <> 0
            OR (a.branch_id IS NULL AND public._vessel_account_whole_at(a.id, v_at) <> 0))) x);
END $function$;

-- the checks of a spread (shared by create and edit): returns the clean lines
CREATE OR REPLACE FUNCTION public._vessel_split_lines_check(p_t uuid, p_branch uuid, p_method text, p_actual numeric, p_lines jsonb, p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_total numeric; v_neg text;
BEGIN
  IF p_method IS NULL OR p_method = 'cash' THEN RAISE EXCEPTION 'النقدية ليس لها أرقام — سجّل التسوية العادية'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.vessel_accounts WHERE tenant_id = p_t AND payment_method = p_method) THEN
    RAISE EXCEPTION 'هذا الوعاء ليس له أرقام — سجّل التسوية العادية';
  END IF;
  IF p_actual IS NULL OR p_actual < 0 THEN RAISE EXCEPTION 'اكتب الأموال الفعلية (صفر أو أكثر)'; END IF;
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'وزّع الأموال على رقم واحد على الأقل';
  END IF;
  CREATE TEMP TABLE IF NOT EXISTS _vcs_in (acc uuid, target numeric) ON COMMIT DROP;
  DELETE FROM _vcs_in WHERE true;
  INSERT INTO _vcs_in SELECT (e->>'id')::uuid, round((e->>'target')::numeric, 2) FROM jsonb_array_elements(p_lines) e;
  IF EXISTS (SELECT 1 FROM _vcs_in WHERE acc IS NULL OR target IS NULL) THEN RAISE EXCEPTION 'كل رقم مكتوب يجب أن يكون له رصيد (صفر أو أكثر)'; END IF;
  IF EXISTS (SELECT 1 FROM _vcs_in WHERE target < 0) THEN RAISE EXCEPTION 'الرصيد على الرقم لا يكون بالسالب'; END IF;
  IF (SELECT count(*) FROM _vcs_in) <> (SELECT count(DISTINCT acc) FROM _vcs_in) THEN RAISE EXCEPTION 'رقم متكرر في التوزيع'; END IF;
  IF EXISTS (SELECT 1 FROM _vcs_in i LEFT JOIN public.vessel_accounts a ON a.id = i.acc AND a.tenant_id = p_t AND a.payment_method = p_method
              WHERE a.id IS NULL) THEN RAISE EXCEPTION 'يوجد رقم لا يتبع هذا الوعاء'; END IF;
  -- a number left unwritten may not be below zero: a shared one by its whole wallet, a dedicated one by this branch's part
  SELECT string_agg(coalesce(a.account_number, a.holder_name), '، ') INTO v_neg
    FROM public.vessel_accounts a WHERE a.tenant_id = p_t AND a.payment_method = p_method
     AND a.id NOT IN (SELECT acc FROM _vcs_in)
     AND CASE WHEN a.branch_id IS NULL THEN public._vessel_account_whole_at(a.id, p_at) ELSE public._vessel_account_balance_at(a.id, p_branch, p_at) END < 0;
  IF v_neg IS NOT NULL THEN RAISE EXCEPTION 'رصيد الرقم % سالب — اكتب رصيده الفعلي', v_neg; END IF;
  v_total := round((SELECT coalesce(sum(target), 0) FROM _vcs_in)
           + coalesce((SELECT sum(public._vessel_account_balance_at(a.id, p_branch, p_at)) FROM public.vessel_accounts a
                        WHERE a.tenant_id = p_t AND a.payment_method = p_method AND a.id NOT IN (SELECT acc FROM _vcs_in)), 0), 2);
  IF abs(v_total - round(p_actual, 2)) >= 0.01 THEN
    RAISE EXCEPTION 'الموزّع على الأرقام % لا يساوي الأموال الفعلية % — %', v_total, round(p_actual, 2),
      CASE WHEN v_total < p_actual THEN 'يتبقى ' || round(p_actual - v_total, 2) ELSE 'زيادة ' || round(v_total - p_actual, 2) END;
  END IF;
  RETURN (SELECT jsonb_agg(jsonb_build_object('id', acc, 'target', target)) FROM _vcs_in);
END $function$;

CREATE OR REPLACE FUNCTION public.submit_vessel_count_split(p_branch uuid, p_method text, p_actual numeric, p_lines jsonb, p_note text DEFAULT NULL::text,
  p_date date DEFAULT NULL::date, p_treatment text DEFAULT NULL::text, p_employee uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text, p_time time DEFAULT NULL::time)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid; v_lines jsonb; v_res jsonb;
BEGIN
  PERFORM public.assert_access(p_branch, NULL);
  SELECT tenant_id INTO v_t FROM public.branches WHERE id = p_branch;
  IF v_t IS NULL OR v_t <> public.current_tenant_id() THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  v_lines := public._vessel_split_lines_check(v_t, p_branch, p_method, p_actual, p_lines,
                                              public._count_moment(coalesce(p_date, public.cairo_today()), p_time));
  PERFORM set_config('app.vessel_split_lines', v_lines::text, true);
  v_res := public.submit_vessel_count(p_branch, p_method, round(p_actual, 2), p_note, p_date, p_treatment, p_employee, p_reason, p_time);
  PERFORM set_config('app.vessel_split_lines', '', true);
  RETURN v_res;
END $function$;

-- the children: every other branch's part on the written shared numbers → 0 there, booked like the parent
CREATE OR REPLACE FUNCTION public._zero_shared_parts(p_count uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE c public.vessel_counts%ROWTYPE; b record; v_at timestamptz; v_lines jsonb; v_parts numeric; v_sys numeric; v_id uuid; v_num text;
  v_diff numeric; v_tr text; v_emp uuid;
BEGIN
  SELECT * INTO c FROM public.vessel_counts WHERE id = p_count;
  IF c.id IS NULL OR c.parent_count_id IS NOT NULL OR c.number_lines IS NULL OR jsonb_array_length(c.number_lines) = 0 THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.vessel_counts WHERE parent_count_id = c.id) THEN RETURN; END IF;
  v_at := coalesce(c.count_at, c.counted_at, now());
  FOR b IN SELECT br.id, br.name FROM public.branches br WHERE br.tenant_id = c.tenant_id AND br.id <> c.branch_id AND NOT coalesce(br.is_system, false) ORDER BY br.name LOOP
    SELECT jsonb_agg(jsonb_build_object('id', x.acc, 'target', 0)), round(sum(x.bal), 2) INTO v_lines, v_parts
      FROM (SELECT (e->>'id')::uuid acc, public._vessel_account_balance_at((e->>'id')::uuid, b.id, v_at) bal
              FROM jsonb_array_elements(c.number_lines) e JOIN public.vessel_accounts a ON a.id = (e->>'id')::uuid AND a.branch_id IS NULL) x
     WHERE abs(x.bal) >= 0.01;
    IF v_lines IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM public.vessel_counts WHERE branch_id = b.id AND payment_method = c.payment_method AND status = 'pending') THEN
      RAISE EXCEPTION 'في فرع % تسوية لنفس الوعاء تنتظر الموافقة — قرّر فيها أولاً، لأن تسوية الأرقام المشتركة هتصفّر جزء الفرع ده', b.name;
    END IF;
    v_sys := public._vessel_balance_at(b.id, c.payment_method, v_at);
    v_diff := round(-v_parts, 2);
    v_tr := CASE WHEN c.treatment = 'prior_years' THEN 'prior_years'
                 WHEN v_diff < 0 AND c.treatment = 'employee' THEN 'employee'
                 WHEN v_diff < 0 THEN 'loss' ELSE 'gain' END;
    v_emp := CASE WHEN v_tr = 'employee' THEN c.employee_id END;
    v_num := 'VC' || lpad(nextval('public.vessel_count_seq')::text, 5, '0');
    INSERT INTO public.vessel_counts (tenant_id, branch_id, count_number, payment_method, count_date, count_at, system_balance, actual_balance,
                                      difference, status, note, counted_by, parent_count_id, number_lines)
    VALUES (c.tenant_id, b.id, v_num, c.payment_method, c.count_date, v_at, v_sys, round(v_sys + v_diff, 2), v_diff, 'pending',
            'جزء الفرع من الأرقام المشتركة — صُفِّر بتسوية ' || c.count_number || ' في ' || public.tr_branch(c.branch_id),
            c.counted_by, c.id, v_lines)
    RETURNING id INTO v_id;
    PERFORM public._apply_vessel_count(v_id, v_tr, v_emp,
      'تصفير جزء الفرع من الأرقام المشتركة — تسوية ' || c.count_number || ' (' || public.tr_branch(c.branch_id) || ')' || coalesce(': ' || nullif(btrim(c.reason), ''), ''));
  END LOOP;
END $function$;

-- cancelling a parent cancels its children (on their own day); a child alone never moves
CREATE OR REPLACE FUNCTION public._cancel_shared_children(p_count uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE k record;
BEGIN
  PERFORM set_config('app.vessel_count_parent_op', '1', true);
  FOR k IN SELECT * FROM public.vessel_counts WHERE parent_count_id = p_count AND status IN ('applied', 'pending') LOOP
    IF k.voucher_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.vouchers WHERE id = k.voucher_id AND status::text = 'active') THEN
      PERFORM set_config('app.vessel_count_op', '1', true);
      PERFORM public.cancel_voucher(k.voucher_id, 'إلغاء تسوية الوعاء ' || k.count_number || ' — ' || p_reason);
      PERFORM set_config('app.vessel_count_op', '', true);
    END IF;
    UPDATE public.vessel_counts SET status = 'cancelled', cancel_reason = p_reason, cancelled_by = auth.uid(), cancelled_at = now() WHERE id = k.id;
  END LOOP;
  PERFORM set_config('app.vessel_count_parent_op', '', true);
END $function$;

CREATE OR REPLACE FUNCTION public.trg_vessel_count_shared_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE p public.vessel_counts%ROWTYPE;
BEGIN
  IF NEW.parent_count_id IS NOT NULL AND OLD.status = 'applied' AND NEW.status = 'cancelled'
     AND coalesce(current_setting('app.vessel_count_parent_op', true), '') <> '1' THEN
    SELECT * INTO p FROM public.vessel_counts WHERE id = NEW.parent_count_id;
    RAISE EXCEPTION 'التسوية % اتعملت من التسوية % في فرع % (رقم مشترك) — عدّلها أو ألغها هي', NEW.count_number, p.count_number, public.tr_branch(p.branch_id);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS vessel_count_shared_guard ON public.vessel_counts;
CREATE TRIGGER vessel_count_shared_guard BEFORE UPDATE OF status ON public.vessel_counts
  FOR EACH ROW EXECUTE FUNCTION public.trg_vessel_count_shared_guard();

CREATE OR REPLACE FUNCTION public.trg_vessel_count_shared_after()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.parent_count_id IS NULL AND NEW.number_lines IS NOT NULL THEN
    IF NEW.status = 'applied' AND OLD.status IS DISTINCT FROM 'applied' THEN
      PERFORM public._zero_shared_parts(NEW.id);
    ELSIF NEW.status = 'cancelled' AND OLD.status = 'applied' THEN
      PERFORM public._cancel_shared_children(NEW.id, coalesce(NEW.cancel_reason, 'أُلغيت التسوية ' || NEW.count_number));
    END IF;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS vessel_count_zz_shared_after ON public.vessel_counts;
CREATE TRIGGER vessel_count_zz_shared_after AFTER UPDATE OF status ON public.vessel_counts
  FOR EACH ROW EXECUTE FUNCTION public.trg_vessel_count_shared_after();

-- «تعديل» of a count with numbers — the same window as creating one
CREATE OR REPLACE FUNCTION public.edit_vessel_count_split(p_id uuid, p_actual numeric, p_lines jsonb, p_reason text, p_treatment text DEFAULT NULL::text,
  p_employee uuid DEFAULT NULL::uuid, p_note text DEFAULT NULL::text, p_date date DEFAULT NULL::date, p_time time DEFAULT NULL::time)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE c public.vessel_counts%ROWTYPE; v_uid uuid := auth.uid(); v_actual numeric := round(p_actual, 2); v_day date; v_at timestamptz;
  v_time time; v_lines jsonb; v_sys numeric; v_res jsonb; v_new uuid;
BEGIN
  IF NOT public.is_owner(v_uid) THEN RAISE EXCEPTION 'تعديل تسوية الوعاء لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM public.vessel_counts WHERE id = p_id AND tenant_id = public.current_tenant_id() FOR UPDATE;
  IF NOT FOUND OR c.status NOT IN ('pending', 'applied') THEN RAISE EXCEPTION 'التسوية غير موجودة أو لا يمكن تعديلها'; END IF;
  IF c.parent_count_id IS NOT NULL THEN
    RAISE EXCEPTION 'التسوية % اتعملت من تسوية رقم مشترك في فرع آخر — عدّل التسوية الأصلية', c.count_number;
  END IF;
  PERFORM public.assert_access(c.branch_id, NULL);
  v_day := coalesce(p_date, c.count_date);
  v_at := CASE WHEN p_date IS NULL AND p_time IS NULL THEN c.count_at ELSE public._count_moment(v_day, p_time) END;
  IF c.count_at IS NOT NULL AND date_trunc('minute', v_at) = date_trunc('minute', c.count_at) THEN v_at := c.count_at; END IF;
  IF v_day > public.cairo_today() OR v_at > now() + interval '1 minute' THEN RAISE EXCEPTION 'لا يمكن أن تكون التسوية في وقت لم يأتِ بعد'; END IF;
  IF v_day < DATE '2026-01-01' THEN RAISE EXCEPTION 'التاريخ يجب أن يكون 2026 أو بعده'; END IF;
  -- the old count's own spread and its children must not count in the new check: read the numbers as they are without them
  IF c.status = 'applied' THEN
    IF coalesce(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'اكتب سبب الفرق'; END IF;
    IF c.voucher_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.vouchers WHERE id = c.voucher_id AND status::text = 'active') THEN
      PERFORM set_config('app.vessel_count_op', '1', true);
      PERFORM public.cancel_voucher(c.voucher_id, 'تعديل تسوية الوعاء ' || c.count_number || ' — ' || btrim(p_reason));
      PERFORM set_config('app.vessel_count_op', '', true);
    END IF;
    UPDATE public.vessel_counts SET status = 'cancelled', cancel_reason = 'تعديل التسوية: ' || btrim(p_reason), cancelled_by = v_uid, cancelled_at = now()
     WHERE id = c.id;
    v_time := (v_at AT TIME ZONE 'Africa/Cairo')::time;
    v_res := public.submit_vessel_count_split(c.branch_id, c.payment_method, v_actual, p_lines,
               coalesce(nullif(btrim(coalesce(p_note, '')), ''), c.note), (v_at AT TIME ZONE 'Africa/Cairo')::date, p_treatment, p_employee, btrim(p_reason), v_time);
    v_new := (v_res->>'id')::uuid;
    UPDATE public.vessel_counts SET replaces_count_id = c.id WHERE id = v_new;
    UPDATE public.vessel_counts SET replaced_by_id = v_new WHERE id = c.id;
    RETURN v_res || jsonb_build_object('replaces', c.count_number);
  END IF;
  -- pending: new amount + lines, still waiting for the owner's decision
  v_lines := public._vessel_split_lines_check(c.tenant_id, c.branch_id, c.payment_method, v_actual, p_lines, v_at);
  v_sys := public._vessel_balance_at(c.branch_id, c.payment_method, v_at);
  UPDATE public.vessel_counts SET actual_balance = v_actual, system_balance = v_sys, difference = round(v_actual - v_sys, 2),
         count_date = v_day, count_at = v_at, note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), note)
   WHERE id = c.id;
  UPDATE public.vessel_counts SET number_lines = v_lines WHERE id = c.id;
  RETURN jsonb_build_object('id', c.id, 'number', c.count_number, 'status', 'pending', 'difference', round(v_actual - v_sys, 2));
END $function$;

-- the board: which count a child came from
DO $$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.vessel_count_board(uuid)'::regprocedure);
  IF position('''parent''' IN d) > 0 THEN RETURN; END IF;
  n := replace(d, '''replaced_by'', (SELECT count_number FROM public.vessel_counts WHERE id = c.replaced_by_id),',
    '''replaced_by'', (SELECT count_number FROM public.vessel_counts WHERE id = c.replaced_by_id),
                  ''parent'', (SELECT p.count_number || '' — '' || public.tr_branch(p.branch_id) FROM public.vessel_counts p WHERE p.id = c.parent_count_id),');
  IF n = d THEN RAISE EXCEPTION '0355: vessel_count_board shape changed'; END IF;
  EXECUTE n;
END $$;

REVOKE ALL ON FUNCTION public._vessel_account_whole_at(uuid, timestamptz), public._vessel_split_lines_check(uuid, uuid, text, numeric, jsonb, timestamptz),
  public._zero_shared_parts(uuid), public._cancel_shared_children(uuid, text), public.trg_vessel_count_shared_guard(),
  public.trg_vessel_count_shared_after() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.edit_vessel_count_split(uuid, numeric, jsonb, text, text, uuid, text, date, time) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_vessel_count_split(uuid, numeric, jsonb, text, text, uuid, text, date, time) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('edit_vessel_count_split', '0355', 'edit a vessel settlement spread on the numbers (owner): cancel + new at the same moment, children follow')
ON CONFLICT (function_name) DO NOTHING;
