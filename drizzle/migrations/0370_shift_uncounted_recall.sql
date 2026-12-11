-- 0370 «الدرج كان فيه كام؟» (owner 2026-12-11 «تمام … نفذ», point 3): the cashier whose shift was closed «بدون عدّ» says,
-- on his next opening, what the drawer held when it closed. That number closes the old shift (its difference waits for the
-- owner) BEFORE he counts the drawer now; the opening then works as usual (its own difference, its own reason).
-- «مش فاكر» = nothing here: the opening count settles the old shift (0369).
CREATE OR REPLACE FUNCTION public.shift_settle_uncounted(p_shift uuid, p_count numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE s public.cashier_shifts%ROWTYPE; v_last uuid; v_diff numeric; v_name text; v_branch text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  IF p_count IS NULL OR p_count < 0 THEN RAISE EXCEPTION 'اكتب المبلغ الذي كان في الدرج — لا يُقبل رقم سالب'; END IF;
  SELECT * INTO s FROM public.cashier_shifts WHERE id = p_shift AND tenant_id = public.current_tenant_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الوردية غير موجودة'; END IF;
  IF s.closing_diff_state IS DISTINCT FROM 'uncounted' THEN RAISE EXCEPTION 'هذه الوردية عُدّت بالفعل'; END IF;
  IF NOT (s.cashier_id = auth.uid() OR public.is_owner(auth.uid()) OR public.is_admin(auth.uid())) THEN
    RAISE EXCEPTION 'يكتبه أمين صندوق الوردية أو المالك' USING ERRCODE = '42501';
  END IF;
  SELECT id INTO v_last FROM public.cashier_shifts WHERE branch_id = s.branch_id AND status <> 'open' ORDER BY closed_at DESC NULLS LAST LIMIT 1;
  IF v_last IS DISTINCT FROM s.id OR EXISTS (SELECT 1 FROM public.cashier_shifts WHERE branch_id = s.branch_id AND status = 'open') THEN
    RAISE EXCEPTION 'فُتحت وردية بعدها — يُعدّ الدرج عند الفتح';
  END IF;
  v_diff := round(p_count - COALESCE(s.expected_cash, 0), 2);
  UPDATE public.cashier_shifts SET closing_cash = p_count, variance = v_diff,
    closing_diff_state = CASE WHEN abs(v_diff) < 0.01 THEN 'none' ELSE 'open' END,
    close_notes = concat_ws(' — ', nullif(close_notes, ''), 'قال أمين الصندوق إن الدرج كان فيه ' || to_char(p_count, 'FM999,999,990.00') || ' عند القفل التلقائي')
  WHERE id = s.id;
  IF abs(v_diff) >= 0.01 THEN
    SELECT name INTO v_name FROM public.profiles WHERE id = s.cashier_id;
    SELECT name INTO v_branch FROM public.branches WHERE id = s.branch_id;
    PERFORM public._shift_tell_owners(s.tenant_id,
      CASE WHEN v_diff < 0 THEN 'عجز ' ELSE 'زيادة ' END || to_char(abs(v_diff), 'FM999,999,990.00') || ' في وردية ' || COALESCE(v_name, 'أمين الصندوق') || ' المقفولة تلقائيًا',
      'فرع ' || COALESCE(v_branch, '') || ' — قال إن الدرج كان فيه ' || to_char(p_count, 'FM999,999,990.00') || ' والمتوقع '
        || to_char(COALESCE(s.expected_cash, 0), 'FM999,999,990.00') || '. مستني قرارك: على الكاشير أم على الشركة.',
      'shift_closing_diff', '/admin/inbox?cat=shift_diffs', s.id, false);
  END IF;
  RETURN jsonb_build_object('variance', v_diff, 'state', CASE WHEN abs(v_diff) < 0.01 THEN 'none' ELSE 'open' END);
END $function$;
REVOKE ALL ON FUNCTION public.shift_settle_uncounted(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shift_settle_uncounted(uuid, numeric) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('shift_settle_uncounted', '0370', 'the cashier says what the drawer held when his shift closed without a count')
ON CONFLICT (function_name) DO NOTHING;
