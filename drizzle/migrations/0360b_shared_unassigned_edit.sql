-- 0360b: the count window of an EDIT shows the other branches' unnumbered money without what that count and its children did.
DROP FUNCTION IF EXISTS public.vessel_shared_unassigned(uuid, text, date, time);
CREATE OR REPLACE FUNCTION public.vessel_shared_unassigned(p_branch uuid, p_method text, p_date date DEFAULT NULL, p_time time DEFAULT NULL, p_count uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid; v_uid uuid := auth.uid(); v_at timestamptz; v_ids uuid[] := ARRAY[]::uuid[];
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
  IF p_count IS NOT NULL THEN
    SELECT array_agg(id) INTO v_ids FROM public.vessel_counts WHERE tenant_id = v_t AND (id = p_count OR parent_count_id = p_count);
  END IF;
  v_at := public._count_moment(coalesce(p_date, public.cairo_today()), p_time);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('branch_id', o.id, 'branch', o.name, 'amount', o.u) ORDER BY o.name), '[]'::jsonb)
            FROM (SELECT b.id, b.name, round(public._vessel_unassigned_at(v_t, b.id, p_method, v_at)
                     -- what this count / its children did to the unnumbered money: their till rows − the part on numbers
                     - coalesce((SELECT sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END) FROM public.treasury t
                                  WHERE t.branch_id = b.id AND t.reference_id = ANY (v_ids) AND t.vessel_account_id IS NULL
                                    AND coalesce(nullif(t.payment_method, ''), 'cash') = p_method), 0)
                     + coalesce((SELECT sum(l.amount) FROM public.vessel_allocation_lines l JOIN public.vessel_allocations a ON a.id = l.allocation_id
                                  WHERE l.branch_id = b.id AND a.vessel_count_id = ANY (v_ids) AND l.vessel_account_id IS NOT NULL), 0), 2) u
                    FROM public.branches b
                   WHERE b.tenant_id = v_t AND b.id <> p_branch AND NOT coalesce(b.is_system, false)) o WHERE abs(o.u) >= 0.01);
END $function$;
REVOKE ALL ON FUNCTION public.vessel_shared_unassigned(uuid, text, date, time, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vessel_shared_unassigned(uuid, text, date, time, uuid) TO authenticated;
