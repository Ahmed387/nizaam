-- 0343 «فتح الوردية» read helpers (owner «طبق واتاكد من كل التجارب ناجحة وونفذ وارفع» 2026-12-09), with 0342.
--
-- 1) branch_open_shift(branch): the shift that is open in this drawer now (mine or a colleague's) with what the system expects
--    in the drawer, so the newcomer sees «وردية X لسه مفتوحة — المتوقع Y» and counts once (takeover_cashier_shift).
-- 2) shift_expected_cash(shift): opening + every cash movement of the shift — the SAME number close_cashier_shift uses for the
--    variance. The close screen used opening + cash sales only, so a shift with a voucher showed a different «المتوقع».

CREATE OR REPLACE FUNCTION public.shift_expected_cash(p_shift uuid) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s public.cashier_shifts%ROWTYPE;
BEGIN
  PERFORM public.guard_read_shift(p_shift);
  SELECT * INTO s FROM public.cashier_shifts WHERE id = p_shift;
  IF NOT FOUND THEN RAISE EXCEPTION 'الوردية غير موجودة'; END IF;
  RETURN round(COALESCE(s.opening_cash, 0) + COALESCE(public.shift_cash_movement(s.id), public.shift_cash_sales__unguarded(s.id), 0), 2);
END $function$;

CREATE OR REPLACE FUNCTION public.branch_open_shift(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s public.cashier_shifts%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = p_branch AND b.tenant_id = public.current_tenant_id()) THEN
    RAISE EXCEPTION 'الفرع غير موجود';
  END IF;
  IF NOT (public.is_admin(auth.uid()) OR public.is_owner(auth.uid()) OR public.user_in_branch(auth.uid(), p_branch)) THEN
    RAISE EXCEPTION 'غير مسموح لك بهذا الفرع' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM public.cashier_shifts WHERE branch_id = p_branch AND status = 'open' ORDER BY opened_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', s.id, 'cashier_id', s.cashier_id, 'mine', s.cashier_id = auth.uid(),
    'cashier_name', (SELECT name FROM public.profiles WHERE id = s.cashier_id), 'opened_at', s.opened_at,
    'opening_cash', COALESCE(s.opening_cash, 0),
    'expected', round(COALESCE(s.opening_cash, 0) + COALESCE(public.shift_cash_movement(s.id), public.shift_cash_sales__unguarded(s.id), 0), 2));
END $function$;

REVOKE ALL ON FUNCTION public.shift_expected_cash(uuid), public.branch_open_shift(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shift_expected_cash(uuid), public.branch_open_shift(uuid) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('shift_expected_cash', '0343', 'read: what the system expects in the drawer of a shift (guard_read_shift) — same number as the close variance'),
  ('branch_open_shift', '0343', 'read: the shift open in a drawer now and its expected cash (branch member / admin / owner) — for the takeover count')
ON CONFLICT (function_name) DO NOTHING;
