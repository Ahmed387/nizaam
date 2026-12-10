-- 0367 (owner 2026-12-10, screenshot «النقل لازم يكون مع فرع هذا الجرد»): a bug of 0365.
--   The comparison opened from شلبى's count with سكة + عبدالمنعم offers a transfer between سكة and عبدالمنعم (1254: one fan
--   short in عبدالمنعم, over in سكة), but count_compare_act refused any transfer that did not touch the count it was opened
--   from. Now: any two branches of the comparison (both need an open count, checked as before); somebody else than the
--   owner needs `stock_count.update` in BOTH branches (a settle: in that branch), and his request is filed under the
--   sending / settled branch. The owner is unchanged (done at once). The refused text was not standard Arabic either.
-- Dry-run 2026-12-10 (rolled back): 1254 عبدالمنعم → سكة 1 piece from شلبى's count — counts 2/1 + 0/1 → 1/1 + 1/1, stock
--   2 + 0 → 1 + 1, transfer confirmed on 9/12; a شلبى-only manager refused «ليس لديك صلاحية على هذا الفرع».
DO $patch$
DECLARE
  d text;
  old1 text := $o$    IF NOT (p_session IN (v_sf, v_st)) THEN RAISE EXCEPTION 'النقل لازم يكون مع فرع هذا الجرد'; END IF;$o$;
  new1 text := $n$    -- 0367: any two branches of the comparison; somebody else than the owner needs the count permission in BOTH
    IF NOT v_owner THEN PERFORM public.assert_access(p_from, 'stock_count.update'); PERFORM public.assert_access(p_to, 'stock_count.update'); END IF;$n$;
  old2 text := $o$    v_ss := public._cc_open_session(p_branch);$o$;
  new2 text := $n$    IF p_branch IS NULL THEN RAISE EXCEPTION 'اختر الفرع'; END IF;
    IF NOT v_owner THEN PERFORM public.assert_access(p_branch, 'stock_count.update'); END IF;
    v_ss := public._cc_open_session(p_branch);$n$;
  old3 text := $o$  VALUES (v_s.tenant_id, v_s.branch_id, 'count_compare', v_id, v_label, 'update',$o$;
  new3 text := $n$  VALUES (v_s.tenant_id, coalesce(CASE WHEN p_kind = 'transfer' THEN p_from ELSE p_branch END, v_s.branch_id), 'count_compare', v_id, v_label, 'update',$n$;
BEGIN
  d := pg_get_functiondef('public.count_compare_act(uuid,text,text,uuid,uuid,uuid,integer,text,text[])'::regprocedure);
  IF position('0367:' IN d) > 0 THEN RETURN; END IF;
  IF position(old1 IN d) = 0 OR position(old2 IN d) = 0 OR position(old3 IN d) = 0 THEN RAISE EXCEPTION '0367: count_compare_act text not found'; END IF;
  EXECUTE replace(replace(replace(d, old1, new1), old2, new2), old3, new3);
END $patch$;
