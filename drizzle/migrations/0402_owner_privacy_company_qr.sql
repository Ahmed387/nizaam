-- 0402 (owner 2026-12-17, spec specs/owner-dashboard-telegram-spec.md «انا موافق»):
--  1. The platform owner no longer sees any company's sales or profit: `super_tenants_monthly_profit` is dropped and taken
--     out of the RPC allow-list (the dashboard cards that read invoices are removed in the client).
--  2. «QR الشركة»: ONE Telegram link per company (24 hex, stored only as sha-256, one use, 24 hours (owner «24 ساعه»), a new link revokes the
--     old one). Start in a private chat links the company owner's chat, turns the daily report on (when the plan has it)
--     and answers with a button that adds the bot to the company's group (its own one-use group link, 24 h). The group
--     is linked and «every document on the group» turns on. A group already linked to another company is refused.
--     Every link / unlink is logged (`tg_link_log`), the company owners get an in-app notification, and the platform
--     owner gets a Telegram message. The old 6-digit codes keep working.
--  3. Bot commands: /status and /unlink (private chats only) through service-role functions.
--  4. «جهّز شركتك»: `owner_setup_progress()` — the company owner's setup steps, each one marked done from the data.
--  5. `super_platform_overview()` — the platform owner's page: subscriptions money, expiring / expired, new companies,
--     12 months of subscription money, usage per company (last login, users / branches against the plan — never a
--     document count or amount, owner «س2 نفذ اقتراحك») and platform health.

-- ---------------------------------------------------------------------------------------------------------- 1. privacy
DROP FUNCTION IF EXISTS public.super_tenants_monthly_profit(date);
DELETE FROM public.security_rpc_allowlist WHERE function_name = 'super_tenants_monthly_profit';
DELETE FROM public.platform_flags WHERE key = 'super_profit_card';

-- ---------------------------------------------------------------------------------------------------------- 2. tables
CREATE TABLE IF NOT EXISTS public.tg_company_links (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('company', 'group')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz, used_chat bigint, revoked_at timestamptz,
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tg_company_links_tenant_idx ON public.tg_company_links (tenant_id, purpose) WHERE used_at IS NULL AND revoked_at IS NULL;
ALTER TABLE public.tg_company_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tg_company_links FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.tg_link_log (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  what text NOT NULL CHECK (what IN ('link_created', 'owner_linked', 'group_linked', 'owner_unlinked', 'group_unlinked')),
  chat bigint, username text, title text, by_user uuid,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tg_link_log_tenant_idx ON public.tg_link_log (tenant_id, at DESC);
ALTER TABLE public.tg_link_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tg_link_log FROM PUBLIC, anon, authenticated;

ALTER TABLE public.tenant_owner_contact ADD COLUMN IF NOT EXISTS setup_dismissed_at timestamptz;

-- ---------------------------------------------------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION public._tg_token_hash(p_token text)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $f$
  SELECT encode(extensions.digest(lower(btrim(coalesce(p_token, ''))), 'sha256'), 'hex')
$f$;

-- the platform owner's own company (his Telegram gets the platform messages — same rule as subscription_reminders, 0334)
CREATE OR REPLACE FUNCTION public._platform_tenant()
 RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT p.tenant_id FROM user_roles ur JOIN profiles p ON p.id = ur.user_id WHERE ur.role = 'super_admin' ORDER BY p.created_at LIMIT 1
$f$;

-- a new one-use link of a company; the open links of the same purpose are revoked
CREATE OR REPLACE FUNCTION public._tg_company_link_new(p_tenant uuid, p_purpose text, p_by uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_bot text; v_token text; v_exp timestamptz;
BEGIN
  IF p_purpose NOT IN ('company', 'group') THEN RAISE EXCEPTION 'نوع الربط غلط'; END IF;
  SELECT bot_username INTO v_bot FROM platform_telegram WHERE id = 1 AND ok_at IS NOT NULL;
  IF v_bot IS NULL THEN RAISE EXCEPTION 'بوت التليجرام غير مُجهَّز بعد من إدارة المنصة'; END IF;
  UPDATE tg_company_links SET revoked_at = now()
   WHERE tenant_id = p_tenant AND purpose = p_purpose AND used_at IS NULL AND revoked_at IS NULL;
  v_token := encode(extensions.gen_random_bytes(12), 'hex');
  v_exp := now() + interval '24 hours';   -- owner 2026-12-17 «24 ساعه» (company and group links)
  INSERT INTO tg_company_links (tenant_id, purpose, token_hash, expires_at, created_by)
  VALUES (p_tenant, p_purpose, public._tg_token_hash(v_token), v_exp, p_by);
  IF p_purpose = 'company' THEN
    INSERT INTO tg_link_log (tenant_id, what, by_user) VALUES (p_tenant, 'link_created', p_by);
  END IF;
  RETURN jsonb_build_object('url', 'https://t.me/' || v_bot || CASE WHEN p_purpose = 'group' THEN '?startgroup=' ELSE '?start=' END || v_token,
                            'token', v_token, 'bot', v_bot, 'expires_at', v_exp);
END $f$;

-- in-app notification to every owner of the company
CREATE OR REPLACE FUNCTION public._tg_notify_owners(p_tenant uuid, p_title text, p_body text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE u record;
BEGIN
  FOR u IN SELECT DISTINCT ur.user_id FROM user_roles ur WHERE ur.tenant_id = p_tenant AND ur.role = 'owner' LOOP
    INSERT INTO notifications (tenant_id, user_id, title, body, type, link) VALUES (p_tenant, u.user_id, p_title, p_body, 'telegram', '/admin/settings');
  END LOOP;
END $f$;

-- a Telegram line to the platform owner (not when the company is his own)
CREATE OR REPLACE FUNCTION public._tg_notify_platform(p_tenant uuid, p_text text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_p uuid := public._platform_tenant();
BEGIN
  IF v_p IS NOT NULL AND v_p <> p_tenant THEN
    INSERT INTO tg_text_queue (tenant_id, text, what) VALUES (v_p, p_text, 'تنبيه المنصة');
  END IF;
END $f$;

-- ---------------------------------------------------------------------------------------------------------- 2. the links
-- the company owner: his company's link (QR)
CREATE OR REPLACE FUNCTION public.tg_company_link_start()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_t uuid;
BEGIN
  v_t := public.assert_company_access(NULL);
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'ربط تليجرام لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  RETURN public._tg_company_link_new(v_t, 'company', auth.uid());
END $f$;

-- the platform owner: the link of any company (to send it on WhatsApp)
CREATE OR REPLACE FUNCTION public.super_tg_company_link(p_tenant uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE id = p_tenant) THEN RAISE EXCEPTION 'الشركة غير موجودة'; END IF;
  RETURN public._tg_company_link_new(p_tenant, 'company', auth.uid());
END $f$;

-- the bot (service role): Start with a 24-hex link
CREATE OR REPLACE FUNCTION public._tg_company_link_finish(p_token text, p_chat bigint, p_username text, p_chat_type text, p_title text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE l record; v_group boolean := p_chat_type IN ('group', 'supergroup'); v_name text; v_prev bigint;
  v_daily boolean := false; v_next jsonb; v_who text := coalesce('@' || nullif(p_username, ''), 'حساب تليجرام');
BEGIN
  IF (SELECT count(*) FROM tg_link_attempts WHERE chat = p_chat AND at > now() - interval '1 hour') >= 5 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_many');
  END IF;
  SELECT * INTO l FROM tg_company_links WHERE token_hash = public._tg_token_hash(p_token) FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO tg_link_attempts (chat) VALUES (p_chat);
    DELETE FROM tg_link_attempts WHERE at < now() - interval '1 day';
    RETURN jsonb_build_object('ok', false, 'reason', 'expired');
  END IF;
  IF l.used_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'used'); END IF;
  IF l.revoked_at IS NOT NULL OR l.expires_at <= now() THEN RETURN jsonb_build_object('ok', false, 'reason', 'expired'); END IF;
  IF l.purpose = 'company' AND v_group THEN RETURN jsonb_build_object('ok', false, 'reason', 'need_private'); END IF;
  IF l.purpose = 'group' AND NOT v_group THEN RETURN jsonb_build_object('ok', false, 'reason', 'need_group'); END IF;
  IF v_group AND EXISTS (SELECT 1 FROM tenant_owner_contact WHERE tg_group_chat_id = p_chat AND tenant_id <> l.tenant_id) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'group_taken');
  END IF;

  UPDATE tg_company_links SET used_at = now(), used_chat = p_chat WHERE id = l.id;
  DELETE FROM tg_link_attempts WHERE chat = p_chat;
  SELECT name INTO v_name FROM tenants WHERE id = l.tenant_id;

  IF v_group THEN
    INSERT INTO tenant_owner_contact (tenant_id, tg_group_chat_id, tg_group_title, tg_group_linked_at)
    VALUES (l.tenant_id, p_chat, left(p_title, 120), now())
    ON CONFLICT (tenant_id) DO UPDATE SET tg_group_chat_id = p_chat, tg_group_title = left(p_title, 120), tg_group_linked_at = now(),
       tg_last_error = NULL, tg_last_error_at = NULL, updated_at = now();
    INSERT INTO tenant_ops_settings (tenant_id, tg_docs_enabled) VALUES (l.tenant_id, true)
    ON CONFLICT (tenant_id) DO UPDATE SET tg_docs_enabled = true, updated_at = now();
    INSERT INTO tg_link_log (tenant_id, what, chat, username, title) VALUES (l.tenant_id, 'group_linked', p_chat, p_username, left(p_title, 120));
    PERFORM public._tg_notify_owners(l.tenant_id, 'تم ربط مجموعة التليجرام «' || coalesce(left(p_title, 60), 'المجموعة') || '»',
      'كل مستند جديد سيُرسل على المجموعة. لو لم تكن أنت من ربطها: الإعدادات ← «صاحب الشركة وتليجرام» ← فك الربط.');
    PERFORM public._tg_notify_platform(l.tenant_id, '✅ شركة «' || v_name || '» ربطت مجموعة التليجرام');
    RETURN jsonb_build_object('ok', true, 'tenant_id', l.tenant_id, 'company', v_name, 'group', true, 'docs', true);
  END IF;

  SELECT tg_chat_id INTO v_prev FROM tenant_owner_contact WHERE tenant_id = l.tenant_id;
  INSERT INTO tenant_owner_contact (tenant_id, tg_chat_id, tg_username, tg_linked_at)
  VALUES (l.tenant_id, p_chat, left(p_username, 64), now())
  ON CONFLICT (tenant_id) DO UPDATE SET tg_chat_id = p_chat, tg_username = left(p_username, 64), tg_linked_at = now(),
     tg_last_error = NULL, tg_last_error_at = NULL, updated_at = now();
  IF public.tenant_feature_allowed(l.tenant_id, 'svc.daily_report') THEN
    INSERT INTO tenant_ops_settings (tenant_id, daily_report_enabled) VALUES (l.tenant_id, true)
    ON CONFLICT (tenant_id) DO UPDATE SET daily_report_enabled = true, updated_at = now();
    v_daily := true;
  END IF;
  UPDATE eta_documents SET tg_state = 'skipped' WHERE tenant_id = l.tenant_id AND tg_state IS NULL AND status = 'Valid';
  INSERT INTO tg_link_log (tenant_id, what, chat, username) VALUES (l.tenant_id, 'owner_linked', p_chat, p_username);
  PERFORM public._tg_notify_owners(l.tenant_id, 'تم ربط تليجرام صاحب الشركة (' || v_who || ')',
    'لو لم تكن أنت: الإعدادات ← «صاحب الشركة وتليجرام» ← فك الربط، ثم اعمل لينك جديد.');
  PERFORM public._tg_notify_platform(l.tenant_id, '✅ شركة «' || v_name || '» ربطت تليجرام صاحب الشركة (' || v_who || ')');
  v_next := CASE WHEN EXISTS (SELECT 1 FROM tenant_owner_contact WHERE tenant_id = l.tenant_id AND tg_group_chat_id IS NOT NULL) THEN NULL
                 ELSE public._tg_company_link_new(l.tenant_id, 'group', NULL) END;
  RETURN jsonb_build_object('ok', true, 'tenant_id', l.tenant_id, 'company', v_name, 'group', false, 'daily', v_daily,
    'group_url', v_next->>'url', 'prev_chat', CASE WHEN v_prev IS DISTINCT FROM p_chat THEN v_prev END);
END $f$;

-- tg_link_finish: a 24-hex code is a company / group link (0402); a 6-digit code works as before (0266)
CREATE OR REPLACE FUNCTION public.tg_link_finish(p_code text, p_chat bigint, p_username text, p_chat_type text DEFAULT 'private'::text, p_title text DEFAULT NULL::text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE c record; v_name text; v_group boolean := p_chat_type IN ('group', 'supergroup'); v_code text := btrim(coalesce(p_code, ''));
BEGIN
  IF lower(v_code) ~ '^[a-f0-9]{24}$' THEN
    RETURN public._tg_company_link_finish(lower(v_code), p_chat, p_username, p_chat_type, p_title);
  END IF;
  v_code := translate(v_code, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789');
  IF (SELECT count(*) FROM tg_link_attempts WHERE chat = p_chat AND at > now() - interval '1 hour') >= 5 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_many');
  END IF;
  SELECT * INTO c FROM tenant_owner_contact WHERE tg_link_code = v_code AND tg_link_expires > now() FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO tg_link_attempts (chat) VALUES (p_chat);
    DELETE FROM tg_link_attempts WHERE at < now() - interval '1 day';
    RETURN jsonb_build_object('ok', false, 'reason', 'expired');
  END IF;
  IF coalesce(c.tg_link_purpose, 'owner') = 'group' AND NOT v_group THEN RETURN jsonb_build_object('ok', false, 'reason', 'need_group'); END IF;
  IF coalesce(c.tg_link_purpose, 'owner') = 'owner' AND v_group THEN RETURN jsonb_build_object('ok', false, 'reason', 'need_private'); END IF;
  IF v_group AND EXISTS (SELECT 1 FROM tenant_owner_contact WHERE tg_group_chat_id = p_chat AND tenant_id <> c.tenant_id) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'group_taken');
  END IF;
  IF v_group THEN
    UPDATE tenant_owner_contact SET tg_group_chat_id = p_chat, tg_group_title = left(p_title, 120), tg_group_linked_at = now(),
           tg_link_code = NULL, tg_link_expires = NULL, tg_link_purpose = NULL, tg_last_error = NULL, tg_last_error_at = NULL, updated_at = now()
     WHERE tenant_id = c.tenant_id;
    INSERT INTO tg_link_log (tenant_id, what, chat, username, title) VALUES (c.tenant_id, 'group_linked', p_chat, p_username, left(p_title, 120));
  ELSE
    UPDATE tenant_owner_contact SET tg_chat_id = p_chat, tg_username = left(p_username, 64), tg_linked_at = now(),
           tg_link_code = NULL, tg_link_expires = NULL, tg_link_purpose = NULL, tg_last_error = NULL, tg_last_error_at = NULL, updated_at = now()
     WHERE tenant_id = c.tenant_id;
    INSERT INTO tg_link_log (tenant_id, what, chat, username) VALUES (c.tenant_id, 'owner_linked', p_chat, p_username);
  END IF;
  DELETE FROM tg_link_attempts WHERE chat = p_chat;
  UPDATE eta_documents SET tg_state = 'skipped' WHERE tenant_id = c.tenant_id AND tg_state IS NULL AND status = 'Valid';
  SELECT name INTO v_name FROM tenants WHERE id = c.tenant_id;
  RETURN jsonb_build_object('ok', true, 'tenant_id', c.tenant_id, 'company', v_name, 'group', v_group);
END $function$;

-- ---------------------------------------------------------------------------------------------------------- 3. bot commands
-- /status: the companies this chat is linked to
CREATE OR REPLACE FUNCTION public.tg_bot_status(p_chat bigint)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT jsonb_build_object(
    'owner_of', coalesce((SELECT jsonb_agg(t.name ORDER BY t.name) FROM tenant_owner_contact c JOIN tenants t ON t.id = c.tenant_id WHERE c.tg_chat_id = p_chat), '[]'::jsonb),
    'group_of', coalesce((SELECT jsonb_agg(t.name ORDER BY t.name) FROM tenant_owner_contact c JOIN tenants t ON t.id = c.tenant_id WHERE c.tg_group_chat_id = p_chat), '[]'::jsonb))
$f$;

-- /unlink in a private chat: that chat stops being the owner chat of every company it is linked to
CREATE OR REPLACE FUNCTION public.tg_bot_unlink(p_chat bigint, p_username text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE r record; v_names jsonb := '[]'::jsonb;
BEGIN
  FOR r IN SELECT c.tenant_id, t.name FROM tenant_owner_contact c JOIN tenants t ON t.id = c.tenant_id WHERE c.tg_chat_id = p_chat FOR UPDATE OF c LOOP
    UPDATE tenant_owner_contact SET tg_chat_id = NULL, tg_username = NULL, tg_linked_at = NULL, updated_at = now() WHERE tenant_id = r.tenant_id;
    UPDATE tenant_ops_settings SET daily_report_enabled = false, updated_at = now() WHERE tenant_id = r.tenant_id;
    INSERT INTO tg_link_log (tenant_id, what, chat, username) VALUES (r.tenant_id, 'owner_unlinked', p_chat, p_username);
    PERFORM public._tg_notify_owners(r.tenant_id, 'تم فك ربط تليجرام صاحب الشركة', 'فُك الربط من داخل التليجرام بأمر /unlink.');
    v_names := v_names || to_jsonb(r.name);
  END LOOP;
  RETURN jsonb_build_object('companies', v_names);
END $f$;

-- the company owner's own unlink is logged too (0237 tg_unlink, body unchanged otherwise)
CREATE OR REPLACE FUNCTION public.tg_unlink(p_which text DEFAULT 'owner'::text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid;
BEGIN
  v_t := public.assert_company_access(NULL);
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'للمالك بس' USING ERRCODE = '42501'; END IF;
  IF p_which = 'group' THEN
    INSERT INTO tg_link_log (tenant_id, what, chat, by_user) SELECT v_t, 'group_unlinked', tg_group_chat_id, auth.uid() FROM tenant_owner_contact WHERE tenant_id = v_t AND tg_group_chat_id IS NOT NULL;
    UPDATE tenant_owner_contact SET tg_group_chat_id = NULL, tg_group_title = NULL, tg_group_linked_at = NULL, updated_at = now(), updated_by = auth.uid()
     WHERE tenant_id = v_t;
  ELSE
    INSERT INTO tg_link_log (tenant_id, what, chat, by_user) SELECT v_t, 'owner_unlinked', tg_chat_id, auth.uid() FROM tenant_owner_contact WHERE tenant_id = v_t AND tg_chat_id IS NOT NULL;
    UPDATE tenant_owner_contact SET tg_chat_id = NULL, tg_username = NULL, tg_linked_at = NULL, updated_at = now(), updated_by = auth.uid()
     WHERE tenant_id = v_t;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tenant_owner_contact WHERE tenant_id = v_t AND (tg_chat_id IS NOT NULL OR tg_group_chat_id IS NOT NULL)) THEN
    UPDATE eta_documents SET tg_state = 'skipped' WHERE tenant_id = v_t AND tg_state = 'pending';
  END IF;
  RETURN public.owner_contact_get();
END $function$;

-- the company owner's page reads the daily report too (0266 tg_link_status + daily_report_enabled / plan_daily_report)
CREATE OR REPLACE FUNCTION public.tg_link_status()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid; c record;
BEGIN
  v_t := public.assert_company_access(NULL);
  SELECT * INTO c FROM tenant_owner_contact WHERE tenant_id = v_t;
  RETURN jsonb_build_object(
    'owner_linked', c.tg_chat_id IS NOT NULL, 'owner_linked_at', c.tg_linked_at,
    'group_linked', c.tg_group_chat_id IS NOT NULL, 'group_title', c.tg_group_title, 'group_linked_at', c.tg_group_linked_at,
    'waiting', CASE WHEN c.tg_link_expires > now() THEN c.tg_link_purpose END,
    'docs_enabled', coalesce((SELECT tg_docs_enabled FROM tenant_ops_settings WHERE tenant_id = v_t), false),
    'daily_report_enabled', coalesce((SELECT daily_report_enabled FROM tenant_ops_settings WHERE tenant_id = v_t), false),
    'plan_daily_report', public.tenant_feature_allowed(v_t, 'svc.daily_report'),
    'docs_sent_today', (SELECT count(*) FROM tg_doc_queue WHERE tenant_id = v_t AND state = 'sent'
                         AND sent_at >= ((now() AT TIME ZONE 'Africa/Cairo')::date::timestamp AT TIME ZONE 'Africa/Cairo')),
    'docs_failed', (SELECT count(*) FROM tg_doc_queue WHERE tenant_id = v_t AND state = 'failed'));
END $function$;

-- ---------------------------------------------------------------------------------------------------------- 4. «جهّز شركتك»
CREATE OR REPLACE FUNCTION public._tenant_setup_steps(p_tenant uuid)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  WITH c AS (SELECT * FROM tenant_owner_contact WHERE tenant_id = p_tenant),
       s AS (
    SELECT 'owner' AS key, 1 AS ord, true AS applicable,
           EXISTS (SELECT 1 FROM c WHERE nullif(btrim(c.owner_name), '') IS NOT NULL AND nullif(btrim(c.owner_phone), '') IS NOT NULL) AS done
    UNION ALL SELECT 'telegram', 2, true, EXISTS (SELECT 1 FROM c WHERE c.tg_chat_id IS NOT NULL)
    UNION ALL SELECT 'branches', 3, true, EXISTS (SELECT 1 FROM branches b WHERE b.tenant_id = p_tenant AND NOT b.is_system)
    UNION ALL SELECT 'users', 4, true, (SELECT count(*) FROM profiles p WHERE p.tenant_id = p_tenant) > 1
    UNION ALL SELECT 'eta', 5, public.tenant_feature_allowed(p_tenant, 'admin_eta'),
           EXISTS (SELECT 1 FROM eta_settings e WHERE e.tenant_id = p_tenant AND e.connection_ok_at IS NOT NULL)
    UNION ALL SELECT 'first_doc', 6, true, EXISTS (SELECT 1 FROM invoices i WHERE i.tenant_id = p_tenant))
  SELECT jsonb_build_object(
    'steps', (SELECT jsonb_agg(jsonb_build_object('key', key, 'done', done) ORDER BY ord) FROM s WHERE applicable),
    'done', (SELECT count(*) FROM s WHERE applicable AND done),
    'total', (SELECT count(*) FROM s WHERE applicable),
    'dismissed', (SELECT c.setup_dismissed_at IS NOT NULL FROM c))
$f$;

CREATE OR REPLACE FUNCTION public.owner_setup_progress()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_t uuid;
BEGIN
  v_t := public.assert_company_access(NULL);
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  RETURN public._tenant_setup_steps(v_t) || jsonb_build_object('bot_ready', EXISTS (SELECT 1 FROM platform_telegram WHERE id = 1 AND ok_at IS NOT NULL),
    'group_linked', EXISTS (SELECT 1 FROM tenant_owner_contact WHERE tenant_id = v_t AND tg_group_chat_id IS NOT NULL));
END $f$;

CREATE OR REPLACE FUNCTION public.owner_setup_dismiss(p_hidden boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_t uuid;
BEGIN
  v_t := public.assert_company_access(NULL);
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  INSERT INTO tenant_owner_contact (tenant_id, setup_dismissed_at, updated_by) VALUES (v_t, CASE WHEN p_hidden THEN now() END, auth.uid())
  ON CONFLICT (tenant_id) DO UPDATE SET setup_dismissed_at = CASE WHEN p_hidden THEN now() END, updated_at = now(), updated_by = auth.uid();
  RETURN public.owner_setup_progress();
END $f$;

-- ---------------------------------------------------------------------------------------------------------- 5. platform page
CREATE OR REPLACE FUNCTION public.super_platform_overview()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'auth' AS $f$
DECLARE v_today date := (now() AT TIME ZONE 'Africa/Cairo')::date;
  v_month date := date_trunc('month', (now() AT TIME ZONE 'Africa/Cairo'))::date;
  v_month_start timestamptz := (v_month::timestamp AT TIME ZONE 'Africa/Cairo');
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'month_total', (SELECT coalesce(sum(amount), 0) FROM subscription_payments WHERE status = 'active' AND (paid_at AT TIME ZONE 'Africa/Cairo')::date >= v_month),
    'prev_month_total', (SELECT coalesce(sum(amount), 0) FROM subscription_payments WHERE status = 'active'
                          AND (paid_at AT TIME ZONE 'Africa/Cairo')::date >= (v_month - interval '1 month')::date AND (paid_at AT TIME ZONE 'Africa/Cairo')::date < v_month),
    'expected_monthly', (SELECT coalesce(round(sum(public.plan_cycle_price(s.plan_id, s.cycle) / CASE WHEN s.cycle = 'yearly' THEN 12 ELSE 1 END), 2), 0)
                          FROM tenant_subscriptions s JOIN tenants t ON t.id = s.tenant_id
                         WHERE NOT coalesce(t.is_test, false) AND NOT t.is_suspended AND NOT s.unlimited AND s.paid AND s.ends_on >= v_today AND s.cycle IN ('monthly', 'yearly')),
    'expiring_7', (SELECT count(*) FROM tenant_subscriptions s JOIN tenants t ON t.id = s.tenant_id
                    WHERE NOT coalesce(t.is_test, false) AND NOT s.unlimited AND s.ends_on BETWEEN v_today AND v_today + 7),
    'expired', (SELECT count(*) FROM tenant_subscriptions s JOIN tenants t ON t.id = s.tenant_id
                 WHERE NOT coalesce(t.is_test, false) AND NOT s.unlimited AND s.ends_on < v_today),
    'new_tenants_month', (SELECT count(*) FROM tenants WHERE NOT coalesce(is_test, false) AND created_at >= v_month_start),
    'pending_branch_requests', (SELECT count(*) FROM branch_limit_requests WHERE status = 'pending'),
    'chart', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'total',
                (SELECT coalesce(sum(p.amount), 0) FROM subscription_payments p WHERE p.status = 'active'
                  AND date_trunc('month', (p.paid_at AT TIME ZONE 'Africa/Cairo'))::date = m::date)) ORDER BY m), '[]'::jsonb)
                FROM generate_series((v_month - interval '11 months')::date, v_month, interval '1 month') m),
    'health', jsonb_build_object(
      'bot_ok_at', (SELECT ok_at FROM platform_telegram WHERE id = 1),
      'bot_error', (SELECT last_error FROM platform_telegram WHERE id = 1),
      'tg_waiting', (SELECT count(*) FROM tg_text_queue WHERE state = 'waiting') + (SELECT count(*) FROM tg_doc_queue WHERE state NOT IN ('sent', 'failed', 'skipped')),
      'tg_failed', (SELECT count(*) FROM tg_doc_queue WHERE state = 'failed') + (SELECT count(*) FROM tg_text_queue WHERE state = 'failed'),
      'last_daily_report', (SELECT max(sent_at) FROM daily_report_runs),
      'last_daily_error', (SELECT r.error FROM daily_report_runs r WHERE r.error IS NOT NULL ORDER BY r.day DESC LIMIT 1)),
    'tenants', (SELECT coalesce(jsonb_agg(x ORDER BY x->>'name'), '[]'::jsonb) FROM (
      SELECT jsonb_build_object(
        'id', t.id, 'name', t.name, 'slug', t.slug, 'is_suspended', t.is_suspended, 'is_test', coalesce(t.is_test, false), 'created_at', t.created_at,
        'plan', pp.name, 'cycle', s.cycle, 'ends_on', s.ends_on, 'unlimited', coalesce(s.unlimited, false),
        'days_left', CASE WHEN s.ends_on IS NULL OR s.unlimited THEN NULL ELSE s.ends_on - v_today END,
        'status', CASE WHEN s.tenant_id IS NULL THEN 'none' ELSE public.subscription_status(s.ends_on, s.grace_days, s.unlimited) END,
        'last_login', (SELECT max(u.last_sign_in_at) FROM profiles p JOIN auth.users u ON u.id = p.id
                        WHERE p.tenant_id = t.id AND NOT EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = p.id AND r.role = 'super_admin')),
        'users', (SELECT count(*) FROM profiles p WHERE p.tenant_id = t.id), 'max_users', coalesce(pp.max_users, t.max_users),
        'branches', (SELECT count(*) FROM branches b WHERE b.tenant_id = t.id AND NOT b.is_system), 'max_branches', t.max_branches,
        'tg_owner', c.tg_chat_id IS NOT NULL, 'tg_group', c.tg_group_chat_id IS NOT NULL,
        'tg_failed', (SELECT count(*) FROM tg_doc_queue q WHERE q.tenant_id = t.id AND q.state = 'failed'),
        'eta_error', (SELECT e.connection_error FROM eta_settings e WHERE e.tenant_id = t.id AND e.enabled AND e.connection_error IS NOT NULL),
        'setup', public._tenant_setup_steps(t.id)) x
        FROM tenants t LEFT JOIN tenant_subscriptions s ON s.tenant_id = t.id LEFT JOIN platform_plans pp ON pp.id = s.plan_id
        LEFT JOIN tenant_owner_contact c ON c.tenant_id = t.id) q));
END $f$;

-- ---------------------------------------------------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION public._tg_token_hash(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._platform_tenant() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._tg_company_link_new(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._tg_notify_owners(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._tg_notify_platform(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._tg_company_link_finish(text, bigint, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_bot_status(bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_bot_unlink(bigint, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._tenant_setup_steps(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_link_finish(text, bigint, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tg_bot_status(bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_bot_unlink(bigint, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_link_finish(text, bigint, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.tg_company_link_start() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.super_tg_company_link(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.owner_setup_progress() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.owner_setup_dismiss(boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.super_platform_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tg_company_link_start() TO authenticated;
GRANT EXECUTE ON FUNCTION public.super_tg_company_link(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.owner_setup_progress() TO authenticated;
GRANT EXECUTE ON FUNCTION public.owner_setup_dismiss(boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.super_platform_overview() TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('tg_company_link_start', '0402', 'company owner: one-use 24-hour Telegram link (QR) of his company'),
  ('super_tg_company_link', '0402', 'platform owner: the Telegram link (QR) of a company'),
  ('owner_setup_progress', '0402', 'company owner: «جهّز شركتك» steps'),
  ('owner_setup_dismiss', '0402', 'company owner: hide / show «جهّز شركتك»'),
  ('super_platform_overview', '0402', 'platform owner: subscriptions, usage (counts only, no money of companies), health')
ON CONFLICT (function_name) DO NOTHING;
