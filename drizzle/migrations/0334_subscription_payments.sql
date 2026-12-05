-- 0334 subscriptions are activated by their PAYMENT (owner «نفذ» 2026-12-05: «مش عاوز فاتورة انا عاوز الشركة دي اشتركت بجنيه وتم
-- التحويل علي الرقم ده وتدخل الطريقة لو معملتش الخطوة دي الاشتراك ميتمش»، «لازم بسعر الباقة كامل»، «قبل الانتهاء ب 5 ايام تبلغه
-- وتبلغني علي التلجرام ورسالة تظهرله اول ما يفتح السيستم»، «عاوز ابقي شايف مجموع الاشتراكات للشركات كام وباجمالي كام»).
--  * `subscription_payments` (SUB-#####): one row per paid period — plan, monthly / yearly, from → to, the amount (= the plan's full
--    price for that cycle after the plan's own discount, nothing else accepted), how it was paid, the number it was transferred to
--    (required unless cash), the operation number, the moment it was paid (date + hour), a note. Cancel-only.
--  * `super_subscription_activate` (platform owner) is the ONLY way to start or renew a monthly / yearly subscription: it writes the
--    payment and the period together. A renewal starts the day after the current period (or today when it is over).
--    `super_tenant_subscription_set` keeps the unlimited (internal) setting, grace days and notes; `..._pay` is retired.
--  * the reminder: 5 days before the end (and on the end day, the day after, and when the grace runs out) → the company owner
--    (notification + Telegram when linked) and the platform owner (notification + Telegram). The app shows the company owner a
--    message on opening (status «ending» now starts 5 days before).
--  * `super_subscription_totals(from, to)`: subscribed companies now (per plan / cycle) and the money in the period / month / year.

-- 1) «ending» = the last 5 days
CREATE OR REPLACE FUNCTION public.subscription_status(p_ends date, p_grace integer, p_unlimited boolean)
RETURNS text LANGUAGE sql STABLE AS $function$
  SELECT CASE
    WHEN p_unlimited OR p_ends IS NULL THEN 'active'
    WHEN (now() AT TIME ZONE 'Africa/Cairo')::date <= p_ends - 6 THEN 'active'
    WHEN (now() AT TIME ZONE 'Africa/Cairo')::date <= p_ends THEN 'ending'
    WHEN (now() AT TIME ZONE 'Africa/Cairo')::date <= p_ends + coalesce(p_grace, 0) THEN 'grace'
    ELSE 'expired' END
$function$;

-- 2) the payments
CREATE SEQUENCE IF NOT EXISTS public.subscription_payment_seq;
CREATE TABLE IF NOT EXISTS public.subscription_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  payment_number text NOT NULL UNIQUE,
  plan_id uuid NOT NULL REFERENCES public.platform_plans(id),
  plan_name text NOT NULL,
  cycle text NOT NULL CHECK (cycle IN ('monthly', 'yearly')),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  amount numeric NOT NULL CHECK (amount >= 0),
  method text NOT NULL CHECK (method IN ('cash', 'vodafone', 'instapay', 'bank', 'other')),
  to_account text,
  reference_number text,
  paid_at timestamptz NOT NULL,
  note text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by uuid,
  cancelled_at timestamptz,
  cancel_reason text,
  CHECK (ends_on >= starts_on),
  CHECK (method = 'cash' OR coalesce(btrim(to_account), '') <> '')
);
CREATE INDEX IF NOT EXISTS subscription_payments_tenant_idx ON public.subscription_payments (tenant_id, starts_on);
CREATE INDEX IF NOT EXISTS subscription_payments_paid_idx ON public.subscription_payments (paid_at);
ALTER TABLE public.subscription_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subscription_payments FROM anon, authenticated;
GRANT SELECT ON public.subscription_payments TO authenticated;
DROP POLICY IF EXISTS sp_read ON public.subscription_payments;
CREATE POLICY sp_read ON public.subscription_payments FOR SELECT TO authenticated USING (
  (SELECT public.is_super_admin((SELECT auth.uid())))
  OR (tenant_id = (SELECT public.current_tenant_id()) AND ((SELECT public.is_owner((SELECT auth.uid()))) OR (SELECT public.is_admin((SELECT auth.uid()))))));
DROP TRIGGER IF EXISTS zz_block_hard_delete ON public.subscription_payments;
CREATE TRIGGER zz_block_hard_delete BEFORE DELETE ON public.subscription_payments FOR EACH ROW EXECUTE FUNCTION public.block_hard_delete();

-- 3) the full price of a plan for a cycle (after the plan's own discount)
CREATE OR REPLACE FUNCTION public.plan_cycle_price(p_plan uuid, p_cycle text)
RETURNS numeric LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT public.subscription_amount(CASE p_cycle WHEN 'yearly' THEN yearly_price ELSE monthly_price END,
                                    CASE p_cycle WHEN 'yearly' THEN yearly_discount_pct ELSE monthly_discount_pct END)
    FROM public.platform_plans WHERE id = p_plan
$$;

-- 4) start / renew = pay
CREATE OR REPLACE FUNCTION public.super_subscription_activate(p_tenant uuid, p_plan uuid, p_cycle text, p_amount numeric, p_method text,
  p_to_account text, p_reference text DEFAULT NULL, p_paid_at timestamptz DEFAULT NULL, p_starts_on date DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_today date := (now() AT TIME ZONE 'Africa/Cairo')::date; v_plan record; v_old record; v_price numeric; v_start date; v_end date;
  v_num text; v_id uuid; v_at timestamptz := coalesce(p_paid_at, now()); v_grace int;
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE id = p_tenant) THEN RAISE EXCEPTION 'الشركة غير موجودة'; END IF;
  SELECT * INTO v_plan FROM platform_plans WHERE id = p_plan;
  IF NOT FOUND THEN RAISE EXCEPTION 'اختر الباقة'; END IF;
  IF p_cycle NOT IN ('monthly', 'yearly') THEN RAISE EXCEPTION 'اختر المدة: شهري أو سنوي'; END IF;
  v_price := public.plan_cycle_price(p_plan, p_cycle);
  IF p_amount IS NULL OR round(p_amount, 2) <> round(v_price, 2) THEN
    RAISE EXCEPTION 'يجب أن يكون المبلغ سعر الباقة كاملاً: % ج.م', v_price;
  END IF;
  IF coalesce(p_method, '') NOT IN ('cash', 'vodafone', 'instapay', 'bank', 'other') THEN RAISE EXCEPTION 'اختر طريقة الدفع'; END IF;
  IF p_method <> 'cash' AND coalesce(btrim(p_to_account), '') = '' THEN RAISE EXCEPTION 'اكتب الرقم أو الحساب الذي تم التحويل عليه'; END IF;
  IF v_at > now() + interval '1 minute' THEN RAISE EXCEPTION 'وقت الدفع لم يأتِ بعد'; END IF;

  SELECT * INTO v_old FROM tenant_subscriptions WHERE tenant_id = p_tenant;
  v_start := coalesce(p_starts_on,
               CASE WHEN v_old.tenant_id IS NOT NULL AND NOT coalesce(v_old.unlimited, false) AND v_old.paid AND v_old.ends_on IS NOT NULL
                         AND v_old.ends_on >= v_today THEN v_old.ends_on + 1 ELSE v_today END);
  v_end := (v_start + CASE p_cycle WHEN 'yearly' THEN interval '1 year' ELSE interval '1 month' END)::date - 1;
  v_grace := coalesce(v_old.grace_days, 7);

  v_num := 'SUB-' || lpad(nextval('public.subscription_payment_seq')::text, 5, '0');
  INSERT INTO subscription_payments (tenant_id, payment_number, plan_id, plan_name, cycle, starts_on, ends_on, amount, method, to_account,
                                     reference_number, paid_at, note, created_by)
  VALUES (p_tenant, v_num, p_plan, v_plan.name, p_cycle, v_start, v_end, round(p_amount, 2), p_method, nullif(btrim(coalesce(p_to_account, '')), ''),
          nullif(btrim(coalesce(p_reference, '')), ''), v_at, nullif(btrim(coalesce(p_note, '')), ''), auth.uid())
  RETURNING id INTO v_id;

  INSERT INTO tenant_subscriptions AS ts (tenant_id, plan_id, cycle, starts_on, ends_on, price, discount_pct, amount_due, grace_days, unlimited,
                                          notes, paid, paid_amount, paid_on, paid_note, updated_by)
  VALUES (p_tenant, p_plan, p_cycle, v_start, v_end,
          CASE p_cycle WHEN 'yearly' THEN v_plan.yearly_price ELSE v_plan.monthly_price END,
          CASE p_cycle WHEN 'yearly' THEN v_plan.yearly_discount_pct ELSE v_plan.monthly_discount_pct END,
          v_price, v_grace, false, v_old.notes, true, round(p_amount, 2), (v_at AT TIME ZONE 'Africa/Cairo')::date, v_num, auth.uid())
  ON CONFLICT (tenant_id) DO UPDATE SET plan_id = EXCLUDED.plan_id, cycle = EXCLUDED.cycle, starts_on = EXCLUDED.starts_on, ends_on = EXCLUDED.ends_on,
     price = EXCLUDED.price, discount_pct = EXCLUDED.discount_pct, amount_due = EXCLUDED.amount_due, unlimited = false, paid = true,
     paid_amount = EXCLUDED.paid_amount, paid_on = EXCLUDED.paid_on, paid_note = EXCLUDED.paid_note, updated_at = now(), updated_by = auth.uid();
  INSERT INTO tenant_subscription_events (tenant_id, by_user, event, data)
  VALUES (p_tenant, auth.uid(), CASE WHEN v_old.tenant_id IS NULL THEN 'start' ELSE 'renew' END,
          jsonb_build_object('payment', v_num, 'plan', v_plan.name, 'cycle', p_cycle, 'starts_on', v_start, 'ends_on', v_end, 'amount', round(p_amount, 2),
                             'method', p_method, 'to_account', p_to_account, 'paid_at', v_at));
  PERFORM public.subscription_sync_limits(p_tenant);
  DELETE FROM subscription_reminders_sent WHERE tenant_id = p_tenant;
  RETURN jsonb_build_object('id', v_id, 'payment_number', v_num, 'starts_on', v_start, 'ends_on', v_end, 'amount', round(p_amount, 2));
END $function$;

-- 5) cancel the LAST payment of a company (a mistake): its period goes back to the previous paid one, or unpaid
CREATE OR REPLACE FUNCTION public.super_subscription_payment_cancel(p_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE r subscription_payments%ROWTYPE; prev subscription_payments%ROWTYPE; v_why text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM subscription_payments WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'active' THEN RAISE EXCEPTION 'الدفعة غير موجودة أو ملغاة'; END IF;
  IF v_why IS NULL THEN RAISE EXCEPTION 'اكتب سبب الإلغاء'; END IF;
  IF EXISTS (SELECT 1 FROM subscription_payments WHERE tenant_id = r.tenant_id AND status = 'active' AND starts_on > r.starts_on) THEN
    RAISE EXCEPTION 'تُلغى آخر دفعة أولاً';
  END IF;
  UPDATE subscription_payments SET status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = v_why WHERE id = r.id;
  SELECT * INTO prev FROM subscription_payments WHERE tenant_id = r.tenant_id AND status = 'active' ORDER BY starts_on DESC LIMIT 1;
  IF FOUND THEN
    UPDATE tenant_subscriptions SET plan_id = prev.plan_id, cycle = prev.cycle, starts_on = prev.starts_on, ends_on = prev.ends_on,
           amount_due = prev.amount, paid = true, paid_amount = prev.amount, paid_on = (prev.paid_at AT TIME ZONE 'Africa/Cairo')::date,
           paid_note = prev.payment_number, updated_at = now(), updated_by = auth.uid()
     WHERE tenant_id = r.tenant_id;
  ELSE
    UPDATE tenant_subscriptions SET paid = false, paid_amount = NULL, paid_on = NULL, paid_note = NULL, ends_on = starts_on - 1,
           updated_at = now(), updated_by = auth.uid()
     WHERE tenant_id = r.tenant_id AND NOT unlimited;
  END IF;
  INSERT INTO tenant_subscription_events (tenant_id, by_user, event, data)
  VALUES (r.tenant_id, auth.uid(), 'unpaid', jsonb_build_object('payment', r.payment_number, 'amount', r.amount, 'reason', v_why));
  PERFORM public.subscription_sync_limits(r.tenant_id);
  RETURN jsonb_build_object('id', r.id, 'status', 'cancelled');
END $function$;

-- 6) the old doors: a monthly / yearly period starts only through the payment; «تم دفع» by hand is retired
DO $$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.super_tenant_subscription_set(uuid, jsonb)'::regprocedure);
  IF position('app.sub_activate' IN d) = 0 THEN
    n := replace(d, $s$  v_renew := FOUND AND (v_old.starts_on IS DISTINCT FROM v_start OR v_old.plan_id IS DISTINCT FROM v_plan.id OR v_old.cycle IS DISTINCT FROM v_cycle);$s$,
      $s$  v_renew := FOUND AND (v_old.starts_on IS DISTINCT FROM v_start OR v_old.plan_id IS DISTINCT FROM v_plan.id OR v_old.cycle IS DISTINCT FROM v_cycle);
  IF v_cycle <> 'unlimited' AND NOT v_unl AND (v_old.tenant_id IS NULL OR v_renew)
     AND coalesce(current_setting('app.sub_activate', true), '') <> '1' THEN
    RAISE EXCEPTION 'الاشتراك الشهري / السنوي يبدأ أو يتجدد بتسجيل دفعه فقط — من «تفعيل / تجديد الاشتراك»';
  END IF;$s$);
    IF n = d THEN RAISE EXCEPTION '0334: super_tenant_subscription_set not the expected version'; END IF;
    EXECUTE n;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.super_tenant_subscription_pay(p_tenant uuid, p_paid boolean, p_amount numeric, p_on date, p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  RAISE EXCEPTION 'الدفع يُسجَّل من «تفعيل / تجديد الاشتراك» (المبلغ والطريقة والرقم الذي تم التحويل عليه)، وإلغاؤه من سجل الدفعات';
END $function$;

-- 7) the platform owner's totals
CREATE OR REPLACE FUNCTION public.super_subscription_totals(p_from date DEFAULT NULL, p_to date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_today date := (now() AT TIME ZONE 'Africa/Cairo')::date; v_from date; v_to date;
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  v_from := coalesce(p_from, date_trunc('month', v_today)::date); v_to := coalesce(p_to, v_today);
  RETURN jsonb_build_object(
    'from', v_from, 'to', v_to,
    'active', (SELECT count(*) FROM tenant_subscriptions s JOIN tenants t ON t.id = s.tenant_id
                WHERE NOT coalesce(t.is_test, false) AND NOT s.unlimited AND s.paid AND s.ends_on >= v_today),
    'by_plan', (SELECT coalesce(jsonb_agg(x ORDER BY x->>'plan'), '[]'::jsonb) FROM (
                  SELECT jsonb_build_object('plan', pp.name, 'monthly', count(*) FILTER (WHERE s.cycle = 'monthly'), 'yearly', count(*) FILTER (WHERE s.cycle = 'yearly'),
                                            'count', count(*)) x
                    FROM tenant_subscriptions s JOIN tenants t ON t.id = s.tenant_id JOIN platform_plans pp ON pp.id = s.plan_id
                   WHERE NOT coalesce(t.is_test, false) AND NOT s.unlimited AND s.paid AND s.ends_on >= v_today GROUP BY pp.name) q),
    'period_total', (SELECT coalesce(sum(amount), 0) FROM subscription_payments WHERE status = 'active' AND (paid_at AT TIME ZONE 'Africa/Cairo')::date BETWEEN v_from AND v_to),
    'period_count', (SELECT count(*) FROM subscription_payments WHERE status = 'active' AND (paid_at AT TIME ZONE 'Africa/Cairo')::date BETWEEN v_from AND v_to),
    'month_total', (SELECT coalesce(sum(amount), 0) FROM subscription_payments WHERE status = 'active' AND (paid_at AT TIME ZONE 'Africa/Cairo')::date >= date_trunc('month', v_today)::date),
    'year_total', (SELECT coalesce(sum(amount), 0) FROM subscription_payments WHERE status = 'active' AND (paid_at AT TIME ZONE 'Africa/Cairo')::date >= date_trunc('year', v_today)::date),
    'all_total', (SELECT coalesce(sum(amount), 0) FROM subscription_payments WHERE status = 'active'),
    'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'number', p.payment_number, 'tenant', t.name, 'tenant_id', p.tenant_id, 'plan', p.plan_name,
                    'cycle', p.cycle, 'starts_on', p.starts_on, 'ends_on', p.ends_on, 'amount', p.amount, 'method', p.method, 'to_account', p.to_account,
                    'reference', p.reference_number, 'paid_at', p.paid_at, 'note', p.note, 'status', p.status) ORDER BY p.paid_at DESC), '[]'::jsonb)
                   FROM subscription_payments p JOIN tenants t ON t.id = p.tenant_id
                  WHERE (p.paid_at AT TIME ZONE 'Africa/Cairo')::date BETWEEN v_from AND v_to),
    'upcoming', (SELECT coalesce(jsonb_agg(jsonb_build_object('tenant_id', t.id, 'tenant', t.name, 'plan', pp.name, 'cycle', s.cycle, 'ends_on', s.ends_on,
                    'days_left', s.ends_on - v_today, 'renew_amount', public.plan_cycle_price(s.plan_id, s.cycle), 'status', public.subscription_status(s.ends_on, s.grace_days, s.unlimited),
                    'owner', oc.owner_name, 'phone', oc.owner_phone) ORDER BY s.ends_on), '[]'::jsonb)
                   FROM tenant_subscriptions s JOIN tenants t ON t.id = s.tenant_id JOIN platform_plans pp ON pp.id = s.plan_id
                   LEFT JOIN tenant_owner_contact oc ON oc.tenant_id = t.id
                  WHERE NOT coalesce(t.is_test, false) AND NOT s.unlimited AND s.ends_on IS NOT NULL AND s.ends_on <= v_today + 30));
END $function$;

-- 8) Telegram text messages (the edge function «telegram» mode 'text' sends them; tg_send_tick wakes it)
CREATE TABLE IF NOT EXISTS public.tg_text_queue (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  text text NOT NULL,
  what text,
  state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'sent', 'failed', 'skipped')),
  tries int NOT NULL DEFAULT 0,
  next_try_at timestamptz NOT NULL DEFAULT now(),
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
ALTER TABLE public.tg_text_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tg_text_queue FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.tg_text_pending(p_limit int DEFAULT 20)
RETURNS TABLE(id bigint, tenant_id uuid, chat bigint, text text, what text)
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT q.id, q.tenant_id, public.tg_chat_of(q.tenant_id), q.text, q.what FROM public.tg_text_queue q
   WHERE q.state = 'waiting' AND q.next_try_at <= now() ORDER BY q.id LIMIT p_limit
$$;
CREATE OR REPLACE FUNCTION public.tg_text_mark(p_id bigint, p_ok boolean, p_error text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  UPDATE public.tg_text_queue SET
    state = CASE WHEN p_ok THEN 'sent' WHEN p_error = 'no chat' THEN 'skipped' WHEN tries >= 4 THEN 'failed' ELSE 'waiting' END,
    tries = tries + 1, error = CASE WHEN p_ok THEN NULL ELSE p_error END, sent_at = CASE WHEN p_ok THEN now() END,
    next_try_at = now() + make_interval(mins => 5 * (tries + 1))
   WHERE id = p_id;
END $$;
REVOKE ALL ON FUNCTION public.tg_text_pending(int) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_text_mark(bigint, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tg_text_pending(int) TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_text_mark(bigint, boolean, text) TO service_role;

DO $$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.tg_send_tick()'::regprocedure);
  IF position('tg_text_queue' IN d) = 0 THEN
    n := replace(d, $s$  RETURN n;$s$, $s$  IF EXISTS (SELECT 1 FROM tg_text_queue WHERE state = 'waiting' AND next_try_at <= now()) THEN
    PERFORM public.nizam_cron_call('telegram', jsonb_build_object('mode', 'text')); n := n + 1;
  END IF;
  RETURN n;$s$);
    IF n = d THEN RAISE EXCEPTION '0334: tg_send_tick not the expected version'; END IF;
    EXECUTE n;
  END IF;
END $$;

-- 9) the reminders: 5 days before, the end day, the day after, the end of the grace
CREATE OR REPLACE FUNCTION public.subscription_reminders()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s record; u record; n int := 0; v_today date := (now() AT TIME ZONE 'Africa/Cairo')::date; v_left int; v_title text; v_body text;
  v_renew numeric; v_cycle text; v_platform uuid;
BEGIN
  SELECT p.tenant_id INTO v_platform FROM user_roles ur JOIN profiles p ON p.id = ur.user_id WHERE ur.role = 'super_admin' ORDER BY p.created_at LIMIT 1;
  FOR s IN SELECT ts.*, t.name AS tenant_name, pp.name AS plan_name, oc.owner_name, oc.owner_phone FROM tenant_subscriptions ts
             JOIN tenants t ON t.id = ts.tenant_id JOIN platform_plans pp ON pp.id = ts.plan_id
             LEFT JOIN tenant_owner_contact oc ON oc.tenant_id = ts.tenant_id
            WHERE NOT ts.unlimited AND ts.ends_on IS NOT NULL AND NOT coalesce(t.is_test, false) LOOP
    v_left := s.ends_on - v_today;
    CONTINUE WHEN v_left NOT IN (5, 0, -1, -(s.grace_days + 1));
    INSERT INTO subscription_reminders_sent (tenant_id, ends_on, days_left) VALUES (s.tenant_id, s.ends_on, v_left) ON CONFLICT DO NOTHING;
    CONTINUE WHEN NOT FOUND;
    v_renew := public.plan_cycle_price(s.plan_id, s.cycle);
    v_cycle := CASE s.cycle WHEN 'yearly' THEN 'سنوي' ELSE 'شهري' END;
    v_title := CASE WHEN v_left > 0 THEN 'اشتراك باقة «' || s.plan_name || '» (' || v_cycle || ') ينتهي بعد ' || v_left || ' أيام — يوم ' || to_char(s.ends_on, 'DD/MM/YYYY')
                    WHEN v_left = 0 THEN 'اشتراك باقة «' || s.plan_name || '» ينتهي اليوم'
                    WHEN v_left = -1 THEN 'اشتراك باقة «' || s.plan_name || '» انتهى — متبقٍ ' || s.grace_days || ' أيام سماح'
                    ELSE 'انتهت مهلة الاشتراك — النظام الآن للعرض فقط' END;
    v_body := 'المطلوب للتجديد ' || v_renew || ' ج.م — للتجديد تواصل مع إدارة المنصة';
    FOR u IN SELECT DISTINCT ur.user_id FROM user_roles ur WHERE ur.tenant_id = s.tenant_id AND ur.role = 'owner' LOOP
      INSERT INTO notifications (tenant_id, user_id, title, body, type, link) VALUES (s.tenant_id, u.user_id, v_title, v_body, 'subscription', '/admin/settings');
    END LOOP;
    INSERT INTO tg_text_queue (tenant_id, text, what) VALUES (s.tenant_id, '⏰ ' || v_title || E'\n' || v_body, 'تنبيه الاشتراك');
    FOR u IN SELECT DISTINCT ur.user_id, p.tenant_id FROM user_roles ur JOIN profiles p ON p.id = ur.user_id WHERE ur.role = 'super_admin' LOOP
      INSERT INTO notifications (tenant_id, user_id, title, body, type, link)
      VALUES (u.tenant_id, u.user_id, s.tenant_name || ': ' || v_title, v_body || coalesce(' — ' || s.owner_name, '') || coalesce(' ' || s.owner_phone, ''),
              'subscription', '/super/tenants/' || s.tenant_id);
    END LOOP;
    IF v_platform IS NOT NULL AND v_platform <> s.tenant_id THEN
      INSERT INTO tg_text_queue (tenant_id, text, what)
      VALUES (v_platform, '🔔 تجديد اشتراك: «' || s.tenant_name || '»' || E'\n' || v_title || E'\n' || 'المطلوب ' || v_renew || ' ج.م'
              || coalesce(E'\n' || 'صاحب الشركة: ' || s.owner_name, '') || coalesce(' — ' || s.owner_phone, ''), 'تنبيه اشتراك شركة');
    END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;

-- 10) the company owner's own view: his plan, period and payments
CREATE OR REPLACE FUNCTION public.my_subscription()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid := public.current_tenant_id(); s record; v_today date := (now() AT TIME ZONE 'Africa/Cairo')::date;
BEGIN
  IF NOT (public.is_owner(auth.uid()) OR public.is_admin(auth.uid())) THEN RAISE EXCEPTION 'لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  SELECT ts.*, pp.name AS plan_name INTO s FROM tenant_subscriptions ts JOIN platform_plans pp ON pp.id = ts.plan_id WHERE ts.tenant_id = v_t;
  RETURN jsonb_build_object(
    'subscription', CASE WHEN s.tenant_id IS NULL THEN NULL ELSE jsonb_build_object('plan', s.plan_name, 'cycle', s.cycle, 'starts_on', s.starts_on,
       'ends_on', s.ends_on, 'unlimited', s.unlimited, 'paid', s.paid, 'days_left', CASE WHEN s.ends_on IS NULL OR s.unlimited THEN NULL ELSE s.ends_on - v_today END,
       'status', public.subscription_status(s.ends_on, s.grace_days, s.unlimited), 'grace_days', s.grace_days,
       'renew_amount', CASE WHEN s.unlimited OR s.cycle = 'unlimited' THEN 0 ELSE public.plan_cycle_price(s.plan_id, s.cycle) END) END,
    'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('number', p.payment_number, 'plan', p.plan_name, 'cycle', p.cycle, 'starts_on', p.starts_on,
                   'ends_on', p.ends_on, 'amount', p.amount, 'method', p.method, 'paid_at', p.paid_at, 'status', p.status) ORDER BY p.paid_at DESC), '[]'::jsonb)
                   FROM subscription_payments p WHERE p.tenant_id = v_t));
END $function$;

REVOKE ALL ON FUNCTION public.plan_cycle_price(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.super_subscription_activate(uuid, uuid, text, numeric, text, text, text, timestamptz, date, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.super_subscription_payment_cancel(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.super_subscription_totals(date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_subscription() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.super_subscription_activate(uuid, uuid, text, numeric, text, text, text, timestamptz, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.super_subscription_payment_cancel(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.super_subscription_totals(date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_subscription() TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('super_subscription_activate', '0334', 'platform owner: start / renew a subscription = its full-price payment'),
  ('super_subscription_payment_cancel', '0334', 'platform owner: cancel the last subscription payment'),
  ('super_subscription_totals', '0334', 'platform owner: subscribed companies and the money'),
  ('my_subscription', '0334', 'company owner / admin: own plan, period and payments')
ON CONFLICT (function_name) DO NOTHING;
