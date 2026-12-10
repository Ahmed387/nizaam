-- 0357 (owner «طبق» 2026-12-10): a count on a SHARED wallet is ONE count for every branch and starts the wallet from scratch.
--   «تسوية للمحافظ تظهر عند كل الفروع … ونبدأ من جديد … لو اتعمل تعديل علي التسوية يتعمل علي الكل … لو قلت تنزل عل الارباح …
--    تظهر شاشة احط الخسارة او الربح دة علي اي فرع ولا اجزاءها ولا اوزعها بالتساوي». Replaces the per-branch P&L of 0355.
--  * The counting branch (P) ends with the whole wallet: every other branch's part on the written shared numbers moves to P as a
--    money transfer between branches (till rows category `transfer` at the count moment, 1910 legs, a line in «الفروع الداخلية»)
--    — no profit effect.
--  * The difference is ONE number for the wallet: counted − (P's vessel + the other branches' parts) («في النظام» = whole).
--  * Who bears it (`split_mode`): «بالتساوي» on every branch (default) / one branch / parts typed by the owner (sum = the
--    difference) / «كل فرع فرقه» (each branch its own part, as 0355). «على السنين التي فاتت» and «على موظف» stay on P.
--    A branch's share is booked in ITS books (loss / gain voucher in its vessel) and the money comes from P by the same transfer.
--  * The children (one per other branch) carry that branch's lines → 0, its share and the transfer; they are not listed on
--    their own — the parent count shows in every branch's list. Cancel / edit of the parent cancels everything on its day.

ALTER TABLE public.vessel_counts
  ADD COLUMN IF NOT EXISTS shared_parts jsonb,
  ADD COLUMN IF NOT EXISTS split_mode text CHECK (split_mode IN ('equal', 'one', 'parts', 'own')),
  ADD COLUMN IF NOT EXISTS split_branch uuid REFERENCES public.branches(id),
  ADD COLUMN IF NOT EXISTS split_parts jsonb,
  ADD COLUMN IF NOT EXISTS part_amount numeric(14, 2),
  ADD COLUMN IF NOT EXISTS share_amount numeric(14, 2),
  ADD COLUMN IF NOT EXISTS move_rows uuid[];

-- the moves of a shared count never fail on the sender's vessel balance (they are book moves between branches at the count moment)
DO $$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.check_treasury_balance()'::regprocedure);
  IF position('0357' IN d) > 0 THEN RETURN; END IF;
  n := replace(d, 'IF public.sahl_import_mode() THEN RETURN NEW; END IF;',
    'IF public.sahl_import_mode() THEN RETURN NEW; END IF;
  -- 0357: the moves of a shared-wallet count between branches
  IF NEW.category = ''transfer'' AND coalesce(current_setting(''app.shared_wallet_move'', true), '''') = ''1'' THEN RETURN NEW; END IF;');
  IF n = d THEN RAISE EXCEPTION '0357: check_treasury_balance shape changed'; END IF;
  EXECUTE n;
END $$;

-- the other branches' parts on the written SHARED numbers at a moment
CREATE OR REPLACE FUNCTION public._shared_parts_at(p_tenant uuid, p_branch uuid, p_lines jsonb, p_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('branch_id', x.b, 'part', x.part) ORDER BY x.b), '[]'::jsonb) FROM (
    SELECT br.id b, round(sum(public._vessel_account_balance_at(a.id, br.id, p_at)), 2) part
      FROM jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) e
      JOIN public.vessel_accounts a ON a.id = (e->>'id')::uuid AND a.branch_id IS NULL
      JOIN public.branches br ON br.tenant_id = p_tenant AND br.id <> p_branch AND NOT coalesce(br.is_system, false)
     GROUP BY br.id) x
   WHERE abs(x.part) >= 0.01
$$;

CREATE OR REPLACE FUNCTION public._is_shared_count(c public.vessel_counts)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT c.parent_count_id IS NULL AND c.number_lines IS NOT NULL
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(c.number_lines) e JOIN public.vessel_accounts a ON a.id = (e->>'id')::uuid AND a.branch_id IS NULL)
$$;

-- on insert: «في النظام» = the whole wallet, and the owner's split choice
CREATE OR REPLACE FUNCTION public.trg_vessel_count_shared_before()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE v_parts jsonb; v_extra numeric; v_mode text;
BEGIN
  IF NOT public._is_shared_count(NEW) THEN RETURN NEW; END IF;
  v_parts := public._shared_parts_at(NEW.tenant_id, NEW.branch_id, NEW.number_lines, coalesce(NEW.count_at, now()));
  v_extra := coalesce((SELECT sum((e->>'part')::numeric) FROM jsonb_array_elements(v_parts) e), 0);
  NEW.shared_parts := v_parts;
  NEW.system_balance := round(NEW.system_balance + v_extra, 2);
  NEW.difference := round(NEW.actual_balance - NEW.system_balance, 2);
  v_mode := nullif(current_setting('app.vessel_split_mode', true), '');
  NEW.split_mode := coalesce(v_mode, NEW.split_mode, 'equal');
  NEW.split_branch := coalesce(nullif(current_setting('app.vessel_split_branch', true), '')::uuid, NEW.split_branch);
  NEW.split_parts := coalesce(nullif(current_setting('app.vessel_split_parts', true), '')::jsonb, NEW.split_parts);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS vessel_count_split_zshared_before ON public.vessel_counts;
CREATE TRIGGER vessel_count_split_zshared_before BEFORE INSERT ON public.vessel_counts
  FOR EACH ROW EXECUTE FUNCTION public.trg_vessel_count_shared_before();

-- one money move between P and another branch, at the count moment; returns the two till rows
CREATE OR REPLACE FUNCTION public._shared_wallet_move(c public.vessel_counts, p_child uuid, p_giver uuid, p_taker uuid, p_amount numeric, p_desc text)
RETURNS uuid[] LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_out uuid; v_in uuid; v_amt numeric := round(abs(p_amount), 2);
BEGIN
  IF v_amt < 0.01 THEN RETURN ARRAY[]::uuid[]; END IF;
  PERFORM set_config('app.shared_wallet_move', '1', true);
  PERFORM set_config('app.vessel_count_op', '1', true);
  PERFORM set_config('app.skip_treasury_voucher', '1', true);
  PERFORM set_config('app.move_time', to_char(coalesce(c.count_at, now()) AT TIME ZONE 'Africa/Cairo', 'HH24:MI:SS.US'), true);
  INSERT INTO public.treasury (branch_id, type, category, amount, description, created_by, tenant_id, payment_method, reference_number,
                               reference_id, transaction_date, created_at)
  VALUES (p_giver, 'expense', 'transfer', v_amt, 'تحويل لفرع ' || public.tr_branch(p_taker) || ': ' || p_desc,
          coalesce(auth.uid(), c.counted_by), c.tenant_id, c.payment_method, c.count_number, p_child, c.count_date, now())
  RETURNING id INTO v_out;
  PERFORM public.post_treasury_transfer_leg(v_out);
  INSERT INTO public.treasury (branch_id, type, category, amount, description, created_by, tenant_id, payment_method, reference_number,
                               reference_id, transaction_date, created_at)
  VALUES (p_taker, 'income', 'transfer', v_amt, 'تحويل وارد من ' || public.tr_branch(p_giver) || ': ' || p_desc,
          coalesce(auth.uid(), c.counted_by), c.tenant_id, c.payment_method, c.count_number, p_child, c.count_date, now())
  RETURNING id INTO v_in;
  PERFORM public.post_treasury_transfer_leg(v_in);
  PERFORM set_config('app.shared_wallet_move', '', true);
  PERFORM set_config('app.vessel_count_op', '', true);
  PERFORM set_config('app.skip_treasury_voucher', '', true);
  PERFORM set_config('app.move_time', '', true);
  -- «الفروع الداخلية»: the giver gave, the taker took
  IF public._ib_should_record(p_giver) THEN
    INSERT INTO public.internal_branch_lines (tenant_id, branch_id, other_branch_id, line_date, kind, source_table, source_id, reference, amount, description)
    VALUES (c.tenant_id, p_giver, p_taker, c.count_date, 'money', 'vessel_counts', p_child, c.count_number, v_amt, p_desc)
    ON CONFLICT (source_table, source_id, branch_id) DO UPDATE SET amount = EXCLUDED.amount, other_branch_id = EXCLUDED.other_branch_id,
      description = EXCLUDED.description, voided = false, voided_at = NULL;
  END IF;
  IF public._ib_should_record(p_taker) THEN
    INSERT INTO public.internal_branch_lines (tenant_id, branch_id, other_branch_id, line_date, kind, source_table, source_id, reference, amount, description)
    VALUES (c.tenant_id, p_taker, p_giver, c.count_date, 'money', 'vessel_counts', p_child, c.count_number, -v_amt, p_desc)
    ON CONFLICT (source_table, source_id, branch_id) DO UPDATE SET amount = EXCLUDED.amount, other_branch_id = EXCLUDED.other_branch_id,
      description = EXCLUDED.description, voided = false, voided_at = NULL;
  END IF;
  RETURN ARRAY[v_out, v_in];
END $function$;

-- at apply time: fresh parts, the shares, the children (moves + their share), and P's own share (what P's voucher books)
CREATE OR REPLACE FUNCTION public._shared_count_prepare(p_count uuid, p_treatment text, p_employee uuid)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE c public.vessel_counts%ROWTYPE; v_at timestamptz; v_parts jsonb; v_own numeric; v_whole numeric; v_d numeric; v_n int;
  sb record; v_s numeric; v_part numeric; v_sum numeric := 0; v_child uuid; v_num text; v_lines jsonb; v_sys numeric; v_delta numeric;
  v_rows uuid[]; v_desc text; v_mode text; v_reason text;
BEGIN
  SELECT * INTO c FROM public.vessel_counts WHERE id = p_count FOR UPDATE;
  v_at := coalesce(c.count_at, c.counted_at, now());
  v_parts := public._shared_parts_at(c.tenant_id, c.branch_id, c.number_lines, v_at);
  v_own := public._vessel_balance_at(c.branch_id, c.payment_method, v_at);
  v_whole := round(v_own + coalesce((SELECT sum((e->>'part')::numeric) FROM jsonb_array_elements(v_parts) e), 0), 2);
  v_d := round(c.actual_balance - v_whole, 2);
  UPDATE public.vessel_counts SET shared_parts = v_parts, system_balance = v_whole, difference = v_d WHERE id = c.id;
  IF v_d < 0 AND coalesce(p_treatment, '') NOT IN ('loss', 'employee', 'prior_years') THEN
    RAISE EXCEPTION 'العجز % — اختر: خسارة على الشركة، على موظف، أو على السنين التي فاتت', abs(v_d);
  END IF;
  IF v_d > 0 AND coalesce(p_treatment, '') NOT IN ('gain', 'prior_years') THEN
    RAISE EXCEPTION 'الزيادة % — اختر: ربح (إيرادات أخرى) أو على السنين التي فاتت', v_d;
  END IF;
  v_mode := CASE WHEN abs(v_d) < 0.01 OR coalesce(p_treatment, '') IN ('prior_years', 'employee') THEN 'home' ELSE coalesce(c.split_mode, 'equal') END;
  CREATE TEMP TABLE IF NOT EXISTS _sw_share (bid uuid, part numeric, share numeric) ON COMMIT DROP;
  DELETE FROM _sw_share WHERE true;
  INSERT INTO _sw_share
  SELECT br.id, coalesce((SELECT (e->>'part')::numeric FROM jsonb_array_elements(v_parts) e WHERE (e->>'branch_id')::uuid = br.id), 0), 0
    FROM public.branches br WHERE br.tenant_id = c.tenant_id AND NOT coalesce(br.is_system, false);
  SELECT count(*) INTO v_n FROM _sw_share;
  IF v_mode = 'equal' THEN
    UPDATE _sw_share SET share = round(v_d / v_n, 2) WHERE bid <> c.branch_id;
  ELSIF v_mode = 'one' THEN
    IF c.split_branch IS NULL OR NOT EXISTS (SELECT 1 FROM _sw_share WHERE bid = c.split_branch) THEN RAISE EXCEPTION 'اختر الفرع الذي يتحمل الفرق'; END IF;
    UPDATE _sw_share SET share = CASE WHEN bid = c.split_branch THEN v_d ELSE 0 END WHERE bid <> c.branch_id;
  ELSIF v_mode = 'parts' THEN
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(c.split_parts, '[]'::jsonb)) e WHERE NOT EXISTS (SELECT 1 FROM _sw_share s WHERE s.bid = (e->>'branch_id')::uuid)) THEN
      RAISE EXCEPTION 'يوجد فرع غير معروف في أجزاء الفرق';
    END IF;
    IF abs(coalesce((SELECT sum((e->>'amount')::numeric) FROM jsonb_array_elements(coalesce(c.split_parts, '[]'::jsonb)) e), 0) - v_d) >= 0.01 THEN
      RAISE EXCEPTION 'مجموع أجزاء الفرق % لا يساوي الفرق %', coalesce((SELECT sum((e->>'amount')::numeric) FROM jsonb_array_elements(coalesce(c.split_parts, '[]'::jsonb)) e), 0), v_d;
    END IF;
    UPDATE _sw_share s SET share = round(coalesce((SELECT (e->>'amount')::numeric FROM jsonb_array_elements(c.split_parts) e WHERE (e->>'branch_id')::uuid = s.bid), 0), 2)
     WHERE s.bid <> c.branch_id;
  ELSIF v_mode = 'own' THEN
    UPDATE _sw_share SET share = -part WHERE bid <> c.branch_id;
  END IF;
  SELECT coalesce(sum(share), 0) INTO v_sum FROM _sw_share WHERE bid <> c.branch_id;
  v_reason := 'تسوية المحفظة المشتركة ' || c.count_number || ' (' || public.tr_branch(c.branch_id) || ')' || coalesce(': ' || nullif(btrim(c.reason), ''), '');
  FOR sb IN SELECT * FROM _sw_share WHERE bid <> c.branch_id AND (abs(part) >= 0.01 OR abs(share) >= 0.01) ORDER BY bid LOOP
    SELECT jsonb_agg(jsonb_build_object('id', a.id, 'target', 0)) INTO v_lines
      FROM jsonb_array_elements(c.number_lines) e JOIN public.vessel_accounts a ON a.id = (e->>'id')::uuid AND a.branch_id IS NULL
     WHERE abs(public._vessel_account_balance_at(a.id, sb.bid, v_at)) >= 0.01;
    v_sys := public._vessel_balance_at(sb.bid, c.payment_method, v_at);
    v_num := 'VC' || lpad(nextval('public.vessel_count_seq')::text, 5, '0');
    INSERT INTO public.vessel_counts (tenant_id, branch_id, count_number, payment_method, count_date, count_at, system_balance, actual_balance,
                                      difference, status, note, counted_by, parent_count_id, number_lines, part_amount, share_amount, reason)
    VALUES (c.tenant_id, sb.bid, v_num, c.payment_method, c.count_date, v_at, v_sys, round(v_sys + sb.share, 2), sb.share, 'pending',
            'جزء الفرع في المحفظة المشتركة — تسوية ' || c.count_number || ' في ' || public.tr_branch(c.branch_id),
            c.counted_by, c.id, coalesce(v_lines, '[]'::jsonb), sb.part, sb.share, v_reason)
    RETURNING id INTO v_child;
    -- P gives the branch (its share of a shortage − its part); negative = the branch gives P
    v_delta := round(-sb.part - sb.share, 2);
    v_desc := 'تسوية المحفظة المشتركة ' || c.count_number || ' — جزء الفرع ' || to_char(sb.part, 'FM999,999,990.00')
              || CASE WHEN abs(sb.share) >= 0.01 THEN '، ونصيبه من ' || CASE WHEN v_d < 0 THEN 'العجز ' ELSE 'الزيادة ' END || to_char(abs(sb.share), 'FM999,999,990.00') ELSE '' END;
    v_rows := CASE WHEN v_delta > 0 THEN public._shared_wallet_move(c, v_child, c.branch_id, sb.bid, v_delta, v_desc)
                   ELSE public._shared_wallet_move(c, v_child, sb.bid, c.branch_id, v_delta, v_desc) END;
    UPDATE public.vessel_counts SET move_rows = v_rows WHERE id = v_child;
    PERFORM public._apply_vessel_count(v_child, CASE WHEN abs(sb.share) < 0.01 THEN NULL WHEN sb.share < 0 THEN 'loss' ELSE 'gain' END, NULL, v_reason);
  END LOOP;
  RETURN round(v_d - v_sum, 2);
END $function$;

-- the count's voucher books P's own share of a shared wallet
CREATE OR REPLACE FUNCTION public._apply_vessel_count(p_id uuid, p_treatment text, p_employee uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE c public.vessel_counts%ROWTYPE; v_cat uuid; v_key text; v_amt numeric; v_type voucher_type; v_emp_id uuid; v_emp_name text; v_v uuid; v_desc text;
  v_book numeric; v_tr text := p_treatment; v_shared boolean := false;
BEGIN
  SELECT * INTO c FROM public.vessel_counts WHERE id = p_id FOR UPDATE;
  IF public._is_shared_count(c) AND NOT EXISTS (SELECT 1 FROM public.vessel_counts k WHERE k.parent_count_id = c.id AND k.status IN ('applied', 'pending')) THEN
    IF coalesce(btrim(p_reason), '') = '' AND abs(c.difference) >= 0.01 THEN RAISE EXCEPTION 'اكتب سبب الفرق'; END IF;
    UPDATE public.vessel_counts SET reason = coalesce(nullif(btrim(p_reason), ''), reason) WHERE id = c.id;
    v_book := public._shared_count_prepare(c.id, p_treatment, p_employee);
    v_shared := true;
    SELECT * INTO c FROM public.vessel_counts WHERE id = p_id;
    -- P's share may have the other sign (e.g. «كل فرع فرقه»): a P&L choice follows the sign
    IF v_tr = 'loss' AND v_book > 0 THEN v_tr := 'gain'; ELSIF v_tr = 'gain' AND v_book < 0 THEN v_tr := 'loss'; END IF;
  ELSE
    v_book := c.difference;
  END IF;
  IF abs(v_book) < 0.01 THEN
    UPDATE public.vessel_counts SET status = 'applied', treatment = CASE WHEN v_shared THEN p_treatment ELSE treatment END,
           employee_id = CASE WHEN v_shared AND p_treatment = 'employee' THEN p_employee END,
           decided_by = auth.uid(), decided_at = now(), reason = coalesce(nullif(btrim(p_reason), ''), reason) WHERE id = c.id;
    RETURN jsonb_build_object('id', c.id, 'number', c.count_number, 'difference', c.difference);
  END IF;
  IF v_book < 0 AND coalesce(v_tr, '') NOT IN ('loss', 'employee', 'prior_years') THEN
    RAISE EXCEPTION 'العجز % — اختر: خسارة على الشركة، على موظف، أو على السنين التي فاتت', abs(v_book);
  END IF;
  IF v_book > 0 AND coalesce(v_tr, '') NOT IN ('gain', 'prior_years') THEN
    RAISE EXCEPTION 'الزيادة % — اختر: ربح (إيرادات أخرى) أو على السنين التي فاتت', v_book;
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'اكتب سبب الفرق'; END IF;
  v_amt := abs(v_book);
  v_type := CASE WHEN v_book < 0 THEN 'payment'::voucher_type ELSE 'receipt'::voucher_type END;
  v_key := CASE v_tr WHEN 'loss' THEN 'vessel_short_loss' WHEN 'gain' THEN 'vessel_over_gain' WHEN 'employee' THEN 'advance'
                ELSE CASE WHEN v_book < 0 THEN 'vessel_short_prior' ELSE 'vessel_over_prior' END END;
  SELECT id INTO v_cat FROM public.voucher_categories WHERE tenant_id = c.tenant_id AND system_key = v_key AND type = v_type LIMIT 1;
  IF v_cat IS NULL THEN RAISE EXCEPTION 'تصنيف تسوية الوعاء غير موجود (%)', v_key; END IF;
  IF v_tr = 'employee' THEN
    SELECT id, name INTO v_emp_id, v_emp_name FROM public.employees WHERE id = p_employee AND tenant_id = c.tenant_id AND coalesce(is_active, true);
    IF v_emp_id IS NULL THEN RAISE EXCEPTION 'اختر الموظف الذي عليه العجز (من الموظفين العاملين)'; END IF;
  END IF;
  v_desc := 'تسوية الوعاء ' || c.count_number || ' — ' || public._vessel_label(c.tenant_id, c.payment_method) || ': في النظام '
            || c.system_balance || ' والفعلي ' || c.actual_balance || ' — ' || CASE WHEN c.difference < 0 THEN 'عجز ' ELSE 'زيادة ' END || abs(c.difference)
            || CASE WHEN abs(v_book - c.difference) >= 0.01 THEN ' — نصيب الفرع ' || v_amt ELSE '' END
            || ' — ' || btrim(p_reason);
  PERFORM set_config('app.vessel_count_op', '1', true);
  PERFORM set_config('app.move_time', to_char(coalesce(c.count_at, now()) AT TIME ZONE 'Africa/Cairo', 'HH24:MI:SS.US'), true);
  v_v := public.create_manual_voucher(c.branch_id, v_type, v_cat, v_amt, c.payment_method, c.count_number, 'تسوية الوعاء', 0,
           CASE WHEN v_tr = 'employee' THEN 'employee'::voucher_party_type ELSE 'other'::voucher_party_type END,
           CASE WHEN v_tr = 'employee' THEN v_emp_id END,
           CASE WHEN v_tr = 'employee' THEN v_emp_name ELSE 'تسوية الوعاء' END,
           v_desc, c.count_date, 'تسوية الوعاء');
  PERFORM set_config('app.vessel_count_op', '', true);
  PERFORM set_config('app.move_time', '', true);
  UPDATE public.vessel_counts SET status = 'applied', treatment = p_treatment, employee_id = CASE WHEN v_tr = 'employee' THEN v_emp_id END,
         reason = btrim(p_reason), voucher_id = v_v, decided_by = auth.uid(), decided_at = now()
   WHERE id = c.id;
  RETURN jsonb_build_object('id', c.id, 'number', c.count_number, 'difference', c.difference, 'treatment', p_treatment,
                            'voucher', (SELECT voucher_number FROM public.vouchers WHERE id = v_v));
END $function$;

-- cancelling the parent: every child's voucher, its moves (reversed on their day, 1910 back) and its «الفروع الداخلية» line
CREATE OR REPLACE FUNCTION public._cancel_shared_children(p_count uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE k record; r uuid; v_rev uuid;
BEGIN
  PERFORM set_config('app.vessel_count_parent_op', '1', true);
  FOR k IN SELECT * FROM public.vessel_counts WHERE parent_count_id = p_count AND status IN ('applied', 'pending') LOOP
    IF k.voucher_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.vouchers WHERE id = k.voucher_id AND status::text = 'active') THEN
      PERFORM set_config('app.vessel_count_op', '1', true);
      PERFORM public.cancel_voucher(k.voucher_id, 'إلغاء تسوية الوعاء ' || k.count_number || ' — ' || p_reason);
      PERFORM set_config('app.vessel_count_op', '', true);
    END IF;
    PERFORM set_config('app.vessel_count_op', '1', true);
    FOREACH r IN ARRAY coalesce(k.move_rows, ARRAY[]::uuid[]) LOOP
      v_rev := public.till_cancel_on_original_date(r, 'إلغاء تسوية المحفظة المشتركة — ' || p_reason);
      PERFORM public.post_treasury_transfer_leg(v_rev);
    END LOOP;
    PERFORM set_config('app.vessel_count_op', '', true);
    UPDATE public.internal_branch_lines SET voided = true, voided_at = now() WHERE source_table = 'vessel_counts' AND source_id = k.id AND NOT voided;
    UPDATE public.vessel_counts SET status = 'cancelled', cancel_reason = p_reason, cancelled_by = auth.uid(), cancelled_at = now() WHERE id = k.id;
  END LOOP;
  PERFORM set_config('app.vessel_count_parent_op', '', true);
END $function$;

-- the old 0355 trigger: applying now happens inside _apply_vessel_count; this keeps only the cancel cascade
CREATE OR REPLACE FUNCTION public.trg_vessel_count_shared_after()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.parent_count_id IS NULL AND NEW.status = 'cancelled' AND OLD.status = 'applied' THEN
    PERFORM public._cancel_shared_children(NEW.id, coalesce(NEW.cancel_reason, 'أُلغيت التسوية ' || NEW.count_number));
  END IF;
  RETURN NULL;
END $$;
DROP FUNCTION IF EXISTS public._zero_shared_parts(uuid);

-- the edit window: P's own «في النظام» without the old count's voucher and its moves (the screen adds the other branches' parts)
CREATE OR REPLACE FUNCTION public._count_edit_system(c vessel_counts, p_method text, p_at timestamptz)
RETURNS numeric LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $function$
DECLARE v numeric; v_own numeric := 0; v_moves numeric := 0;
BEGIN
  IF p_method = c.payment_method AND p_at = c.count_at THEN
    RETURN round(c.system_balance - coalesce((SELECT sum((e->>'part')::numeric) FROM jsonb_array_elements(c.shared_parts) e), 0), 2);
  END IF;
  v := public._vessel_balance_at(c.branch_id, p_method, p_at);
  IF c.status = 'applied' AND c.voucher_id IS NOT NULL AND p_method = c.payment_method THEN
    SELECT coalesce(sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END), 0) INTO v_own
      FROM public.vouchers vv JOIN public.treasury t ON t.id = vv.treasury_id
     WHERE vv.id = c.voucher_id AND vv.status::text = 'active' AND t.moved_at <= p_at;
  END IF;
  IF c.status = 'applied' AND p_method = c.payment_method THEN
    SELECT coalesce(sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END), 0) INTO v_moves
      FROM public.vessel_counts k JOIN public.treasury t ON t.id = ANY (coalesce(k.move_rows, ARRAY[]::uuid[]))
     WHERE k.parent_count_id = c.id AND k.status = 'applied' AND t.branch_id = c.branch_id AND t.moved_at <= p_at;
  END IF;
  RETURN round(v - v_own - v_moves, 2);
END $function$;

-- create / edit with the split choice
DROP FUNCTION IF EXISTS public.submit_vessel_count_split(uuid, text, numeric, jsonb, text, date, text, uuid, text, time);
CREATE OR REPLACE FUNCTION public.submit_vessel_count_split(p_branch uuid, p_method text, p_actual numeric, p_lines jsonb, p_note text DEFAULT NULL::text,
  p_date date DEFAULT NULL::date, p_treatment text DEFAULT NULL::text, p_employee uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text, p_time time DEFAULT NULL::time,
  p_split_mode text DEFAULT NULL::text, p_split_branch uuid DEFAULT NULL::uuid, p_split_parts jsonb DEFAULT NULL::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid; v_lines jsonb; v_res jsonb;
BEGIN
  PERFORM public.assert_access(p_branch, NULL);
  SELECT tenant_id INTO v_t FROM public.branches WHERE id = p_branch;
  IF v_t IS NULL OR v_t <> public.current_tenant_id() THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  IF p_split_mode IS NOT NULL AND p_split_mode NOT IN ('equal', 'one', 'parts', 'own') THEN RAISE EXCEPTION 'طريقة توزيع الفرق غير معروفة'; END IF;
  v_lines := public._vessel_split_lines_check(v_t, p_branch, p_method, p_actual, p_lines,
                                              public._count_moment(coalesce(p_date, public.cairo_today()), p_time));
  PERFORM set_config('app.vessel_split_lines', v_lines::text, true);
  PERFORM set_config('app.vessel_split_mode', coalesce(p_split_mode, ''), true);
  PERFORM set_config('app.vessel_split_branch', coalesce(p_split_branch::text, ''), true);
  PERFORM set_config('app.vessel_split_parts', coalesce(p_split_parts::text, ''), true);
  v_res := public.submit_vessel_count(p_branch, p_method, round(p_actual, 2), p_note, p_date, p_treatment, p_employee, p_reason, p_time);
  PERFORM set_config('app.vessel_split_lines', '', true);
  PERFORM set_config('app.vessel_split_mode', '', true);
  PERFORM set_config('app.vessel_split_branch', '', true);
  PERFORM set_config('app.vessel_split_parts', '', true);
  RETURN v_res;
END $function$;

DROP FUNCTION IF EXISTS public.edit_vessel_count_split(uuid, numeric, jsonb, text, text, uuid, text, date, time);
CREATE OR REPLACE FUNCTION public.edit_vessel_count_split(p_id uuid, p_actual numeric, p_lines jsonb, p_reason text, p_treatment text DEFAULT NULL::text,
  p_employee uuid DEFAULT NULL::uuid, p_note text DEFAULT NULL::text, p_date date DEFAULT NULL::date, p_time time DEFAULT NULL::time,
  p_split_mode text DEFAULT NULL::text, p_split_branch uuid DEFAULT NULL::uuid, p_split_parts jsonb DEFAULT NULL::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE c public.vessel_counts%ROWTYPE; v_uid uuid := auth.uid(); v_actual numeric := round(p_actual, 2); v_day date; v_at timestamptz;
  v_time time; v_lines jsonb; v_sys numeric; v_res jsonb; v_new uuid;
BEGIN
  IF NOT public.is_owner(v_uid) THEN RAISE EXCEPTION 'تعديل تسوية الوعاء لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM public.vessel_counts WHERE id = p_id AND tenant_id = public.current_tenant_id() FOR UPDATE;
  IF NOT FOUND OR c.status NOT IN ('pending', 'applied') THEN RAISE EXCEPTION 'التسوية غير موجودة أو لا يمكن تعديلها'; END IF;
  IF c.parent_count_id IS NOT NULL THEN
    RAISE EXCEPTION 'التسوية % جزء من تسوية محفظة مشتركة — عدّل التسوية الأصلية', c.count_number;
  END IF;
  IF p_split_mode IS NOT NULL AND p_split_mode NOT IN ('equal', 'one', 'parts', 'own') THEN RAISE EXCEPTION 'طريقة توزيع الفرق غير معروفة'; END IF;
  PERFORM public.assert_access(c.branch_id, NULL);
  v_day := coalesce(p_date, c.count_date);
  v_at := CASE WHEN p_date IS NULL AND p_time IS NULL THEN c.count_at ELSE public._count_moment(v_day, p_time) END;
  IF c.count_at IS NOT NULL AND date_trunc('minute', v_at) = date_trunc('minute', c.count_at) THEN v_at := c.count_at; END IF;
  IF v_day > public.cairo_today() OR v_at > now() + interval '1 minute' THEN RAISE EXCEPTION 'لا يمكن أن تكون التسوية في وقت لم يأتِ بعد'; END IF;
  IF v_day < DATE '2026-01-01' THEN RAISE EXCEPTION 'التاريخ يجب أن يكون 2026 أو بعده'; END IF;
  IF c.status = 'applied' THEN
    IF coalesce(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'اكتب سبب الفرق'; END IF;
    IF c.voucher_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.vouchers WHERE id = c.voucher_id AND status::text = 'active') THEN
      PERFORM set_config('app.vessel_count_op', '1', true);
      PERFORM public.cancel_voucher(c.voucher_id, 'تعديل تسوية الوعاء ' || c.count_number || ' — ' || btrim(p_reason));
      PERFORM set_config('app.vessel_count_op', '', true);
    END IF;
    UPDATE public.vessel_counts SET status = 'cancelled', cancel_reason = 'تعديل التسوية: ' || btrim(p_reason), cancelled_by = v_uid, cancelled_at = now()
     WHERE id = c.id;
    v_time := (v_at AT TIME ZONE 'Africa/Cairo')::time;
    v_res := public.submit_vessel_count_split(c.branch_id, c.payment_method, v_actual, p_lines,
               coalesce(nullif(btrim(coalesce(p_note, '')), ''), c.note), (v_at AT TIME ZONE 'Africa/Cairo')::date, p_treatment, p_employee, btrim(p_reason), v_time,
               p_split_mode, p_split_branch, p_split_parts);
    v_new := (v_res->>'id')::uuid;
    UPDATE public.vessel_counts SET replaces_count_id = c.id WHERE id = v_new;
    UPDATE public.vessel_counts SET replaced_by_id = v_new WHERE id = c.id;
    RETURN v_res || jsonb_build_object('replaces', c.count_number);
  END IF;
  v_lines := public._vessel_split_lines_check(c.tenant_id, c.branch_id, c.payment_method, v_actual, p_lines, v_at);
  v_sys := public._vessel_balance_at(c.branch_id, c.payment_method, v_at);
  UPDATE public.vessel_counts SET actual_balance = v_actual, system_balance = v_sys, difference = round(v_actual - v_sys, 2),
         count_date = v_day, count_at = v_at, note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), note),
         split_mode = coalesce(p_split_mode, split_mode), split_branch = p_split_branch, split_parts = p_split_parts
   WHERE id = c.id;
  UPDATE public.vessel_counts SET number_lines = v_lines WHERE id = c.id;
  -- the whole wallet again (the trigger only runs on insert)
  UPDATE public.vessel_counts k SET shared_parts = x.p,
         system_balance = round(v_sys + coalesce((SELECT sum((e->>'part')::numeric) FROM jsonb_array_elements(x.p) e), 0), 2),
         difference = round(v_actual - v_sys - coalesce((SELECT sum((e->>'part')::numeric) FROM jsonb_array_elements(x.p) e), 0), 2)
    FROM (SELECT public._shared_parts_at(c.tenant_id, c.branch_id, v_lines, v_at) p) x
   WHERE k.id = c.id AND public._is_shared_count(k);
  RETURN (SELECT jsonb_build_object('id', id, 'number', count_number, 'status', 'pending', 'difference', difference) FROM public.vessel_counts WHERE id = c.id);
END $function$;

-- the list: a shared count shows in EVERY branch (its children are not listed alone)
CREATE OR REPLACE FUNCTION public.vessel_count_board(p_branch uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid; v_uid uuid := auth.uid(); v_owner boolean; v_mode text;
BEGIN
  PERFORM public.assert_access(p_branch, NULL);
  SELECT tenant_id INTO v_t FROM public.branches WHERE id = p_branch;
  v_owner := public.is_owner(v_uid);
  v_mode := public.vessel_count_mode(v_t);
  RETURN jsonb_build_object(
    'mode', v_mode, 'is_owner', v_owner,
    'can_count', v_owner OR (v_mode = 'approval' AND public.perm_resolve(v_uid, 'vessel_counts.create', p_branch)),
    'branches', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name), '[]'::jsonb)
                   FROM public.branches b WHERE b.tenant_id = v_t AND NOT coalesce(b.is_system, false)),
    'vessels', (SELECT coalesce(jsonb_agg(jsonb_build_object('method', m, 'label', public._vessel_label(v_t, m),
                                   'balance', public._vessel_balance(p_branch, m, public.cairo_today())) ORDER BY (m <> 'cash'), m), '[]'::jsonb)
                  FROM (SELECT 'cash' AS m
                        UNION SELECT unnest(ARRAY['vodafone', 'instapay', 'bank'])
                        UNION SELECT f.payment_method FROM public.transfer_fees f
                               WHERE f.tenant_id = v_t AND coalesce(f.is_enabled, true) AND coalesce(f.kind, '') <> 'virtual'
                        UNION SELECT DISTINCT coalesce(nullif(t.payment_method, ''), 'cash') FROM public.treasury t
                               WHERE t.branch_id = p_branch
                                 AND NOT EXISTS (SELECT 1 FROM public.transfer_fees f2 WHERE f2.tenant_id = v_t AND f2.payment_method = t.payment_method AND f2.kind = 'virtual')) q),
    'counts', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                  'id', c.id, 'number', c.count_number, 'method', c.payment_method, 'label', public._vessel_label(v_t, c.payment_method),
                  'date', c.count_date, 'at', c.count_at,
                  'drift', CASE WHEN c.status = 'applied' AND c.count_at IS NOT NULL AND c.branch_id = p_branch AND c.shared_parts IS NULL
                                  THEN round(public._vessel_balance_at(c.branch_id, c.payment_method, c.count_at) - c.actual_balance, 2) END,
                  'system', c.system_balance, 'actual', c.actual_balance, 'difference', c.difference,
                  'status', c.status, 'treatment', c.treatment, 'employee', (SELECT name FROM public.employees WHERE id = c.employee_id),
                  'note', c.note, 'reason', c.reason, 'cancel_reason', c.cancel_reason,
                  'counted_by', (SELECT name FROM public.profiles WHERE id = c.counted_by), 'counted_at', c.counted_at,
                  'decided_by', (SELECT name FROM public.profiles WHERE id = c.decided_by),
                  'voucher', (SELECT voucher_number FROM public.vouchers WHERE id = c.voucher_id),
                  'replaces', (SELECT count_number FROM public.vessel_counts WHERE id = c.replaces_count_id),
                  'replaced_by', (SELECT count_number FROM public.vessel_counts WHERE id = c.replaced_by_id),
                  'shared', public._is_shared_count(c),
                  'home', CASE WHEN c.branch_id <> p_branch THEN public.tr_branch(c.branch_id) END,
                  'split_mode', c.split_mode, 'split_branch', c.split_branch, 'split_parts', c.split_parts,
                  'shares', CASE WHEN public._is_shared_count(c) THEN (
                      SELECT coalesce(jsonb_agg(jsonb_build_object('branch', public.tr_branch(k.branch_id), 'branch_id', k.branch_id,
                                     'part', k.part_amount, 'share', k.share_amount, 'number', k.count_number) ORDER BY k.count_number), '[]'::jsonb)
                        FROM public.vessel_counts k WHERE k.parent_count_id = c.id AND k.status = c.status) END,
                  'lines', (SELECT jsonb_agg(jsonb_build_object('id', a.id, 'holder', a.holder_name, 'number', a.account_number, 'target', (e->>'target')::numeric)
                                               ORDER BY a.sort_order NULLS LAST, a.holder_name)
                              FROM jsonb_array_elements(c.number_lines) e JOIN public.vessel_accounts a ON a.id = (e->>'id')::uuid)) ORDER BY c.counted_at DESC), '[]'::jsonb)
                 FROM (SELECT * FROM public.vessel_counts x
                        WHERE x.tenant_id = v_t AND x.parent_count_id IS NULL
                          AND (x.branch_id = p_branch OR EXISTS (SELECT 1 FROM public.vessel_counts k WHERE k.parent_count_id = x.id AND k.branch_id = p_branch))
                        ORDER BY x.counted_at DESC LIMIT 200) c));
END $function$;

REVOKE ALL ON FUNCTION public._shared_parts_at(uuid, uuid, jsonb, timestamptz), public._is_shared_count(public.vessel_counts),
  public.trg_vessel_count_shared_before(), public._shared_wallet_move(public.vessel_counts, uuid, uuid, uuid, numeric, text),
  public._shared_count_prepare(uuid, text, uuid), public._apply_vessel_count(uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.submit_vessel_count_split(uuid, text, numeric, jsonb, text, date, text, uuid, text, time, text, uuid, jsonb),
  public.edit_vessel_count_split(uuid, numeric, jsonb, text, text, uuid, text, date, time, text, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_vessel_count_split(uuid, text, numeric, jsonb, text, date, text, uuid, text, time, text, uuid, jsonb),
  public.edit_vessel_count_split(uuid, numeric, jsonb, text, text, uuid, text, date, time, text, uuid, jsonb) TO authenticated;
