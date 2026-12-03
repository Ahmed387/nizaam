-- 0314 — «البيع بأقل من سعر الشراء» decided by ONE check (owner 2026-12-03: ا/محمد طه has the permission and was still
--        refused «لا يمكن البيع بأقل من سعر التكلفة للمنتج: غسالة فريش جراند حلة استانلس 12Kg هاف»).
-- Why: 0303 added the permission-aware trigger `guard_sell_below_cost` on invoice_items (refuses without
--   `sell_below_cost.create`, notifies the owner / admins otherwise) but the OLD check inside `process_sale` stayed and
--   refused EVERYBODY — the owner too — before the trigger was ever reached.
-- What: the old block is removed from `process_sale`; nothing else changes (the trigger, its message and notification
--   stay as 0303 made them).
DO $p$
DECLARE d text := pg_get_functiondef('public.process_sale(uuid,uuid,numeric,numeric,numeric,text,numeric,text,jsonb,jsonb,numeric,numeric,date)'::regprocedure);
  a text := '    IF v_cp > 0 AND NOT public.sahl_import_mode() THEN  -- 0156
      v_eff_unit := v_line_total / v_qty;
      IF v_eff_unit < v_cp THEN
        RAISE EXCEPTION ''لا يمكن البيع بأقل من سعر التكلفة للمنتج: %'', v_item->>''product_name'';
      END IF;
    END IF;
';
BEGIN
  IF position('لا يمكن البيع بأقل من سعر التكلفة' IN d) = 0 THEN RETURN; END IF;
  IF (SELECT count(*) FROM regexp_matches(d, 'لا يمكن البيع بأقل من سعر التكلفة', 'g')) <> 1 OR position(a IN d) = 0 THEN
    RAISE EXCEPTION '0314: process_sale is not the expected version';
  END IF;
  EXECUTE replace(d, a, '    -- 0314: selling below the purchase price is decided by trg_zb_sell_below_cost (0303) only
');
END $p$;
