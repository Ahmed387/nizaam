-- 0299 — sign-in rules (owner 2026-11-29 «لا رسالة واضحة «حسابك موقوف» ونفذ الباقى»):
--  * ONE field: email OR mobile number. A number is resolved to the account's email on the server only
--    (`login_resolve_phone`): first `profiles.login_phone` (the account's own sign-in number, unique, normalised
--    01XXXXXXXXX), else an active employee's phone when exactly one active employee has it.
--  * a suspended account gets a CLEAR message (owner's choice), never the generic one:
--    `login_account_state(user)` = 'ok' | 'suspended' (profile off, or every employee / partner link of the user is off)
--    | 'company_suspended'. The owner and the platform owner are never 'suspended'. Read by `guarded-login` after a
--    good password, and by the Auth hook, so a direct Supabase sign-in is refused too once the hook is switched on.
--  * emails on employees are kept lower-case.
--  * `set_login_phone(user, phone)` (owner / admin of the same company) writes the sign-in number.

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS login_phone text;
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_login_phone_fmt;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_login_phone_fmt CHECK (login_phone IS NULL OR login_phone ~ '^01[0-9]{9}$');
CREATE UNIQUE INDEX IF NOT EXISTS profiles_login_phone_uniq ON public.profiles (login_phone) WHERE login_phone IS NOT NULL;

CREATE OR REPLACE FUNCTION public.login_resolve_phone(p_phone text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_n text := public.normalize_eg_phone(p_phone); v_cnt int; v_email text;
BEGIN
  IF v_n !~ '^01[0-9]{9}$' THEN RETURN NULL; END IF;
  SELECT lower(btrim(u.email)) INTO v_email
    FROM public.profiles p JOIN auth.users u ON u.id = p.id
   WHERE p.login_phone = v_n;
  IF coalesce(v_email, '') <> '' THEN RETURN v_email; END IF;
  SELECT count(*), min(lower(btrim(email))) INTO v_cnt, v_email
    FROM public.employees
   WHERE is_active AND coalesce(email, '') <> '' AND public.normalize_eg_phone(phone) = v_n;
  RETURN CASE WHEN v_cnt = 1 THEN v_email ELSE NULL END;
END $function$;

CREATE OR REPLACE FUNCTION public.login_account_state(p_user uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_t uuid; v_active boolean; v_susp boolean;
BEGIN
  IF p_user IS NULL THEN RETURN 'ok'; END IF;
  IF public.is_super_admin(p_user) THEN RETURN 'ok'; END IF;
  SELECT tenant_id, is_active INTO v_t, v_active FROM public.profiles WHERE id = p_user;
  SELECT coalesce(is_suspended, false) INTO v_susp FROM public.tenants WHERE id = v_t;
  IF coalesce(v_susp, false) THEN RETURN 'company_suspended'; END IF;
  IF public.is_owner(p_user) THEN RETURN 'ok'; END IF;
  IF v_active IS FALSE THEN RETURN 'suspended'; END IF;
  IF (EXISTS (SELECT 1 FROM public.employees WHERE user_id = p_user) OR EXISTS (SELECT 1 FROM public.partner_users WHERE user_id = p_user))
     AND NOT EXISTS (SELECT 1 FROM public.employees WHERE user_id = p_user AND is_active)
     AND NOT EXISTS (SELECT 1 FROM public.partner_users WHERE user_id = p_user AND is_active) THEN
    RETURN 'suspended';
  END IF;
  RETURN 'ok';
END $function$;
REVOKE ALL ON FUNCTION public.login_account_state(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.login_account_state(uuid) TO service_role;

-- the Auth hook (switched on from the Supabase dashboard): same lockout as before + a suspended account is refused
CREATE OR REPLACE FUNCTION public.hook_password_verification_attempt(event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_email text; v_until timestamptz; v_uid uuid := NULLIF(event->>'user_id', '')::uuid; v_state text;
BEGIN
  SELECT lower(email) INTO v_email FROM auth.users WHERE id = v_uid;
  IF v_email IS NULL THEN RETURN jsonb_build_object('decision', 'continue'); END IF;
  IF coalesce((event->>'valid')::boolean, false) THEN
    IF EXISTS (SELECT 1 FROM public.login_lockouts WHERE identifier = v_email AND ip = '*' AND locked_until > now()) THEN
      RETURN jsonb_build_object('decision', 'reject', 'message', 'الحساب اتقفل مؤقتًا بسبب محاولات دخول غلط كتير — جرّب بعد شوية');
    END IF;
    v_state := public.login_account_state(v_uid);
    IF v_state = 'suspended' THEN
      RETURN jsonb_build_object('decision', 'reject', 'message', 'حسابك موقوف — كلّم الإدارة');
    ELSIF v_state = 'company_suspended' THEN
      RETURN jsonb_build_object('decision', 'reject', 'message', 'حساب الشركة موقوف — كلّم مسؤول النظام');
    END IF;
    RETURN jsonb_build_object('decision', 'continue');
  END IF;
  v_until := public._login_bump(v_email, '*', 25, 15, 15);
  RETURN CASE WHEN v_until IS NOT NULL
    THEN jsonb_build_object('decision', 'reject', 'message', 'الحساب اتقفل مؤقتًا بسبب محاولات دخول غلط كتير — جرّب بعد شوية')
    ELSE jsonb_build_object('decision', 'continue') END;
END $function$;

CREATE OR REPLACE FUNCTION public.set_login_phone(p_user uuid, p_phone text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me uuid := auth.uid(); v_t uuid := public.current_tenant_id(); v_n text; v_other text;
BEGIN
  IF NOT (public.is_owner(v_me) OR public.is_admin(v_me)) THEN RAISE EXCEPTION 'رقم الدخول بيتسجل من المالك أو المدير بس' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user AND tenant_id = v_t) THEN RAISE EXCEPTION 'الحساب مش في شركتك'; END IF;
  v_n := nullif(public.normalize_eg_phone(p_phone), '');
  IF v_n IS NOT NULL AND v_n !~ '^01[0-9]{9}$' THEN RAISE EXCEPTION 'رقم الموبايل لازم يبقى 11 رقم ويبدأ بـ 01'; END IF;
  SELECT coalesce(name, '') INTO v_other FROM public.profiles WHERE login_phone = v_n AND id <> p_user;
  IF FOUND THEN RAISE EXCEPTION 'الرقم ده رقم دخول لحساب تاني%', CASE WHEN v_other <> '' AND public.is_owner(v_me) THEN ' («' || v_other || '»)' ELSE '' END; END IF;
  UPDATE public.profiles SET login_phone = v_n WHERE id = p_user;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public.set_login_phone(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_login_phone(uuid, text) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note)
VALUES ('set_login_phone', '0299', 'owner / admin sets an account''s sign-in mobile number')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.employees_email_lower()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$ BEGIN IF NEW.email IS NOT NULL THEN NEW.email := lower(btrim(NEW.email)); END IF; RETURN NEW; END $function$;
DROP TRIGGER IF EXISTS a0_employees_email_lower ON public.employees;
CREATE TRIGGER a0_employees_email_lower BEFORE INSERT OR UPDATE OF email ON public.employees
  FOR EACH ROW EXECUTE FUNCTION public.employees_email_lower();
UPDATE public.employees SET email = lower(btrim(email)) WHERE email IS NOT NULL AND email <> lower(btrim(email));
