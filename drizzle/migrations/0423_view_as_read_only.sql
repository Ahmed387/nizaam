-- 0423 «اكشف حساب» (owner 2026-12-19: «زرار اكشف حساب "اسم العميل" زى اظبط الصفحة … ادخل عند محمد طه كانى فاتح
-- حسابه عشان اشوف واجرب اية اللى ظاهر واية اللى يقدر يعمله»; card answer «تتفرج بس وتقولك يقدر ولا لأ»):
-- the owner / an admin sees the whole app with an employee's roles, branches and permissions (done in the browser,
-- AuthContext), and NOTHING he clicks is written while it lasts: every API request of the viewer runs in a READ ONLY
-- transaction (PostgREST pre-request hook), so a button that reaches the server is refused with SQLSTATE 25006 and the
-- screen says «يقدر يعمل الخطوة دي — ماتنفذتش لأنك في وضع الكشف». Reads (also read RPCs, temp tables) work as usual.
--   view_as_start(target)  owner: anybody of his company but the owner / a super admin; admin: not another admin / owner.
--                          One row per viewer, 3 hours, written to audit_log (source 'server').
--   view_as_stop()         ends it (also logged). my_view_as() → the running one, so every tab / reload follows.
--   nizam_pre_request()    runs before EVERY API request: a primary-key lookup; never raises (any error → nothing).

CREATE TABLE IF NOT EXISTS public.view_as_sessions (
  viewer     uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  target     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id  uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
ALTER TABLE public.view_as_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.view_as_sessions FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.nizam_pre_request()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_uid uuid; v_lock boolean := false;
BEGIN
  -- decide inside a guarded block (never raises); switch OUTSIDE it: a subtransaction (the EXCEPTION block) puts
  -- transaction_read_only back when it ends, and a function with a SET clause would too — so neither here
  BEGIN
    IF coalesce(current_setting('request.path', true), '') NOT IN ('/rpc/view_as_stop', '/rpc/view_as_start', '/rpc/my_view_as') THEN
      v_uid := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub';
      v_lock := v_uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.view_as_sessions s WHERE s.viewer = v_uid AND s.expires_at > pg_catalog.now());
    END IF;
  EXCEPTION WHEN others THEN
    v_lock := false;
  END;
  IF v_lock THEN
    PERFORM pg_catalog.set_config('transaction_read_only', 'on', true);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.nizam_pre_request() FROM public;
GRANT EXECUTE ON FUNCTION public.nizam_pre_request() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.view_as_start(p_target uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_name text;
  v_tname text;
  v_me_owner boolean;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'سجل الدخول الأول' USING ERRCODE = '42501'; END IF;
  SELECT tenant_id, name INTO v_tenant, v_name FROM public.profiles WHERE id = v_uid;
  v_me_owner := public.is_owner(v_uid);
  IF NOT (v_me_owner OR public.is_admin(v_uid)) THEN
    RAISE EXCEPTION '«اكشف حساب» للمالك والمدير بس' USING ERRCODE = '42501';
  END IF;
  IF p_target IS NULL OR p_target = v_uid THEN RAISE EXCEPTION 'اختار موظف تاني' USING ERRCODE = '22023'; END IF;
  SELECT name INTO v_tname FROM public.profiles WHERE id = p_target AND tenant_id = v_tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'الموظف ده مش في شركتك' USING ERRCODE = '42501'; END IF;
  IF public.is_owner(p_target) OR public.has_role(p_target, 'super_admin'::app_role) THEN
    RAISE EXCEPTION 'مينفعش تكشف حساب صاحب الشركة' USING ERRCODE = '42501';
  END IF;
  IF NOT v_me_owner AND public.is_admin(p_target) THEN
    RAISE EXCEPTION 'حساب مدير تاني يكشفه المالك بس' USING ERRCODE = '42501';
  END IF;
  -- never start without the server lock: without it a click could really write
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_db_role_setting s JOIN pg_catalog.pg_roles r ON r.oid = s.setrole
                  WHERE r.rolname = 'authenticator' AND 'pgrst.db_pre_request=public.nizam_pre_request' = ANY (s.setconfig)) THEN
    RAISE EXCEPTION 'قفل «للمشاهدة بس» على السيرفر لسه مش متفعل — «اكشف حساب» مش هيشتغل قبله' USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.view_as_sessions (viewer, target, tenant_id, started_at, expires_at)
  VALUES (v_uid, p_target, v_tenant, now(), now() + interval '3 hours')
  ON CONFLICT (viewer) DO UPDATE SET target = EXCLUDED.target, tenant_id = EXCLUDED.tenant_id,
    started_at = EXCLUDED.started_at, expires_at = EXCLUDED.expires_at;

  INSERT INTO public.audit_log (user_id, user_name, tenant_id, action, entity, entity_id, details, source)
  VALUES (v_uid, coalesce(nullif(v_name, ''), 'مستخدم'), v_tenant, 'VIEW_AS_START', 'view_as', p_target::text,
          jsonb_build_object('target_name', v_tname), 'server');

  RETURN jsonb_build_object('target', p_target, 'name', v_tname, 'expires_at', now() + interval '3 hours');
END $$;

CREATE OR REPLACE FUNCTION public.view_as_stop()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := auth.uid(); v_row public.view_as_sessions; v_name text;
BEGIN
  DELETE FROM public.view_as_sessions WHERE viewer = v_uid RETURNING * INTO v_row;
  IF v_row.viewer IS NOT NULL THEN
    SELECT name INTO v_name FROM public.profiles WHERE id = v_uid;
    INSERT INTO public.audit_log (user_id, user_name, tenant_id, action, entity, entity_id, details, source)
    VALUES (v_uid, coalesce(nullif(v_name, ''), 'مستخدم'), v_row.tenant_id, 'VIEW_AS_STOP', 'view_as', v_row.target::text,
            jsonb_build_object('started_at', v_row.started_at), 'server');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.my_view_as()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('target', s.target, 'name', p.name, 'expires_at', s.expires_at)
    FROM public.view_as_sessions s LEFT JOIN public.profiles p ON p.id = s.target
   WHERE s.viewer = auth.uid() AND s.expires_at > now()
$$;

REVOKE ALL ON FUNCTION public.view_as_start(uuid), public.view_as_stop(), public.my_view_as() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.view_as_start(uuid), public.view_as_stop(), public.my_view_as() TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note)
SELECT f, '0423', '«اكشف حساب»' FROM unnest(ARRAY['view_as_start', 'view_as_stop', 'my_view_as', 'nizam_pre_request']) f
ON CONFLICT DO NOTHING;

-- APPLIED 2026-12-19 up to here. The hook below waits for the owner's word (auto mode stopped it as a production change);
-- until it runs, view_as_start refuses (55000) so the mode can never start without the server lock.
-- the hook itself (PostgREST reads it on «reload config»)
ALTER ROLE authenticator SET pgrst.db_pre_request TO 'public.nizam_pre_request';
NOTIFY pgrst, 'reload config';
