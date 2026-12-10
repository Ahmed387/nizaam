-- 0360 (owner 2026-12-10 «(أ) نضمّهم للتسوية المشتركة: تمام»): a shared-wallet count also takes the money that the OTHER
-- branches' books hold in that vessel WITHOUT a number (mostly the «سهل» import: سكة 196,265 / عبدالمنعم 44,779.08 in
-- Vodafone). Their part = what they hold on the shared numbers + that unnumbered money; it moves to the counting branch at
-- the count moment like the shared part (0357), so the whole wallet is compared with the real count in ONE go and every
-- other branch ends at 0 in that vessel (except numbers dedicated to it). A branch's unnumbered money = its vessel balance
-- − what its numbers (shared + its own) hold, at the moment.

CREATE OR REPLACE FUNCTION public._vessel_unassigned_at(p_tenant uuid, p_branch uuid, p_method text, p_at timestamptz)
RETURNS numeric LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT round(public._vessel_balance_at(p_branch, p_method, p_at)
    - coalesce((SELECT sum(public._vessel_account_balance_at(a.id, p_branch, p_at)) FROM public.vessel_accounts a
                 WHERE a.tenant_id = p_tenant AND a.payment_method = p_method AND (a.branch_id IS NULL OR a.branch_id = p_branch)), 0), 2)
$$;

-- the other branches' parts: shared numbers written in the count + (when any shared number is written) their unnumbered money
CREATE OR REPLACE FUNCTION public._shared_parts_at(p_tenant uuid, p_branch uuid, p_lines jsonb, p_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public' AS $function$
  WITH sh AS (
    SELECT a.id, a.payment_method FROM jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) e
      JOIN public.vessel_accounts a ON a.id = (e->>'id')::uuid AND a.branch_id IS NULL),
  br AS (SELECT b.id FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id <> p_branch AND NOT coalesce(b.is_system, false)),
  x AS (
    SELECT br.id b,
           round(coalesce((SELECT sum(public._vessel_account_balance_at(sh.id, br.id, p_at)) FROM sh), 0), 2) numbers,
           CASE WHEN EXISTS (SELECT 1 FROM sh) THEN public._vessel_unassigned_at(p_tenant, br.id, (SELECT min(payment_method) FROM sh), p_at) ELSE 0 END unassigned
      FROM br)
  SELECT coalesce(jsonb_agg(jsonb_build_object('branch_id', x.b, 'part', round(x.numbers + x.unassigned, 2), 'numbers', x.numbers,
                                              'unassigned', x.unassigned) ORDER BY x.b), '[]'::jsonb)
    FROM x WHERE abs(x.numbers + x.unassigned) >= 0.01
$function$;

-- for the count window: the other branches' unnumbered money in this vessel at that moment
CREATE OR REPLACE FUNCTION public.vessel_shared_unassigned(p_branch uuid, p_method text, p_date date DEFAULT NULL, p_time time DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid; v_uid uuid := auth.uid(); v_at timestamptz;
BEGIN
  PERFORM public.assert_access(p_branch, NULL);
  SELECT tenant_id INTO v_t FROM public.branches WHERE id = p_branch;
  IF NOT (public.is_owner(v_uid) OR public.perm_resolve(v_uid, 'vessel_counts.create', p_branch)) THEN
    RAISE EXCEPTION 'ليس لديك صلاحية تسوية الوعاء في هذا الفرع' USING ERRCODE = '42501';
  END IF;
  IF p_method IS NULL OR p_method = 'cash'
     OR NOT EXISTS (SELECT 1 FROM public.vessel_accounts WHERE tenant_id = v_t AND payment_method = p_method AND branch_id IS NULL) THEN
    RETURN '[]'::jsonb;
  END IF;
  v_at := public._count_moment(coalesce(p_date, public.cairo_today()), p_time);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('branch_id', o.id, 'branch', o.name, 'amount', o.u) ORDER BY o.name), '[]'::jsonb)
            FROM (SELECT b.id, b.name, public._vessel_unassigned_at(v_t, b.id, p_method, v_at) u FROM public.branches b
                   WHERE b.tenant_id = v_t AND b.id <> p_branch AND NOT coalesce(b.is_system, false)) o WHERE abs(o.u) >= 0.01);
END $function$;

REVOKE ALL ON FUNCTION public._vessel_unassigned_at(uuid, uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.vessel_shared_unassigned(uuid, text, date, time) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vessel_shared_unassigned(uuid, text, date, time) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note)
VALUES ('vessel_shared_unassigned', '0360', 'count window: other branches'' unnumbered money in a shared vessel')
ON CONFLICT (function_name) DO NOTHING;
