-- 0359b: an edit request stores the NEW fee with its values (the approve window shows «العمولة قبل ← بعد» from them).
DO $p$
DECLARE d text := pg_get_functiondef('public.edit_money_transfer_full(uuid, numeric, text, numeric, text, text, uuid, text, text, date, text)'::regprocedure);
  a text := $a$    v_diff := public._money_transfer_diff(tr.tenant_id, o, n || jsonb_build_object('fee',
      public.money_transfer_fee(n->>'method', (n->>'amount')::numeric, n->>'fee_mode', (n->>'fee_value')::numeric)));$a$;
  b text := $b$    n := n || jsonb_build_object('fee', CASE WHEN public.same_vessel_account(n->>'from_account', n->>'to_account') THEN 0
      ELSE public.money_transfer_fee(n->>'method', (n->>'amount')::numeric, n->>'fee_mode', (n->>'fee_value')::numeric) END);
    v_diff := public._money_transfer_diff(tr.tenant_id, o, n);$b$;
BEGIN
  IF position(a IN d) = 0 THEN RAISE EXCEPTION '0359b: text not found'; END IF;
  EXECUTE replace(d, a, b);
END $p$;
