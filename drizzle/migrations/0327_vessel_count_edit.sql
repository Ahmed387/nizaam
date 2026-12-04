-- 0327 (owner 2026-12-05 «تسوية الأوعية مفيهاش تعديل … نفذ»): «تعديل» on a vessel count, the company owner only.
--  * The edit keeps the count's own «في النظام» (the balance read when it was counted): only the counted amount and how the
--    difference is booked change — a movement entered later on that day stays a movement (dry-run 2026-12-05: VC00016
--    instapay counted at 0, a −10,000 was entered on that day afterwards; re-reading the day would have booked 12,840.45).
--  * Waiting for approval (no money moved): the counted amount / note change in place, the count stays «مستنية موافقة».
--  * Applied: cancel-only like every money row — in ONE transaction the old count is cancelled on its own day (its voucher
--    / employee advance reversed through cancel_voucher, as «إلغاء»), and a NEW count is made on the SAME day with the new
--    counted amount and treatment («تم تسجيل كـ»), linked both ways (replaces_count_id / replaced_by_id). The old one reads
--    «ملغية — تعديل التسوية: <السبب>», the new one «بدل VC…».
--  * Refused: a count made by «توزيع على الأرقام» (vessel_allocations) — cancel it and allocate again; rejected / cancelled.
--  * vessel_count_edit_preview(id) gives what the screen needs for «قبل ← بعد» (system = the count's own).

ALTER TABLE public.vessel_counts ADD COLUMN IF NOT EXISTS replaces_count_id uuid REFERENCES public.vessel_counts(id);
ALTER TABLE public.vessel_counts ADD COLUMN IF NOT EXISTS replaced_by_id uuid REFERENCES public.vessel_counts(id);

CREATE OR REPLACE FUNCTION public.vessel_count_edit_preview(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE c public.vessel_counts%ROWTYPE;
BEGIN
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'تعديل تسوية الوعاء لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM public.vessel_counts WHERE id = p_id AND tenant_id = public.current_tenant_id();
  IF NOT FOUND OR c.status NOT IN ('pending', 'applied') THEN RAISE EXCEPTION 'التسوية غير موجودة أو لا يمكن تعديلها'; END IF;
  RETURN jsonb_build_object('id', c.id, 'number', c.count_number, 'status', c.status, 'date', c.count_date,
    'system_before', c.system_balance, 'system_now', c.system_balance, 'actual', c.actual_balance, 'difference', c.difference,
    'treatment', c.treatment, 'employee_id', c.employee_id,
    'from_allocation', EXISTS (SELECT 1 FROM public.vessel_allocations a WHERE a.vessel_count_id = c.id));
END $function$;

CREATE OR REPLACE FUNCTION public.edit_vessel_count(p_id uuid, p_actual numeric, p_reason text, p_treatment text DEFAULT NULL,
  p_employee uuid DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE c public.vessel_counts%ROWTYPE; v_uid uuid := auth.uid(); v_actual numeric := round(p_actual, 2); v_sys numeric;
  v_id uuid; v_num text; v_res jsonb;
BEGIN
  IF NOT public.is_owner(v_uid) THEN RAISE EXCEPTION 'تعديل تسوية الوعاء لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM public.vessel_counts WHERE id = p_id AND tenant_id = public.current_tenant_id() FOR UPDATE;
  IF NOT FOUND OR c.status NOT IN ('pending', 'applied') THEN RAISE EXCEPTION 'التسوية غير موجودة أو لا يمكن تعديلها'; END IF;
  PERFORM public.assert_access(c.branch_id, NULL);
  IF v_actual IS NULL OR v_actual < 0 THEN RAISE EXCEPTION 'اكتب الأموال التي في الوعاء فعلاً (صفر أو أكثر)'; END IF;

  -- waiting for approval: nothing was booked — change it in place
  v_sys := c.system_balance;   -- the count's own «في النظام»
  IF c.status = 'pending' THEN
    UPDATE public.vessel_counts SET actual_balance = v_actual, difference = round(v_actual - v_sys, 2),
           note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), note)
     WHERE id = c.id;
    RETURN jsonb_build_object('id', c.id, 'number', c.count_number, 'status', 'pending', 'difference', round(v_actual - v_sys, 2));
  END IF;

  IF coalesce(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'اكتب سبب التعديل'; END IF;
  IF EXISTS (SELECT 1 FROM public.vessel_allocations a WHERE a.vessel_count_id = c.id) THEN
    RAISE EXCEPTION 'التسوية % جاءت من «توزيع على الأرقام» — ألغها وأعد التوزيع', c.count_number;
  END IF;

  -- 1) the old count is cancelled on its own day (its voucher / advance reversed)
  IF c.voucher_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.vouchers WHERE id = c.voucher_id AND status::text = 'active') THEN
    PERFORM set_config('app.vessel_count_op', '1', true);
    PERFORM public.cancel_voucher(c.voucher_id, 'تعديل تسوية الوعاء ' || c.count_number || ' — ' || btrim(p_reason));
    PERFORM set_config('app.vessel_count_op', '', true);
  END IF;
  UPDATE public.vessel_counts SET status = 'cancelled', cancel_reason = 'تعديل التسوية: ' || btrim(p_reason),
         cancelled_by = v_uid, cancelled_at = now()
   WHERE id = c.id;

  -- 2) the new count on the same day, against the same «في النظام»
  v_num := 'VC' || lpad(nextval('public.vessel_count_seq')::text, 5, '0');
  INSERT INTO public.vessel_counts (tenant_id, branch_id, count_number, payment_method, count_date, system_balance, actual_balance, difference,
                                    status, note, counted_by, replaces_count_id)
  VALUES (c.tenant_id, c.branch_id, v_num, c.payment_method, c.count_date, v_sys, v_actual, round(v_actual - v_sys, 2), 'pending',
          coalesce(nullif(btrim(coalesce(p_note, '')), ''), c.note), coalesce(c.counted_by, v_uid), c.id)
  RETURNING id INTO v_id;
  UPDATE public.vessel_counts SET replaced_by_id = v_id WHERE id = c.id;
  v_res := public._apply_vessel_count(v_id, p_treatment, p_employee, btrim(p_reason));
  RETURN v_res || jsonb_build_object('status', 'applied', 'replaces', c.count_number);
END $function$;

REVOKE ALL ON FUNCTION public.vessel_count_edit_preview(uuid), public.edit_vessel_count(uuid, numeric, text, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vessel_count_edit_preview(uuid), public.edit_vessel_count(uuid, numeric, text, text, uuid, text) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('vessel_count_edit_preview', '0327', 'company owner: the system balance a vessel-count edit compares with'),
  ('edit_vessel_count', '0327', 'company owner: edit a vessel count (pending in place; applied = cancel + new on the same day)')
ON CONFLICT (function_name) DO NOTHING;

-- the board shows the link both ways («بدل VC…» / «عُدّلت إلى VC…»)
DO $$
DECLARE d text := pg_get_functiondef('public.vessel_count_board(uuid)'::regprocedure);
  old text := '''voucher'', (SELECT voucher_number FROM public.vouchers WHERE id = c.voucher_id))';
BEGIN
  IF position('''replaces''' IN d) > 0 THEN RETURN; END IF;
  IF (length(d) - length(replace(d, old, ''))) / length(old) <> 1 THEN RAISE EXCEPTION '0327: vessel_count_board not the expected version'; END IF;
  EXECUTE replace(d, old, '''voucher'', (SELECT voucher_number FROM public.vouchers WHERE id = c.voucher_id),
                  ''replaces'', (SELECT count_number FROM public.vessel_counts WHERE id = c.replaces_count_id),
                  ''replaced_by'', (SELECT count_number FROM public.vessel_counts WHERE id = c.replaced_by_id))');
END $$;
