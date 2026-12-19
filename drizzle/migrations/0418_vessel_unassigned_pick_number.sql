-- 0418 «اختار الوعاء والرقم» بدل «حركات قديمة بدون رقم» (owner 2026-12-19: «مش عاوز حاجة اسمها حركات قديمة … لو فى حاجة جت زى كدا
--   يطلعلى شاشة ويقولى اختار الوعاء واختار الحساب او الرقم اللى ينزل علية … ويعرفنى كل حاجة جت منين ومن مين وامتى وازاى واللى عملها»).
--   Rule: a vessel that has numbers holds NO money outside them («بدون رقم» = 0 in every branch / vessel).
--   vessel_unassigned_detail(branch, method)  read  (owner / admin): the amount without a number now + every movement that made it
--       since the last moment it was 0 — day, hour, kind, voucher, account, category, text, from / to, who wrote it.
--   assign_unassigned_to_number(branch, method, account, reason)  write  (owner): ONE «توزيع» that puts that whole amount on the
--       chosen number (vessel_allocations + one line). No till row, no voucher, no entry: the vessel and branch totals do not move.

CREATE OR REPLACE FUNCTION public._vessel_unassigned_amount(p_tenant uuid, p_branch uuid, p_method text)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT round(coalesce(sum(v), 0), 2) FROM (
    SELECT CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END v FROM treasury t
     WHERE t.tenant_id = p_tenant AND t.branch_id = p_branch AND t.payment_method = p_method AND t.vessel_account_id IS NULL
    UNION ALL
    SELECT -l.amount FROM vessel_allocation_lines l
     WHERE l.tenant_id = p_tenant AND l.branch_id = p_branch AND l.payment_method = p_method) s
$function$;

CREATE OR REPLACE FUNCTION public.vessel_unassigned_detail(p_branch uuid, p_method text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_uid uuid := auth.uid(); v_t uuid; v_amount numeric; v_from timestamptz; v_rows jsonb;
BEGIN
  PERFORM public.assert_read_access(p_branch, NULL);
  SELECT tenant_id INTO v_t FROM branches WHERE id = p_branch;
  IF v_t IS NULL OR v_t <> public.current_tenant_id() THEN RAISE EXCEPTION 'الفرع مش موجود'; END IF;
  IF NOT (public.is_owner(v_uid) OR public.is_admin(v_uid)) THEN RAISE EXCEPTION 'للمالك والمدير بس' USING ERRCODE = '42501'; END IF;
  v_amount := public._vessel_unassigned_amount(v_t, p_branch, p_method);

  -- every move of «بدون رقم» in time order; the rows shown = those after the last moment the running total was 0
  CREATE TEMP TABLE IF NOT EXISTS _vu (kind text, id uuid, at timestamptz, v numeric) ON COMMIT DROP;
  DELETE FROM _vu WHERE true;
  INSERT INTO _vu
  SELECT 'till', t.id, coalesce(t.moved_at, t.created_at), CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END
    FROM treasury t WHERE t.tenant_id = v_t AND t.branch_id = p_branch AND t.payment_method = p_method AND t.vessel_account_id IS NULL
  UNION ALL
  SELECT 'alloc', l.id, a.created_at, -l.amount
    FROM vessel_allocation_lines l JOIN vessel_allocations a ON a.id = l.allocation_id
   WHERE l.tenant_id = v_t AND l.branch_id = p_branch AND l.payment_method = p_method;
  SELECT max(at) INTO v_from FROM (
    SELECT at, round(sum(v) OVER (ORDER BY at, kind, id), 2) AS run FROM _vu) r WHERE abs(run) < 0.01;

  SELECT coalesce(jsonb_agg(x ORDER BY x->>'at', x->>'id'), '[]'::jsonb) INTO v_rows FROM (
    SELECT jsonb_build_object(
             'kind', 'till', 'id', t.id, 'at', coalesce(t.moved_at, t.created_at), 'day', t.transaction_date, 'type', t.type,
             'effect', u.v, 'amount', t.amount, 'category', t.category, 'description', t.description,
             'reference', t.reference_number, 'from_account', t.transfer_from_account, 'to_account', t.transfer_to_account,
             'is_fee', coalesce(t.is_fee, false), 'voucher', vv.voucher_number, 'voucher_id', vv.id, 'party', vv.party_name,
             'by', coalesce(p.name, CASE WHEN t.created_by IS NULL THEN 'النظام' END), 'entered_at', t.created_at) AS x
      FROM _vu u JOIN treasury t ON t.id = u.id
      LEFT JOIN LATERAL (SELECT v2.id, v2.voucher_number, v2.party_name FROM vouchers v2 WHERE v2.treasury_id = t.id LIMIT 1) vv ON true
      LEFT JOIN profiles p ON p.id = t.created_by
     WHERE u.kind = 'till' AND (v_from IS NULL OR u.at > v_from)
    UNION ALL
    SELECT jsonb_build_object(
             'kind', 'alloc', 'id', l.id, 'at', a.created_at, 'day', a.alloc_date, 'type', CASE WHEN u.v > 0 THEN 'income' ELSE 'expense' END,
             'effect', u.v, 'amount', abs(l.amount), 'category', 'توزيع على الأرقام', 'description', coalesce(a.note, 'توزيع ' || a.alloc_number),
             'reference', a.alloc_number, 'number_holder', va.holder_name, 'number', va.account_number,
             'by', coalesce(p.name, 'النظام'), 'entered_at', a.created_at)
      FROM _vu u JOIN vessel_allocation_lines l ON l.id = u.id JOIN vessel_allocations a ON a.id = l.allocation_id
      LEFT JOIN vessel_accounts va ON va.id = l.vessel_account_id
      LEFT JOIN profiles p ON p.id = a.created_by
     WHERE u.kind = 'alloc' AND (v_from IS NULL OR u.at > v_from)) q;

  RETURN jsonb_build_object('amount', v_amount, 'since', v_from, 'rows', v_rows);
END $function$;

CREATE OR REPLACE FUNCTION public.assign_unassigned_to_number(p_branch uuid, p_method text, p_account uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_uid uuid := auth.uid(); v_t uuid; v_amount numeric; v_before numeric; v_sys numeric; v_id uuid; v_num text; a record;
BEGIN
  PERFORM public.assert_access(p_branch, NULL);
  SELECT tenant_id INTO v_t FROM branches WHERE id = p_branch;
  IF v_t IS NULL OR v_t <> public.current_tenant_id() THEN RAISE EXCEPTION 'الفرع مش موجود'; END IF;
  IF NOT public.is_owner(v_uid) THEN RAISE EXCEPTION 'اختيار الرقم للمالك بس' USING ERRCODE = '42501'; END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'اكتب السبب'; END IF;
  SELECT * INTO a FROM vessel_accounts WHERE id = p_account AND tenant_id = v_t AND payment_method = p_method;
  IF a.id IS NULL THEN RAISE EXCEPTION 'الرقم ده مش تبع الوعاء ده'; END IF;
  IF a.branch_id IS NOT NULL AND a.branch_id <> p_branch THEN RAISE EXCEPTION 'الرقم ده مخصص لفرع تاني'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('vessel_allocation:' || p_branch || ':' || p_method));
  v_amount := public._vessel_unassigned_amount(v_t, p_branch, p_method);
  IF abs(v_amount) < 0.01 THEN RAISE EXCEPTION 'مفيش فلوس من غير رقم في الوعاء ده'; END IF;
  v_before := public._vessel_account_balance(p_account, p_branch);
  SELECT round(coalesce(sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END), 0), 2) INTO v_sys
    FROM treasury t WHERE t.tenant_id = v_t AND t.branch_id = p_branch AND t.payment_method = p_method;
  v_num := 'VA' || lpad(nextval('public.vessel_allocation_seq')::text, 5, '0');
  INSERT INTO vessel_allocations (tenant_id, branch_id, alloc_number, payment_method, alloc_date, system_balance, numbers_total, difference, note, created_by)
  VALUES (v_t, p_branch, v_num, p_method, public.cairo_today(), v_sys, v_sys, 0, 'فلوس من غير رقم اتنقلت على ' || coalesce(a.holder_name, '') || ' ' || coalesce(a.account_number, '') || ' — ' || btrim(p_reason), v_uid)
  RETURNING id INTO v_id;
  INSERT INTO vessel_allocation_lines (allocation_id, tenant_id, branch_id, payment_method, vessel_account_id, before_balance, target, amount)
  VALUES (v_id, v_t, p_branch, p_method, p_account, v_before, round(v_before + v_amount, 2), v_amount);
  INSERT INTO audit_log (tenant_id, user_id, user_name, branch_id, action, entity, entity_id, details, source)
  VALUES (v_t, v_uid, (SELECT name FROM profiles WHERE id = v_uid), p_branch, 'vessel_unassigned_assign', 'vessel_allocations', v_id::text,
          jsonb_build_object('number', v_num, 'method', p_method, 'account', p_account, 'amount', v_amount, 'before', v_before, 'reason', btrim(p_reason)), 'server');
  RETURN jsonb_build_object('id', v_id, 'number', v_num, 'amount', v_amount, 'before', v_before, 'after', round(v_before + v_amount, 2));
END $function$;

REVOKE ALL ON FUNCTION public._vessel_unassigned_amount(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.vessel_unassigned_detail(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.assign_unassigned_to_number(uuid, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vessel_unassigned_detail(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.assign_unassigned_to_number(uuid, text, uuid, text) TO authenticated;

INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('vessel_unassigned_detail', '0418', 'فلوس الوعاء اللي مش على رقم وكل حركاتها — للمالك والمدير'),
  ('assign_unassigned_to_number', '0418', 'اختيار الرقم لفلوس الوعاء اللي من غير رقم — للمالك (توزيع، من غير حركة خزنة)')
ON CONFLICT (function_name) DO NOTHING;
