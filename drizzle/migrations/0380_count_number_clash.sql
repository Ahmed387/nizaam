-- 0380 Two count approvals in the same second no longer clash (owner 2026-12-13, screenshot «شلبى: هذا البيان مسجّل من قبل (مكرر)»).
-- approve_inventory_session numbers its stock adjustment and journal entry 'JRD-' + Cairo time to the SECOND. «تسوية جماعية»
-- settles the branches one after the other, and two of them can finish in the same second: on 2026-12-12 23:37:39–40 سكة and
-- عبدالمنعم got JRD-20261212233739 / …233740 and شلبى was refused by journal_entries_tenant_id_entry_number_key (nothing of
-- شلبى was saved — the whole call rolled back). A number already used now gets «-2», «-3», … (JRD-20261212233740-2).

CREATE OR REPLACE FUNCTION public._count_free_number(p_base text, p_tenant uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE n int := 1; v text := p_base;
BEGIN
  WHILE EXISTS (SELECT 1 FROM journal_entries WHERE tenant_id = p_tenant AND entry_number = v)
     OR EXISTS (SELECT 1 FROM stock_adjustments WHERE tenant_id = p_tenant AND adjustment_number = v) LOOP
    n := n + 1; v := p_base || '-' || n;
  END LOOP;
  RETURN v;
END $function$;
REVOKE ALL ON FUNCTION public._count_free_number(text, uuid) FROM PUBLIC, anon, authenticated;

DO $$
DECLARE d text; d0 text;
BEGIN
  d := pg_get_functiondef('public.approve_inventory_session(uuid)'::regprocedure); d0 := d;
  d := replace(d, $a$  v_num := 'JRD-' || to_char(now() AT TIME ZONE 'Africa/Cairo', 'YYYYMMDDHH24MISS');
$a$, $b$  v_num := 'JRD-' || to_char(now() AT TIME ZONE 'Africa/Cairo', 'YYYYMMDDHH24MISS');
  v_num := public._count_free_number(v_num, v_sess.tenant_id);   -- 0380: two approvals in the same second
$b$);
  IF d = d0 THEN RAISE EXCEPTION '0380: approve_inventory_session text not found'; END IF;
  EXECUTE d;
END $$;
