-- 0362b: after an edit / cancel after receipt, an item's batches hold exactly what is on the shelf (0187: Σ quantity_remaining
-- = greatest(quantity, 0), the stock on the shelf = the newest pieces) — a receiver that already sold the pieces (quantity
-- below the received pieces) must not keep extra batches. Only quantity_remaining moves; costs never.
CREATE OR REPLACE FUNCTION public._batches_fit(p_product uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_q numeric; v_sum numeric; v_over numeric; b record; v_take numeric;
BEGIN
  IF p_product IS NULL THEN RETURN; END IF;
  SELECT greatest(coalesce(quantity, 0), 0) INTO v_q FROM public.products WHERE id = p_product;
  SELECT coalesce(sum(quantity_remaining), 0) INTO v_sum FROM public.product_batches WHERE product_id = p_product AND quantity_remaining > 0;
  v_over := v_sum - v_q;
  IF v_over <= 0 THEN RETURN; END IF;
  FOR b IN SELECT id, quantity_remaining FROM public.product_batches WHERE product_id = p_product AND quantity_remaining > 0
            ORDER BY effective_at, created_at, id FOR UPDATE LOOP
    EXIT WHEN v_over <= 0;
    v_take := least(v_over, b.quantity_remaining);
    UPDATE public.product_batches SET quantity_remaining = quantity_remaining - v_take WHERE id = b.id;
    v_over := v_over - v_take;
  END LOOP;
END $function$;
REVOKE ALL ON FUNCTION public._batches_fit(uuid) FROM PUBLIC, anon, authenticated;

DO $p$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public._stock_transfer_apply(uuid, jsonb, text)'::regprocedure);
  IF position('    PERFORM public.recost_product_sales(array_remove(ARRAY[t.product_id, v_dest_old, public._stock_dest_product(t.product_id, v_to)], NULL), v_at);' IN d) = 0 THEN
    RAISE EXCEPTION '0362b: apply text not found';
  END IF;
  EXECUTE replace(d, '    PERFORM public.recost_product_sales(array_remove(ARRAY[t.product_id, v_dest_old, public._stock_dest_product(t.product_id, v_to)], NULL), v_at);',
    '    PERFORM public._batches_fit(t.product_id); PERFORM public._batches_fit(v_dest_old); PERFORM public._batches_fit(public._stock_dest_product(t.product_id, v_to));
    PERFORM public.recost_product_sales(array_remove(ARRAY[t.product_id, v_dest_old, public._stock_dest_product(t.product_id, v_to)], NULL), v_at);');
  d := pg_get_functiondef('public.cancel_stock_transfer(uuid, text)'::regprocedure);
  IF position('    PERFORM public.recost_product_sales(array_remove(ARRAY[t.product_id, v_dest], NULL), v_at);' IN d) = 0 THEN
    RAISE EXCEPTION '0362b: cancel text not found';
  END IF;
  EXECUTE replace(d, '    PERFORM public.recost_product_sales(array_remove(ARRAY[t.product_id, v_dest], NULL), v_at);',
    '    PERFORM public._batches_fit(t.product_id); PERFORM public._batches_fit(v_dest);
    PERFORM public.recost_product_sales(array_remove(ARRAY[t.product_id, v_dest], NULL), v_at);');
END $p$;
