-- 0409 «بتكلفة دفعاتها الحقيقية» in «نقل بين الأصناف» (spec stocktake-review §1.3 ب, owner س3 «يبقى الافتراضي» 2026-12-17,
-- «أبدأ» 2026-12-18): a fourth cost choice 'batch'. The pieces that leave the wrong item are taken from its batches oldest
-- first (the same FIFO walk as `_count_item_move_line`), and the right item receives them at THOSE batches' purchase cost
-- (weighted over the pieces taken). Pieces with no batch behind them (stock below zero, batches used up, a zero-cost batch)
-- come in at the wrong item's count cost, like «بتكلفة الصنف الخارج», and the preview says how many (`batch_covered`).
-- The wrong item still leaves at its count cost (moving average — the books' rule), so when the batches' cost differs
-- from that average the difference is ONE «فروقات الجرد» entry, exactly like «بسعر فاتورة شراء» / «تكلفة أحددها».
-- Same choice in «نقل بين الأصناف» after the approval (0408 `_count_edit_move`) and in «صنف غلط وفرع غلط» (0406 passes it on).
-- Nothing else changes: quantities, count lines, undo and numbering are 0388 / 0404 / 0408 as before.

-- 1) the batches' cost of q pieces of a product in a branch ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._count_batch_unit(p_product uuid, p_branch uuid, p_qty integer, p_fallback numeric)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE b record; v_left numeric := greatest(coalesce(p_qty, 0), 0); v_take numeric; v_cost numeric;
  v_val numeric := 0; v_cov numeric := 0;
BEGIN
  IF v_left = 0 THEN RETURN jsonb_build_object('unit', round(coalesce(p_fallback, 0), 4), 'covered', 0, 'qty', 0); END IF;
  FOR b IN SELECT quantity_remaining, coalesce(nullif(true_unit_cost, 0), nullif(cost_price, 0)) AS cost FROM product_batches
            WHERE product_id = p_product AND branch_id = p_branch AND quantity_remaining > 0
            ORDER BY effective_at ASC, created_at ASC, id ASC LOOP
    EXIT WHEN v_left <= 0;
    v_take := least(b.quantity_remaining, v_left);
    IF b.cost IS NOT NULL THEN v_val := v_val + v_take * b.cost; v_cov := v_cov + v_take;
    ELSE v_val := v_val + v_take * coalesce(p_fallback, 0); END IF;
    v_left := v_left - v_take;
  END LOOP;
  v_val := v_val + v_left * coalesce(p_fallback, 0);
  RETURN jsonb_build_object('unit', round(v_val / p_qty, 4), 'covered', v_cov, 'qty', p_qty);
END $function$;
REVOKE ALL ON FUNCTION public._count_batch_unit(uuid, uuid, integer, numeric) FROM PUBLIC, anon, authenticated;

-- 2) the moves table accepts the new choice ---------------------------------------------------------------------------
ALTER TABLE public.count_item_moves DROP CONSTRAINT IF EXISTS count_item_moves_cost_mode_check;
ALTER TABLE public.count_item_moves ADD CONSTRAINT count_item_moves_cost_mode_check
  CHECK (cost_mode IN ('own', 'carry', 'custom', 'batch'));

-- 3) count_item_move (0388) and _count_edit_move (0408), patched in place ---------------------------------------------
DO $mig$
DECLARE d text; n text;
  r1o text := $o$v_out_unit numeric; v_own numeric; v_in_unit numeric;$o$;
  r1n text := $n$v_out_unit numeric; v_own numeric; v_batch jsonb; v_in_unit numeric;$n$;
  r2o text := $o$IF p_cost_mode NOT IN ('own', 'carry', 'custom') THEN$o$;
  r2n text := $n$IF p_cost_mode NOT IN ('own', 'carry', 'custom', 'batch') THEN$n$;
  r3o text := $o$  v_in_unit := CASE p_cost_mode WHEN 'own' THEN v_own WHEN 'carry' THEN v_out_unit ELSE round(coalesce(p_unit_cost, 0), 4) END;$o$;
  r3n text := $n$  -- 0409: the batches' cost of the pieces that would leave (preview: what the box asks, capped at the maximum)
  v_batch := public._count_batch_unit(i1.product_id, v_s.branch_id,
    greatest(CASE WHEN p_preview THEN least(coalesce(p_qty, v_max), v_max) ELSE coalesce(p_qty, 0) END, 1), v_out_unit);
  v_in_unit := CASE p_cost_mode WHEN 'own' THEN v_own WHEN 'carry' THEN v_out_unit WHEN 'batch' THEN (v_batch->>'unit')::numeric
                 ELSE round(coalesce(p_unit_cost, 0), 4) END;$n$;
  r4o text := $o$'out_unit', v_out_unit, 'own_unit', v_own,$o$;
  r4n text := $n$'out_unit', v_out_unit, 'own_unit', v_own, 'batch_unit', (v_batch->>'unit')::numeric, 'batch_covered', (v_batch->>'covered')::numeric,$n$;
  e1o text := $o$v_out_unit numeric; v_own numeric; v_in_unit numeric;$o$;
  e1n text := $n$v_out_unit numeric; v_own numeric; v_batch jsonb; v_in_unit numeric;$n$;
  e2o text := $o$IF coalesce(v_mode, '') NOT IN ('own', 'carry', 'custom') THEN$o$;
  e2n text := $n$IF coalesce(v_mode, '') NOT IN ('own', 'carry', 'custom', 'batch') THEN$n$;
  e3o text := $o$  v_in_unit := CASE v_mode WHEN 'own' THEN v_own WHEN 'carry' THEN v_out_unit ELSE round(coalesce((p_p->>'unit_cost')::numeric, 0), 4) END;$o$;
  e3n text := $n$  v_batch := public._count_batch_unit(a.product_id, s.branch_id, v_q, v_out_unit);   -- 0409
  v_in_unit := CASE v_mode WHEN 'own' THEN v_own WHEN 'carry' THEN v_out_unit WHEN 'batch' THEN (v_batch->>'unit')::numeric
                 ELSE round(coalesce((p_p->>'unit_cost')::numeric, 0), 4) END;$n$;
BEGIN
  d := pg_get_functiondef('public.count_item_move(uuid, text, text, integer, text, numeric, text, boolean)'::regprocedure);
  IF position(r1o IN d) = 0 OR position(r2o IN d) = 0 OR position(r3o IN d) = 0 OR position(r4o IN d) = 0 THEN
    RAISE EXCEPTION '0409: count_item_move is not the expected text';
  END IF;
  n := replace(replace(replace(replace(d, r1o, r1n), r2o, r2n), r3o, r3n), r4o, r4n);
  EXECUTE n;
  d := pg_get_functiondef('public._count_edit_move(uuid, uuid, jsonb, timestamptz, date, text)'::regprocedure);
  IF position(e1o IN d) = 0 OR position(e2o IN d) = 0 OR position(e3o IN d) = 0 THEN
    RAISE EXCEPTION '0409: _count_edit_move is not the expected text';
  END IF;
  n := replace(replace(replace(d, e1o, e1n), e2o, e2n), e3o, e3n);
  EXECUTE n;
END $mig$;
