-- 0356 (owner «طبق» 2026-12-09, «نفس النافذة اللي بتطلع وانت بتنشئ التسوية هي هي ولكن الفرق انها تعديل»; «لما ندخل بالتفاصيل نعرف
-- الفرع دة له اية وعليه اية»):
--  * the board's `lines` carry the number id, so «تعديل» opens with each number's amount already written;
--  * `vessel_count_numbers_edit(count, date, time)` = the numbers of the count's vessel at the moment WITHOUT what that count and
--    its children (0355) did to them — what the numbers will be once the old count is cancelled (owner only);
--  * `vessel_account_branch_parts(ids)` = each number's part in every branch now (له = +, عليه = −) for the number's card —
--    balances only, read by every branch like vessel_account_last_moves (0339).

DO $$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.vessel_count_board(uuid)'::regprocedure);
  IF position('''id'', a.id, ''holder''' IN d) > 0 THEN RETURN; END IF;
  n := replace(d, 'jsonb_build_object(''holder'', a.holder_name, ''number'', a.account_number, ''target''',
                  'jsonb_build_object(''id'', a.id, ''holder'', a.holder_name, ''number'', a.account_number, ''target''');
  IF n = d THEN RAISE EXCEPTION '0356: vessel_count_board lines shape changed'; END IF;
  EXECUTE n;
END $$;

-- what the old count (and its children) added to one number in one branch up to a moment
CREATE OR REPLACE FUNCTION public._count_alloc_on(p_count uuid, p_account uuid, p_branch uuid, p_at timestamptz)
RETURNS numeric LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT coalesce(sum(l.amount), 0) FROM public.vessel_allocation_lines l
    JOIN public.vessel_allocations a ON a.id = l.allocation_id
    JOIN public.vessel_counts c ON c.id = a.vessel_count_id
   WHERE (c.id = p_count OR c.parent_count_id = p_count) AND l.vessel_account_id = p_account AND l.branch_id = p_branch
     AND coalesce(c.count_at, a.created_at) <= p_at
$$;

CREATE OR REPLACE FUNCTION public.vessel_count_numbers_edit(p_count uuid, p_date date DEFAULT NULL::date, p_time time DEFAULT NULL::time)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE c public.vessel_counts%ROWTYPE; v_at timestamptz;
BEGIN
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'تعديل تسوية الوعاء لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM public.vessel_counts WHERE id = p_count AND tenant_id = public.current_tenant_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'التسوية غير موجودة'; END IF;
  IF c.payment_method = 'cash' THEN RETURN '[]'::jsonb; END IF;
  v_at := CASE WHEN p_date IS NULL AND p_time IS NULL THEN c.count_at ELSE public._count_moment(coalesce(p_date, c.count_date), p_time) END;
  IF c.count_at IS NOT NULL AND date_trunc('minute', v_at) = date_trunc('minute', c.count_at) THEN v_at := c.count_at; END IF;
  RETURN (SELECT coalesce(jsonb_agg(x.j ORDER BY x.so NULLS LAST, x.holder), '[]'::jsonb) FROM (
    SELECT a.sort_order so, a.holder_name holder, own.bal own_bal,
           jsonb_build_object('id', a.id, 'holder', a.holder_name, 'number', a.account_number, 'active', coalesce(a.is_active, true),
             'balance', own.bal, 'shared', a.branch_id IS NULL,
             'whole', CASE WHEN a.branch_id IS NULL THEN round(own.bal + coalesce((SELECT sum(o.bal) FROM (
                 SELECT public._vessel_account_balance_at(a.id, b.id, v_at) - public._count_alloc_on(c.id, a.id, b.id, v_at) bal
                   FROM public.branches b WHERE b.tenant_id = c.tenant_id AND b.id <> c.branch_id AND NOT coalesce(b.is_system, false)) o), 0), 2) END,
             'others', CASE WHEN a.branch_id IS NULL THEN (
                SELECT coalesce(jsonb_agg(jsonb_build_object('branch_id', o.id, 'branch', o.name, 'balance', o.bal) ORDER BY o.name), '[]'::jsonb)
                  FROM (SELECT b.id, b.name, round(public._vessel_account_balance_at(a.id, b.id, v_at) - public._count_alloc_on(c.id, a.id, b.id, v_at), 2) bal
                          FROM public.branches b WHERE b.tenant_id = c.tenant_id AND b.id <> c.branch_id AND NOT coalesce(b.is_system, false)) o
                 WHERE abs(o.bal) >= 0.01) END) j
      FROM public.vessel_accounts a
      CROSS JOIN LATERAL (SELECT round(public._vessel_account_balance_at(a.id, c.branch_id, v_at) - public._count_alloc_on(c.id, a.id, c.branch_id, v_at), 2) bal) own
     WHERE a.tenant_id = c.tenant_id AND a.payment_method = c.payment_method
       AND (coalesce(a.is_active, true) OR own.bal <> 0 OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(c.number_lines, '[]'::jsonb)) e WHERE (e->>'id')::uuid = a.id))) x);
END $function$;

CREATE OR REPLACE FUNCTION public.vessel_account_branch_parts(p_ids uuid[])
RETURNS TABLE(account_id uuid, branch_id uuid, branch text, balance numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT a.id, b.id, b.name, public._vessel_account_balance_at(a.id, b.id, now())
    FROM public.vessel_accounts a
    JOIN public.branches b ON b.tenant_id = a.tenant_id AND NOT coalesce(b.is_system, false)
   WHERE a.id = ANY (p_ids) AND a.tenant_id = public.current_tenant_id()
     AND (a.branch_id IS NULL OR a.branch_id = b.id)
   ORDER BY a.id, b.name
$$;

REVOKE ALL ON FUNCTION public._count_alloc_on(uuid, uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.vessel_count_numbers_edit(uuid, date, time), public.vessel_account_branch_parts(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vessel_count_numbers_edit(uuid, date, time), public.vessel_account_branch_parts(uuid[]) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('vessel_count_numbers_edit', '0356', 'edit window of a vessel settlement: the numbers without what the old count did (owner)'),
  ('vessel_account_branch_parts', '0356', 'a number''s part in every branch (balances only), for the number''s card')
ON CONFLICT (function_name) DO NOTHING;
