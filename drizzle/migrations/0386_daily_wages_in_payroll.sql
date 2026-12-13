-- 0386 (owner 2026-12-13 «(ب) أشيل القايمة والصرف يبقى من المسير» + «اليومي جوه المسير — نفذ»):
-- a day-wage employee is a row of «مسير الشهر» like a monthly one.
--   * his row = the days of that month he ATTENDED and was NOT paid yet × his day wage (half day = ½, hourly by his hours,
--     the same rule as `daily_wage_day`), plus the bonus / penalty recorded on those days; days with no attendance recorded
--     are counted apart («غير مسجّل») and are not paid;
--   * «صرف» = `payroll_pay_daily`: ONE till row / ONE payment voucher for all those days. Each day is still its own
--     `daily_wages` row (its expense on its own day, exactly like `pay_daily_wage`), tied together by `batch_id`, so a day is
--     never paid twice (the run and the payment both skip days that already have an active row);
--   * cancelling = `cancel_daily_wage_batch` (owner / admin): the voucher on its own day, every day's entries and advance
--     instalments; a single day of a batch is refused by `cancel_daily_wage`.
-- Nothing changes for days already paid one by one.

ALTER TABLE public.daily_wages ADD COLUMN IF NOT EXISTS batch_id uuid;
CREATE INDEX IF NOT EXISTS daily_wages_batch_idx ON public.daily_wages (batch_id) WHERE batch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS daily_wages_emp_day_idx ON public.daily_wages (employee_id, day) WHERE status = 'active';

-- one day-wage employee's row of the run (internal)
CREATE OR REPLACE FUNCTION public._payroll_daily_row(e public.employees, p_month text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_start date := (p_month || '-01')::date;
  v_end date := ((p_month || '-01')::date + interval '1 month - 1 day')::date;
  v_today date := public.cairo_today();
  dd date; d jsonb; u numeric; a numeric;
  v_days jsonb := '[]'::jsonb; v_units numeric := 0; v_amt numeric := 0; v_b numeric := 0; v_p numeric := 0;
  c_present int := 0; c_half int := 0; c_hourly int := 0; c_noatt int := 0;
  x_b numeric; x_p numeric; v_adv jsonb;
  p_n int; p_net numeric; p_amt numeric; p_bon numeric; p_ded numeric; p_adv numeric; p_batch text;
BEGIN
  dd := greatest(v_start, coalesce(e.daily_since, v_start), coalesce(e.hire_date, v_start));
  WHILE dd <= least(v_end, v_today) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.daily_wages w WHERE w.employee_id = e.id AND w.day = dd AND w.status = 'active') THEN
      d := public.daily_wage_day(e, dd);
      IF d->>'state' = 'payable' THEN
        u := (d->>'units')::numeric;
        a := round(coalesce(e.daily_wage, 0) * u, 2);
        SELECT coalesce(sum(j.amount) FILTER (WHERE j.kind = 'bonus'), 0), coalesce(sum(j.amount) FILTER (WHERE j.kind = 'penalty'), 0)
          INTO x_b, x_p FROM public.employee_adjustments j
         WHERE j.employee_id = e.id AND j.entry_date = dd AND j.status = 'active' AND j.salary_id IS NULL AND j.daily_wage_id IS NULL;
        v_days := v_days || jsonb_build_array(jsonb_build_object('day', dd, 'units', u, 'amount', a, 'status', d->>'status'));
        v_units := v_units + u; v_amt := v_amt + a; v_b := v_b + x_b; v_p := v_p + x_p;
        IF d->>'status' = 'half_day' THEN c_half := c_half + 1;
        ELSIF d->>'status' = 'hourly' THEN c_hourly := c_hourly + 1;
        ELSE c_present := c_present + 1; END IF;
      ELSIF d->>'state' = 'no_attendance' THEN
        c_noatt := c_noatt + 1;
      END IF;
    END IF;
    dd := dd + 1;
  END LOOP;
  SELECT count(*), coalesce(sum(w.net), 0), coalesce(sum(w.amount), 0), coalesce(sum(w.bonuses), 0), coalesce(sum(w.deductions), 0),
         coalesce(sum(w.advance_deduct), 0), max(w.batch_id::text)
    INTO p_n, p_net, p_amt, p_bon, p_ded, p_adv, p_batch
    FROM public.daily_wages w WHERE w.employee_id = e.id AND w.status = 'active' AND w.day BETWEEN v_start AND v_end;
  v_adv := public.employee_advance_due(e.id);
  RETURN jsonb_build_object(
    'employee_id', e.id, 'name', e.name, 'job_title', e.job_title, 'hire_date', e.hire_date, 'national_id', e.national_id, 'user_id', e.user_id,
    'pay_type', 'daily', 'daily_wage', coalesce(e.daily_wage, 0),
    'base', round(v_amt, 2), 'work_days', jsonb_array_length(v_days) + c_noatt, 'paid_days', v_units, 'daily_rate', coalesce(e.daily_wage, 0),
    'counts', jsonb_build_object('present', c_present, 'absent', 0, 'leave', 0, 'half_day', c_half, 'hourly', c_hourly, 'not_recorded', c_noatt),
    'attendance_deduction', 0, 'attendance_amount', round(v_amt, 2),
    'advance_due', coalesce((v_adv->>'due')::numeric, 0), 'advance_remaining', coalesce((v_adv->>'remaining')::numeric, 0),
    'adjustments', jsonb_build_object('bonus', round(v_b, 2), 'penalty', round(v_p, 2)),
    'allowances', 0, 'overtime_amount', 0, 'insured', false, 'insurable_wage', NULL, 'insured_wage', NULL,
    'insurance_employee', 0, 'insurance_company', 0, 'leave_used', 0,
    'days', v_days, 'days_count', jsonb_array_length(v_days), 'units', v_units,
    'paid_month', jsonb_build_object('days', p_n, 'net', p_net),
    'paid', CASE WHEN jsonb_array_length(v_days) = 0 AND p_n > 0 THEN jsonb_build_object(
      'id', p_batch, 'month', p_month, 'base_salary', p_amt, 'bonuses', p_bon, 'deductions', p_ded, 'attendance_deduction', 0,
      'attendance_amount', p_amt, 'advance_deduct', p_adv, 'net_salary', p_net, 'allowances', 0, 'overtime_amount', 0,
      'insurance_employee', 0, 'insurance_company', 0, 'days', p_n) END);
END $function$;
REVOKE ALL ON FUNCTION public._payroll_daily_row(public.employees, text) FROM PUBLIC, anon, authenticated;

-- the run: monthly employees as before + day-wage employees (same order: by name)
CREATE OR REPLACE FUNCTION public.payroll_run(p_branch uuid, p_month text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_tenant uuid := public.current_tenant_id(); e public.employees; out jsonb := '[]'::jsonb; v_end date; v_pv jsonb; v_paid jsonb;
BEGIN
  IF p_month !~ '^\d{4}-\d{2}$' THEN RAISE EXCEPTION 'الشهر لازم يكون بالشكل YYYY-MM'; END IF;
  IF p_branch IS NULL OR NOT EXISTS (SELECT 1 FROM branches WHERE id = p_branch AND tenant_id = v_tenant) THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  IF NOT public._payroll_can(p_branch) THEN RAISE EXCEPTION 'غير مصرح'; END IF;
  v_end := ((p_month || '-01')::date + interval '1 month - 1 day')::date;
  FOR e IN SELECT * FROM employees WHERE tenant_id = v_tenant AND branch_id = p_branch AND coalesce(is_active, true)
              AND (hire_date IS NULL OR hire_date <= v_end) ORDER BY name LOOP
    IF coalesce(e.pay_type, 'monthly') = 'daily' THEN
      out := out || jsonb_build_array(public._payroll_daily_row(e, p_month));
      CONTINUE;
    END IF;
    v_pv := public.employee_salary_preview(e.id, p_month);
    v_paid := v_pv->'paid';
    out := out || jsonb_build_array(v_pv || public._payroll_parts(e.id, 0, 0) || jsonb_build_object(
      'pay_type', 'monthly',
      'job_title', e.job_title, 'hire_date', e.hire_date, 'national_id', e.national_id, 'user_id', e.user_id,
      'insurable_wage', e.insurable_wage,
      'leave_used', (SELECT count(*) FROM attendance a WHERE a.employee_id = e.id AND a.status = 'leave'
                        AND a.date BETWEEN date_trunc('year', v_end)::date AND v_end)));
  END LOOP;
  RETURN jsonb_build_object('month', p_month, 'branch', p_branch, 'settings', public.payroll_settings_get(), 'rows', out);
END $function$;

-- «صرف» of a day-wage employee from the run: every unpaid attended day of the month, ONE till row / voucher
CREATE OR REPLACE FUNCTION public.payroll_pay_daily(p_employee uuid, p_month text, p_advance_deduct numeric DEFAULT 0,
  p_payment_method text DEFAULT 'cash', p_reference_number text DEFAULT NULL, p_transfer_to_account text DEFAULT NULL,
  p_transfer_from_account text DEFAULT NULL, p_notes text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid(); v_emp public.employees; v_today date := public.cairo_today(); v_batch uuid := gen_random_uuid();
  v_start date; v_end date; dd date; d jsonb; v_book date; v_id uuid;
  v_days date[] := '{}'; v_units numeric[] := '{}'; v_amts numeric[] := '{}'; v_bs numeric[] := '{}'; v_ps numeric[] := '{}';
  x_b numeric; x_p numeric; u numeric; a numeric; g numeric; v_gross numeric := 0; i int;
  v_adv numeric := round(coalesce(p_advance_deduct, 0), 2); v_left numeric; v_take numeric; a_i numeric; net_i numeric;
  v_rem numeric; v_net numeric := 0; v_fee numeric := 0; r record; v_closed boolean;
  v_acc_sal uuid; v_acc_adv uuid; v_acc_accr uuid; v_label text;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF p_month !~ '^\d{4}-\d{2}$' THEN RAISE EXCEPTION 'الشهر يجب أن يكون بالشكل YYYY-MM'; END IF;
  IF v_adv < 0 THEN RAISE EXCEPTION 'قيم سالبة غير مسموحة'; END IF;
  SELECT * INTO v_emp FROM public.employees WHERE id = p_employee FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الموظف غير موجود'; END IF;
  IF v_emp.tenant_id IS DISTINCT FROM public.current_tenant_id() AND NOT public.is_super_admin(v_user) THEN RAISE EXCEPTION 'غير مصرح'; END IF;
  IF NOT (public.is_admin(v_user) OR public.is_owner(v_user)
          OR (public.has_role(v_user, 'branch_manager') AND public.user_in_branch(v_user, v_emp.branch_id))
          OR (public.has_role(v_user, 'accountant') AND public.user_in_branch(v_user, v_emp.branch_id))) THEN
    RAISE EXCEPTION 'غير مصرح';
  END IF;
  PERFORM public.require_switch('salaries.create', v_emp.branch_id, 'صرف المرتبات');
  IF coalesce(v_emp.pay_type, 'monthly') <> 'daily' THEN RAISE EXCEPTION 'هذا الموظف يتقاضى مرتبًا شهريًا — يُصرف من «صرف» في المسير'; END IF;
  IF coalesce(v_emp.daily_wage, 0) <= 0 THEN RAISE EXCEPTION 'اكتب أجر اليوم لهذا الموظف أولًا (صفحة الموظف ← البيانات)'; END IF;
  v_start := (p_month || '-01')::date;
  v_end := (v_start + interval '1 month - 1 day')::date;
  IF v_start > v_today THEN RAISE EXCEPTION 'لا يمكن الصرف عن شهر لم يبدأ بعد'; END IF;

  -- the days: attended, not paid yet (same rule as the run)
  dd := greatest(v_start, coalesce(v_emp.daily_since, v_start), coalesce(v_emp.hire_date, v_start));
  WHILE dd <= least(v_end, v_today) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.daily_wages w WHERE w.employee_id = p_employee AND w.day = dd AND w.status = 'active') THEN
      d := public.daily_wage_day(v_emp, dd);
      IF d->>'state' = 'payable' THEN
        u := (d->>'units')::numeric; a := round(v_emp.daily_wage * u, 2);
        SELECT coalesce(sum(j.amount) FILTER (WHERE j.kind = 'bonus'), 0), coalesce(sum(j.amount) FILTER (WHERE j.kind = 'penalty'), 0)
          INTO x_b, x_p FROM public.employee_adjustments j
         WHERE j.employee_id = p_employee AND j.entry_date = dd AND j.status = 'active' AND j.salary_id IS NULL AND j.daily_wage_id IS NULL;
        v_days := v_days || dd; v_units := v_units || u; v_amts := v_amts || a; v_bs := v_bs || round(x_b, 2); v_ps := v_ps || round(x_p, 2);
        v_gross := v_gross + a + x_b - x_p;
      END IF;
    END IF;
    dd := dd + 1;
  END LOOP;
  IF coalesce(array_length(v_days, 1), 0) = 0 THEN RAISE EXCEPTION 'لا توجد أيام حضور لم تُصرف في هذا الشهر'; END IF;
  v_gross := round(v_gross, 2);
  IF v_gross <= 0 THEN RAISE EXCEPTION 'لا يوجد أجر مستحق (الجزاءات أكبر من اليوميات)'; END IF;
  SELECT coalesce(sum(remaining), 0) INTO v_rem FROM public.advances WHERE employee_id = p_employee AND remaining > 0;
  IF v_adv > v_rem + 0.009 THEN RAISE EXCEPTION 'خصم السلف أكبر من الرصيد المتبقي (%)', v_rem; END IF;
  IF v_adv > v_gross + 0.009 THEN RAISE EXCEPTION 'خصم السلف أكبر من اليوميات'; END IF;

  v_acc_sal := public.ensure_account(v_emp.tenant_id, '5200', 'Salaries Expense', 'expense'::account_type);
  v_left := v_adv;
  FOR i IN 1 .. array_length(v_days, 1) LOOP
    dd := v_days[i];
    g := round(v_amts[i] + v_bs[i] - v_ps[i], 2);
    a_i := least(v_left, greatest(g, 0)); v_left := round(v_left - a_i, 2);
    net_i := round(g - a_i, 2);
    v_closed := EXISTS (SELECT 1 FROM public.fiscal_periods f WHERE f.tenant_id = v_emp.tenant_id AND f.status = 'closed'
                         AND dd BETWEEN f.period_start AND f.period_end);
    v_book := CASE WHEN v_closed THEN v_today ELSE dd END;
    INSERT INTO public.daily_wages(tenant_id, branch_id, employee_id, day, units, wage, amount, bonuses, deductions,
                                   advance_deduct, net, notes, paid_by, batch_id)
    VALUES (v_emp.tenant_id, v_emp.branch_id, p_employee, dd, v_units[i], v_emp.daily_wage, v_amts[i], v_bs[i], v_ps[i],
            a_i, net_i, coalesce(nullif(trim(p_notes), ''), 'مسير ' || p_month), v_user, v_batch)
    RETURNING id INTO v_id;
    UPDATE public.employee_adjustments SET daily_wage_id = v_id
     WHERE employee_id = p_employee AND entry_date = dd AND status = 'active' AND salary_id IS NULL AND daily_wage_id IS NULL;
    IF a_i > 0 THEN
      v_take := a_i;
      FOR r IN SELECT id, remaining FROM public.advances WHERE employee_id = p_employee AND remaining > 0 ORDER BY created_at FOR UPDATE LOOP
        EXIT WHEN v_take <= 0;
        UPDATE public.advances SET remaining = remaining - least(v_take, r.remaining) WHERE id = r.id;
        INSERT INTO public.advance_payments(advance_id, amount, month, tenant_id, daily_wage_id)
        VALUES (r.id, least(v_take, r.remaining), to_char(dd, 'YYYY-MM'), v_emp.tenant_id, v_id);
        v_take := v_take - least(v_take, r.remaining);
      END LOOP;
      v_acc_adv := public.ensure_account(v_emp.tenant_id, '1450', 'Employee Advances', 'asset'::account_type);
      PERFORM public.post_journal_lines(v_emp.tenant_id, v_book, 'خصم سلف من يومية ' || dd || ' - ' || v_emp.name,
        'daily_wage', v_id, jsonb_build_array(
          jsonb_build_object('account_id', v_acc_sal, 'debit', a_i, 'credit', 0, 'description', 'يومية (الجزء المخصوم من السلف)'),
          jsonb_build_object('account_id', v_acc_adv, 'debit', 0, 'credit', a_i, 'description', 'سداد سلف موظف')), v_emp.branch_id);
    END IF;
    -- the day's expense stays on its own day (accrual), the money leaves today with the one voucher
    IF net_i > 0 AND v_book < v_today THEN
      v_acc_accr := public.ensure_account(v_emp.tenant_id, '2300', 'Accrued Expenses', 'liability'::account_type);
      PERFORM public.post_journal_lines(v_emp.tenant_id, v_book, 'استحقاق يومية ' || dd || ' - ' || v_emp.name,
        'daily_wage', v_id, jsonb_build_array(
          jsonb_build_object('account_id', v_acc_sal, 'debit', net_i, 'credit', 0, 'description', 'يومية ' || dd),
          jsonb_build_object('account_id', v_acc_accr, 'debit', 0, 'credit', net_i, 'description', 'رواتب مستحقة')), v_emp.branch_id);
      PERFORM public.post_journal_lines(v_emp.tenant_id, v_today, 'صرف يومية ' || dd || ' المستحقة - ' || v_emp.name,
        'daily_wage_pay', v_id, jsonb_build_array(
          jsonb_build_object('account_id', v_acc_accr, 'debit', net_i, 'credit', 0, 'description', 'سداد رواتب مستحقة'),
          jsonb_build_object('account_id', v_acc_sal, 'debit', 0, 'credit', net_i, 'description', 'المصروف مسجل يوم ' || dd)), v_emp.branch_id);
    END IF;
    v_net := v_net + net_i;
    DELETE FROM public.daily_pending_alerts WHERE employee_id = p_employee AND day = dd;
  END LOOP;
  v_net := round(v_net, 2);
  v_label := 'يوميات ' || to_char(v_start, 'MM/YYYY') || ' (' || array_length(v_days, 1) || ' يوم) - ' || v_emp.name;
  IF v_net > 0 THEN
    v_fee := public.calculate_payment_fee(p_payment_method, v_net);
    INSERT INTO public.treasury(branch_id, type, category, amount, description, reference_id, created_by, tenant_id,
                                payment_method, reference_number, transfer_to_account, transfer_from_account)
    VALUES (v_emp.branch_id, 'expense', 'salary', v_net, v_label || coalesce(' — ' || nullif(trim(p_notes), ''), ''),
            v_batch, v_user, v_emp.tenant_id, p_payment_method, p_reference_number, p_transfer_to_account, p_transfer_from_account);
    IF v_fee > 0 THEN
      INSERT INTO public.treasury(branch_id, type, category, amount, description, reference_id, created_by, tenant_id, is_fee, payment_method)
      VALUES (v_emp.branch_id, 'expense', 'transfer_fee', v_fee, 'عمولة ' || p_payment_method || ' - ' || v_label,
              v_batch, v_user, v_emp.tenant_id, true, p_payment_method);
    END IF;
  END IF;
  RETURN jsonb_build_object('batch_id', v_batch, 'days', array_length(v_days, 1), 'gross', v_gross, 'advance', v_adv, 'net', v_net, 'fee', v_fee);
END $function$;

-- one day of a batch is not cancelled alone
CREATE OR REPLACE FUNCTION public.cancel_daily_wage(p_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_user uuid := auth.uid(); w record; r record; n_v int := 0; v_back numeric := 0;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF coalesce(trim(p_reason), '') = '' THEN RAISE EXCEPTION 'سبب الإلغاء مطلوب'; END IF;
  SELECT * INTO w FROM public.daily_wages WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'اليومية مش موجودة'; END IF;
  IF w.status <> 'active' THEN RAISE EXCEPTION 'اليومية ملغية بالفعل'; END IF;
  IF w.tenant_id IS DISTINCT FROM public.current_tenant_id() AND NOT public.is_super_admin(v_user) THEN RAISE EXCEPTION 'غير مصرح'; END IF;
  IF NOT (public.is_admin(v_user) OR public.is_owner(v_user) OR public.is_super_admin(v_user)) THEN RAISE EXCEPTION 'إلغاء اليومية للمدير بس'; END IF;
  IF w.batch_id IS NOT NULL AND coalesce(current_setting('app.daily_batch_cancel', true), '') <> w.batch_id::text THEN
    RAISE EXCEPTION 'هذه اليومية صُرفت مع أيام أخرى من «مسير الشهر» بسند واحد — ألغِ الصرف كله («إلغاء صرف المسير»)';
  END IF;
  FOR r IN SELECT v.id FROM public.treasury t JOIN public.vouchers v ON v.treasury_id = t.id
            WHERE t.reference_id = p_id AND v.status = 'active' LOOP
    PERFORM public.cancel_voucher(r.id, 'إلغاء يومية ' || w.day || ' — ' || p_reason);
    n_v := n_v + 1;
  END LOOP;
  FOR r IN SELECT advance_id, amount FROM public.advance_payments WHERE daily_wage_id = p_id AND amount > 0 LOOP
    UPDATE public.advances SET remaining = remaining + r.amount WHERE id = r.advance_id;
    INSERT INTO public.advance_payments(advance_id, amount, month, tenant_id, daily_wage_id)
    VALUES (r.advance_id, -r.amount, to_char(w.day, 'YYYY-MM'), w.tenant_id, p_id);
    v_back := v_back + r.amount;
  END LOOP;
  PERFORM set_config('app.reverse_on_original_date', '1', true);
  PERFORM public.reverse_journal_for_source(w.tenant_id, 'daily_wage', p_id, 'إلغاء يومية');
  PERFORM public.reverse_journal_for_source(w.tenant_id, 'daily_wage_pay', p_id, 'إلغاء يومية');
  PERFORM set_config('app.reverse_on_original_date', '', true);
  UPDATE public.employee_adjustments SET daily_wage_id = NULL WHERE daily_wage_id = p_id;
  UPDATE public.daily_wages SET status = 'cancelled', cancelled_at = now(), cancelled_by = v_user, cancel_reason = p_reason WHERE id = p_id;
  INSERT INTO public.audit_log(user_id, user_name, branch_id, action, entity, entity_id, details, tenant_id)
  VALUES (v_user, (SELECT name FROM public.profiles WHERE id = v_user), w.branch_id, 'CANCEL', 'daily_wage', p_id::text,
          jsonb_build_object('day', w.day, 'net', w.net, 'advance_returned', v_back, 'reason', p_reason), w.tenant_id);
  RETURN jsonb_build_object('vouchers_cancelled', n_v, 'advance_returned', v_back);
END $function$;

-- cancel a whole payment of the run (owner / admin): the voucher (and its fee) on its own day, then every day of it
CREATE OR REPLACE FUNCTION public.cancel_daily_wage_batch(p_batch uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_user uuid := auth.uid(); v_tenant uuid; r record; n_v int := 0; n_d int := 0; v_back numeric := 0; x jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF coalesce(trim(p_reason), '') = '' THEN RAISE EXCEPTION 'سبب الإلغاء مطلوب'; END IF;
  SELECT tenant_id INTO v_tenant FROM public.daily_wages WHERE batch_id = p_batch AND status = 'active' LIMIT 1;
  IF v_tenant IS NULL THEN RAISE EXCEPTION 'لا يوجد صرف نشط بهذا الرقم'; END IF;
  IF v_tenant IS DISTINCT FROM public.current_tenant_id() AND NOT public.is_super_admin(v_user) THEN RAISE EXCEPTION 'غير مصرح'; END IF;
  IF NOT (public.is_admin(v_user) OR public.is_owner(v_user) OR public.is_super_admin(v_user)) THEN RAISE EXCEPTION 'إلغاء الصرف للمالك أو المدير العام فقط'; END IF;
  FOR r IN SELECT v.id FROM public.treasury t JOIN public.vouchers v ON v.treasury_id = t.id
            WHERE t.reference_id = p_batch AND v.status = 'active' LOOP
    PERFORM public.cancel_voucher(r.id, 'إلغاء صرف يوميات المسير — ' || p_reason);
    n_v := n_v + 1;
  END LOOP;
  PERFORM set_config('app.daily_batch_cancel', p_batch::text, true);
  FOR r IN SELECT id FROM public.daily_wages WHERE batch_id = p_batch AND status = 'active' ORDER BY day LOOP
    x := public.cancel_daily_wage(r.id, p_reason);
    v_back := v_back + coalesce((x->>'advance_returned')::numeric, 0);
    n_d := n_d + 1;
  END LOOP;
  PERFORM set_config('app.daily_batch_cancel', '', true);
  RETURN jsonb_build_object('days', n_d, 'vouchers_cancelled', n_v, 'advance_returned', v_back);
END $function$;

REVOKE ALL ON FUNCTION public.payroll_pay_daily(uuid, text, numeric, text, text, text, text, text), public.cancel_daily_wage_batch(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_pay_daily(uuid, text, numeric, text, text, text, text, text), public.cancel_daily_wage_batch(uuid, text) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('payroll_pay_daily', '0386', 'صرف يوميات الشهر من المسير بسند واحد'),
  ('cancel_daily_wage_batch', '0386', 'إلغاء صرف يوميات المسير — المالك / المدير العام')
ON CONFLICT DO NOTHING;
