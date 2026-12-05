-- 0328 (owner «نفذ» 2026-12-05 «كل حاجة بالتوقيت تتحسب»): every till row has a MOMENT (date + time) and the vessel count is
-- read at a moment, not at the end of its day. Phase 1: the till, vouchers, transfers and «تسوية الوعاء» (documents next).
--  * treasury.transaction_time (the hour typed for the row, NULL = none typed) and treasury.moved_at (the moment, kept by
--    trigger zz_treasury_moment): typed time → date + time; a row entered on its own day → its entry time (created_at);
--    a back-dated row with no time → END of its day (23:59:59, owner rule «لو سبتها فاضية تتحسب آخر اليوم»); a cancellation
--    reversal (till_cancel_on_original_date) → the moment of the row it cancels; a back-dated sibling of an earlier row of the
--    same reference on the same day (fee row, the receiving side of a transfer) → that row's moment. Old rows keep the moment
--    they show today (the «سهل» rows and old back-dated rows stay at 12:00).
--  * app.move_time (transaction-local) = the time for the rows an RPC writes: the *_at wrappers of a manual voucher and
--    the two transfers (owner / manager), and the vessel count's own voucher (its count moment).
--  * vessel_counts.count_at = the counting moment: a count today = now, a back-dated count = the typed time (owner) or the
--    end of that day. «في النظام» = the vessel at that moment (`_vessel_balance_at`). edit_vessel_count can also move the
--    count to another vessel / day / time (owner «(ب)»): then «في النظام» is read again at the new moment, without the old
--    count's own voucher; same moment and vessel → the old «في النظام» stays (0327 rule).
--  * A row written later with a moment BEFORE an applied count changes what was in the vessel at that moment: the board
--    shows it (`drift`) and every owner gets ONE notification per count per hour («حركة اتسجلت قبل التسوية»).
--  * set_movement_time(row, time): the owner moves a till row (and its siblings of the same reference and day) to another
--    hour of the SAME day — money, date and books untouched.

ALTER TABLE public.treasury ADD COLUMN IF NOT EXISTS transaction_time time;
ALTER TABLE public.treasury ADD COLUMN IF NOT EXISTS moved_at timestamptz;
ALTER TABLE public.vessel_counts ADD COLUMN IF NOT EXISTS count_at timestamptz;

CREATE OR REPLACE FUNCTION public.treasury_moment(p_date date, p_time time, p_created timestamptz)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT CASE
    WHEN p_time IS NOT NULL THEN ((coalesce(p_date, (p_created AT TIME ZONE 'Africa/Cairo')::date) + p_time) AT TIME ZONE 'Africa/Cairo')
    WHEN p_date IS NULL OR (p_created AT TIME ZONE 'Africa/Cairo')::date = p_date THEN p_created
    ELSE ((p_date + time '23:59:59') AT TIME ZONE 'Africa/Cairo') END
$$;

CREATE OR REPLACE FUNCTION public.treasury_moment_trg()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE v_mt text; v_sib timestamptz;
BEGIN
  -- a new row, or a row whose day is set after it was written (create_manual_voucher inserts today, then the
  -- voucher's date moves it back), gets its hour here
  IF (TG_OP = 'INSERT' OR NEW.transaction_date IS DISTINCT FROM OLD.transaction_date)
     AND NEW.transaction_time IS NULL AND NOT public.sahl_import_mode() THEN
    v_mt := nullif(current_setting('app.move_time', true), '');
    IF v_mt IS NOT NULL THEN
      NEW.transaction_time := v_mt::time;
    ELSIF coalesce(current_setting('app.voucher_cancel_reversal', true), '') = '1' THEN
      NULL;   -- the reversal carries the cancelled row's moment (till_cancel_on_original_date copies it)
    ELSIF NEW.transaction_date IS NOT NULL AND NEW.transaction_date < (now() AT TIME ZONE 'Africa/Cairo')::date THEN
      IF NEW.reference_id IS NOT NULL THEN
        SELECT s.moved_at INTO v_sib FROM public.treasury s
         WHERE s.reference_id = NEW.reference_id AND s.transaction_date = NEW.transaction_date AND s.moved_at IS NOT NULL
           AND s.id <> NEW.id
           AND s.category IS NOT DISTINCT FROM NEW.category
         ORDER BY s.created_at LIMIT 1;
      END IF;
      NEW.transaction_time := coalesce((v_sib AT TIME ZONE 'Africa/Cairo')::time, time '23:59:59');
    END IF;
  END IF;
  NEW.moved_at := public.treasury_moment(NEW.transaction_date, NEW.transaction_time, NEW.created_at);
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS zz_treasury_moment ON public.treasury;
CREATE TRIGGER zz_treasury_moment BEFORE INSERT OR UPDATE OF transaction_date, transaction_time, created_at ON public.treasury
  FOR EACH ROW EXECUTE FUNCTION public.treasury_moment_trg();

-- old rows: the moment they show today (no other trigger fires for this fill)
ALTER TABLE public.treasury DISABLE TRIGGER USER;
UPDATE public.treasury SET moved_at = public.treasury_moment(transaction_date, transaction_time, created_at) WHERE moved_at IS NULL;
ALTER TABLE public.treasury ENABLE TRIGGER USER;
CREATE INDEX IF NOT EXISTS treasury_branch_method_moment ON public.treasury (branch_id, (coalesce(nullif(payment_method, ''), 'cash')), moved_at);

UPDATE public.vessel_counts SET count_at = CASE WHEN (counted_at AT TIME ZONE 'Africa/Cairo')::date = count_date THEN counted_at
                                                ELSE ((count_date + time '23:59:59') AT TIME ZONE 'Africa/Cairo') END
 WHERE count_at IS NULL;

-- the vessel at a moment
CREATE OR REPLACE FUNCTION public._vessel_balance_at(p_branch uuid, p_method text, p_at timestamptz)
RETURNS numeric LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT round(coalesce(sum(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0), 2)
    FROM public.treasury WHERE branch_id = p_branch AND coalesce(nullif(payment_method, ''), 'cash') = p_method AND moved_at <= p_at
$$;
REVOKE ALL ON FUNCTION public._vessel_balance_at(uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;

-- the counting moment of a day + typed time (NULL time: today = now, an old day = its end)
CREATE OR REPLACE FUNCTION public._count_moment(p_day date, p_time time)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT CASE WHEN p_time IS NOT NULL THEN ((p_day + p_time) AT TIME ZONE 'Africa/Cairo')
              WHEN p_day = public.cairo_today() THEN now()
              ELSE ((p_day + time '23:59:59') AT TIME ZONE 'Africa/Cairo') END
$$;
REVOKE ALL ON FUNCTION public._count_moment(date, time) FROM PUBLIC, anon, authenticated;

-- «في النظام» for the count / edit forms (read only)
CREATE OR REPLACE FUNCTION public.vessel_balance_preview(p_branch uuid, p_method text, p_date date DEFAULT NULL, p_time time DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_day date := coalesce(p_date, public.cairo_today()); v_at timestamptz;
BEGIN
  PERFORM public.assert_read_access(p_branch, NULL);
  v_at := public._count_moment(v_day, p_time);
  RETURN jsonb_build_object('at', v_at, 'balance', public._vessel_balance_at(p_branch, p_method, least(v_at, now())));
END $function$;

-- till_cancel_on_original_date: the reversal keeps the typed time of the row it cancels
DO $$
DECLARE d text := pg_get_functiondef('public.till_cancel_on_original_date(uuid, text)'::regprocedure);
  a text := 'payment_method, reference_number, is_fee, transaction_date, created_at,';
  b text := 'COALESCE(t.is_fee, false), v_day, v_ts, t.vessel_account_id, t.transfer_to_account, t.transfer_from_account)';
BEGIN
  IF position('transaction_time' IN d) > 0 THEN RETURN; END IF;
  IF position(a IN d) = 0 OR position(b IN d) = 0 THEN RAISE EXCEPTION '0328: till_cancel_on_original_date not the expected version'; END IF;
  d := replace(d, a, 'payment_method, reference_number, is_fee, transaction_date, transaction_time, created_at,');
  d := replace(d, b, 'COALESCE(t.is_fee, false), v_day, CASE WHEN v_day = t.transaction_date THEN t.transaction_time END, v_ts, t.vessel_account_id, t.transfer_to_account, t.transfer_from_account)');
  EXECUTE d;
END $$;

-- the till's running balance in moment order
CREATE OR REPLACE FUNCTION public.treasury_balance_after(p_branch uuid, p_ids uuid[], p_method text DEFAULT NULL::text)
RETURNS TABLE(id uuid, balance_after numeric) LANGUAGE sql STABLE SET search_path TO 'public' AS $function$
  -- the till after each row, in the order the rows really happened (their moment: date + time, 0328);
  -- p_method = one wallet only
  SELECT x.id, x.bal FROM (
    SELECT t.id, round(sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END)
                   OVER (ORDER BY t.moved_at, t.created_at, t.id ROWS UNBOUNDED PRECEDING), 2) AS bal
      FROM treasury t
     WHERE t.branch_id = p_branch AND (p_method IS NULL OR COALESCE(t.payment_method, 'cash') = p_method)
  ) x WHERE x.id = ANY (p_ids)
$function$;

-- the count's own voucher row sits at the count moment
DO $$
DECLARE d text := pg_get_functiondef('public._apply_vessel_count(uuid, text, uuid, text)'::regprocedure);
  a text := 'PERFORM set_config(''app.vessel_count_op'', ''1'', true);
  v_v := public.create_manual_voucher(';
  b text := 'PERFORM set_config(''app.vessel_count_op'', '''', true);
  UPDATE public.vessel_counts SET status = ''applied''';
BEGIN
  IF position('app.move_time' IN d) > 0 THEN RETURN; END IF;
  IF position(a IN d) = 0 OR position(b IN d) = 0 THEN RAISE EXCEPTION '0328: _apply_vessel_count not the expected version'; END IF;
  d := replace(d, a, 'PERFORM set_config(''app.vessel_count_op'', ''1'', true);
  PERFORM set_config(''app.move_time'', to_char(coalesce(c.count_at, now()) AT TIME ZONE ''Africa/Cairo'', ''HH24:MI:SS.US''), true);
  v_v := public.create_manual_voucher(');
  d := replace(d, b, 'PERFORM set_config(''app.vessel_count_op'', '''', true);
  PERFORM set_config(''app.move_time'', '''', true);
  UPDATE public.vessel_counts SET status = ''applied''');
  EXECUTE d;
END $$;

-- submit: the count is read at a moment (owner may type the time of an old day)
DROP FUNCTION IF EXISTS public.submit_vessel_count(uuid, text, numeric, text, date, text, uuid, text);
CREATE OR REPLACE FUNCTION public.submit_vessel_count(p_branch uuid, p_method text, p_actual numeric, p_note text DEFAULT NULL::text,
  p_date date DEFAULT NULL::date, p_treatment text DEFAULT NULL::text, p_employee uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text,
  p_time time DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_uid uuid := auth.uid(); v_t uuid; v_owner boolean; v_mode text; v_day date := public.cairo_today(); v_sys numeric; v_id uuid; v_num text;
  v_actual numeric := round(p_actual, 2); r record; v_at timestamptz;
BEGIN
  PERFORM public.assert_access(p_branch, NULL);
  SELECT tenant_id INTO v_t FROM public.branches WHERE id = p_branch;
  v_owner := public.is_owner(v_uid);
  v_mode := public.vessel_count_mode(v_t);
  IF NOT v_owner THEN
    IF v_mode <> 'approval' THEN RAISE EXCEPTION 'تسوية الوعاء للمالك بس (من الإعدادات)' USING ERRCODE = '42501'; END IF;
    IF NOT public.perm_resolve(v_uid, 'vessel_counts.create', p_branch) THEN
      RAISE EXCEPTION 'مش مسموحلك تعمل تسوية الوعاء في الفرع ده — الصلاحية بتتفتح من الإعدادات ← الموظفين' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF p_method IS NULL OR NOT public.vessel_is_known(v_t, p_method) THEN RAISE EXCEPTION 'الوعاء مش موجود'; END IF;
  IF EXISTS (SELECT 1 FROM public.transfer_fees WHERE tenant_id = v_t AND payment_method = p_method AND kind = 'virtual') THEN
    RAISE EXCEPTION 'ده وعاء دفتري — مفيش فيه فلوس تتعدّ';
  END IF;
  IF v_actual IS NULL OR v_actual < 0 THEN RAISE EXCEPTION 'اكتب الفلوس اللي في الوعاء فعلاً (صفر أو أكتر)'; END IF;
  IF p_date IS NOT NULL AND p_date <> v_day THEN
    IF NOT v_owner THEN RAISE EXCEPTION 'تسوية بتاريخ قديم للمالك بس'; END IF;
    IF p_date > v_day THEN RAISE EXCEPTION 'مينفعش تاريخ بعد النهارده'; END IF;
    IF p_date < DATE '2026-01-01' THEN RAISE EXCEPTION 'التاريخ لازم يكون في 2026'; END IF;
    v_day := p_date;
  END IF;
  IF p_time IS NOT NULL AND NOT v_owner THEN RAISE EXCEPTION 'تحديد ساعة التسوية لصاحب الشركة فقط'; END IF;
  v_at := public._count_moment(v_day, p_time);
  IF v_at > now() + interval '1 minute' THEN RAISE EXCEPTION 'هذه الساعة لم تأتِ بعد'; END IF;
  IF EXISTS (SELECT 1 FROM public.vessel_counts WHERE branch_id = p_branch AND payment_method = p_method AND status = 'pending') THEN
    RAISE EXCEPTION 'فيه تسوية للوعاء ده مستنية موافقة المالك — استنى ردّه الأول';
  END IF;
  v_sys := public._vessel_balance_at(p_branch, p_method, v_at);
  v_num := 'VC' || lpad(nextval('public.vessel_count_seq')::text, 5, '0');
  INSERT INTO public.vessel_counts (tenant_id, branch_id, count_number, payment_method, count_date, count_at, system_balance, actual_balance, difference,
                                    status, note, counted_by)
  VALUES (v_t, p_branch, v_num, p_method, v_day, v_at, v_sys, v_actual, round(v_actual - v_sys, 2), 'pending', nullif(btrim(coalesce(p_note, '')), ''), v_uid)
  RETURNING id INTO v_id;
  IF v_owner THEN
    RETURN public._apply_vessel_count(v_id, p_treatment, p_employee, coalesce(nullif(btrim(coalesce(p_reason, '')), ''), p_note))
           || jsonb_build_object('status', 'applied');
  END IF;
  FOR r IN SELECT DISTINCT x.u AS user_id FROM (SELECT ur.user_id AS u FROM public.user_roles ur WHERE ur.tenant_id = v_t AND ur.role::text = 'owner'
                                             UNION SELECT owner_user_id FROM public.tenants WHERE id = v_t) x WHERE x.u IS NOT NULL LOOP
    INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
    VALUES (v_t, r.user_id, 'تسوية وعاء مستنية موافقتك ' || v_num,
            public._vessel_label(v_t, p_method) || ' — ' || (SELECT name FROM public.branches WHERE id = p_branch) || ': في السيستم ' || v_sys
              || ' والفعلي ' || v_actual || ' (' || CASE WHEN v_actual < v_sys THEN 'عجز ' ELSE 'زيادة ' END || abs(v_actual - v_sys) || ')',
            'vessel_count', '/branch/' || p_branch || '/treasury?tab=vessel_counts', 'vessel_counts', v_id);
  END LOOP;
  RETURN jsonb_build_object('id', v_id, 'number', v_num, 'status', 'pending', 'difference', round(v_actual - v_sys, 2));
END $function$;

-- what an edit compares with: the same moment and vessel → the count's own «في النظام»; else the vessel at the new
-- moment without the old count's own voucher
CREATE OR REPLACE FUNCTION public._count_edit_system(c public.vessel_counts, p_method text, p_at timestamptz)
RETURNS numeric LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $function$
DECLARE v numeric; v_own numeric := 0;
BEGIN
  IF p_method = c.payment_method AND p_at = c.count_at THEN RETURN c.system_balance; END IF;
  v := public._vessel_balance_at(c.branch_id, p_method, p_at);
  IF c.status = 'applied' AND c.voucher_id IS NOT NULL AND p_method = c.payment_method THEN
    SELECT coalesce(sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END), 0) INTO v_own
      FROM public.vouchers vv JOIN public.treasury t ON t.id = vv.treasury_id
     WHERE vv.id = c.voucher_id AND vv.status::text = 'active' AND t.moved_at <= p_at;
  END IF;
  RETURN round(v - v_own, 2);
END $function$;
REVOKE ALL ON FUNCTION public._count_edit_system(public.vessel_counts, text, timestamptz) FROM PUBLIC, anon, authenticated;

DROP FUNCTION IF EXISTS public.vessel_count_edit_preview(uuid);
CREATE OR REPLACE FUNCTION public.vessel_count_edit_preview(p_id uuid, p_date date DEFAULT NULL, p_time time DEFAULT NULL, p_method text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE c public.vessel_counts%ROWTYPE; v_method text; v_at timestamptz;
BEGIN
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'تعديل تسوية الوعاء لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM public.vessel_counts WHERE id = p_id AND tenant_id = public.current_tenant_id();
  IF NOT FOUND OR c.status NOT IN ('pending', 'applied') THEN RAISE EXCEPTION 'التسوية غير موجودة أو لا يمكن تعديلها'; END IF;
  v_method := coalesce(nullif(p_method, ''), c.payment_method);
  v_at := CASE WHEN p_date IS NULL AND p_time IS NULL THEN c.count_at ELSE public._count_moment(coalesce(p_date, c.count_date), p_time) END;
  IF c.count_at IS NOT NULL AND date_trunc('minute', v_at) = date_trunc('minute', c.count_at) THEN v_at := c.count_at; END IF;
  RETURN jsonb_build_object('id', c.id, 'number', c.count_number, 'status', c.status, 'date', c.count_date, 'at', c.count_at,
    'method', c.payment_method, 'label', public._vessel_label(c.tenant_id, c.payment_method),
    'new_method', v_method, 'new_label', public._vessel_label(c.tenant_id, v_method), 'new_at', v_at,
    'system_before', c.system_balance, 'system_now', public._count_edit_system(c, v_method, least(v_at, now())),
    'actual', c.actual_balance, 'difference', c.difference, 'treatment', c.treatment, 'employee_id', c.employee_id, 'note', c.note,
    'from_allocation', EXISTS (SELECT 1 FROM public.vessel_allocations a WHERE a.vessel_count_id = c.id));
END $function$;

DROP FUNCTION IF EXISTS public.edit_vessel_count(uuid, numeric, text, text, uuid, text);
CREATE OR REPLACE FUNCTION public.edit_vessel_count(p_id uuid, p_actual numeric, p_reason text, p_treatment text DEFAULT NULL,
  p_employee uuid DEFAULT NULL, p_note text DEFAULT NULL, p_date date DEFAULT NULL, p_time time DEFAULT NULL, p_method text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE c public.vessel_counts%ROWTYPE; v_uid uuid := auth.uid(); v_actual numeric := round(p_actual, 2); v_sys numeric;
  v_id uuid; v_num text; v_res jsonb; v_method text; v_day date; v_at timestamptz; v_moved boolean;
BEGIN
  IF NOT public.is_owner(v_uid) THEN RAISE EXCEPTION 'تعديل تسوية الوعاء لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM public.vessel_counts WHERE id = p_id AND tenant_id = public.current_tenant_id() FOR UPDATE;
  IF NOT FOUND OR c.status NOT IN ('pending', 'applied') THEN RAISE EXCEPTION 'التسوية غير موجودة أو لا يمكن تعديلها'; END IF;
  PERFORM public.assert_access(c.branch_id, NULL);
  IF v_actual IS NULL OR v_actual < 0 THEN RAISE EXCEPTION 'اكتب الأموال التي في الوعاء فعلاً (صفر أو أكثر)'; END IF;

  v_method := coalesce(nullif(p_method, ''), c.payment_method);
  v_day := coalesce(p_date, c.count_date);
  v_at := CASE WHEN p_date IS NULL AND p_time IS NULL THEN c.count_at ELSE public._count_moment(v_day, p_time) END;
  IF c.count_at IS NOT NULL AND date_trunc('minute', v_at) = date_trunc('minute', c.count_at) THEN v_at := c.count_at; END IF;
  v_moved := v_method <> c.payment_method OR v_at IS DISTINCT FROM c.count_at;
  IF v_moved THEN
    IF NOT public.vessel_is_known(c.tenant_id, v_method) THEN RAISE EXCEPTION 'الوعاء غير موجود'; END IF;
    IF EXISTS (SELECT 1 FROM public.transfer_fees WHERE tenant_id = c.tenant_id AND payment_method = v_method AND kind = 'virtual') THEN
      RAISE EXCEPTION 'هذا وعاء دفتري — لا توجد فيه أموال تُعدّ';
    END IF;
    IF v_day > public.cairo_today() OR v_at > now() + interval '1 minute' THEN RAISE EXCEPTION 'لا يمكن أن تكون التسوية في وقت لم يأتِ بعد'; END IF;
    IF v_day < DATE '2026-01-01' THEN RAISE EXCEPTION 'التاريخ يجب أن يكون 2026 أو بعده'; END IF;
    IF EXISTS (SELECT 1 FROM public.vessel_counts WHERE branch_id = c.branch_id AND payment_method = v_method AND status = 'pending' AND id <> c.id) THEN
      RAISE EXCEPTION 'توجد تسوية لهذا الوعاء تنتظر موافقة المالك — قرّر فيها أولاً';
    END IF;
  END IF;

  -- waiting for approval: nothing was booked — change it in place
  IF c.status = 'pending' THEN
    v_sys := CASE WHEN v_moved THEN public._vessel_balance_at(c.branch_id, v_method, v_at) ELSE c.system_balance END;
    UPDATE public.vessel_counts SET actual_balance = v_actual, difference = round(v_actual - v_sys, 2), system_balance = v_sys,
           payment_method = v_method, count_date = v_day, count_at = v_at,
           note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), note)
     WHERE id = c.id;
    RETURN jsonb_build_object('id', c.id, 'number', c.count_number, 'status', 'pending', 'difference', round(v_actual - v_sys, 2));
  END IF;

  IF coalesce(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'اكتب سبب التعديل'; END IF;
  IF EXISTS (SELECT 1 FROM public.vessel_allocations a WHERE a.vessel_count_id = c.id) THEN
    RAISE EXCEPTION 'التسوية % جاءت من «توزيع على الأرقام» — ألغها وأعد التوزيع', c.count_number;
  END IF;

  -- 1) the old count is cancelled on its own day (its voucher / advance reversed at its own moment)
  IF c.voucher_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.vouchers WHERE id = c.voucher_id AND status::text = 'active') THEN
    PERFORM set_config('app.vessel_count_op', '1', true);
    PERFORM public.cancel_voucher(c.voucher_id, 'تعديل تسوية الوعاء ' || c.count_number || ' — ' || btrim(p_reason));
    PERFORM set_config('app.vessel_count_op', '', true);
  END IF;
  UPDATE public.vessel_counts SET status = 'cancelled', cancel_reason = 'تعديل التسوية: ' || btrim(p_reason),
         cancelled_by = v_uid, cancelled_at = now()
   WHERE id = c.id;

  -- 2) the new count: same vessel and moment → the same «في النظام»; else the vessel at the new moment (old voucher gone)
  v_sys := CASE WHEN v_moved THEN public._vessel_balance_at(c.branch_id, v_method, v_at) ELSE c.system_balance END;
  v_num := 'VC' || lpad(nextval('public.vessel_count_seq')::text, 5, '0');
  INSERT INTO public.vessel_counts (tenant_id, branch_id, count_number, payment_method, count_date, count_at, system_balance, actual_balance, difference,
                                    status, note, counted_by, replaces_count_id)
  VALUES (c.tenant_id, c.branch_id, v_num, v_method, v_day, v_at, v_sys, v_actual, round(v_actual - v_sys, 2), 'pending',
          coalesce(nullif(btrim(coalesce(p_note, '')), ''), c.note), coalesce(c.counted_by, v_uid), c.id)
  RETURNING id INTO v_id;
  UPDATE public.vessel_counts SET replaced_by_id = v_id WHERE id = c.id;
  v_res := public._apply_vessel_count(v_id, p_treatment, p_employee, btrim(p_reason));
  RETURN v_res || jsonb_build_object('status', 'applied', 'replaces', c.count_number);
END $function$;

-- the board: the count's moment and what changed under it since («drift»)
DO $$
DECLARE d text := pg_get_functiondef('public.vessel_count_board(uuid)'::regprocedure);
  a text := '''date'', c.count_date, ''system'', c.system_balance,';
BEGIN
  IF position('''drift''' IN d) > 0 THEN RETURN; END IF;
  IF position(a IN d) = 0 THEN RAISE EXCEPTION '0328: vessel_count_board not the expected version'; END IF;
  d := replace(d, a, '''date'', c.count_date, ''at'', c.count_at,
                  ''drift'', CASE WHEN c.status = ''applied'' AND c.count_at IS NOT NULL
                                  THEN round(public._vessel_balance_at(c.branch_id, c.payment_method, c.count_at) - c.actual_balance, 2) END,
                  ''system'', c.system_balance,');
  EXECUTE d;
END $$;

-- a row written later with a moment before an applied count → tell the owners (once per count per hour)
CREATE OR REPLACE FUNCTION public.treasury_count_drift_trg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE c record; r record;
BEGIN
  IF public.sahl_import_mode() OR coalesce(current_setting('app.vessel_count_op', true), '') = '1' THEN RETURN NULL; END IF;
  FOR c IN SELECT vc.* FROM public.vessel_counts vc
            WHERE vc.branch_id = NEW.branch_id AND vc.payment_method = coalesce(nullif(NEW.payment_method, ''), 'cash')
              AND vc.status = 'applied' AND vc.count_at IS NOT NULL
              AND coalesce(vc.decided_at, vc.counted_at) < now() - interval '2 seconds'
              AND CASE WHEN TG_OP = 'INSERT' THEN NEW.moved_at <= vc.count_at
                       ELSE (OLD.moved_at <= vc.count_at) IS DISTINCT FROM (NEW.moved_at <= vc.count_at) END
  LOOP
    IF EXISTS (SELECT 1 FROM public.notifications n WHERE n.related_entity = 'vessel_counts' AND n.related_entity_id = c.id
                AND n.type = 'vessel_count_drift' AND n.created_at > now() - interval '1 hour') THEN CONTINUE; END IF;
    FOR r IN SELECT DISTINCT x.u AS user_id FROM (SELECT ur.user_id AS u FROM public.user_roles ur WHERE ur.tenant_id = c.tenant_id AND ur.role::text = 'owner'
                                               UNION SELECT owner_user_id FROM public.tenants WHERE id = c.tenant_id) x WHERE x.u IS NOT NULL LOOP
      INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
      VALUES (c.tenant_id, r.user_id, 'حركة سُجّلت بوقت قبل التسوية ' || c.count_number,
              public._vessel_label(c.tenant_id, c.payment_method) || ' — ' || (SELECT name FROM public.branches WHERE id = c.branch_id)
                || ': حركة ' || NEW.amount || ' وقتها قبل العدّ — راجع التسوية وعدّلها إن لزم',
              'vessel_count_drift', '/branch/' || c.branch_id || '/treasury?tab=vessel_counts', 'vessel_counts', c.id);
    END LOOP;
  END LOOP;
  RETURN NULL;
END $function$;
DROP TRIGGER IF EXISTS zz_treasury_count_drift ON public.treasury;
CREATE TRIGGER zz_treasury_count_drift AFTER INSERT OR UPDATE OF moved_at, transaction_time, transaction_date ON public.treasury
  FOR EACH ROW EXECUTE FUNCTION public.treasury_count_drift_trg();

-- the owner moves a till row to another hour of the same day (with its siblings: fee row, the other side of a transfer)
CREATE OR REPLACE FUNCTION public.set_movement_time(p_treasury_id uuid, p_time time)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE t public.treasury%ROWTYPE; v_at timestamptz; n int;
BEGIN
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'تعديل ساعة الحركة لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  SELECT * INTO t FROM public.treasury WHERE id = p_treasury_id AND tenant_id = public.current_tenant_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'الحركة غير موجودة'; END IF;
  IF p_time IS NULL THEN RAISE EXCEPTION 'اكتب الساعة'; END IF;
  IF t.transaction_date IS NULL THEN RAISE EXCEPTION 'الحركة بلا تاريخ'; END IF;
  IF public.ledger_effective_date(t.tenant_id, t.transaction_date) <> t.transaction_date THEN RAISE EXCEPTION 'فترة هذه الحركة مقفولة'; END IF;
  IF EXISTS (SELECT 1 FROM public.vessel_counts vc JOIN public.vouchers v ON v.id = vc.voucher_id WHERE v.treasury_id = t.id) THEN
    RAISE EXCEPTION 'هذه حركة تسوية وعاء — عدّلها من «تعديل» التسوية';
  END IF;
  v_at := (t.transaction_date + p_time) AT TIME ZONE 'Africa/Cairo';
  IF v_at > now() + interval '1 minute' THEN RAISE EXCEPTION 'هذه الساعة لم تأتِ بعد'; END IF;
  UPDATE public.treasury s SET transaction_time = p_time
   WHERE s.tenant_id = t.tenant_id AND s.transaction_date = t.transaction_date AND s.category IS DISTINCT FROM 'إلغاء سند'
     AND (s.id = t.id OR (t.reference_id IS NOT NULL AND s.reference_id = t.reference_id));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('rows', n, 'at', v_at);
END $function$;

-- the *_at doors: same as the originals + the hour of the rows (owner / manager)
CREATE OR REPLACE FUNCTION public._move_time_set(p_day date, p_time time)
RETURNS void LANGUAGE plpgsql SET search_path TO 'public' AS $function$
BEGIN
  IF p_time IS NULL THEN RETURN; END IF;
  IF NOT (public.is_owner(auth.uid()) OR public.is_admin(auth.uid())) THEN RAISE EXCEPTION 'تحديد ساعة الحركة للمالك والمدير فقط' USING ERRCODE = '42501'; END IF;
  IF ((coalesce(p_day, public.cairo_today()) + p_time) AT TIME ZONE 'Africa/Cairo') > now() + interval '1 minute' THEN
    RAISE EXCEPTION 'هذه الساعة لم تأتِ بعد';
  END IF;
  PERFORM set_config('app.move_time', p_time::text, true);
END $function$;

CREATE OR REPLACE FUNCTION public.create_manual_voucher_at(p_branch_id uuid, p_type voucher_type, p_category_id uuid, p_amount numeric,
  p_payment_method text, p_reference_number text DEFAULT NULL, p_transferred_to text DEFAULT NULL, p_fee_amount numeric DEFAULT 0,
  p_party_type voucher_party_type DEFAULT NULL, p_party_id uuid DEFAULT NULL, p_party_name text DEFAULT NULL, p_description text DEFAULT NULL,
  p_voucher_date date DEFAULT NULL, p_transferred_from text DEFAULT NULL, p_time time DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE v uuid;
BEGIN
  PERFORM public._move_time_set(p_voucher_date, p_time);
  v := public.create_manual_voucher(p_branch_id, p_type, p_category_id, p_amount, p_payment_method, p_reference_number, p_transferred_to,
         p_fee_amount, p_party_type, p_party_id, p_party_name, p_description, coalesce(p_voucher_date, public.cairo_today()), p_transferred_from);
  PERFORM set_config('app.move_time', '', true);
  RETURN v;
END $function$;

CREATE OR REPLACE FUNCTION public.transfer_between_vessels_at(p_branch uuid, p_from text, p_to text, p_amount numeric, p_fee_mode text DEFAULT 'none',
  p_fee_value numeric DEFAULT 0, p_date date DEFAULT NULL, p_notes text DEFAULT NULL, p_from_account text DEFAULT NULL, p_to_account text DEFAULT NULL,
  p_time time DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE v jsonb;
BEGIN
  PERFORM public._move_time_set(p_date, p_time);
  v := public.transfer_between_vessels(p_branch, p_from, p_to, p_amount, p_fee_mode, p_fee_value, p_date, p_notes, p_from_account, p_to_account);
  PERFORM set_config('app.move_time', '', true);
  RETURN v;
END $function$;

CREATE OR REPLACE FUNCTION public.transfer_treasury_atomic_at(p_from_branch uuid, p_to_branch uuid, p_amount numeric, p_reason text,
  p_payment_method text DEFAULT 'cash', p_fee_amount numeric DEFAULT 0, p_reference_number text DEFAULT NULL, p_transfer_to_account text DEFAULT NULL,
  p_fee_actually_charged boolean DEFAULT true, p_date date DEFAULT NULL, p_transfer_from_account text DEFAULT NULL, p_fee_mode text DEFAULT NULL,
  p_fee_value numeric DEFAULT NULL, p_time time DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE v uuid;
BEGIN
  PERFORM public._move_time_set(p_date, p_time);
  v := public.transfer_treasury_atomic(p_from_branch, p_to_branch, p_amount, p_reason, p_payment_method, p_fee_amount, p_reference_number,
         p_transfer_to_account, p_fee_actually_charged, p_date, p_transfer_from_account, p_fee_mode, p_fee_value);
  PERFORM set_config('app.move_time', '', true);
  RETURN v;
END $function$;

REVOKE ALL ON FUNCTION public.treasury_count_drift_trg() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.treasury_moment(date, time, timestamptz), public._move_time_set(date, time) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.treasury_moment(date, time, timestamptz), public._move_time_set(date, time) TO authenticated;
REVOKE ALL ON FUNCTION public.vessel_balance_preview(uuid, text, date, time), public.submit_vessel_count(uuid, text, numeric, text, date, text, uuid, text, time),
  public.vessel_count_edit_preview(uuid, date, time, text), public.edit_vessel_count(uuid, numeric, text, text, uuid, text, date, time, text),
  public.set_movement_time(uuid, time),
  public.create_manual_voucher_at(uuid, voucher_type, uuid, numeric, text, text, text, numeric, voucher_party_type, uuid, text, text, date, text, time),
  public.transfer_between_vessels_at(uuid, text, text, numeric, text, numeric, date, text, text, text, time),
  public.transfer_treasury_atomic_at(uuid, uuid, numeric, text, text, numeric, text, text, boolean, date, text, text, numeric, time) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vessel_balance_preview(uuid, text, date, time), public.submit_vessel_count(uuid, text, numeric, text, date, text, uuid, text, time),
  public.vessel_count_edit_preview(uuid, date, time, text), public.edit_vessel_count(uuid, numeric, text, text, uuid, text, date, time, text),
  public.set_movement_time(uuid, time),
  public.create_manual_voucher_at(uuid, voucher_type, uuid, numeric, text, text, text, numeric, voucher_party_type, uuid, text, text, date, text, time),
  public.transfer_between_vessels_at(uuid, text, text, numeric, text, numeric, date, text, text, text, time),
  public.transfer_treasury_atomic_at(uuid, uuid, numeric, text, text, numeric, text, text, boolean, date, text, text, numeric, time) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('vessel_balance_preview', '0328', 'read: a vessel at a moment (count / edit forms), branch read access'),
  ('set_movement_time', '0328', 'company owner: move a till row to another hour of its own day')
ON CONFLICT (function_name) DO NOTHING;
