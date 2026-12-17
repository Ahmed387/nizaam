-- 0403 (owner 2026-12-17, spec specs/owner-dashboard-telegram-spec.md, answers «1-ب», «س3 نفذ ده»):
--  1. The platform owner no longer reads a company's business data (documents, money, stock, contacts, employees,
--     books) — except his own company and a company in «وضع الدعم الفني». ONE RESTRICTIVE SELECT policy
--     `super_support_gate` per table: everybody else passes untouched (it only tests is_super_admin), the super admin
--     passes for his own company (`current_tenant_id()`) or a company with an open support session.
--     SECURITY DEFINER functions are not affected (they bypass RLS) — the super_* functions return no money (0402).
--  2. «وضع الدعم الفني»: `super_support_start(tenant, reason)` opens ONE hour (reason required); the company owners get
--     a notification and a Telegram message («دخل الدعم الفني على شركتك — السبب …»); `super_support_end` closes it
--     (also notified). Every session is kept (`support_sessions`) and the company owner sees them
--     (`my_support_sessions`).
--  3. Telegram to the platform owner: a new company, a subscription payment (expiry reminders already exist, 0334).
--  4. «إعلان لكل الشركات»: `platform_announcements` — the platform owner writes a message once (`super_announcement_save`,
--     optional Telegram to every company owner); every signed-in user of a company sees the active ones
--     (`active_announcements`) as a bar at the top; `super_announcement_end` stops one.

-- ---------------------------------------------------------------------------------------------------------- 2. sessions
CREATE TABLE IF NOT EXISTS public.support_sessions (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  opened_by uuid NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) >= 3),
  started_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz NOT NULL,
  ended_at timestamptz
);
CREATE INDEX IF NOT EXISTS support_sessions_open_idx ON public.support_sessions (tenant_id, ends_at) WHERE ended_at IS NULL;
ALTER TABLE public.support_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.support_sessions FROM PUBLIC, anon, authenticated;

-- true for everybody who is not the platform owner; for him: his own company or an open support session
CREATE OR REPLACE FUNCTION public.super_reads_tenant(p_tenant uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT NOT public.is_super_admin(auth.uid())
      OR p_tenant = public.current_tenant_id()
      OR EXISTS (SELECT 1 FROM support_sessions s WHERE s.tenant_id = p_tenant AND s.ended_at IS NULL AND s.ends_at > now())
$f$;

CREATE OR REPLACE FUNCTION public.super_support_start(p_tenant uuid, p_reason text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_id bigint; v_end timestamptz := now() + interval '1 hour'; v_name text; u record;
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'اكتب سبب الدخول (الشركة هتشوفه)'; END IF;
  SELECT name INTO v_name FROM tenants WHERE id = p_tenant;
  IF v_name IS NULL THEN RAISE EXCEPTION 'الشركة غير موجودة'; END IF;
  UPDATE support_sessions SET ended_at = now() WHERE tenant_id = p_tenant AND ended_at IS NULL;
  INSERT INTO support_sessions (tenant_id, opened_by, reason, ends_at) VALUES (p_tenant, auth.uid(), left(btrim(p_reason), 300), v_end) RETURNING id INTO v_id;
  FOR u IN SELECT DISTINCT ur.user_id FROM user_roles ur WHERE ur.tenant_id = p_tenant AND ur.role = 'owner' LOOP
    INSERT INTO notifications (tenant_id, user_id, title, body, type, link)
    VALUES (p_tenant, u.user_id, 'الدعم الفني دخل على بيانات شركتك لمدة ساعة', 'السبب: ' || left(btrim(p_reason), 300), 'support', '/admin/settings');
  END LOOP;
  INSERT INTO tg_text_queue (tenant_id, text, what)
  VALUES (p_tenant, '🛠 الدعم الفني للمنصة دخل على بيانات شركتك لمدة ساعة.' || E'\n' || 'السبب: ' || left(btrim(p_reason), 300), 'الدعم الفني');
  RETURN jsonb_build_object('id', v_id, 'ends_at', v_end);
END $f$;

CREATE OR REPLACE FUNCTION public.super_support_end(p_tenant uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  UPDATE support_sessions SET ended_at = now() WHERE tenant_id = p_tenant AND ended_at IS NULL AND ends_at > now();
  IF FOUND THEN
    INSERT INTO tg_text_queue (tenant_id, text, what) VALUES (p_tenant, '✅ الدعم الفني خرج من بيانات شركتك.', 'الدعم الفني');
  END IF;
END $f$;

CREATE OR REPLACE FUNCTION public.super_support_sessions(p_tenant uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'reason', s.reason, 'started_at', s.started_at,
            'ends_at', coalesce(s.ended_at, s.ends_at), 'open', s.ended_at IS NULL AND s.ends_at > now()) ORDER BY s.started_at DESC), '[]'::jsonb)
            FROM (SELECT * FROM support_sessions WHERE tenant_id = p_tenant ORDER BY started_at DESC LIMIT 20) s);
END $f$;

-- the company owner: every time the support team opened his data
CREATE OR REPLACE FUNCTION public.my_support_sessions()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_t uuid;
BEGIN
  v_t := public.assert_company_access(NULL);
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('reason', s.reason, 'started_at', s.started_at,
            'ends_at', coalesce(s.ended_at, s.ends_at), 'open', s.ended_at IS NULL AND s.ends_at > now()) ORDER BY s.started_at DESC), '[]'::jsonb)
            FROM (SELECT * FROM support_sessions WHERE tenant_id = v_t ORDER BY started_at DESC LIMIT 50) s);
END $f$;

-- ---------------------------------------------------------------------------------------------------------- 1. the gate
DO $g$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['advance_payments', 'advances', 'contact_settlements', 'contact_transfers', 'contacts', 'customer_credit_log',
    'daily_wages', 'document_events', 'employees', 'equity_partners', 'expenses', 'fixed_assets', 'invoice_items', 'invoice_payments',
    'invoice_settlement', 'invoices', 'journal_entries', 'journal_entry_lines', 'money_movements', 'partner_transactions',
    'payment_allocations', 'payment_installments', 'payment_plans', 'payment_transactions', 'pre_order_transactions', 'pre_orders',
    'prior_year_returns', 'product_batches', 'products', 'profit_distributions', 'purchase_returns', 'quotes', 'return_items', 'returns',
    'salaries', 'shipment_items', 'shipment_settlement', 'shipments', 'stock_adjustments', 'stock_movements', 'stock_transfers',
    'supplier_payments', 'treasury', 'treasury_transfers', 'vessel_transfers', 'vouchers'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS super_support_gate ON public.%I', t);
    EXECUTE format('CREATE POLICY super_support_gate ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.super_reads_tenant(tenant_id)))', t);
  END LOOP;
END $g$;

-- ---------------------------------------------------------------------------------------------------------- 3. alerts
CREATE OR REPLACE FUNCTION public.platform_alert_new_tenant_trg()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT coalesce(NEW.is_test, false) THEN
    PERFORM public._tg_notify_platform(NEW.id, '🆕 شركة جديدة على المنصة: «' || NEW.name || '»' || coalesce(' — ' || NEW.business_type, ''));
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS zz_platform_alert_new_tenant ON public.tenants;
CREATE TRIGGER zz_platform_alert_new_tenant AFTER INSERT ON public.tenants FOR EACH ROW EXECUTE FUNCTION public.platform_alert_new_tenant_trg();

CREATE OR REPLACE FUNCTION public.platform_alert_payment_trg()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_name text;
BEGIN
  IF NEW.status = 'active' THEN
    SELECT name INTO v_name FROM tenants WHERE id = NEW.tenant_id;
    PERFORM public._tg_notify_platform(NEW.tenant_id, '💰 دفعة اشتراك: «' || coalesce(v_name, '') || '» — ' || NEW.amount || ' ج.م'
      || coalesce(' — باقة ' || NEW.plan_name, '') || coalesce(' لحد ' || to_char(NEW.ends_on, 'DD/MM/YYYY'), ''));
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS zz_platform_alert_payment ON public.subscription_payments;
CREATE TRIGGER zz_platform_alert_payment AFTER INSERT ON public.subscription_payments FOR EACH ROW EXECUTE FUNCTION public.platform_alert_payment_trg();

-- ---------------------------------------------------------------------------------------------------------- 4. announcements
CREATE TABLE IF NOT EXISTS public.platform_announcements (
  id bigserial PRIMARY KEY,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 3 AND 120),
  body text CHECK (body IS NULL OR length(body) <= 1000),
  level text NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'warning')),
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz NOT NULL,
  telegram boolean NOT NULL DEFAULT false,
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);
ALTER TABLE public.platform_announcements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_announcements FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.super_announcement_save(p jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE r platform_announcements; v_days int := greatest(1, least(60, coalesce((p->>'days')::int, 3))); t record; n int := 0;
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  IF length(btrim(coalesce(p->>'title', ''))) < 3 THEN RAISE EXCEPTION 'اكتب عنوان الإعلان'; END IF;
  INSERT INTO platform_announcements (title, body, level, ends_at, telegram, created_by)
  VALUES (left(btrim(p->>'title'), 120), nullif(left(btrim(coalesce(p->>'body', '')), 1000), ''),
          CASE WHEN p->>'level' = 'warning' THEN 'warning' ELSE 'info' END, now() + make_interval(days => v_days),
          coalesce((p->>'telegram')::boolean, false), auth.uid())
  RETURNING * INTO r;
  IF r.telegram THEN
    FOR t IN SELECT id FROM tenants WHERE NOT coalesce(is_test, false) AND NOT is_suspended LOOP
      INSERT INTO tg_text_queue (tenant_id, text, what)
      VALUES (t.id, CASE WHEN r.level = 'warning' THEN '⚠️ ' ELSE '📢 ' END || r.title || coalesce(E'\n' || r.body, ''), 'إعلان المنصة');
      n := n + 1;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('id', r.id, 'ends_at', r.ends_at, 'telegram_to', n);
END $f$;

CREATE OR REPLACE FUNCTION public.super_announcement_end(p_id bigint)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  UPDATE platform_announcements SET ended_at = now() WHERE id = p_id AND ended_at IS NULL;
END $f$;

CREATE OR REPLACE FUNCTION public.super_announcements_list()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'level', a.level, 'starts_at', a.starts_at,
            'ends_at', coalesce(a.ended_at, a.ends_at), 'telegram', a.telegram, 'active', a.ended_at IS NULL AND a.ends_at > now()) ORDER BY a.id DESC), '[]'::jsonb)
            FROM (SELECT * FROM platform_announcements ORDER BY id DESC LIMIT 30) a);
END $f$;

-- every signed-in user: the announcements showing now
CREATE OR REPLACE FUNCTION public.active_announcements()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT CASE WHEN auth.uid() IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'level', a.level) ORDER BY a.id DESC)
    FROM platform_announcements a WHERE a.ended_at IS NULL AND a.starts_at <= now() AND a.ends_at > now()), '[]'::jsonb) END
$f$;

-- ---------------------------------------------------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION public.super_reads_tenant(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.super_reads_tenant(uuid) TO authenticated;   -- used inside the RLS policy
REVOKE ALL ON FUNCTION public.platform_alert_new_tenant_trg() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.platform_alert_payment_trg() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.super_support_start(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.super_support_end(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.super_support_sessions(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_support_sessions() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.super_announcement_save(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.super_announcement_end(bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.super_announcements_list() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.active_announcements() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.super_support_start(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.super_support_end(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.super_support_sessions(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_support_sessions() TO authenticated;
GRANT EXECUTE ON FUNCTION public.super_announcement_save(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.super_announcement_end(bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.super_announcements_list() TO authenticated;
GRANT EXECUTE ON FUNCTION public.active_announcements() TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('super_reads_tenant', '0403', 'RLS helper of super_support_gate: true for everybody but the platform owner outside support'),
  ('super_support_start', '0403', 'platform owner: open one hour of support on a company (reason, company notified)'),
  ('super_support_end', '0403', 'platform owner: close the support session'),
  ('super_support_sessions', '0403', 'platform owner: support sessions of a company'),
  ('my_support_sessions', '0403', 'company owner: when the support team opened his data'),
  ('super_announcement_save', '0403', 'platform owner: announcement to every company (optional Telegram)'),
  ('super_announcement_end', '0403', 'platform owner: stop an announcement'),
  ('super_announcements_list', '0403', 'platform owner: announcements'),
  ('active_announcements', '0403', 'every signed-in user: announcements showing now')
ON CONFLICT (function_name) DO NOTHING;
