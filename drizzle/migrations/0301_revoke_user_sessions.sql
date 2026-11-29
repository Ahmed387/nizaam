-- 0301 — S6 (owner 2026-11-29): after a password or email is changed by somebody else (owner / admin / platform owner),
-- every open session of that account ends at once: `revoke_user_sessions(user)` deletes its auth.sessions (their
-- refresh tokens go with them). Server only (service role), called by admin-create-employee (edit), admin-update-email,
-- admin-reset-partner-password and super-set-password. Dry-run: 1 session, refresh tokens 1 → 0.
CREATE OR REPLACE FUNCTION public.revoke_user_sessions(p_user uuid)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE n int;
BEGIN
  DELETE FROM auth.sessions WHERE user_id = p_user;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public.revoke_user_sessions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_user_sessions(uuid) TO service_role;
