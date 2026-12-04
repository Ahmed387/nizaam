-- 0325 (owner 2026-12-04): (1) the 12 pages / keys and 2 services added since the plans (0239) reach the plan list, split by
-- importance (owner «ضيفهم انت وقسمهم حسب الاهمية … وانا ممكن اغير»); (2) «الأجهزة» — a company opens the system only on
-- its own devices (owner «الشركة دي تمتلك جهازين و ثلاثة حسابات … ميفتحش غير علي الجهازين دول … PC ولا موب …
-- انا كصاحب منصة احدد … ومش هينفع تغيرهم بعد ما تدخلهم … صاحب المنصة … يعدل ويحذف ويغير»):
--  * limits per plan (`platform_plans.max_pc / max_mobile`, NULL = بلا حد) and per company (`tenants.device_mode`:
--    'plan' = follow the plan, 'custom' = `device_pc / device_mobile`, 'unlimited'). A company with no subscription and
--    mode 'plan' is «لسه مش متحدد ليها» — open on any device, listed on the platform owner's page. A & N: unlimited.
--  * a device = one browser with a random secret (`tenant_devices.token_hash` = sha256 of it), kind 'pc' (computer /
--    laptop) or 'mobile' (phone / tablet). The company owner's FIRST device registers by itself (he is the first one in:
--    the platform owner hands him the account); employees can't open before it. Any other device of an employee waits
--    for the owner's «سجّله» (named, locked); the owner's own new device registers by itself while a place is free.
--    The owner never edits / removes a device: «طلب استبدال جهاز» goes to the platform owner, who approves with one
--    click (the old device is removed and its place frees), or edits / removes / changes kind himself.
--  * `device_check(token, kind, ua)` (every app open) ties the login session (JWT session_id) to the device
--    (`device_sessions`); for a limited company `assert_access` (every write RPC) refuses a session with no active
--    device, so a stolen password from another device writes nothing.

-- 1) plans: the missing features ------------------------------------------------------------------------------------
INSERT INTO public.platform_features (key, label, section, parent, sort, kind) VALUES
  ('stock_count',        'جرد المخزن',                         'العمليات', NULL, 9,   'page'),
  ('salaries',           'صرف المرتبات',                        'العمليات', NULL, 13,  'page'),
  ('doc_edit_sales',     'تعديل فواتير البيع (بأمر المالك)',     'العمليات', NULL, 18,  'page'),
  ('doc_edit_purchases', 'تعديل فواتير الشراء (بأمر المالك)',    'العمليات', NULL, 19,  'page'),
  ('doc_edit_returns',   'تعديل المرتجعات (بأمر المالك)',        'العمليات', NULL, 20,  'page'),
  ('sell_below_cost',    'البيع بأقل من سعر الشراء',            'العمليات', NULL, 21,  'page'),
  ('contact_opening',    'الرصيد الافتتاحي من نموذج الحساب',     'العمليات', NULL, 22,  'page'),
  ('treasury_balances',  'أرصدة الخزينة والأوعية',              'المالية',  NULL, 29,  'page'),
  ('vessel_counts',      'تسوية الوعاء (عدّ الأموال الفعلية)',    'المالية',  NULL, 30,  'page'),
  ('money_transfers',    'تحويل الأموال بين الفروع',            'المالية',  NULL, 30,  'page'),
  ('doc_edit_vouchers',  'تعديل السندات (بأمر المالك)',          'المالية',  NULL, 33,  'page'),
  ('voucher_category',   'تغيير تصنيف السند',                   'المالية',  NULL, 34,  'page'),
  ('svc.telegram_docs',  'إرسال المستندات لمجموعة تليجرام',      'خدمات',   NULL, 102, 'service'),
  ('svc.drive_backup',   'النسخة الاحتياطية على جوجل درايف',    'خدمات',   NULL, 103, 'service')
ON CONFLICT (key) DO NOTHING;

-- أساسي: what every shop needs (count, know its money, correct its own mistakes — closing these would block the owner too)
INSERT INTO public.platform_plan_features (plan_id, feature_key)
SELECT p.id, k FROM public.platform_plans p,
  unnest(ARRAY['stock_count', 'treasury_balances', 'vessel_counts', 'doc_edit_sales', 'doc_edit_purchases', 'doc_edit_returns',
               'doc_edit_vouchers', 'sell_below_cost']) k
 WHERE p.name IN ('أساسي', 'أعمال') AND NOT p.all_features
ON CONFLICT DO NOTHING;
-- أعمال: employees, several branches, accounting
INSERT INTO public.platform_plan_features (plan_id, feature_key)
SELECT p.id, k FROM public.platform_plans p,
  unnest(ARRAY['salaries', 'money_transfers', 'voucher_category', 'contact_opening', 'svc.telegram_docs']) k
 WHERE p.name = 'أعمال' AND NOT p.all_features
ON CONFLICT DO NOTHING;
-- «كل المميزات» plans: their feature rows follow the list
INSERT INTO public.platform_plan_features (plan_id, feature_key)
SELECT p.id, f.key FROM public.platform_plans p CROSS JOIN public.platform_features f WHERE p.all_features
ON CONFLICT DO NOTHING;

-- the two services are switched by the plan
CREATE OR REPLACE FUNCTION pg_temp.rep(src text, a text, b text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  IF position(a IN src) = 0 THEN RAISE EXCEPTION '0325: text not found: %', left(a, 120); END IF;
  RETURN replace(src, a, b);
END $$;
DO $m$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.tg_doc_enqueue_trg()'::regprocedure);
  d := pg_temp.rep(d, $a$WHERE s.tenant_id = (j->>'tenant_id')::uuid AND s.tg_docs_enabled AND c.tg_group_chat_id IS NOT NULL) THEN$a$,
                      $b$WHERE s.tenant_id = (j->>'tenant_id')::uuid AND s.tg_docs_enabled AND c.tg_group_chat_id IS NOT NULL)
       OR NOT public.tenant_feature_allowed((j->>'tenant_id')::uuid, 'svc.telegram_docs') THEN   -- 0325$b$);
  EXECUTE d;
  d := pg_get_functiondef('public.nizam_drive_tick()'::regprocedure);
  d := pg_temp.rep(d, $a$AND (sb.drive_sent_at IS NULL OR sb.drive_sent_at < now() - interval '10 minutes')$a$,
                      $b$AND (sb.drive_sent_at IS NULL OR sb.drive_sent_at < now() - interval '10 minutes')
       AND public.tenant_feature_allowed(sb.tenant_id, 'svc.drive_backup')   -- 0325$b$);
  EXECUTE d;
END $m$;

-- 2) devices: limits --------------------------------------------------------------------------------------------------
ALTER TABLE public.platform_plans ADD COLUMN IF NOT EXISTS max_pc int CHECK (max_pc IS NULL OR max_pc >= 0),
                                  ADD COLUMN IF NOT EXISTS max_mobile int CHECK (max_mobile IS NULL OR max_mobile >= 0);
COMMENT ON COLUMN public.platform_plans.max_pc IS '0325: computers / laptops a company on this plan may use (NULL = بلا حد)';
COMMENT ON COLUMN public.platform_plans.max_mobile IS '0325: phones / tablets a company on this plan may use (NULL = بلا حد)';
UPDATE public.platform_plans SET max_pc = 2,  max_mobile = 1 WHERE name = 'أساسي'  AND max_pc IS NULL AND max_mobile IS NULL;
UPDATE public.platform_plans SET max_pc = 5,  max_mobile = 3 WHERE name = 'أعمال'  AND max_pc IS NULL AND max_mobile IS NULL;
UPDATE public.platform_plans SET max_pc = 10, max_mobile = 5 WHERE name = 'احترافي' AND max_pc IS NULL AND max_mobile IS NULL;

ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS device_mode text NOT NULL DEFAULT 'plan' CHECK (device_mode IN ('plan', 'custom', 'unlimited')),
                           ADD COLUMN IF NOT EXISTS device_pc int CHECK (device_pc IS NULL OR device_pc >= 0),
                           ADD COLUMN IF NOT EXISTS device_mobile int CHECK (device_mobile IS NULL OR device_mobile >= 0);
-- A & N (the platform owner's own company, owner 2026-12-04 «ليهم كل الصلاحيات مفتوحة وعدد لا نهائي من الاجهزة»)
UPDATE public.tenants SET device_mode = 'unlimited' WHERE name = 'A & N';
-- only the platform owner changes them
CREATE OR REPLACE FUNCTION public.a0_guard_tenant_devices_cols()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF (NEW.device_mode, NEW.device_pc, NEW.device_mobile) IS DISTINCT FROM (OLD.device_mode, OLD.device_pc, OLD.device_mobile)
     AND auth.uid() IS NOT NULL AND NOT public.is_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'عدد الأجهزة يحدده صاحب المنصة فقط' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS a0_guard_tenant_devices_cols ON public.tenants;
CREATE TRIGGER a0_guard_tenant_devices_cols BEFORE UPDATE ON public.tenants FOR EACH ROW EXECUTE FUNCTION public.a0_guard_tenant_devices_cols();

/** {mode: 'unlimited' | 'open' (not set) | 'limited', pc, mobile, source: 'company' | 'plan' | 'none', plan} */
CREATE OR REPLACE FUNCTION public.tenant_device_limits(p_tenant uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT CASE
    WHEN t.device_mode = 'unlimited' THEN jsonb_build_object('mode', 'unlimited', 'source', 'company')
    WHEN t.device_mode = 'custom' THEN jsonb_build_object('mode', CASE WHEN t.device_pc IS NULL AND t.device_mobile IS NULL THEN 'unlimited' ELSE 'limited' END,
                                                         'pc', t.device_pc, 'mobile', t.device_mobile, 'source', 'company')
    WHEN s.tenant_id IS NULL THEN jsonb_build_object('mode', 'open', 'source', 'none')
    WHEN s.unlimited OR (p.max_pc IS NULL AND p.max_mobile IS NULL) THEN jsonb_build_object('mode', 'unlimited', 'source', 'plan', 'plan', p.name)
    ELSE jsonb_build_object('mode', 'limited', 'pc', p.max_pc, 'mobile', p.max_mobile, 'source', 'plan', 'plan', p.name)
  END
  FROM public.tenants t
  LEFT JOIN public.tenant_subscriptions s ON s.tenant_id = t.id
  LEFT JOIN public.platform_plans p ON p.id = s.plan_id
  WHERE t.id = p_tenant;
$f$;

-- 3) devices: tables ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tenant_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('pc', 'mobile')),
  name text,
  token_hash text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('active', 'pending', 'rejected', 'removed')),
  is_owner_device boolean NOT NULL DEFAULT false,
  user_agent text,
  requested_by uuid, requested_by_name text, requested_branch text,
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz, approved_by uuid,
  removed_at timestamptz, removed_by uuid, removed_reason text,
  last_seen_at timestamptz, last_user_id uuid, last_user_name text
);
CREATE UNIQUE INDEX IF NOT EXISTS tenant_devices_live_token ON public.tenant_devices (tenant_id, token_hash) WHERE status IN ('active', 'pending');
CREATE INDEX IF NOT EXISTS tenant_devices_tenant ON public.tenant_devices (tenant_id, status);
COMMENT ON TABLE public.tenant_devices IS '0325: a company''s devices (one browser each, sha256 of its secret). Written only by the device_* / super_device_* functions; never deleted (removed = status).';

CREATE TABLE IF NOT EXISTS public.device_sessions (
  session_id text PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES public.tenant_devices(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS device_sessions_device ON public.device_sessions (device_id);
COMMENT ON TABLE public.device_sessions IS '0325: login session (JWT session_id) → the company device it was opened on; read by device_session_ok.';

CREATE TABLE IF NOT EXISTS public.device_replace_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES public.tenant_devices(id) ON DELETE CASCADE,
  reason text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_by uuid, requested_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz, decided_by uuid, decision_note text
);
CREATE UNIQUE INDEX IF NOT EXISTS device_replace_one_pending ON public.device_replace_requests (device_id) WHERE status = 'pending';

ALTER TABLE public.tenant_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_replace_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tenant_devices, public.device_sessions, public.device_replace_requests FROM PUBLIC, anon, authenticated;

-- 4) devices: the check -----------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._device_kind_label(k text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
  SELECT CASE k WHEN 'pc' THEN 'كمبيوتر' ELSE 'موبايل' END $f$;

/** Every write RPC (through assert_access): in a limited company the login session must be tied to an active device. */
CREATE OR REPLACE FUNCTION public.device_session_ok()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT auth.uid() IS NULL OR public.is_super_admin(auth.uid())
      OR coalesce(public.tenant_device_limits(public.current_tenant_id())->>'mode', 'open') <> 'limited'
      OR EXISTS (SELECT 1 FROM public.device_sessions ds JOIN public.tenant_devices d ON d.id = ds.device_id
                  WHERE ds.session_id = coalesce(auth.jwt()->>'session_id', '-') AND ds.user_id = auth.uid()
                    AND d.status = 'active' AND d.tenant_id = public.current_tenant_id());
$f$;

CREATE OR REPLACE FUNCTION public.device_check(p_token text, p_kind text, p_ua text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_uid uuid := auth.uid(); v_t uuid := public.current_tenant_id(); v_lim jsonb; v_hash text; d record;
  v_kind text := CASE WHEN p_kind = 'pc' THEN 'pc' ELSE 'mobile' END; v_owner boolean; v_name text; v_limit int; v_used int;
  v_sess text := auth.jwt()->>'session_id'; v_branch text; v_id uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول' USING ERRCODE = '42501'; END IF;
  IF public.is_super_admin(v_uid) OR v_t IS NULL THEN RETURN jsonb_build_object('state', 'ok', 'mode', 'unlimited'); END IF;
  v_lim := public.tenant_device_limits(v_t);
  IF v_lim->>'mode' <> 'limited' THEN RETURN jsonb_build_object('state', 'ok', 'mode', v_lim->>'mode'); END IF;
  IF coalesce(length(p_token), 0) < 32 THEN RAISE EXCEPTION 'رمز الجهاز غير صالح'; END IF;
  v_hash := encode(extensions.digest(p_token, 'sha256'), 'hex');
  v_owner := public.is_owner(v_uid);
  SELECT coalesce(nullif(name, ''), username, 'مستخدم') INTO v_name FROM public.profiles WHERE id = v_uid;

  SELECT * INTO d FROM public.tenant_devices WHERE tenant_id = v_t AND token_hash = v_hash AND status IN ('active', 'pending');
  IF FOUND AND d.status = 'active' THEN
    UPDATE public.tenant_devices SET last_seen_at = now(), last_user_id = v_uid, last_user_name = v_name WHERE id = d.id;
    IF v_sess IS NOT NULL THEN
      INSERT INTO public.device_sessions (session_id, tenant_id, device_id, user_id) VALUES (v_sess, v_t, d.id, v_uid)
      ON CONFLICT (session_id) DO UPDATE SET device_id = EXCLUDED.device_id, user_id = EXCLUDED.user_id, tenant_id = EXCLUDED.tenant_id;
    END IF;
    RETURN jsonb_build_object('state', 'ok', 'mode', 'limited', 'device', d.name, 'kind', d.kind);
  END IF;
  IF FOUND AND d.status = 'pending' THEN
    RETURN jsonb_build_object('state', 'pending', 'kind', d.kind, 'since', d.created_at);
  END IF;
  IF EXISTS (SELECT 1 FROM public.tenant_devices WHERE tenant_id = v_t AND token_hash = v_hash AND status = 'rejected'
              AND created_at > now() - interval '1 day') THEN
    RETURN jsonb_build_object('state', 'blocked', 'reason', 'rejected');
  END IF;

  -- a new device
  v_limit := nullif(v_lim->>v_kind, '')::int;
  SELECT count(*) INTO v_used FROM public.tenant_devices WHERE tenant_id = v_t AND kind = v_kind AND status = 'active';
  IF NOT EXISTS (SELECT 1 FROM public.tenant_devices WHERE tenant_id = v_t AND status = 'active') AND NOT v_owner THEN
    RETURN jsonb_build_object('state', 'blocked', 'reason', 'owner_first');
  END IF;
  IF v_limit IS NOT NULL AND v_used >= v_limit THEN
    RETURN jsonb_build_object('state', 'blocked', 'reason', 'full', 'kind', v_kind, 'limit', v_limit);
  END IF;

  IF v_owner THEN
    -- the owner's devices register by themselves (the first one always is his)
    INSERT INTO public.tenant_devices (tenant_id, kind, name, token_hash, status, is_owner_device, user_agent, requested_by,
                                       requested_by_name, approved_at, approved_by, last_seen_at, last_user_id, last_user_name)
    VALUES (v_t, v_kind, 'جهاز المالك — ' || public._device_kind_label(v_kind)
              || CASE WHEN v_used > 0 THEN ' ' || (v_used + 1) ELSE '' END,
            v_hash, 'active', NOT EXISTS (SELECT 1 FROM public.tenant_devices WHERE tenant_id = v_t AND status = 'active'),
            left(p_ua, 300), v_uid, v_name, now(), v_uid, now(), v_uid, v_name)
    RETURNING id INTO v_id;
    IF v_sess IS NOT NULL THEN
      INSERT INTO public.device_sessions (session_id, tenant_id, device_id, user_id) VALUES (v_sess, v_t, v_id, v_uid)
      ON CONFLICT (session_id) DO UPDATE SET device_id = EXCLUDED.device_id, user_id = EXCLUDED.user_id, tenant_id = EXCLUDED.tenant_id;
    END IF;
    RETURN jsonb_build_object('state', 'ok', 'mode', 'limited', 'registered', true, 'kind', v_kind);
  END IF;

  SELECT b.name INTO v_branch FROM public.branch_users ub JOIN public.branches b ON b.id = ub.branch_id WHERE ub.user_id = v_uid LIMIT 1;
  INSERT INTO public.tenant_devices (tenant_id, kind, token_hash, status, user_agent, requested_by, requested_by_name, requested_branch)
  VALUES (v_t, v_kind, v_hash, 'pending', left(p_ua, 300), v_uid, v_name, v_branch)
  RETURNING id INTO v_id;
  INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  SELECT DISTINCT v_t, ur.user_id, 'جهاز جديد يطلب الدخول',
         v_name || ' يحاول الدخول من ' || public._device_kind_label(v_kind) || ' جديد' || coalesce(' — ' || v_branch, '') || '. سجِّله أو ارفضه.',
         'device_request', '/admin/settings?tab=devices', 'tenant_devices', v_id
    FROM public.user_roles ur WHERE ur.tenant_id = v_t AND ur.role = 'owner';
  RETURN jsonb_build_object('state', 'pending', 'kind', v_kind, 'new', true);
END $f$;

-- 5) devices: the company owner ----------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_devices(p_token text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_t uuid := public.current_tenant_id(); v_hash text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  IF coalesce(length(p_token), 0) >= 32 THEN v_hash := encode(extensions.digest(p_token, 'sha256'), 'hex'); END IF;
  RETURN jsonb_build_object(
    'limits', public.tenant_device_limits(v_t),
    'used', jsonb_build_object(
      'pc', (SELECT count(*) FROM tenant_devices WHERE tenant_id = v_t AND status = 'active' AND kind = 'pc'),
      'mobile', (SELECT count(*) FROM tenant_devices WHERE tenant_id = v_t AND status = 'active' AND kind = 'mobile')),
    'devices', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', d.id, 'kind', d.kind, 'name', d.name, 'status', d.status, 'is_owner_device', d.is_owner_device,
        'requested_by_name', d.requested_by_name, 'requested_branch', d.requested_branch, 'created_at', d.created_at,
        'approved_at', d.approved_at, 'last_seen_at', d.last_seen_at, 'last_user_name', d.last_user_name, 'user_agent', d.user_agent,
        'this_device', d.token_hash = v_hash,
        'replace_pending', EXISTS (SELECT 1 FROM device_replace_requests r WHERE r.device_id = d.id AND r.status = 'pending'))
        ORDER BY d.status = 'pending' DESC, d.approved_at NULLS LAST, d.created_at), '[]'::jsonb)
      FROM tenant_devices d WHERE d.tenant_id = v_t AND (d.status IN ('active', 'pending')
                                                         OR (d.status = 'rejected' AND d.created_at > now() - interval '7 days'))),
    'replace_requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'device', d.name, 'status', r.status, 'reason', r.reason,
        'created_at', r.created_at, 'decided_at', r.decided_at, 'note', r.decision_note) ORDER BY r.created_at DESC), '[]'::jsonb)
      FROM device_replace_requests r JOIN tenant_devices d ON d.id = r.device_id
     WHERE r.tenant_id = v_t AND r.created_at > now() - interval '30 days'));
END $f$;

CREATE OR REPLACE FUNCTION public.device_decide(p_device uuid, p_action text, p_name text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE d record; v_lim jsonb; v_limit int; v_used int;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  SELECT * INTO d FROM tenant_devices WHERE id = p_device AND tenant_id = public.current_tenant_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الجهاز غير موجود'; END IF;
  IF d.status <> 'pending' THEN RAISE EXCEPTION 'سبق تسجيل هذا الجهاز أو رفضه — لا يغيّره إلا صاحب المنصة'; END IF;
  IF p_action = 'reject' THEN
    UPDATE tenant_devices SET status = 'rejected', approved_by = auth.uid(), approved_at = now() WHERE id = d.id;
    RETURN jsonb_build_object('ok', true, 'status', 'rejected');
  END IF;
  IF p_action <> 'approve' THEN RAISE EXCEPTION 'اختيار غير معروف'; END IF;
  IF nullif(btrim(p_name), '') IS NULL THEN RAISE EXCEPTION 'اكتب اسماً للجهاز (مثلاً: كاشير سكة)'; END IF;
  v_lim := public.tenant_device_limits(d.tenant_id);
  v_limit := nullif(v_lim->>d.kind, '')::int;
  SELECT count(*) INTO v_used FROM tenant_devices WHERE tenant_id = d.tenant_id AND kind = d.kind AND status = 'active';
  IF v_lim->>'mode' = 'limited' AND v_limit IS NOT NULL AND v_used >= v_limit THEN
    RAISE EXCEPTION 'أجهزة ال% مكتملة (% من %) — اطلب استبدال جهاز من صاحب المنصة', public._device_kind_label(d.kind), v_used, v_limit;
  END IF;
  UPDATE tenant_devices SET status = 'active', name = left(btrim(p_name), 60), approved_at = now(), approved_by = auth.uid() WHERE id = d.id;
  INSERT INTO notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  VALUES (d.tenant_id, d.requested_by, 'تم تسجيل جهازك', 'سجَّل صاحب الشركة الجهاز باسم «' || left(btrim(p_name), 60) || '» — افتح النظام مرة أخرى.',
          'device_approved', '/', 'tenant_devices', d.id);
  RETURN jsonb_build_object('ok', true, 'status', 'active');
END $f$;

CREATE OR REPLACE FUNCTION public.device_replace_request(p_device uuid, p_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE d record; v_id uuid; v_name text; v_company text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  SELECT * INTO d FROM tenant_devices WHERE id = p_device AND tenant_id = public.current_tenant_id() AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'الجهاز غير موجود'; END IF;
  IF EXISTS (SELECT 1 FROM device_replace_requests WHERE device_id = d.id AND status = 'pending') THEN
    RAISE EXCEPTION 'يوجد طلب استبدال لهذا الجهاز بانتظار صاحب المنصة';
  END IF;
  SELECT coalesce(nullif(name, ''), username, 'صاحب الشركة') INTO v_name FROM profiles WHERE id = auth.uid();
  SELECT name INTO v_company FROM tenants WHERE id = d.tenant_id;
  INSERT INTO device_replace_requests (tenant_id, device_id, reason, requested_by, requested_by_name)
  VALUES (d.tenant_id, d.id, nullif(btrim(p_reason), ''), auth.uid(), v_name) RETURNING id INTO v_id;
  INSERT INTO notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  SELECT d.tenant_id, ur.user_id, 'طلب استبدال جهاز — ' || coalesce(v_company, ''),
         v_name || ' يطلب استبدال «' || coalesce(d.name, 'جهاز') || '»' || coalesce(' — السبب: ' || nullif(btrim(p_reason), ''), ''),
         'device_replace', '/super/tenants/' || d.tenant_id || '#devices', 'device_replace_requests', v_id
    FROM user_roles ur WHERE ur.role = 'super_admin';
  RETURN v_id;
END $f$;

-- the replace request crosses companies (like branch_limit_requests, 0110)
DO $m$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.guard_notification_insert()'::regprocedure);
  d := pg_temp.rep(d, $a$           AND NEW.related_entity = 'branch_limit_requests'
           AND EXISTS (SELECT 1 FROM public.branch_limit_requests q
                        WHERE q.id = NEW.related_entity_id
                          AND q.tenant_id = v_caller_tenant
                          AND q.status = 'pending')$a$,
                      $b$           AND ((NEW.related_entity = 'branch_limit_requests'
           AND EXISTS (SELECT 1 FROM public.branch_limit_requests q
                        WHERE q.id = NEW.related_entity_id
                          AND q.tenant_id = v_caller_tenant
                          AND q.status = 'pending'))
             -- 0325: «طلب استبدال جهاز» from the company owner
             OR (NEW.related_entity = 'device_replace_requests' AND public.is_owner(v_caller)
                 AND EXISTS (SELECT 1 FROM public.device_replace_requests q
                              WHERE q.id = NEW.related_entity_id AND q.tenant_id = v_caller_tenant AND q.status = 'pending')))$b$);
  d := pg_temp.rep(d, $a$           AND public.is_admin(v_caller)
           AND ((NEW.related_entity$a$, $b$           AND (public.is_admin(v_caller) OR public.is_owner(v_caller))
           AND ((NEW.related_entity$b$);
  EXECUTE d;

  -- every write: the session must be on a company device (limited companies only)
  d := pg_get_functiondef('public.assert_access(uuid,text)'::regprocedure);
  d := pg_temp.rep(d, $a$    IF v_paused THEN$a$,
                      $b$    IF NOT public.device_session_ok() THEN   -- 0325
      RAISE EXCEPTION 'هذا الجهاز ليس من أجهزة الشركة — افتح النظام من جهاز مسجَّل' USING ERRCODE = '42501';
    END IF;
    IF v_paused THEN$b$);
  EXECUTE d;
END $m$;

-- 6) devices: the platform owner ---------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.super_tenant_devices(p_tenant uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'mode', (SELECT device_mode FROM tenants WHERE id = p_tenant),
    'pc', (SELECT device_pc FROM tenants WHERE id = p_tenant),
    'mobile', (SELECT device_mobile FROM tenants WHERE id = p_tenant),
    'limits', public.tenant_device_limits(p_tenant),
    'used', jsonb_build_object(
      'pc', (SELECT count(*) FROM tenant_devices WHERE tenant_id = p_tenant AND status = 'active' AND kind = 'pc'),
      'mobile', (SELECT count(*) FROM tenant_devices WHERE tenant_id = p_tenant AND status = 'active' AND kind = 'mobile')),
    'devices', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', d.id, 'kind', d.kind, 'name', d.name, 'status', d.status, 'is_owner_device', d.is_owner_device,
        'requested_by_name', d.requested_by_name, 'requested_branch', d.requested_branch, 'created_at', d.created_at,
        'approved_at', d.approved_at, 'last_seen_at', d.last_seen_at, 'last_user_name', d.last_user_name, 'user_agent', d.user_agent,
        'removed_at', d.removed_at, 'removed_reason', d.removed_reason)
        ORDER BY d.status = 'active' DESC, d.status = 'pending' DESC, d.approved_at NULLS LAST, d.created_at DESC), '[]'::jsonb)
      FROM tenant_devices d WHERE d.tenant_id = p_tenant AND (d.status IN ('active', 'pending') OR d.created_at > now() - interval '60 days')),
    'replace_requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'device_id', r.device_id, 'device', d.name, 'kind', d.kind,
        'status', r.status, 'reason', r.reason, 'by', r.requested_by_name, 'created_at', r.created_at, 'decided_at', r.decided_at)
        ORDER BY r.status = 'pending' DESC, r.created_at DESC), '[]'::jsonb)
      FROM device_replace_requests r JOIN tenant_devices d ON d.id = r.device_id WHERE r.tenant_id = p_tenant));
END $f$;

CREATE OR REPLACE FUNCTION public.super_set_device_limits(p_tenant uuid, p_mode text, p_pc int, p_mobile int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  IF p_mode NOT IN ('plan', 'custom', 'unlimited') THEN RAISE EXCEPTION 'اختيار غير معروف'; END IF;
  IF p_mode = 'custom' AND (coalesce(p_pc, 0) < 0 OR coalesce(p_mobile, 0) < 0 OR coalesce(p_pc, 0) + coalesce(p_mobile, 0) < 1) THEN
    RAISE EXCEPTION 'حدِّد جهازاً واحداً على الأقل (كمبيوتر أو موبايل)';
  END IF;
  UPDATE tenants SET device_mode = p_mode,
         device_pc = CASE WHEN p_mode = 'custom' THEN coalesce(p_pc, 0) END,
         device_mobile = CASE WHEN p_mode = 'custom' THEN coalesce(p_mobile, 0) END
   WHERE id = p_tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'الشركة غير موجودة'; END IF;
  RETURN public.tenant_device_limits(p_tenant);
END $f$;

CREATE OR REPLACE FUNCTION public.super_device_edit(p_device uuid, p_name text, p_kind text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  IF p_kind NOT IN ('pc', 'mobile') THEN RAISE EXCEPTION 'النوع كمبيوتر أو موبايل'; END IF;
  UPDATE tenant_devices SET name = coalesce(left(nullif(btrim(p_name), ''), 60), name), kind = p_kind WHERE id = p_device;
  IF NOT FOUND THEN RAISE EXCEPTION 'الجهاز غير موجود'; END IF;
END $f$;

/** remove a device (its place frees; its sessions stop writing at once) — also approves its pending replace request */
CREATE OR REPLACE FUNCTION public.super_device_remove(p_device uuid, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE d record;
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  SELECT * INTO d FROM tenant_devices WHERE id = p_device FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الجهاز غير موجود'; END IF;
  UPDATE tenant_devices SET status = 'removed', removed_at = now(), removed_by = auth.uid(), removed_reason = nullif(btrim(p_reason), '')
   WHERE id = d.id;
  DELETE FROM device_sessions WHERE device_id = d.id;
  UPDATE device_replace_requests SET status = 'approved', decided_at = now(), decided_by = auth.uid(), decision_note = nullif(btrim(p_reason), '')
   WHERE device_id = d.id AND status = 'pending';
  INSERT INTO notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  SELECT d.tenant_id, ur.user_id, 'أُزيل جهاز من أجهزة الشركة',
         '«' || coalesce(d.name, 'جهاز') || '» أُزيل وأصبح مكانه فارغاً، وعندما يفتح الجهاز الجديد يصلك طلب لتسجيله.',
         'device_removed', '/admin/settings?tab=devices', 'tenant_devices', d.id
    FROM user_roles ur WHERE ur.tenant_id = d.tenant_id AND ur.role = 'owner';
END $f$;

CREATE OR REPLACE FUNCTION public.super_device_replace_reject(p_request uuid, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE r record;
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  UPDATE device_replace_requests SET status = 'rejected', decided_at = now(), decided_by = auth.uid(), decision_note = nullif(btrim(p_note), '')
   WHERE id = p_request AND status = 'pending' RETURNING * INTO r;
  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود أو سبق البت فيه'; END IF;
  INSERT INTO notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  SELECT r.tenant_id, ur.user_id, 'رُفض طلب استبدال الجهاز', coalesce(nullif(btrim(p_note), ''), 'تواصل مع صاحب المنصة للتفاصيل.'),
         'device_replace_rejected', '/admin/settings?tab=devices', 'device_replace_requests', r.id
    FROM user_roles ur WHERE ur.tenant_id = r.tenant_id AND ur.role = 'owner';
END $f$;

/** companies whose devices are not decided yet (no subscription, company mode «حسب الخطة») — the platform owner's warning */
CREATE OR REPLACE FUNCTION public.super_devices_unset()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'لإدارة المنصة فقط' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) ORDER BY t.name), '[]'::jsonb)
            FROM tenants t WHERE NOT coalesce(t.is_test, false) AND public.tenant_device_limits(t.id)->>'mode' = 'open');
END $f$;

-- plans carry the device limits
DO $m$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.super_plan_save(jsonb)'::regprocedure);
  d := pg_temp.rep(d, $a$     max_invoices_month = NULLIF(p->>'max_invoices_month', '')::int,$a$,
                      $b$     max_invoices_month = NULLIF(p->>'max_invoices_month', '')::int,
     max_pc = CASE WHEN p ? 'max_pc' THEN NULLIF(p->>'max_pc', '')::int ELSE max_pc END,              -- 0325
     max_mobile = CASE WHEN p ? 'max_mobile' THEN NULLIF(p->>'max_mobile', '')::int ELSE max_mobile END,$b$);
  d := pg_temp.rep(d, $a$  IF v_id IS NULL THEN
    INSERT INTO platform_plans$a$, $b$  IF coalesce(NULLIF(p->>'max_pc', '')::int, 0) < 0 OR coalesce(NULLIF(p->>'max_mobile', '')::int, 0) < 0 THEN
    RAISE EXCEPTION 'عدد الأجهزة لا يمكن أن يكون سالباً';
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO platform_plans$b$);
  EXECUTE d;
  d := pg_get_functiondef('public.super_plans_list()'::regprocedure);
  d := pg_temp.rep(d, $a$'max_invoices_month', p.max_invoices_month,$a$,
                      $b$'max_invoices_month', p.max_invoices_month, 'max_pc', p.max_pc, 'max_mobile', p.max_mobile,$b$);
  EXECUTE d;
END $m$;

-- 7) grants -----------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.tenant_device_limits(uuid), public.device_session_ok(), public._device_kind_label(text),
  public.a0_guard_tenant_devices_cols() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.device_session_ok() TO authenticated;
REVOKE ALL ON FUNCTION public.device_check(text, text, text), public.my_devices(text), public.device_decide(uuid, text, text),
  public.device_replace_request(uuid, text), public.super_tenant_devices(uuid), public.super_set_device_limits(uuid, text, int, int),
  public.super_device_edit(uuid, text, text), public.super_device_remove(uuid, text), public.super_device_replace_reject(uuid, text),
  public.super_devices_unset() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.device_check(text, text, text), public.my_devices(text), public.device_decide(uuid, text, text),
  public.device_replace_request(uuid, text), public.super_tenant_devices(uuid), public.super_set_device_limits(uuid, text, int, int),
  public.super_device_edit(uuid, text, text), public.super_device_remove(uuid, text), public.super_device_replace_reject(uuid, text),
  public.super_devices_unset() TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('device_check', '0325', 'every app open: is this browser a company device'),
  ('device_session_ok', '0325', 'read by assert_access; harmless boolean'),
  ('my_devices', '0325', 'company owner: his devices'),
  ('device_decide', '0325', 'company owner: register / reject a waiting device'),
  ('device_replace_request', '0325', 'company owner: ask the platform owner to replace a device'),
  ('super_tenant_devices', '0325', 'platform owner'), ('super_set_device_limits', '0325', 'platform owner'),
  ('super_device_edit', '0325', 'platform owner'), ('super_device_remove', '0325', 'platform owner'),
  ('super_device_replace_reject', '0325', 'platform owner'), ('super_devices_unset', '0325', 'platform owner')
ON CONFLICT (function_name) DO NOTHING;
