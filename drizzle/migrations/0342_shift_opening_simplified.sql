-- 0342 «فتح الوردية» (owner «نفذ … طبق … ارفع» 2026-12-09):
--  1) a day off no longer depends on a box the cashier ticks himself: the shift opens, the shift row keeps the reason and every
--     owner / manager gets a notification + the company's Telegram «تم فتح وردية من قِبل … يوم … الساعة … يوم إجازة».
--  2) ONE open shift per branch (one drawer): a second one is refused by the server (unique index). The one who comes takes the
--     shift over (`takeover_cashier_shift`): ONE count closes the open shift on that number and opens his on the same number —
--     his own opening has no difference; the old shift's difference waits for the owner.
--  3) every difference when CLOSING a shift (also a takeover) waits for the owner («مستني قرار المالك», inbox «فروق العهدة»):
--     `settle_shift_closing` — on the shift's cashier (advance / penalty) or the company; an overage is company income. Till rows
--     written by the decision are corrections (`_is_shift_correction`), never a movement of the next shift.
--  4) a shortage reaches an employee's file only after the owner put it on him (`employee_shift_shortages`: opening and closing).

-- ── columns, the decision rows ──────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.cashier_shifts
  ADD COLUMN IF NOT EXISTS closing_diff_state text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS closing_settlement jsonb,
  ADD COLUMN IF NOT EXISTS taken_over_by uuid,
  ADD COLUMN IF NOT EXISTS opened_on_off_day text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cashier_shifts_closing_diff_state_check') THEN
    ALTER TABLE public.cashier_shifts ADD CONSTRAINT cashier_shifts_closing_diff_state_check CHECK (closing_diff_state IN ('none', 'open', 'settled'));
  END IF;
END $$;
-- one drawer per branch → one open shift per branch
CREATE UNIQUE INDEX IF NOT EXISTS cashier_shifts_one_open_per_branch ON public.cashier_shifts (branch_id) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS public.shift_close_settlements (
  treasury_id uuid PRIMARY KEY REFERENCES public.treasury(id) ON DELETE CASCADE,
  shift_id uuid NOT NULL REFERENCES public.cashier_shifts(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL,
  amount numeric(14, 2) NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.shift_close_settlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shift_close_settlements FROM PUBLIC, anon, authenticated;

-- a till row written by the owner's decision on a closing difference is a correction too
CREATE OR REPLACE FUNCTION public._is_shift_correction(p_id uuid, p_category text, p_ref uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.shift_opening_fixes f
                  WHERE f.treasury_id = p_id OR (p_category = 'إلغاء سند' AND f.treasury_id = p_ref))
      OR EXISTS (SELECT 1 FROM public.shift_close_settlements c
                  WHERE c.treasury_id = p_id OR (p_category = 'إلغاء سند' AND c.treasury_id = p_ref));
$$;

-- ── the day off ─────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._branch_off_reason(p_branch uuid, p_day date) RETURNS text
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT COALESCE(
    (SELECT 'إغلاق استثنائي' || COALESCE(': ' || nullif(c.reason, ''), '') FROM public.branch_closures c
      WHERE c.branch_id = p_branch AND p_day BETWEEN c.start_date AND c.end_date ORDER BY c.start_date DESC LIMIT 1),
    (SELECT 'إجازة أسبوعية (' || (ARRAY['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'])[extract(dow FROM p_day)::int + 1] || ')'
       FROM public.branch_schedules s WHERE s.branch_id = p_branch AND extract(dow FROM p_day)::int = ANY (s.weekly_off) LIMIT 1));
$$;

-- tell every owner / manager (inbox) and the company's Telegram
CREATE OR REPLACE FUNCTION public._shift_tell_owners(p_tenant uuid, p_title text, p_body text, p_type text, p_link text, p_shift uuid, p_tg boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  SELECT DISTINCT p_tenant, ur.user_id, p_title, p_body, p_type, p_link, 'cashier_shifts', p_shift
    FROM public.user_roles ur
   WHERE ur.tenant_id = p_tenant AND ur.role IN ('owner', 'admin') AND ur.user_id IS DISTINCT FROM auth.uid();
  IF p_tg THEN
    INSERT INTO public.tg_text_queue (tenant_id, text, what) VALUES (p_tenant, '🔔 ' || p_title || E'\n' || p_body, 'فتح وردية يوم إجازة');
  END IF;
END $$;

-- ── opening: one per branch; a day off is told, never blocked ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.open_cashier_shift_secure(p_branch_id uuid, p_reported_cash numeric, p_notes text DEFAULT NULL,
  p_auto_attendance boolean DEFAULT false, p_reason text DEFAULT NULL, p_reason_note text DEFAULT NULL)
RETURNS public.cashier_shifts LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_tenant UUID; v_row public.cashier_shifts; v_sched public.shift_schedules;
  v_expected NUMERIC; v_diff NUMERIC; v_state TEXT; v_branch TEXT; v_name TEXT; v_off TEXT; v_other record;
BEGIN
  SELECT tenant_id, name INTO v_tenant, v_branch FROM public.branches WHERE id = p_branch_id;
  IF v_tenant IS NULL THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  IF p_reason IS NOT NULL AND p_reason NOT IN ('took', 'added', 'unknown') THEN RAISE EXCEPTION 'سبب الفرق غير معروف'; END IF;
  -- one drawer: another cashier's open shift is taken over, never opened beside
  SELECT s.id, p.name INTO v_other FROM public.cashier_shifts s LEFT JOIN public.profiles p ON p.id = s.cashier_id
   WHERE s.branch_id = p_branch_id AND s.status = 'open' AND s.cashier_id IS DISTINCT FROM auth.uid() LIMIT 1;
  IF v_other.id IS NOT NULL THEN
    RAISE EXCEPTION 'وردية % ما زالت مفتوحة في هذا الفرع — استلمها منه بعدّ الدرج', COALESCE(v_other.name, 'زميلك')
      USING ERRCODE = 'check_violation', HINT = 'SHIFT_TAKEN';
  END IF;
  v_sched := public.current_shift_schedule__unguarded(p_branch_id);
  v_expected := public.expected_opening_cash__unguarded(p_branch_id);
  v_diff := round(COALESCE(p_reported_cash,0) - v_expected, 2);
  v_state := CASE WHEN abs(v_diff) < 0.01 THEN 'none' ELSE 'open' END;
  v_off := public._branch_off_reason(p_branch_id, public.cairo_today());
  v_row := public.open_cashier_shift(p_branch_id, COALESCE(p_reported_cash,0), p_notes, p_auto_attendance);
  UPDATE public.cashier_shifts SET
    schedule_id = v_sched.id,
    reported_opening_cash = COALESCE(p_reported_cash,0),
    expected_opening_cash = v_expected,
    opening_status = 'accepted',
    opening_diff_state = v_state,
    opening_reason = CASE WHEN v_state = 'open' THEN COALESCE(p_reason, 'unknown') END,
    opening_reason_note = CASE WHEN v_state = 'open' THEN nullif(btrim(COALESCE(p_reason_note, '')), '') END,
    opened_on_off_day = v_off
  WHERE id = v_row.id
  RETURNING * INTO v_row;
  UPDATE public.cashier_shifts SET soft_close_at = public.shift_planned_end(v_row.id) - interval '10 minutes'
  WHERE id = v_row.id RETURNING * INTO v_row;
  SELECT name INTO v_name FROM public.profiles WHERE id = auth.uid();
  IF v_state = 'open' THEN
    PERFORM public._shift_tell_owners(v_tenant,
      'فرق في عهدة الوردية — ' || CASE WHEN v_diff < 0 THEN 'عجز ' ELSE 'زيادة ' END || to_char(abs(v_diff), 'FM999,999,990.00'),
      COALESCE(v_name, 'أمين الصندوق') || ' في فرع ' || COALESCE(v_branch, '') || ' عدّ ' || to_char(COALESCE(p_reported_cash,0), 'FM999,999,990.00')
        || ' والمتوقع ' || to_char(v_expected, 'FM999,999,990.00') || '. السبب كما قال: '
        || CASE COALESCE(p_reason, 'unknown') WHEN 'took' THEN 'شخص أخذ مالاً أو بضاعة دون علمه' WHEN 'added' THEN 'شخص وضع مالاً دون علمه' ELSE 'لا يعرف السبب' END
        || COALESCE(' — ' || nullif(btrim(COALESCE(p_reason_note, '')), ''), '') || '. الوردية مفتوحة والبيع مستمر.',
      'shift_opening_diff', '/admin/inbox?cat=shift_diffs', v_row.id, false);
  END IF;
  IF v_off IS NOT NULL THEN
    PERFORM public._shift_tell_owners(v_tenant, 'فتح وردية في يوم إجازة',
      'تم فتح وردية من قِبل ' || COALESCE(v_name, 'أمين الصندوق') || ' — فرع ' || COALESCE(v_branch, '') || ' — يوم '
        || (ARRAY['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'])[extract(dow FROM public.cairo_today())::int + 1] || ' '
        || to_char(public.cairo_today(), 'DD/MM/YYYY') || ' الساعة ' || to_char(now() AT TIME ZONE 'Africa/Cairo', 'HH24:MI') || ' — ' || v_off,
      'shift_off_day', '/admin/shifts', v_row.id, true);
  END IF;
  RETURN v_row;
END $function$;

-- ── closing: every counted difference waits for the owner ───────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.close_cashier_shift(p_shift_id uuid, p_closing_cash numeric, p_notes text DEFAULT NULL,
  p_auto boolean DEFAULT false, p_auto_checkout boolean DEFAULT true)
RETURNS public.cashier_shifts LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_row public.cashier_shifts; v_cash NUMERIC; v_move NUMERIC; v_expected NUMERIC;
  v_is_system BOOLEAN := (p_auto AND COALESCE(auth.role(), '') = 'service_role');
  v_takeover BOOLEAN := COALESCE(current_setting('app.shift_takeover', true), '') = p_shift_id::text;
  v_emp_id uuid; v_var numeric; v_name text; v_branch text; v_by text;
BEGIN
  SELECT * INTO v_row FROM public.cashier_shifts WHERE id = p_shift_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الوردية غير موجودة'; END IF;
  IF v_row.status <> 'open' THEN RAISE EXCEPTION 'الوردية مغلقة بالفعل'; END IF;
  IF NOT v_is_system AND v_row.tenant_id <> public.current_tenant_id() THEN
    RAISE EXCEPTION 'غير مسموح';
  END IF;
  IF NOT v_is_system AND NOT v_takeover
     AND v_row.cashier_id <> auth.uid()
     AND NOT public.has_role(auth.uid(), 'admin')
     AND NOT public.has_role(auth.uid(), 'super_admin')
     AND NOT public.is_owner(auth.uid()) THEN
    RAISE EXCEPTION 'مسموح فقط لصاحب الوردية أو الأدمن';
  END IF;

  v_cash := public.shift_cash_sales__unguarded(p_shift_id);
  v_move := public.shift_cash_movement(p_shift_id);
  v_expected := COALESCE(v_row.opening_cash,0) + COALESCE(v_move, COALESCE(v_cash,0));
  v_var := round(COALESCE(p_closing_cash,0) - v_expected, 2);

  UPDATE public.cashier_shifts SET
    closed_at = now(), closing_cash = COALESCE(p_closing_cash,0), cash_sales = v_cash,
    expected_cash = v_expected, variance = COALESCE(p_closing_cash,0) - v_expected,
    close_notes = p_notes, closed_by = auth.uid(),
    status = CASE WHEN v_is_system THEN 'auto_closed' ELSE 'closed' END,
    closing_diff_state = CASE WHEN NOT v_is_system AND abs(v_var) >= 0.01 THEN 'open' ELSE 'none' END,
    taken_over_by = CASE WHEN v_takeover THEN auth.uid() END
  WHERE id = p_shift_id
  RETURNING * INTO v_row;

  IF p_auto_checkout THEN
    SELECT id INTO v_emp_id FROM public.employees
     WHERE user_id = v_row.cashier_id AND branch_id = v_row.branch_id AND is_active = true LIMIT 1;
    IF v_emp_id IS NOT NULL THEN
      UPDATE public.attendance
         SET check_out = now(),
             auto_checkout = true,
             notes = COALESCE(notes,'') || ' | انصراف تلقائي مع قفل الوردية'
       WHERE employee_id = v_emp_id
         AND date >= public.cairo_today() - 1
         AND check_in IS NOT NULL AND check_out IS NULL
         AND now() > check_in;
    END IF;
  END IF;

  IF v_row.closing_diff_state = 'open' THEN
    SELECT name INTO v_name FROM public.profiles WHERE id = v_row.cashier_id;
    SELECT name INTO v_branch FROM public.branches WHERE id = v_row.branch_id;
    SELECT name INTO v_by FROM public.profiles WHERE id = auth.uid();
    PERFORM public._shift_tell_owners(v_row.tenant_id,
      CASE WHEN v_var < 0 THEN 'عجز ' ELSE 'زيادة ' END || to_char(abs(v_var), 'FM999,999,990.00') || ' عند قفل وردية ' || COALESCE(v_name, 'أمين الصندوق'),
      'فرع ' || COALESCE(v_branch, '') || ' — ' || to_char(v_row.opened_at AT TIME ZONE 'Africa/Cairo', 'DD/MM') || ': المتوقع '
        || to_char(v_expected, 'FM999,999,990.00') || ' والمعدود ' || to_char(COALESCE(p_closing_cash,0), 'FM999,999,990.00')
        || CASE WHEN v_takeover THEN ' (عدّه ' || COALESCE(v_by, 'زميله') || ' عند استلام الوردية)' ELSE '' END
        || '. مستني قرارك: على الكاشير أم على الشركة.',
      'shift_closing_diff', '/admin/inbox?cat=shift_diffs', v_row.id, false);
  END IF;
  RETURN v_row;
END $function$;

-- ── taking over a colleague's open shift: one count closes his and opens mine ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.takeover_cashier_shift(p_branch_id uuid, p_counted numeric, p_notes text DEFAULT NULL)
RETURNS public.cashier_shifts LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_old public.cashier_shifts; v_new public.cashier_shifts; v_me text; v_old_name text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  IF COALESCE(p_counted, -1) < 0 THEN RAISE EXCEPTION 'اكتب المبلغ الذي عددته في الدرج'; END IF;
  IF NOT (public.is_admin(auth.uid()) OR public.is_owner(auth.uid()) OR public.user_in_branch(auth.uid(), p_branch_id)) THEN
    RAISE EXCEPTION 'غير مسموح لك أن تستلم وردية في فرع غير مرتبط بك' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_old FROM public.cashier_shifts
   WHERE branch_id = p_branch_id AND status = 'open' AND cashier_id IS DISTINCT FROM auth.uid() AND tenant_id = public.current_tenant_id()
   FOR UPDATE LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'لا توجد وردية مفتوحة لزميل في هذا الفرع'; END IF;
  SELECT name INTO v_me FROM public.profiles WHERE id = auth.uid();
  SELECT name INTO v_old_name FROM public.profiles WHERE id = v_old.cashier_id;
  PERFORM set_config('app.shift_takeover', v_old.id::text, true);
  PERFORM public.close_cashier_shift(v_old.id, p_counted, 'استلمها ' || COALESCE(v_me, 'زميله') || ' بعدّ الدرج' || COALESCE(' — ' || nullif(btrim(COALESCE(p_notes, '')), ''), ''), false, false);
  PERFORM set_config('app.shift_takeover', '', true);
  -- my opening = the same count → no difference of my own
  v_new := public.open_cashier_shift_secure(p_branch_id, p_counted, p_notes, true, NULL, NULL);
  INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  VALUES (v_old.tenant_id, v_old.cashier_id, 'استلم ' || COALESCE(v_me, 'زميلك') || ' ورديتك',
          'عدّ الدرج ' || to_char(p_counted, 'FM999,999,990.00') || ' وأُغلقت ورديتك على هذا المبلغ.', 'shift_taken_over',
          '/branch/' || p_branch_id || '/shifts/open', 'cashier_shifts', v_old.id);
  RETURN v_new;
END $function$;

-- ── the owner decides a closing difference ──────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.shift_closing_diff(p_shift uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s public.cashier_shifts%ROWTYPE; v_emp uuid;
BEGIN
  PERFORM public.guard_read_shift(p_shift);
  SELECT * INTO s FROM public.cashier_shifts WHERE id = p_shift;
  IF NOT FOUND THEN RAISE EXCEPTION 'الوردية غير موجودة'; END IF;
  SELECT id INTO v_emp FROM public.employees WHERE user_id = s.cashier_id AND tenant_id = s.tenant_id ORDER BY (branch_id = s.branch_id) DESC, is_active DESC LIMIT 1;
  RETURN jsonb_build_object('id', s.id, 'branch_id', s.branch_id, 'branch_name', (SELECT name FROM public.branches WHERE id = s.branch_id),
    'status', s.status, 'opened_at', s.opened_at, 'closed_at', s.closed_at,
    'cashier', jsonb_build_object('user_id', s.cashier_id, 'name', (SELECT name FROM public.profiles WHERE id = s.cashier_id), 'employee_id', v_emp),
    'taken_over_by', (SELECT name FROM public.profiles WHERE id = s.taken_over_by),
    'expected', COALESCE(s.expected_cash, 0), 'counted', COALESCE(s.closing_cash, 0), 'variance', round(COALESCE(s.variance, 0), 2),
    'state', s.closing_diff_state, 'settlement', s.closing_settlement, 'notes', s.close_notes);
END $function$;

CREATE OR REPLACE FUNCTION public.settle_shift_closing(p_shift uuid, p_target text, p_kind text DEFAULT NULL, p_monthly numeric DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s public.cashier_shifts%ROWTYPE; v_var numeric; v_amt numeric; v_emp_id uuid; v_emp_name text; v_emp_branch uuid; v_emp_user uuid;
  v_tr uuid; v_adv uuid; v_adj uuid; v_month text; v_day text; v_who text; v_note text := nullif(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'قرار فرق العهدة لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM public.cashier_shifts WHERE id = p_shift FOR UPDATE;
  IF NOT FOUND OR s.tenant_id <> public.current_tenant_id() THEN RAISE EXCEPTION 'الوردية غير موجودة'; END IF;
  IF s.closing_diff_state <> 'open' THEN RAISE EXCEPTION 'لا يوجد فرق قفل بانتظار القرار في هذه الوردية'; END IF;
  v_var := round(COALESCE(s.variance, 0), 2);
  IF abs(v_var) < 0.01 THEN RAISE EXCEPTION 'لا يوجد فرق'; END IF;
  v_amt := abs(v_var);
  v_day := to_char(s.opened_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD');
  v_who := COALESCE((SELECT name FROM public.profiles WHERE id = s.cashier_id), 'أمين الصندوق');
  IF v_var > 0 THEN
    IF p_target IS DISTINCT FROM 'company' THEN RAISE EXCEPTION 'الزيادة تُسجَّل إيراداً للشركة فقط'; END IF;
    INSERT INTO public.treasury (tenant_id, branch_id, type, category, amount, description, reference_id, created_by, payment_method)
    VALUES (s.tenant_id, s.branch_id, 'income', 'زيادة عهدة وردية', v_amt,
            'زيادة عند قفل وردية ' || v_who || ' (' || v_day || ') — بقرار المالك' || COALESCE(' — ' || v_note, ''), s.id, auth.uid(), 'cash')
    RETURNING id INTO v_tr;
  ELSIF p_target = 'company' THEN
    INSERT INTO public.treasury (tenant_id, branch_id, type, category, amount, description, reference_id, created_by, payment_method)
    VALUES (s.tenant_id, s.branch_id, 'expense', 'عجز عهدة وردية', v_amt,
            'عجز عند قفل وردية ' || v_who || ' (' || v_day || ') — على الشركة بقرار المالك' || COALESCE(' — ' || v_note, ''), s.id, auth.uid(), 'cash')
    RETURNING id INTO v_tr;
  ELSIF p_target = 'cashier' THEN
    SELECT id, name, branch_id, user_id INTO v_emp_id, v_emp_name, v_emp_branch, v_emp_user FROM public.employees
     WHERE user_id = s.cashier_id AND tenant_id = s.tenant_id ORDER BY (branch_id = s.branch_id) DESC, is_active DESC LIMIT 1;
    IF v_emp_id IS NULL THEN RAISE EXCEPTION 'هذا الموظف غير مسجل في شاشة الموظفين — لا يمكن تحميله الفرق'; END IF;
    IF p_kind = 'advance' THEN
      INSERT INTO public.advances (employee_id, amount, monthly_deduct, remaining, reason, tenant_id)
      VALUES (v_emp_id, v_amt, LEAST(v_amt, COALESCE(nullif(p_monthly, 0), v_amt)), v_amt,
              'عجز عند قفل وردية ' || v_day || COALESCE(' — ' || v_note, ''), s.tenant_id)
      RETURNING id INTO v_adv;
      INSERT INTO public.treasury (tenant_id, branch_id, type, category, amount, description, reference_id, created_by, payment_method)
      VALUES (s.tenant_id, s.branch_id, 'expense', 'advance', v_amt, 'سلفة - ' || v_emp_name || ' (عجز عند قفل وردية ' || v_day || ')', v_adv, auth.uid(), 'cash')
      RETURNING id INTO v_tr;
    ELSIF p_kind = 'penalty' THEN
      v_month := to_char(public.cairo_today(), 'YYYY-MM');
      IF EXISTS (SELECT 1 FROM public.salaries WHERE employee_id = v_emp_id AND month = v_month AND status = 'active') THEN
        v_month := to_char(public.cairo_today() + interval '1 month', 'YYYY-MM');
      END IF;
      INSERT INTO public.employee_adjustments (tenant_id, branch_id, employee_id, month, entry_date, kind, amount, reason, created_by)
      VALUES (s.tenant_id, v_emp_branch, v_emp_id, v_month, public.cairo_today(), 'penalty', round(v_amt, 2),
              'عجز عند قفل وردية ' || v_day || COALESCE(' — ' || v_note, ''), auth.uid())
      RETURNING id INTO v_adj;
      INSERT INTO public.treasury (tenant_id, branch_id, type, category, amount, description, reference_id, created_by, payment_method)
      VALUES (s.tenant_id, s.branch_id, 'expense', 'عجز عهدة وردية', v_amt,
              'عجز عند قفل وردية ' || v_who || ' (' || v_day || ') — جزاء على ' || v_emp_name || ' من مرتب ' || v_month, s.id, auth.uid(), 'cash')
      RETURNING id INTO v_tr;
    ELSE
      RAISE EXCEPTION 'اختر: سلفة تُخصم من مرتبه أو جزاء من مرتب الشهر';
    END IF;
  ELSE
    RAISE EXCEPTION 'اختر على من يُحمَّل العجز';
  END IF;
  INSERT INTO public.shift_close_settlements (treasury_id, shift_id, tenant_id, amount, created_by)
  VALUES (v_tr, s.id, s.tenant_id, CASE WHEN v_var > 0 THEN v_amt ELSE -v_amt END, auth.uid());
  UPDATE public.cashier_shifts SET closing_diff_state = 'settled',
    closing_settlement = jsonb_build_object('target', p_target, 'kind', CASE WHEN p_target = 'cashier' THEN p_kind END,
      'employee_id', v_emp_id, 'employee_name', v_emp_name, 'amount', v_amt, 'side', CASE WHEN v_var > 0 THEN 'overage' ELSE 'shortage' END,
      'monthly', CASE WHEN p_kind = 'advance' THEN LEAST(v_amt, COALESCE(nullif(p_monthly, 0), v_amt)) END, 'month', v_month,
      'treasury_id', v_tr, 'advance_id', v_adv, 'adjustment_id', v_adj, 'note', v_note, 'by', auth.uid(), 'at', now())
   WHERE id = s.id;
  INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  SELECT DISTINCT s.tenant_id, u, 'قرار المالك في فرق قفل الوردية',
         CASE WHEN v_var > 0 THEN 'الزيادة ' || to_char(v_amt, 'FM999,999,990.00') || ' سُجِّلت إيراداً للشركة.'
              WHEN p_target = 'company' THEN 'العجز ' || to_char(v_amt, 'FM999,999,990.00') || ' سُجِّل مصروفاً على الشركة.'
              WHEN p_kind = 'advance' THEN 'العجز ' || to_char(v_amt, 'FM999,999,990.00') || ' سُجِّل سلفة على ' || v_emp_name || ' تُخصم من مرتبه.'
              ELSE 'العجز ' || to_char(v_amt, 'FM999,999,990.00') || ' سُجِّل جزاءً على ' || v_emp_name || ' من مرتب ' || v_month || '.' END
         || COALESCE(' ملاحظة المالك: ' || v_note, ''),
         'shift_closing_diff', '/branch/' || s.branch_id || '/shifts/open', 'cashier_shifts', s.id
    FROM unnest(ARRAY[s.cashier_id, v_emp_user]) u
   WHERE u IS NOT NULL AND u IS DISTINCT FROM auth.uid();
  RETURN public.shift_closing_diff(p_shift);
END $function$;

-- ── the employee's file: only shortages the owner put on him ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.employee_shift_shortages(p_employee uuid)
RETURNS TABLE (shift_id uuid, branch_id uuid, branch_name text, shift_day date, moment text, amount numeric, kind text, month text, monthly numeric, note text, decided_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE e public.employees%ROWTYPE;
BEGIN
  SELECT * INTO e FROM public.employees WHERE id = p_employee AND tenant_id = public.current_tenant_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'الموظف غير موجود'; END IF;
  IF NOT (public.is_owner(auth.uid()) OR public.is_admin(auth.uid()) OR e.user_id = auth.uid()
          OR public.perm_resolve(auth.uid(), 'employees.view', e.branch_id)) THEN
    RAISE EXCEPTION 'ليس لديك صلاحية على ملف هذا الموظف' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT x.id, x.branch_id, b.name, (x.opened_at AT TIME ZONE 'Africa/Cairo')::date, x.moment,
         (x.st->>'amount')::numeric, x.st->>'kind', x.st->>'month', (x.st->>'monthly')::numeric, x.st->>'note', (x.st->>'at')::timestamptz
    FROM (SELECT s.id, s.branch_id, s.opened_at, 'opening'::text AS moment, s.opening_settlement AS st FROM public.cashier_shifts s
           WHERE s.tenant_id = e.tenant_id AND s.opening_diff_state = 'settled'
          UNION ALL
          SELECT s.id, s.branch_id, s.opened_at, 'closing', s.closing_settlement FROM public.cashier_shifts s
           WHERE s.tenant_id = e.tenant_id AND s.closing_diff_state = 'settled') x
    JOIN public.branches b ON b.id = x.branch_id
   WHERE x.st->>'side' = 'shortage' AND x.st->>'employee_id' = p_employee::text
   ORDER BY x.opened_at DESC;
END $function$;

-- ── grants ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public._branch_off_reason(uuid, date), public._shift_tell_owners(uuid, text, text, text, text, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.takeover_cashier_shift(uuid, numeric, text), public.shift_closing_diff(uuid),
  public.settle_shift_closing(uuid, text, text, numeric, text), public.employee_shift_shortages(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.takeover_cashier_shift(uuid, numeric, text), public.shift_closing_diff(uuid),
  public.settle_shift_closing(uuid, text, text, numeric, text), public.employee_shift_shortages(uuid) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('takeover_cashier_shift', '0342', 'take over a colleague''s open shift: one count closes his and opens mine (branch member)'),
  ('shift_closing_diff', '0342', 'read: a shift''s closing difference (guard_read_shift)'),
  ('settle_shift_closing', '0342', 'owner: a closing difference on the cashier (advance / penalty) or the company'),
  ('employee_shift_shortages', '0342', 'read: shortages the owner put on an employee (owner / admin / himself / employees.view)')
ON CONFLICT (function_name) DO NOTHING;

-- ── the platform's plans (owner 2026-12-09 «ضيفه في features في صفحة صاحب المنصة»): three new keys ─────────────────────
-- «حوالة بين حسابين» existed for every company (0333), so every plan keeps it; «الفروع الداخلية» and the Telegram alert of a
-- shift on a day off are in «أعمال» (and every «كل الخصائص» plan). The platform owner moves them on «الخطط».
INSERT INTO public.platform_features (key, label, section, parent, sort, kind) VALUES
  ('contact_transfer', 'حوالة بين حسابين (في نفس الفرع ومع فرع آخر)', 'المالية', NULL, 46, 'page'),
  ('internal_branches', 'الفروع الداخلية (حسابات الفروع ببعضها)', 'العمليات', NULL, 29, 'page'),
  ('svc.telegram_shift_alerts', 'تنبيه تليجرام عند فتح وردية في يوم إجازة', 'خدمات', NULL, 106, 'service')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.platform_plan_features (plan_id, feature_key)
SELECT p.id, 'contact_transfer' FROM public.platform_plans p WHERE NOT p.all_features
ON CONFLICT DO NOTHING;
INSERT INTO public.platform_plan_features (plan_id, feature_key)
SELECT p.id, k FROM public.platform_plans p, unnest(ARRAY['internal_branches', 'svc.telegram_shift_alerts']) k WHERE NOT p.all_features AND p.name = 'أعمال'
ON CONFLICT DO NOTHING;

-- the server follows the plan too
CREATE OR REPLACE FUNCTION public._ib_on(p_branch uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT public._ib_master(b.tenant_id) AND public.tenant_feature_allowed(b.tenant_id, 'internal_branches')
     AND coalesce((SELECT s.enabled FROM public.internal_branch_settings s WHERE s.branch_id = b.id), true)
    FROM public.branches b WHERE b.id = p_branch
$$;
DO $$ DECLARE f text; d text; BEGIN
  FOREACH f IN ARRAY ARRAY['public.create_contact_transfer(uuid,uuid,text,uuid,text,numeric,date,time without time zone,text,text,text,text,text)',
                           'public.create_contact_transfer_x(uuid,uuid,uuid,text,uuid,uuid,text,numeric,date,time without time zone,text,text,text,text,text)'] LOOP
    d := pg_get_functiondef(f::regprocedure);
    IF position('tenant_feature_allowed' in d) = 0 THEN
      d := regexp_replace(d, E'\nBEGIN\n', E'\nBEGIN\n  IF NOT public.tenant_feature_allowed(public.current_tenant_id(), ''contact_transfer'') THEN\n    RAISE EXCEPTION ''الحوالة بين حسابين غير مشمولة في اشتراك الشركة'';\n  END IF;\n');
      IF position('tenant_feature_allowed' in d) = 0 THEN RAISE EXCEPTION 'contact_transfer gate not placed in %', f; END IF;
      EXECUTE d;
    END IF;
  END LOOP;
END $$;
CREATE OR REPLACE FUNCTION public._shift_tell_owners(p_tenant uuid, p_title text, p_body text, p_type text, p_link text, p_shift uuid, p_tg boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  SELECT DISTINCT p_tenant, ur.user_id, p_title, p_body, p_type, p_link, 'cashier_shifts', p_shift
    FROM public.user_roles ur
   WHERE ur.tenant_id = p_tenant AND ur.role IN ('owner', 'admin') AND ur.user_id IS DISTINCT FROM auth.uid();
  IF p_tg AND public.tenant_feature_allowed(p_tenant, 'svc.telegram_shift_alerts') THEN
    INSERT INTO public.tg_text_queue (tenant_id, text, what) VALUES (p_tenant, '🔔 ' || p_title || E'\n' || p_body, 'فتح وردية يوم إجازة');
  END IF;
END $$;
REVOKE ALL ON FUNCTION public._shift_tell_owners(uuid, text, text, text, text, uuid, boolean) FROM PUBLIC, anon, authenticated;
