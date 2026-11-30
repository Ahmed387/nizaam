-- 0306 (owner 2026-11-30 «نفذ البديل»): the free-plan replacement for the Password Verification hook (Team plan only).
--  a) A suspended account (login_account_state = 'suspended' / 'company_suspended') is BANNED in Supabase Auth itself
--     (auth.users.banned_until = 2999-12-31, our marker) and its open sessions end — so it gets no token from our screen
--     NOR from Supabase directly. Back to 'ok' → the marker is removed (a ban with another date is never touched).
--     Kept in step by triggers on profiles / employees / partner_users / user_roles / tenants; never blocks the change.
--     Example: «محمد» (cashier) is stopped on Sunday → banned at once; his open session ends; reactivated → unbanned.
--  b) `hook_custom_access_token` — set in Supabase → Authentication → Hooks → «Customize Access Token»: every token
--     (sign-in AND refresh) of a suspended account is refused with the Arabic reason; a password sign-in of an email that
--     is locked for wrong attempts (login_lockouts, from our screen) is refused until the lock ends. Any error inside →
--     the token is given as usual (a bug here must never lock everybody out).
--  Not covered (needs the Team plan): wrong passwords typed straight at Supabase are not counted.

CREATE OR REPLACE FUNCTION public.sync_login_ban(p_user uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE v_state text; v_mark timestamptz := '2999-12-31 00:00:00+00';
BEGIN
  IF p_user IS NULL THEN RETURN; END IF;
  v_state := public.login_account_state(p_user);
  IF v_state IN ('suspended', 'company_suspended') THEN
    UPDATE auth.users SET banned_until = v_mark WHERE id = p_user AND banned_until IS DISTINCT FROM v_mark;
    IF FOUND THEN DELETE FROM auth.sessions WHERE user_id = p_user; END IF;
  ELSE
    UPDATE auth.users SET banned_until = NULL WHERE id = p_user AND banned_until = v_mark;
  END IF;
EXCEPTION WHEN others THEN
  RAISE WARNING 'sync_login_ban(%): %', p_user, SQLERRM;  -- never block the business change
END $f$;
REVOKE ALL ON FUNCTION public.sync_login_ban(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_sync_login_ban()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE u uuid;
BEGIN
  IF TG_TABLE_NAME = 'tenants' THEN
    FOR u IN SELECT p.id FROM public.profiles p WHERE p.tenant_id = NEW.id LOOP PERFORM public.sync_login_ban(u); END LOOP;
    RETURN NULL;
  END IF;
  IF TG_TABLE_NAME = 'profiles' THEN PERFORM public.sync_login_ban(NEW.id); RETURN NULL; END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN PERFORM public.sync_login_ban(OLD.user_id); END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN PERFORM public.sync_login_ban(NEW.user_id); END IF;
  RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION public.trg_sync_login_ban() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zz_sync_login_ban ON public.profiles;
CREATE TRIGGER zz_sync_login_ban AFTER UPDATE OF is_active, tenant_id ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_login_ban();
DROP TRIGGER IF EXISTS zz_sync_login_ban ON public.employees;
CREATE TRIGGER zz_sync_login_ban AFTER INSERT OR DELETE OR UPDATE OF is_active, user_id ON public.employees
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_login_ban();
DROP TRIGGER IF EXISTS zz_sync_login_ban ON public.partner_users;
CREATE TRIGGER zz_sync_login_ban AFTER INSERT OR DELETE OR UPDATE OF is_active, user_id ON public.partner_users
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_login_ban();
DROP TRIGGER IF EXISTS zz_sync_login_ban ON public.user_roles;
CREATE TRIGGER zz_sync_login_ban AFTER INSERT OR DELETE OR UPDATE OF role, user_id ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_login_ban();
DROP TRIGGER IF EXISTS zz_sync_login_ban ON public.tenants;
CREATE TRIGGER zz_sync_login_ban AFTER UPDATE OF is_suspended ON public.tenants
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_login_ban();

-- the token hook (Supabase → Authentication → Hooks → Customize Access Token → public.hook_custom_access_token)
CREATE OR REPLACE FUNCTION public.hook_custom_access_token(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE v_uid uuid; v_state text; v_email text;
BEGIN
  BEGIN
    v_uid := nullif(event->>'user_id', '')::uuid;
    v_state := public.login_account_state(v_uid);
    IF v_state = 'suspended' THEN
      RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'حسابك موقوف — كلّم الإدارة'));
    ELSIF v_state = 'company_suspended' THEN
      RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'حساب الشركة موقوف — كلّم مسؤول النظام'));
    END IF;
    IF coalesce(event->>'authentication_method', '') = 'password' THEN
      SELECT lower(email) INTO v_email FROM auth.users WHERE id = v_uid;
      IF v_email IS NOT NULL AND EXISTS (SELECT 1 FROM public.login_lockouts
                                          WHERE identifier = v_email AND ip = '*' AND locked_until > now()) THEN
        RETURN jsonb_build_object('error', jsonb_build_object('http_code', 429,
          'message', 'الحساب اتقفل مؤقتًا بسبب محاولات دخول غلط كتير — جرّب بعد شوية'));
      END IF;
    END IF;
  EXCEPTION WHEN others THEN
    NULL;  -- a fault here never locks people out
  END;
  RETURN jsonb_build_object('claims', event->'claims');
END $f$;
REVOKE ALL ON FUNCTION public.hook_custom_access_token(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hook_custom_access_token(jsonb) TO supabase_auth_admin;
GRANT USAGE ON SCHEMA public TO supabase_auth_admin;

-- today's suspended accounts get their ban now
DO $b$ DECLARE u uuid; BEGIN
  FOR u IN SELECT id FROM auth.users LOOP PERFORM public.sync_login_ban(u); END LOOP;
END $b$;
