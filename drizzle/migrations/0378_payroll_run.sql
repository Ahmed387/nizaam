-- 0378 المرتبات على القانون المصري (owner «نفذ» 2026-12-12 after the three pictures: «إعدادات المرتبات»، «مسير الشهر»، «قسيمة الراتب»;
-- «الموظفين متأمَّن … دى اختيارى علي حسب ما انا عاوز» = insurance is a choice per employee).
--  * payroll_settings: the rates per company, changed from the screen with no programming (owner / admin):
--    social insurance law 148/2019 — employee 11 %, employer 18.75 %, insurable wage 2026 2,700 → 16,700;
--    labour law 14/2025 — overtime +35 % day / +70 % night; leave 15 / 21 / 30 / 45 days. Salary income tax: not here
--    (its brackets are not verified from an official source yet) — nothing is deducted under its name.
--  * employees.insured / insurable_wage / allowances (set_employee_payroll, owner / admin).
--  * payroll_run(branch, month): every monthly employee of the branch with the server's own preview (absence stays
--    computed only by employee_salary_preview), allowances, insurance and what was paid.
--  * payroll_pay(...): the SAME door pay_employee_salary (switch, roles, advances, till, voucher, expense day) with
--    allowances + overtime as part of the bonuses and the employee's insurance as part of the deductions; then the
--    salary row gets its breakdown and the books get: Dr 5200 / Cr «تأمينات اجتماعية مستحقة» (the employee's part,
--    so the salary expense stays the gross) and Dr «حصة الشركة في التأمينات» / Cr the same liability (the company's
--    part), on the salary's expense day, source 'salary' — cancel_salary_payment already reverses every 'salary' entry.
--  * A payment category «سداد التأمينات الاجتماعية» (Dr the liability / Cr cash) pays the insurance office.

CREATE OR REPLACE FUNCTION pg_temp.rep(p_fn regprocedure, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $r$
DECLARE d text := pg_get_functiondef(p_fn);
BEGIN
  IF position(p_old IN d) = 0 THEN RAISE EXCEPTION 'anchor not found in %: %', p_fn, left(p_old, 80); END IF;
  EXECUTE replace(d, p_old, p_new);
END $r$;

-- 1) the rates
CREATE TABLE IF NOT EXISTS public.payroll_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  ins_employee_pct numeric(6,3) NOT NULL DEFAULT 11     CHECK (ins_employee_pct BETWEEN 0 AND 100),
  ins_company_pct  numeric(6,3) NOT NULL DEFAULT 18.75  CHECK (ins_company_pct BETWEEN 0 AND 100),
  ins_min_wage     numeric(12,2) NOT NULL DEFAULT 2700  CHECK (ins_min_wage >= 0),
  ins_max_wage     numeric(12,2) NOT NULL DEFAULT 16700 CHECK (ins_max_wage >= 0),
  ot_day_pct       numeric(6,2) NOT NULL DEFAULT 35     CHECK (ot_day_pct BETWEEN 0 AND 500),
  ot_night_pct     numeric(6,2) NOT NULL DEFAULT 70     CHECK (ot_night_pct BETWEEN 0 AND 500),
  month_days       integer NOT NULL DEFAULT 30          CHECK (month_days BETWEEN 1 AND 31),
  day_hours        numeric(4,2) NOT NULL DEFAULT 8      CHECK (day_hours BETWEEN 1 AND 24),
  leave_first      integer NOT NULL DEFAULT 15          CHECK (leave_first BETWEEN 0 AND 90),
  leave_second     integer NOT NULL DEFAULT 21          CHECK (leave_second BETWEEN 0 AND 90),
  leave_long       integer NOT NULL DEFAULT 30          CHECK (leave_long BETWEEN 0 AND 90),
  leave_disabled   integer NOT NULL DEFAULT 45          CHECK (leave_disabled BETWEEN 0 AND 90),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CHECK (ins_min_wage <= ins_max_wage)
);
ALTER TABLE public.payroll_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_read ON public.payroll_settings;
CREATE POLICY company_read ON public.payroll_settings FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_tenant_id()));
DROP POLICY IF EXISTS suspended_block_write ON public.payroll_settings;
CREATE POLICY suspended_block_write ON public.payroll_settings AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.is_super_admin((SELECT auth.uid()))) OR NOT (SELECT public.current_tenant_is_suspended()))
  WITH CHECK ((SELECT public.is_super_admin((SELECT auth.uid()))) OR NOT (SELECT public.current_tenant_is_suspended()));
REVOKE ALL ON public.payroll_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.payroll_settings TO authenticated;

-- 2) the employee's choices and the salary's breakdown
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS insured boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS insurable_wage numeric(12,2) CHECK (insurable_wage IS NULL OR insurable_wage >= 0),
  ADD COLUMN IF NOT EXISTS allowances numeric(12,2) NOT NULL DEFAULT 0 CHECK (allowances >= 0);
ALTER TABLE public.salaries
  ADD COLUMN IF NOT EXISTS allowances numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS overtime_day_hours numeric(6,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS overtime_night_hours numeric(6,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS overtime_amount numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS insured_wage numeric(12,2),
  ADD COLUMN IF NOT EXISTS insurance_employee numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS insurance_company numeric(12,2) NOT NULL DEFAULT 0;

-- 3) the two accounts: found by their Arabic name, else the first free code
CREATE OR REPLACE FUNCTION public._payroll_account(p_tenant uuid, p_kind text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_name text; v_en text; v_type account_type; v_codes text[]; c text; v_id uuid; v_other text;
BEGIN
  IF p_kind = 'liability' THEN
    v_name := 'تأمينات اجتماعية مستحقة'; v_en := 'Social Insurance Payable'; v_type := 'liability'; v_codes := ARRAY['2400','2410','2420','2430'];
  ELSE
    v_name := 'حصة الشركة في التأمينات الاجتماعية'; v_en := 'Employer Social Insurance'; v_type := 'expense'; v_codes := ARRAY['5210','5220','5230','5240'];
  END IF;
  SELECT id INTO v_id FROM chart_of_accounts WHERE tenant_id = p_tenant AND (name_ar = v_name OR name = v_en) ORDER BY code LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  FOREACH c IN ARRAY v_codes LOOP
    SELECT coalesce(name_ar, name) INTO v_other FROM chart_of_accounts WHERE tenant_id = p_tenant AND code = c;
    IF NOT FOUND THEN
      v_id := public.ensure_account(p_tenant, c, v_en, v_type);
      UPDATE chart_of_accounts SET name_ar = v_name WHERE id = v_id;
      RETURN v_id;
    END IF;
  END LOOP;
  RAISE EXCEPTION 'لا يوجد كود حساب متاح لـ «%»', v_name;
END $function$;
REVOKE ALL ON FUNCTION public._payroll_account(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._payroll_can(p_branch uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT auth.uid() IS NOT NULL AND (public.is_admin(auth.uid()) OR public.is_owner(auth.uid())
     OR ((public.has_role(auth.uid(), 'branch_manager') OR public.has_role(auth.uid(), 'accountant')) AND public.user_in_branch(auth.uid(), p_branch)));
$function$;
REVOKE ALL ON FUNCTION public._payroll_can(uuid) FROM PUBLIC, anon, authenticated;

-- 4) read / save the rates
CREATE OR REPLACE FUNCTION public.payroll_settings_get()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_tenant uuid := public.current_tenant_id(); r jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  SELECT to_jsonb(s) - 'tenant_id' INTO r FROM payroll_settings s WHERE s.tenant_id = v_tenant;
  IF r IS NULL THEN
    -- no row yet: the table's own defaults
    r := jsonb_build_object('ins_employee_pct', 11, 'ins_company_pct', 18.75, 'ins_min_wage', 2700, 'ins_max_wage', 16700,
      'ot_day_pct', 35, 'ot_night_pct', 70, 'month_days', 30, 'day_hours', 8,
      'leave_first', 15, 'leave_second', 21, 'leave_long', 30, 'leave_disabled', 45, 'saved', false);
  ELSE
    r := r || jsonb_build_object('saved', true);
  END IF;
  RETURN r;
END $function$;

CREATE OR REPLACE FUNCTION public.payroll_settings_save(p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_tenant uuid := public.current_tenant_id();
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF NOT (public.is_admin(auth.uid()) OR public.is_owner(auth.uid())) THEN RAISE EXCEPTION 'إعدادات المرتبات لمالك الشركة أو المدير العام فقط'; END IF;
  IF (p->>'ins_min_wage')::numeric > (p->>'ins_max_wage')::numeric THEN RAISE EXCEPTION 'الحد الأدنى لأجر الاشتراك أكبر من الحد الأقصى'; END IF;
  INSERT INTO payroll_settings AS s (tenant_id, ins_employee_pct, ins_company_pct, ins_min_wage, ins_max_wage, ot_day_pct, ot_night_pct,
                                     month_days, day_hours, leave_first, leave_second, leave_long, leave_disabled, updated_at, updated_by)
  VALUES (v_tenant, (p->>'ins_employee_pct')::numeric, (p->>'ins_company_pct')::numeric, (p->>'ins_min_wage')::numeric, (p->>'ins_max_wage')::numeric,
          (p->>'ot_day_pct')::numeric, (p->>'ot_night_pct')::numeric, (p->>'month_days')::int, (p->>'day_hours')::numeric,
          (p->>'leave_first')::int, (p->>'leave_second')::int, (p->>'leave_long')::int, (p->>'leave_disabled')::int, now(), auth.uid())
  ON CONFLICT (tenant_id) DO UPDATE SET
    ins_employee_pct = EXCLUDED.ins_employee_pct, ins_company_pct = EXCLUDED.ins_company_pct,
    ins_min_wage = EXCLUDED.ins_min_wage, ins_max_wage = EXCLUDED.ins_max_wage,
    ot_day_pct = EXCLUDED.ot_day_pct, ot_night_pct = EXCLUDED.ot_night_pct,
    month_days = EXCLUDED.month_days, day_hours = EXCLUDED.day_hours,
    leave_first = EXCLUDED.leave_first, leave_second = EXCLUDED.leave_second,
    leave_long = EXCLUDED.leave_long, leave_disabled = EXCLUDED.leave_disabled,
    updated_at = now(), updated_by = auth.uid();
  RETURN public.payroll_settings_get();
END $function$;

-- 5) the employee's insurance / allowances (owner / admin)
CREATE OR REPLACE FUNCTION public.set_employee_payroll(p_employee uuid, p_insured boolean, p_insurable_wage numeric, p_allowances numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE e record;
BEGIN
  SELECT * INTO e FROM employees WHERE id = p_employee FOR UPDATE;
  IF e.id IS NULL OR e.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN RAISE EXCEPTION 'الموظف غير موجود'; END IF;
  IF NOT (public.is_admin(auth.uid()) OR public.is_owner(auth.uid())) THEN RAISE EXCEPTION 'التأمينات والبدلات لمالك الشركة أو المدير العام فقط'; END IF;
  IF coalesce(p_insurable_wage, 0) < 0 OR coalesce(p_allowances, 0) < 0 THEN RAISE EXCEPTION 'قيم سالبة غير مسموحة'; END IF;
  UPDATE employees SET insured = coalesce(p_insured, false),
                       insurable_wage = CASE WHEN coalesce(p_insurable_wage, 0) > 0 THEN round(p_insurable_wage, 2) END,
                       allowances = round(coalesce(p_allowances, 0), 2)
   WHERE id = p_employee;
END $function$;

-- 6) the pieces of one employee's month (allowances, overtime, insurance) — the absence part stays the preview's
CREATE OR REPLACE FUNCTION public._payroll_parts(p_employee uuid, p_ot_day numeric, p_ot_night numeric)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE e record; s jsonb := public.payroll_settings_get(); v_hour numeric; v_ot numeric; v_wage numeric; v_ie numeric := 0; v_ic numeric := 0;
BEGIN
  SELECT * INTO e FROM employees WHERE id = p_employee;
  IF coalesce(p_ot_day, 0) < 0 OR coalesce(p_ot_night, 0) < 0 OR coalesce(p_ot_day, 0) > 300 OR coalesce(p_ot_night, 0) > 300 THEN
    RAISE EXCEPTION 'ساعات الإضافي بين 0 و 300';
  END IF;
  v_hour := coalesce(e.base_salary, 0) / (s->>'month_days')::numeric / (s->>'day_hours')::numeric;
  v_ot := round(v_hour * (coalesce(p_ot_day, 0) * (1 + (s->>'ot_day_pct')::numeric / 100)
                        + coalesce(p_ot_night, 0) * (1 + (s->>'ot_night_pct')::numeric / 100)), 2);
  IF e.insured THEN
    v_wage := least(greatest(coalesce(e.insurable_wage, e.base_salary, 0), (s->>'ins_min_wage')::numeric), (s->>'ins_max_wage')::numeric);
    v_ie := round(v_wage * (s->>'ins_employee_pct')::numeric / 100, 2);
    v_ic := round(v_wage * (s->>'ins_company_pct')::numeric / 100, 2);
  END IF;
  RETURN jsonb_build_object('allowances', coalesce(e.allowances, 0), 'hour_rate', round(v_hour, 4), 'overtime_amount', v_ot,
    'insured', e.insured, 'insured_wage', v_wage, 'insurance_employee', v_ie, 'insurance_company', v_ic);
END $function$;
REVOKE ALL ON FUNCTION public._payroll_parts(uuid, numeric, numeric) FROM PUBLIC, anon, authenticated;

-- the same pieces for one employee's own pay window (his profile), guarded like paying
CREATE OR REPLACE FUNCTION public.payroll_parts(p_employee uuid, p_ot_day numeric DEFAULT 0, p_ot_night numeric DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE e record;
BEGIN
  SELECT * INTO e FROM employees WHERE id = p_employee;
  IF e.id IS NULL OR e.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN RAISE EXCEPTION 'الموظف غير موجود'; END IF;
  IF NOT public._payroll_can(e.branch_id) THEN RAISE EXCEPTION 'غير مصرح'; END IF;
  RETURN public._payroll_parts(p_employee, p_ot_day, p_ot_night);
END $function$;

-- 7) «مسير الشهر»: every monthly employee of the branch
CREATE OR REPLACE FUNCTION public.payroll_run(p_branch uuid, p_month text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_tenant uuid := public.current_tenant_id(); e record; out jsonb := '[]'::jsonb; v_end date; v_pv jsonb; v_paid jsonb;
BEGIN
  IF p_month !~ '^\d{4}-\d{2}$' THEN RAISE EXCEPTION 'الشهر لازم يكون بالشكل YYYY-MM'; END IF;
  IF p_branch IS NULL OR NOT EXISTS (SELECT 1 FROM branches WHERE id = p_branch AND tenant_id = v_tenant) THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  IF NOT public._payroll_can(p_branch) THEN RAISE EXCEPTION 'غير مصرح'; END IF;
  v_end := ((p_month || '-01')::date + interval '1 month - 1 day')::date;
  FOR e IN SELECT * FROM employees WHERE tenant_id = v_tenant AND branch_id = p_branch AND coalesce(is_active, true)
              AND coalesce(pay_type, 'monthly') <> 'daily' AND (hire_date IS NULL OR hire_date <= v_end) ORDER BY name LOOP
    v_pv := public.employee_salary_preview(e.id, p_month);
    v_paid := v_pv->'paid';
    out := out || jsonb_build_array(v_pv || public._payroll_parts(e.id, 0, 0) || jsonb_build_object(
      'job_title', e.job_title, 'hire_date', e.hire_date, 'national_id', e.national_id, 'user_id', e.user_id,
      'insurable_wage', e.insurable_wage,
      'leave_used', (SELECT count(*) FROM attendance a WHERE a.employee_id = e.id AND a.status = 'leave'
                        AND a.date BETWEEN date_trunc('year', v_end)::date AND v_end)));
  END LOOP;
  RETURN jsonb_build_object('month', p_month, 'branch', p_branch, 'settings', public.payroll_settings_get(), 'rows', out);
END $function$;

-- 8) pay one employee of the run through the one salary door
CREATE OR REPLACE FUNCTION public.payroll_pay(p_employee uuid, p_month text, p_ot_day numeric DEFAULT 0, p_ot_night numeric DEFAULT 0,
  p_bonuses numeric DEFAULT 0, p_deductions numeric DEFAULT 0, p_advance_deduct numeric DEFAULT 0, p_payment_method text DEFAULT 'cash',
  p_reference_number text DEFAULT NULL, p_transfer_to_account text DEFAULT NULL, p_transfer_from_account text DEFAULT NULL,
  p_fee_amount numeric DEFAULT 0, p_notes text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE e record; parts jsonb; v_sid uuid; v_ie numeric; v_ic numeric; v_allow numeric; v_ot numeric;
  v_liab uuid; v_exp uuid; v_sal uuid; v_today date := public.cairo_today(); v_end date; v_book date;
BEGIN
  SELECT * INTO e FROM employees WHERE id = p_employee;
  IF e.id IS NULL OR e.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN RAISE EXCEPTION 'الموظف غير موجود'; END IF;
  IF coalesce(p_bonuses, 0) < 0 OR coalesce(p_deductions, 0) < 0 THEN RAISE EXCEPTION 'قيم سالبة غير مسموحة'; END IF;
  parts := public._payroll_parts(p_employee, p_ot_day, p_ot_night);
  v_allow := (parts->>'allowances')::numeric; v_ot := (parts->>'overtime_amount')::numeric;
  v_ie := (parts->>'insurance_employee')::numeric; v_ic := (parts->>'insurance_company')::numeric;

  v_sid := public.pay_employee_salary(p_employee, p_month, round(coalesce(p_bonuses, 0) + v_allow + v_ot, 2),
             round(coalesce(p_deductions, 0) + v_ie, 2), p_advance_deduct, p_payment_method, p_reference_number,
             p_transfer_to_account, p_transfer_from_account, p_fee_amount, p_notes);

  UPDATE salaries SET allowances = v_allow, overtime_day_hours = coalesce(p_ot_day, 0), overtime_night_hours = coalesce(p_ot_night, 0),
                      overtime_amount = v_ot, insured_wage = (parts->>'insured_wage')::numeric,
                      insurance_employee = v_ie, insurance_company = v_ic
   WHERE id = v_sid;

  -- the same expense day as the salary (its month end; the pay day when paid early or that month is closed)
  v_end := ((p_month || '-01')::date + interval '1 month - 1 day')::date;
  v_book := v_today;
  IF v_end < v_today AND NOT EXISTS (SELECT 1 FROM fiscal_periods f WHERE f.tenant_id = e.tenant_id
                                       AND f.status = 'closed' AND v_end BETWEEN f.period_start AND f.period_end) THEN
    v_book := v_end;
  END IF;
  IF v_ie > 0 OR v_ic > 0 THEN
    v_liab := public._payroll_account(e.tenant_id, 'liability');
    v_sal := public.ensure_account(e.tenant_id, '5200', 'Salaries Expense', 'expense'::account_type);
    v_exp := public._payroll_account(e.tenant_id, 'expense');
    PERFORM public.post_journal_lines(e.tenant_id, v_book, 'تأمينات اجتماعية — راتب ' || p_month || ' - ' || e.name, 'salary', v_sid,
      (CASE WHEN v_ie > 0 THEN jsonb_build_array(
          jsonb_build_object('account_id', v_sal, 'debit', v_ie, 'credit', 0, 'description', 'حصة الموظف في التأمينات (من راتبه)'),
          jsonb_build_object('account_id', v_liab, 'debit', 0, 'credit', v_ie, 'description', 'حصة الموظف — مستحقة لهيئة التأمينات'))
        ELSE '[]'::jsonb END)
      || (CASE WHEN v_ic > 0 THEN jsonb_build_array(
          jsonb_build_object('account_id', v_exp, 'debit', v_ic, 'credit', 0, 'description', 'حصة الشركة في التأمينات'),
          jsonb_build_object('account_id', v_liab, 'debit', 0, 'credit', v_ic, 'description', 'حصة الشركة — مستحقة لهيئة التأمينات'))
        ELSE '[]'::jsonb END),
      e.branch_id);
  END IF;
  RETURN v_sid;
END $function$;

-- 9) the payment item for the insurance office (Dr the liability / Cr cash), for every company
DO $$
DECLARE t record; v_id uuid; v_code text;
BEGIN
  FOR t IN SELECT id FROM tenants LOOP
    v_id := public._payroll_account(t.id, 'liability');
    PERFORM public._payroll_account(t.id, 'expense');
    SELECT code INTO v_code FROM chart_of_accounts WHERE id = v_id;
    IF NOT EXISTS (SELECT 1 FROM voucher_categories WHERE tenant_id = t.id AND system_key = 'social_insurance_pay') THEN
      INSERT INTO voucher_categories (tenant_id, name, type, is_system, system_key, is_active, is_deductible_from_profit, gl_account_code, is_added_to_profit)
      VALUES (t.id, 'سداد التأمينات الاجتماعية', 'payment', true, 'social_insurance_pay', true, false, v_code, false);
    END IF;
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.payroll_settings_get(), public.payroll_settings_save(jsonb), public.set_employee_payroll(uuid, boolean, numeric, numeric),
  public.payroll_run(uuid, text), public.payroll_parts(uuid, numeric, numeric),
  public.payroll_pay(uuid, text, numeric, numeric, numeric, numeric, numeric, text, text, text, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_settings_get(), public.payroll_settings_save(jsonb), public.set_employee_payroll(uuid, boolean, numeric, numeric),
  public.payroll_run(uuid, text), public.payroll_parts(uuid, numeric, numeric),
  public.payroll_pay(uuid, text, numeric, numeric, numeric, numeric, numeric, text, text, text, text, numeric, text) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('payroll_settings_get', '0378', 'نسب المرتبات — قراءة'),
  ('payroll_settings_save', '0378', 'نسب المرتبات — المالك / المدير العام'),
  ('set_employee_payroll', '0378', 'تأمين وبدلات الموظف — المالك / المدير العام'),
  ('payroll_run', '0378', 'مسير الشهر'),
  ('payroll_parts', '0378', 'بدلات / إضافي / تأمينات موظف واحد'),
  ('payroll_pay', '0378', 'صرف مرتب من المسير (باب pay_employee_salary)')
ON CONFLICT DO NOTHING;
