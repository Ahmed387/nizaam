-- 0316 (owner «نفذ» 2026-12-03): a difference when the cashier counts the drawer at shift opening.
--  * the shift ALWAYS opens; the cashier says why (someone took / someone put / don't know) and the owner is notified
--  * the cashier can record the missing document (voucher / sale / purchase / return) and tick it «يخص ما قبل الوردية»;
--    the difference is counted again after each one and closes by itself at zero
--  * what is left is decided by the owner: a shortage on the employee who handed over or the one who received
--    (an advance deducted from his salary, or a penalty on this month's salary) or on the company («عجز عهدة وردية»);
--    an overage is always company income («زيادة عهدة وردية»)
--  * the first shift of a branch expects the till's cash balance, not 0 (RV-7838 on 2026-12-03 was a false 1,407)
--  * fix and settlement rows correct the system's figures, the drawer did not move: they are left out of the shift's
--    cash movement (closing expected) and of the next opening's expected cash

ALTER TABLE public.cashier_shifts
  ADD COLUMN IF NOT EXISTS opening_reason text,
  ADD COLUMN IF NOT EXISTS opening_reason_note text,
  ADD COLUMN IF NOT EXISTS opening_diff_state text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS opening_settlement jsonb;
DO $c$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cashier_shifts_opening_reason_chk') THEN
    ALTER TABLE public.cashier_shifts ADD CONSTRAINT cashier_shifts_opening_reason_chk CHECK (opening_reason IS NULL OR opening_reason IN ('took', 'added', 'unknown'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cashier_shifts_opening_diff_state_chk') THEN
    ALTER TABLE public.cashier_shifts ADD CONSTRAINT cashier_shifts_opening_diff_state_chk CHECK (opening_diff_state IN ('none', 'open', 'fixed', 'settled'));
  END IF;
END $c$;

CREATE TABLE IF NOT EXISTS public.shift_opening_fixes (
  treasury_id uuid PRIMARY KEY REFERENCES public.treasury(id),
  shift_id uuid NOT NULL REFERENCES public.cashier_shifts(id),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  kind text NOT NULL CHECK (kind IN ('fix', 'settle')),
  amount numeric NOT NULL,            -- the row's cash effect: + income, − expense
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shift_opening_fixes_shift_idx ON public.shift_opening_fixes (shift_id);
ALTER TABLE public.shift_opening_fixes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS shift_opening_fixes_read ON public.shift_opening_fixes;
CREATE POLICY shift_opening_fixes_read ON public.shift_opening_fixes FOR SELECT TO authenticated USING (tenant_id = public.current_tenant_id());
REVOKE INSERT, UPDATE, DELETE ON public.shift_opening_fixes FROM anon, authenticated;

-- a fix / settlement row, or the reversal of one (a cancelled voucher)
CREATE OR REPLACE FUNCTION public._is_shift_correction(p_id uuid, p_category text, p_ref uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public' AS $f$
  SELECT EXISTS (SELECT 1 FROM public.shift_opening_fixes f
                  WHERE f.treasury_id = p_id OR (p_category = 'إلغاء سند' AND f.treasury_id = p_ref));
$f$;
REVOKE ALL ON FUNCTION public._is_shift_correction(uuid, text, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.shift_cash_movement(p_shift_id uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  WITH s AS (
    SELECT branch_id, cashier_id, opened_at, COALESCE(closed_at, now()) AS closed_at
    FROM public.cashier_shifts WHERE id = p_shift_id
  )
  SELECT COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END),0)::NUMERIC
  FROM public.treasury t JOIN s ON true
  WHERE t.branch_id = s.branch_id
    AND COALESCE(t.payment_method,'cash') = 'cash'
    AND t.created_at >= s.opened_at
    AND t.created_at <  s.closed_at
    AND NOT public._is_shift_correction(t.id, t.category, t.reference_id);   -- 0316
$function$;

-- 0316: no closed shift yet → the till's whole cash balance (was 0)
CREATE OR REPLACE FUNCTION public.expected_opening_cash__unguarded(p_branch_id uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  WITH last_shift AS (
    SELECT COALESCE(s.closing_cash, 0)::numeric AS closing_cash,
           COALESCE(s.closed_at, s.opened_at)    AS closed_at
    FROM public.cashier_shifts s
    WHERE s.branch_id = p_branch_id AND s.status <> 'open'
    ORDER BY s.closed_at DESC NULLS LAST
    LIMIT 1
  ),
  since AS (SELECT (SELECT closed_at FROM last_shift) AS at),
  moves AS (
    SELECT COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END), 0)::numeric AS delta
    FROM public.treasury t
    WHERE t.branch_id = p_branch_id
      AND COALESCE(t.payment_method,'cash') = 'cash'
      AND ((SELECT at FROM since) IS NULL OR t.created_at >= (SELECT at FROM since))
      AND NOT public._is_shift_correction(t.id, t.category, t.reference_id)
  ),
  -- تحويلات خزنة مسجّلة رسمياً ولم تنعكس كسطر في جدول الخزنة (حماية من العجز الوهمي)
  transfers_out AS (
    SELECT COALESCE(SUM(tt.amount + COALESCE(tt.fee_amount,0)), 0)::numeric AS amt
    FROM public.treasury_transfers tt
    WHERE tt.from_branch_id = p_branch_id
      AND COALESCE(tt.payment_method,'cash') = 'cash'
      AND tt.rejected_at IS NULL
      AND ((SELECT at FROM since) IS NULL OR tt.created_at >= (SELECT at FROM since))
      AND NOT EXISTS (SELECT 1 FROM public.treasury t WHERE t.reference_id = tt.id AND t.branch_id = p_branch_id)
  ),
  transfers_in AS (
    SELECT COALESCE(SUM(tt.amount), 0)::numeric AS amt
    FROM public.treasury_transfers tt
    WHERE tt.to_branch_id = p_branch_id
      AND COALESCE(tt.payment_method,'cash') = 'cash'
      AND tt.rejected_at IS NULL
      AND tt.acknowledged_at IS NOT NULL
      AND ((SELECT at FROM since) IS NULL OR tt.acknowledged_at >= (SELECT at FROM since))
      AND NOT EXISTS (SELECT 1 FROM public.treasury t WHERE t.reference_id = tt.id AND t.branch_id = p_branch_id)
  )
  SELECT ROUND(
      COALESCE((SELECT closing_cash FROM last_shift), 0)
    + COALESCE((SELECT delta FROM moves), 0)
    + COALESCE((SELECT amt FROM transfers_in), 0)
    - COALESCE((SELECT amt FROM transfers_out), 0)
  , 2);
$function$;

-- the difference of one shift, with what can still be ticked
CREATE OR REPLACE FUNCTION public.shift_opening_diff(p_shift uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE s public.cashier_shifts%ROWTYPE; v_fix numeric; v_prev record; v_cur_emp uuid; v_prev_emp uuid;
BEGIN
  PERFORM public.guard_read_shift(p_shift);
  SELECT * INTO s FROM public.cashier_shifts WHERE id = p_shift;
  IF NOT FOUND THEN RAISE EXCEPTION 'الوردية غير موجودة'; END IF;
  SELECT COALESCE(SUM(f.amount), 0) INTO v_fix FROM public.shift_opening_fixes f
   WHERE f.shift_id = p_shift AND f.kind = 'fix' AND NOT public._treasury_is_cancelled(f.treasury_id);
  SELECT x.cashier_id, p.name INTO v_prev FROM public.cashier_shifts x LEFT JOIN public.profiles p ON p.id = x.cashier_id
   WHERE x.branch_id = s.branch_id AND x.id <> s.id AND x.status <> 'open' AND x.closed_at <= s.opened_at
   ORDER BY x.closed_at DESC LIMIT 1;
  SELECT id INTO v_cur_emp FROM public.employees WHERE user_id = s.cashier_id AND tenant_id = s.tenant_id ORDER BY (branch_id = s.branch_id) DESC, is_active DESC LIMIT 1;
  IF v_prev.cashier_id IS NOT NULL THEN
    SELECT id INTO v_prev_emp FROM public.employees WHERE user_id = v_prev.cashier_id AND tenant_id = s.tenant_id ORDER BY (branch_id = s.branch_id) DESC, is_active DESC LIMIT 1;
  END IF;
  RETURN jsonb_build_object(
    'id', s.id, 'branch_id', s.branch_id, 'branch_name', (SELECT name FROM public.branches WHERE id = s.branch_id),
    'status', s.status, 'opened_at', s.opened_at, 'closed_at', s.closed_at,
    'cashier', jsonb_build_object('user_id', s.cashier_id, 'name', (SELECT name FROM public.profiles WHERE id = s.cashier_id), 'employee_id', v_cur_emp),
    'previous', CASE WHEN v_prev.cashier_id IS NULL THEN NULL ELSE jsonb_build_object('user_id', v_prev.cashier_id, 'name', v_prev.name, 'employee_id', v_prev_emp) END,
    'expected', COALESCE(s.expected_opening_cash, 0), 'reported', COALESCE(s.reported_opening_cash, s.opening_cash, 0),
    'fixes', v_fix,
    'remaining', round(COALESCE(s.reported_opening_cash, s.opening_cash, 0) - (COALESCE(s.expected_opening_cash, 0) + v_fix), 2),
    'state', s.opening_diff_state, 'reason', s.opening_reason, 'reason_note', s.opening_reason_note, 'settlement', s.opening_settlement,
    'linked', COALESCE((SELECT jsonb_agg(jsonb_build_object('treasury_id', t.id, 'type', t.type, 'category', t.category, 'amount', t.amount,
                         'description', t.description, 'created_at', t.created_at, 'kind', f.kind,
                         'voucher_number', (SELECT v.voucher_number FROM public.vouchers v WHERE v.treasury_id = t.id LIMIT 1),
                         'cancelled', public._treasury_is_cancelled(t.id)) ORDER BY t.created_at)
                        FROM public.shift_opening_fixes f JOIN public.treasury t ON t.id = f.treasury_id WHERE f.shift_id = p_shift), '[]'::jsonb),
    'candidates', CASE WHEN s.status <> 'open' OR s.opening_diff_state NOT IN ('open', 'fixed') THEN '[]'::jsonb ELSE
      COALESCE((SELECT jsonb_agg(jsonb_build_object('treasury_id', t.id, 'type', t.type, 'category', t.category, 'amount', t.amount,
                  'description', t.description, 'created_at', t.created_at,
                  'voucher_number', (SELECT v.voucher_number FROM public.vouchers v WHERE v.treasury_id = t.id LIMIT 1)) ORDER BY t.created_at DESC)
                FROM (SELECT * FROM public.treasury t
                       WHERE t.branch_id = s.branch_id AND COALESCE(t.payment_method, 'cash') = 'cash'
                         AND t.created_at >= s.opened_at AND t.category IS DISTINCT FROM 'إلغاء سند'
                         AND NOT EXISTS (SELECT 1 FROM public.shift_opening_fixes f WHERE f.treasury_id = t.id)
                         AND NOT public._treasury_is_cancelled(t.id)
                       ORDER BY t.created_at DESC LIMIT 100) t), '[]'::jsonb) END);
END $f$;

DROP FUNCTION IF EXISTS public.open_cashier_shift_secure(uuid, numeric, text, boolean);
CREATE OR REPLACE FUNCTION public.open_cashier_shift_secure(p_branch_id uuid, p_reported_cash numeric, p_notes text DEFAULT NULL::text,
  p_auto_attendance boolean DEFAULT false, p_reason text DEFAULT NULL::text, p_reason_note text DEFAULT NULL::text)
RETURNS cashier_shifts LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_tenant UUID; v_row public.cashier_shifts; v_sched public.shift_schedules;
  v_expected NUMERIC; v_diff NUMERIC; v_state TEXT; v_branch TEXT; v_name TEXT;
BEGIN
  SELECT tenant_id, name INTO v_tenant, v_branch FROM public.branches WHERE id = p_branch_id;
  IF v_tenant IS NULL THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  IF p_reason IS NOT NULL AND p_reason NOT IN ('took', 'added', 'unknown') THEN RAISE EXCEPTION 'سبب الفرق غير معروف'; END IF;

  v_sched := public.current_shift_schedule__unguarded(p_branch_id);
  v_expected := public.expected_opening_cash__unguarded(p_branch_id);
  v_diff := round(COALESCE(p_reported_cash,0) - v_expected, 2);
  v_state := CASE WHEN abs(v_diff) < 0.01 THEN 'none' ELSE 'open' END;

  -- reuse legacy function for all validations + attendance + insert
  v_row := public.open_cashier_shift(p_branch_id, COALESCE(p_reported_cash,0), p_notes, p_auto_attendance);

  UPDATE public.cashier_shifts SET
    schedule_id = v_sched.id,
    reported_opening_cash = COALESCE(p_reported_cash,0),
    expected_opening_cash = v_expected,
    opening_status = 'accepted',                       -- 0316: the shift opens; the difference waits on its own
    opening_diff_state = v_state,
    opening_reason = CASE WHEN v_state = 'open' THEN COALESCE(p_reason, 'unknown') END,
    opening_reason_note = CASE WHEN v_state = 'open' THEN nullif(btrim(COALESCE(p_reason_note, '')), '') END
  WHERE id = v_row.id
  RETURNING * INTO v_row;

  UPDATE public.cashier_shifts SET soft_close_at = public.shift_planned_end(v_row.id) - interval '10 minutes'
  WHERE id = v_row.id RETURNING * INTO v_row;

  IF v_state = 'open' THEN
    SELECT name INTO v_name FROM public.profiles WHERE id = auth.uid();
    INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
    SELECT DISTINCT v_tenant, ur.user_id,
           'فرق في عهدة الوردية — ' || CASE WHEN v_diff < 0 THEN 'عجز ' ELSE 'زيادة ' END || to_char(abs(v_diff), 'FM999,999,990.00'),
           COALESCE(v_name, 'أمين الصندوق') || ' في فرع ' || COALESCE(v_branch, '') || ' عدّ ' || to_char(COALESCE(p_reported_cash,0), 'FM999,999,990.00')
             || ' والمتوقع ' || to_char(v_expected, 'FM999,999,990.00') || '. السبب كما قال: '
             || CASE COALESCE(p_reason, 'unknown') WHEN 'took' THEN 'شخص أخذ مالاً أو بضاعة دون علمه' WHEN 'added' THEN 'شخص وضع مالاً دون علمه' ELSE 'لا يعرف السبب' END
             || COALESCE(' — ' || nullif(btrim(COALESCE(p_reason_note, '')), ''), '') || '. الوردية مفتوحة والبيع مستمر.',
           'shift_opening_diff', '/admin/shifts?diff=' || v_row.id, 'cashier_shifts', v_row.id
      FROM public.user_roles ur
     WHERE ur.tenant_id = v_tenant AND ur.role IN ('owner', 'admin') AND ur.user_id IS DISTINCT FROM auth.uid();
  END IF;

  RETURN v_row;
END $function$;

-- tick / untick a document recorded during the shift as belonging to before it
CREATE OR REPLACE FUNCTION public.link_shift_opening_fix(p_shift uuid, p_treasury uuid, p_link boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE s public.cashier_shifts%ROWTYPE; t public.treasury%ROWTYPE; v_rem numeric; v_state text;
BEGIN
  SELECT * INTO s FROM public.cashier_shifts WHERE id = p_shift FOR UPDATE;
  IF NOT FOUND OR s.tenant_id <> public.current_tenant_id() THEN RAISE EXCEPTION 'الوردية غير موجودة'; END IF;
  IF NOT (s.cashier_id = auth.uid() OR public.is_owner(auth.uid()) OR public.is_admin(auth.uid())) THEN
    RAISE EXCEPTION 'تصحيح فرق العهدة لصاحب الوردية أو المالك فقط' USING ERRCODE = '42501';
  END IF;
  IF s.status <> 'open' THEN RAISE EXCEPTION 'الوردية أُغلقت — الفرق الباقي يقرره المالك'; END IF;
  IF s.opening_diff_state NOT IN ('open', 'fixed') THEN RAISE EXCEPTION 'لا يوجد فرق مفتوح في هذه الوردية'; END IF;

  IF p_link THEN
    SELECT * INTO t FROM public.treasury WHERE id = p_treasury;
    IF NOT FOUND OR t.branch_id <> s.branch_id OR COALESCE(t.payment_method, 'cash') <> 'cash' THEN RAISE EXCEPTION 'الحركة ليست نقدية في هذا الفرع'; END IF;
    IF t.created_at < s.opened_at THEN RAISE EXCEPTION 'الحركة مسجلة قبل فتح الوردية — محسوبة بالفعل في المتوقع'; END IF;
    IF t.category = 'إلغاء سند' OR public._treasury_is_cancelled(t.id) THEN RAISE EXCEPTION 'الحركة ملغاة'; END IF;
    IF EXISTS (SELECT 1 FROM public.shift_opening_fixes WHERE treasury_id = t.id) THEN RAISE EXCEPTION 'الحركة مربوطة بالفعل'; END IF;
    INSERT INTO public.shift_opening_fixes (treasury_id, shift_id, tenant_id, kind, amount, created_by)
    VALUES (t.id, s.id, s.tenant_id, 'fix', CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END, auth.uid());
  ELSE
    DELETE FROM public.shift_opening_fixes WHERE treasury_id = p_treasury AND shift_id = p_shift AND kind = 'fix';
  END IF;

  v_rem := (public.shift_opening_diff(p_shift)->>'remaining')::numeric;
  v_state := CASE WHEN abs(v_rem) < 0.01 THEN 'fixed' ELSE 'open' END;
  IF v_state IS DISTINCT FROM s.opening_diff_state THEN
    UPDATE public.cashier_shifts SET opening_diff_state = v_state WHERE id = p_shift;
    IF v_state = 'fixed' THEN
      INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
      SELECT DISTINCT s.tenant_id, ur.user_id, 'تم تصحيح فرق عهدة الوردية بالمستندات',
             'فرع ' || COALESCE((SELECT name FROM public.branches WHERE id = s.branch_id), '') || ': بعد تسجيل المستندات الناقصة أصبحت العهدة مطابقة ولا يوجد فرق.',
             'shift_opening_diff', '/admin/shifts?diff=' || s.id, 'cashier_shifts', s.id
        FROM public.user_roles ur WHERE ur.tenant_id = s.tenant_id AND ur.role IN ('owner', 'admin') AND ur.user_id IS DISTINCT FROM auth.uid();
    END IF;
  END IF;
  RETURN public.shift_opening_diff(p_shift);
END $f$;

-- the owner's decision on what is left
CREATE OR REPLACE FUNCTION public.settle_shift_opening(p_shift uuid, p_target text, p_kind text DEFAULT NULL, p_monthly numeric DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE s public.cashier_shifts%ROWTYPE; d jsonb; v_rem numeric; v_amt numeric; v_emp_id uuid; v_emp_name text; v_emp_branch uuid; v_emp_user uuid;
  v_tr uuid; v_adv uuid; v_adj uuid; v_month text; v_day text; v_who text; v_note text := nullif(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'قرار فرق العهدة لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM public.cashier_shifts WHERE id = p_shift FOR UPDATE;
  IF NOT FOUND OR s.tenant_id <> public.current_tenant_id() THEN RAISE EXCEPTION 'الوردية غير موجودة'; END IF;
  IF s.opening_diff_state <> 'open' THEN RAISE EXCEPTION 'لا يوجد فرق مفتوح في هذه الوردية'; END IF;
  d := public.shift_opening_diff(p_shift);
  v_rem := (d->>'remaining')::numeric;
  IF abs(v_rem) < 0.01 THEN RAISE EXCEPTION 'لا يوجد فرق'; END IF;
  v_amt := abs(v_rem);
  v_day := to_char(s.opened_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD');
  v_who := COALESCE(d->'cashier'->>'name', 'أمين الصندوق');

  IF v_rem > 0 THEN
    -- overage: always the company's income
    IF p_target IS DISTINCT FROM 'company' THEN RAISE EXCEPTION 'الزيادة تُسجَّل إيراداً للشركة فقط'; END IF;
    INSERT INTO public.treasury (tenant_id, branch_id, type, category, amount, description, reference_id, created_by, payment_method)
    VALUES (s.tenant_id, s.branch_id, 'income', 'زيادة عهدة وردية', v_amt,
            'زيادة في عهدة وردية ' || v_who || ' (' || v_day || ') — بقرار المالك' || COALESCE(' — ' || v_note, ''), s.id, auth.uid(), 'cash')
    RETURNING id INTO v_tr;
  ELSIF p_target = 'company' THEN
    INSERT INTO public.treasury (tenant_id, branch_id, type, category, amount, description, reference_id, created_by, payment_method)
    VALUES (s.tenant_id, s.branch_id, 'expense', 'عجز عهدة وردية', v_amt,
            'عجز في عهدة وردية ' || v_who || ' (' || v_day || ') — على الشركة بقرار المالك' || COALESCE(' — ' || v_note, ''), s.id, auth.uid(), 'cash')
    RETURNING id INTO v_tr;
  ELSIF p_target IN ('previous', 'current') THEN
    v_emp_id := (CASE WHEN p_target = 'previous' THEN d->'previous' ELSE d->'cashier' END)->>'employee_id';
    IF v_emp_id IS NULL THEN RAISE EXCEPTION 'هذا الموظف غير مسجل في شاشة الموظفين — لا يمكن تحميله الفرق'; END IF;
    SELECT name, branch_id, user_id INTO v_emp_name, v_emp_branch, v_emp_user FROM public.employees WHERE id = v_emp_id;
    IF p_kind = 'advance' THEN
      INSERT INTO public.advances (employee_id, amount, monthly_deduct, remaining, reason, tenant_id)
      VALUES (v_emp_id, v_amt, LEAST(v_amt, COALESCE(nullif(p_monthly, 0), v_amt)), v_amt,
              'عجز عهدة وردية ' || v_day || COALESCE(' — ' || v_note, ''), s.tenant_id)
      RETURNING id INTO v_adv;
      INSERT INTO public.treasury (tenant_id, branch_id, type, category, amount, description, reference_id, created_by, payment_method)
      VALUES (s.tenant_id, s.branch_id, 'expense', 'advance', v_amt, 'سلفة - ' || v_emp_name || ' (عجز عهدة وردية ' || v_day || ')', v_adv, auth.uid(), 'cash')
      RETURNING id INTO v_tr;
    ELSIF p_kind = 'penalty' THEN
      v_month := to_char(public.cairo_today(), 'YYYY-MM');
      IF EXISTS (SELECT 1 FROM public.salaries WHERE employee_id = v_emp_id AND month = v_month AND status = 'active') THEN
        v_month := to_char(public.cairo_today() + interval '1 month', 'YYYY-MM');   -- this month's salary is already paid
      END IF;
      INSERT INTO public.employee_adjustments (tenant_id, branch_id, employee_id, month, entry_date, kind, amount, reason, created_by)
      VALUES (s.tenant_id, v_emp_branch, v_emp_id, v_month, public.cairo_today(), 'penalty', round(v_amt, 2),
              'عجز عهدة وردية ' || v_day || COALESCE(' — ' || v_note, ''), auth.uid())
      RETURNING id INTO v_adj;
      INSERT INTO public.treasury (tenant_id, branch_id, type, category, amount, description, reference_id, created_by, payment_method)
      VALUES (s.tenant_id, s.branch_id, 'expense', 'عجز عهدة وردية', v_amt,
              'عجز في عهدة وردية ' || v_who || ' (' || v_day || ') — جزاء على ' || v_emp_name || ' من مرتب ' || v_month, s.id, auth.uid(), 'cash')
      RETURNING id INTO v_tr;
    ELSE
      RAISE EXCEPTION 'اختر: سلفة تُخصم من مرتبه أو جزاء من مرتب الشهر';
    END IF;
  ELSE
    RAISE EXCEPTION 'اختر على من يُحمَّل العجز';
  END IF;

  INSERT INTO public.shift_opening_fixes (treasury_id, shift_id, tenant_id, kind, amount, created_by)
  VALUES (v_tr, s.id, s.tenant_id, 'settle', CASE WHEN v_rem > 0 THEN v_amt ELSE -v_amt END, auth.uid());
  UPDATE public.cashier_shifts SET opening_diff_state = 'settled',
    opening_settlement = jsonb_build_object('target', p_target, 'kind', CASE WHEN p_target IN ('previous', 'current') THEN p_kind END,
      'employee_id', v_emp_id, 'employee_name', v_emp_name, 'amount', v_amt, 'side', CASE WHEN v_rem > 0 THEN 'overage' ELSE 'shortage' END,
      'monthly', CASE WHEN p_kind = 'advance' THEN LEAST(v_amt, COALESCE(nullif(p_monthly, 0), v_amt)) END, 'month', v_month,
      'treasury_id', v_tr, 'advance_id', v_adv, 'adjustment_id', v_adj, 'note', v_note, 'by', auth.uid(), 'at', now())
   WHERE id = s.id;

  INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  SELECT DISTINCT s.tenant_id, u, 'قرار المالك في فرق عهدة الوردية',
         CASE WHEN v_rem > 0 THEN 'الزيادة ' || to_char(v_amt, 'FM999,999,990.00') || ' سُجِّلت إيراداً للشركة.'
              WHEN p_target = 'company' THEN 'العجز ' || to_char(v_amt, 'FM999,999,990.00') || ' سُجِّل مصروفاً على الشركة.'
              WHEN p_kind = 'advance' THEN 'العجز ' || to_char(v_amt, 'FM999,999,990.00') || ' سُجِّل سلفة على ' || v_emp_name || ' تُخصم من مرتبه.'
              ELSE 'العجز ' || to_char(v_amt, 'FM999,999,990.00') || ' سُجِّل جزاءً على ' || v_emp_name || ' من مرتب ' || v_month || '.' END
         || COALESCE(' ملاحظة المالك: ' || v_note, ''),
         'shift_opening_diff', '/branch/' || s.branch_id || '/shifts/open', 'cashier_shifts', s.id
    FROM unnest(ARRAY[s.cashier_id, v_emp_user]) u
   WHERE u IS NOT NULL AND u IS DISTINCT FROM auth.uid();

  RETURN public.shift_opening_diff(p_shift);
END $f$;

REVOKE ALL ON FUNCTION public.shift_opening_diff(uuid), public.link_shift_opening_fix(uuid, uuid, boolean),
  public.settle_shift_opening(uuid, text, text, numeric, text), public.open_cashier_shift_secure(uuid, numeric, text, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shift_opening_diff(uuid), public.link_shift_opening_fix(uuid, uuid, boolean),
  public.settle_shift_opening(uuid, text, text, numeric, text), public.open_cashier_shift_secure(uuid, numeric, text, boolean, text, text) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('shift_opening_diff', '0316', 'read one shift opening difference (guard_read_shift)'),
  ('link_shift_opening_fix', '0316', 'shift cashier / owner ticks a document as belonging to before the shift'),
  ('settle_shift_opening', '0316', 'company owner decides the rest of a shift opening difference'),
  ('open_cashier_shift_secure', '0316', 'open a shift; a difference no longer stops the sale')
ON CONFLICT DO NOTHING;

DO $rt$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime' AND NOT puballtables)
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'cashier_shifts') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.cashier_shifts;
  END IF;
END $rt$;
DO $chk$
BEGIN
  IF EXISTS (SELECT 1 FROM public.security_exposed_definer_functions()) THEN RAISE EXCEPTION '0316: exposed'; END IF;
END $chk$;
