-- 0421: the count rule for items below zero at the opening (owner «نفذ» 2026-12-19)
--   The owner's rule: the right stock = what was counted + every operation after the count opened.
--   0414 let the owner choose per item (real / keep / zero); «يُصفَّر» for all made purchases after the
--   count cover the old sales made before the item arrived (1240, 142, 765, 13, 895, 63 in سكة تلة).
--   Now an item below zero at the opening is always settled «من رقمه الحقيقي» (counted + what came after),
--   the choice is gone, and nothing waits on it. Counts already approved keep what they wrote.

CREATE OR REPLACE FUNCTION public._count_line_new_qty(p_item uuid, p_cur integer, p_pre numeric, p_mode text DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE i public.inventory_session_items; v_base integer; v_mode text;
BEGIN
  SELECT * INTO i FROM inventory_session_items WHERE id = p_item;
  IF i.id IS NULL OR i.actual_quantity IS NULL THEN RETURN p_cur; END IF;
  v_base := (i.actual_quantity::int - i.system_quantity::int) - coalesce(p_pre, 0)::int;
  -- 0421: the rule, not a choice — p_mode is kept only for callers that still pass it
  v_mode := CASE WHEN i.open_negative < 0 THEN coalesce(p_mode, 'real') END;
  IF v_mode = 'real' THEN RETURN greatest(p_cur + v_base - i.open_negative, 0); END IF;
  IF v_mode = 'keep' THEN RETURN p_cur + v_base; END IF;
  RETURN greatest(p_cur + v_base, 0);
END $fn$;

CREATE OR REPLACE FUNCTION public._count_line_in_play(p_item uuid, p_pre numeric)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
  SELECT i.actual_quantity IS NOT NULL
         AND (i.actual_quantity <> i.system_quantity OR coalesce(p_pre, 0) <> 0 OR i.open_negative < 0)
    FROM inventory_session_items i WHERE i.id = p_item
$fn$;

-- nothing to choose any more, so nothing blocks the approval
CREATE OR REPLACE FUNCTION public._count_assert_negatives_chosen(p_session uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  RETURN;
END $fn$;

-- the per-item choice is gone from the screens
REVOKE ALL ON FUNCTION public.count_set_negative_mode(uuid, uuid[], text) FROM PUBLIC, anon, authenticated;
DELETE FROM public.security_rpc_allowlist WHERE function_name = 'count_set_negative_mode';
