-- 0424 (owner 2026-12-19 «افحص السيستم كله حتة حتة … واي حاجة من المتفق عليها ظبطها»): what the full audit found against the
-- agreed rules. Nothing on screen changes.
--   1. The 4 browser RPCs of 0393 / 0395 were granted to `authenticated` but never put in `security_rpc_allowlist` (rule:
--      a new browser RPC is granted by name AND listed in the same migration). Their guards are already at the top.
--   2. Trigger functions are never callable from the API: a0_guard_vessel_access / ib_trg / trg_voucher_reclass_cancel had
--      EXECUTE for anon + authenticated. Browser RPCs of partners / vessels / contact settlement also had EXECUTE for anon
--      (they refuse without a login, but anon has no business calling them).
--   3. profiles / user_roles had a policy USING (true): every logged-in user of ANY company read the names, usernames, phones
--      and roles of every user of every company. Now: yourself, your own company, the platform owner (profiles_read /
--      user_roles_read already cover admins and the super admin).
--   4. Shift auto-close (cron «shifts-auto-close», every 2 min) failed 78 times in 3 days with «وقت الانصراف لازم يكون بعد
--      وقت الحضور»: the auto check-out was greatest(last seen, check_in) = check_in when the cashier was last seen before he
--      checked in → check_out = check_in → refused, and ONE such shift stopped the whole tick, so no shift of any company
--      closed until it went away. Now the check-out is at least one minute after the check-in, and one shift's error is
--      logged and skipped instead of stopping the others.
--   5. super_support_gate (0403 rule: the platform owner sees no company documents outside «وضع الدعم»; a company table with
--      tenant_id gets the gate) on the company document / money / staff tables that were left without it.
-- STATUS: NOT APPLIED yet. Tested 2026-12-19 on the live database inside a transaction that was rolled back (no exposed
-- function outside the allow-list, no anon EXECUTE on the trigger functions / RPCs, gates 49 → 72, the tick ran, a cashier
-- still reads the 7 names / 11 roles of his own company). Waiting for the owner's «طبّق».

-- 1 ----------------------------------------------------------------------------------------------------------------------
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('contact_transfer_branch_balances', '0424', 'رصيد الحساب في كل فرع لشاشة الحوالة (0393)'),
  ('edit_contact_transfer', '0424', 'تعديل الحوالة على نفس رقمها (0395)'),
  ('edit_employee_advance', '0424', 'تعديل السلفة — للمالك والمدير (0395)'),
  ('edit_salary_payment', '0424', 'تعديل طريقة صرف المرتب — للمالك والمدير (0395)')
ON CONFLICT (function_name) DO NOTHING;

-- 2 ----------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.a0_guard_vessel_access() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ib_trg() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_voucher_reclass_cancel() FROM PUBLIC, anon, authenticated;

DO $r$
DECLARE f regprocedure;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.prosecdef
       AND p.proname IN ('cancel_vessel_count', 'contact_settle_info', 'decide_vessel_count', 'distribute_profits_manual',
         'edit_existing_capital', 'edit_partner_capital_move', 'partner_capital_gap_cancel', 'partner_capital_gap_info',
         'partner_capital_gap_settle', 'partner_existing_capital', 'partner_money', 'partner_pre_system_withdrawal',
         'period_split_preview', 'profit_distributions_list', 'reverse_period_distribution', 'set_partner_pay_rule',
         'set_vessel_access', 'set_vessel_count_mode', 'settle_contact_to_balance', 'settle_contact_without_money',
         'vessel_count_board')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $r$;

-- 3 ----------------------------------------------------------------------------------------------------------------------
DROP POLICY IF EXISTS allow_read_own_profile ON public.profiles;
DROP POLICY IF EXISTS profiles_company_read ON public.profiles;
CREATE POLICY profiles_company_read ON public.profiles FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()) OR tenant_id = (SELECT public.current_tenant_id()));

DROP POLICY IF EXISTS allow_read_own_roles ON public.user_roles;
DROP POLICY IF EXISTS user_roles_company_read ON public.user_roles;
CREATE POLICY user_roles_company_read ON public.user_roles FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR tenant_id = (SELECT public.current_tenant_id()));

-- 4 ----------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._shift_auto_close(p_shift uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s public.cashier_shifts%ROWTYPE; v_exp numeric; v_emp uuid; v_name text; v_branch text; v_why text; v_out timestamptz;
BEGIN
  SELECT * INTO s FROM public.cashier_shifts WHERE id = p_shift FOR UPDATE;
  IF NOT FOUND OR s.status <> 'open' THEN RETURN; END IF;
  v_exp := round(COALESCE(s.opening_cash, 0) + COALESCE(public.shift_cash_movement(s.id), 0), 2);
  v_why := CASE p_reason WHEN 'presence' THEN 'لم يرد الكاشير على سؤال «هل أنت موجود؟» أو أُغلق الجهاز'
                         ELSE 'مرّت مدة القفل التلقائي للفرع' END;
  v_out := CASE WHEN p_reason = 'presence' THEN COALESCE(s.last_seen_at, s.opened_at) ELSE now() END;
  UPDATE public.cashier_shifts SET
    status = 'auto_closed', closed_at = now(), closing_cash = NULL, expected_cash = v_exp,
    cash_sales = public.shift_cash_sales__unguarded(s.id), variance = NULL, closed_by = NULL,
    closing_diff_state = 'uncounted', auto_close_reason = p_reason,
    close_notes = concat_ws(' — ', nullif(close_notes, ''), 'أُغلقت تلقائيًا بدون عدّ: ' || v_why)
  WHERE id = s.id;
  SELECT id INTO v_emp FROM public.employees WHERE user_id = s.cashier_id AND branch_id = s.branch_id AND is_active = true LIMIT 1;
  IF v_emp IS NOT NULL THEN
    -- 0424: the check-out must be AFTER the check-in (guard_attendance_times); last seen before the check-in → one minute after it
    UPDATE public.attendance SET check_out = greatest(v_out, check_in + interval '1 minute'), auto_checkout = true,
           notes = COALESCE(notes, '') || ' | انصراف تلقائي مع القفل التلقائي للوردية'
     WHERE employee_id = v_emp AND date >= public.cairo_today() - 2 AND check_in IS NOT NULL AND check_out IS NULL;
  END IF;
  SELECT name INTO v_name FROM public.profiles WHERE id = s.cashier_id;
  SELECT name INTO v_branch FROM public.branches WHERE id = s.branch_id;
  PERFORM public._shift_tell_owners(s.tenant_id, 'أُغلقت وردية ' || COALESCE(v_name, 'الكاشير') || ' تلقائيًا بدون عدّ',
    'فرع ' || COALESCE(v_branch, '') || ' — ' || v_why || '. المتوقع في الدرج ' || to_char(v_exp, 'FM999,999,990.00')
      || '. عند فتح الوردية التالية يُعدّ الدرج ويُسجَّل أي فرق على هذه الوردية لقرارك.',
    'shift_auto_closed', '/admin/shifts', s.id, true);
  INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  VALUES (s.tenant_id, s.cashier_id, 'أُغلقت ورديتك تلقائيًا',
    v_why || '. عند فتح ورديتك التالية ستراجع ما حدث فيها وتكتب ما كان في الدرج.', 'shift_auto_closed',
    '/branch/' || s.branch_id || '/shifts/open', 'cashier_shifts', s.id);
END $function$;

CREATE OR REPLACE FUNCTION public.shift_auto_close_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN
    SELECT s.id, CASE WHEN now() - s.opened_at >= make_interval(hours => (st->>'auto_close_hours')::int) THEN 'hours' ELSE 'presence' END AS why
      FROM public.cashier_shifts s
      CROSS JOIN LATERAL public._shift_settings(s.branch_id) st
     WHERE s.status = 'open' AND s.voided_at IS NULL
       AND (now() - s.opened_at >= make_interval(hours => (st->>'auto_close_hours')::int)
            OR ((st->>'presence_enabled')::boolean
                AND now() - greatest(s.opened_at, COALESCE(s.last_seen_at, s.opened_at))
                    >= make_interval(mins => (st->>'presence_every_minutes')::int + (st->>'presence_reply_minutes')::int + (st->>'presence_close_minutes')::int)))
  LOOP
    -- 0424: one shift that cannot close must not stop every other shift (its error goes to the log, the next tick retries)
    BEGIN
      PERFORM public._shift_auto_close(r.id, r.why);
      n := n + 1;
    EXCEPTION WHEN others THEN
      RAISE WARNING 'shift_auto_close_tick: shift % not closed: %', r.id, SQLERRM;
    END;
  END LOOP;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public._shift_auto_close(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.shift_auto_close_tick() FROM PUBLIC, anon, authenticated;

-- 5 ----------------------------------------------------------------------------------------------------------------------
DO $g$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['historical_invoices', 'historical_invoice_items', 'historical_vouchers', 'historical_archive_files',
    'cashier_shifts', 'shift_cash_handovers', 'attendance', 'employee_adjustments', 'audit_log', 'price_audit_log',
    'partner_share_history', 'partner_advances', 'partner_capital_settlements', 'vessel_accounts', 'vessel_counts',
    'vessel_allocations', 'vessel_allocation_lines', 'stock_shortages', 'inventory_sessions', 'approval_requests',
    'advance_requests', 'contact_merges', 'ai_ask_log'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS super_support_gate ON public.%I', t);
      EXECUTE format('CREATE POLICY super_support_gate ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.super_reads_tenant(tenant_id)))', t);
    END IF;
  END LOOP;
END $g$;
