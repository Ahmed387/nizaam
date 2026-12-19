-- APPLIED 2026-12-19 (together with 0430) after the owner's «تمام» + «ابعت».
-- 0429 (owner 2026-12-19, shifts / till audit point 2 «عاوزين حل ل حتة زى دى … يكون حل مقنع»): a cash movement that NO drawer
-- will ever count is marked «برا الدرج» (`treasury.in_drawer = false`) at the moment it is written, instead of staying «في الدرج»
-- while no shift ever deducts it (the silent drawer ↔ books gap).
-- Which rows: written with a past moment (least of created_at / moved_at — moved_at set by zz_treasury_moment) that is
--   • before the open shift's opening and not stamped for it (the cashier answered «لا» to «الفلوس دي خرجت من الدرج دلوقتي؟»,
--     or somebody else wrote it without «من الدرج»), or
--   • with no shift open, before the branch's last closing (the next opening counts only what is after the last closing).
-- Left alone: non-cash, stamped rows (0381 / 0427), «إلغاء سند» (follows its original, a1 trigger), «تصحيح قيد عكسي»,
-- «رصيد افتتاحي», transfers between branches (0427), shift corrections, Sahl import, and every UPDATE (edits keep 0358).
-- Live case: سكة, ا/محمود علاء — 15 vouchers dated 14–17/12 written 16/12 (no shift open) and 19/12 00:35 (answered «لا»),
-- −1,370 in the books that no drawer counted; his own count right after (19/12 01:48, 8,811, −4) says they did not leave the drawer.
-- Those 14 rows (+ the cancel row of PV-9818, +100) are marked «برا الدرج» now. Drawer figures do not change (they never counted
-- them); the rows now say plainly that the money moved outside the drawer and who wrote them. Nothing on screen changes.

CREATE OR REPLACE FUNCTION public.treasury_off_drawer_trg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_open timestamptz; v_last timestamptz; v_at timestamptz;
BEGIN
  IF COALESCE(NULLIF(NEW.payment_method, ''), 'cash') <> 'cash' OR NEW.in_drawer IS NOT TRUE OR NEW.drawer_shift_id IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.category IN ('إلغاء سند', 'تصحيح قيد عكسي', 'رصيد افتتاحي', 'transfer') THEN RETURN NEW; END IF;
  -- the drawers count a row by BOTH created_at and moved_at (shift_cash_movement / expected_opening_cash__unguarded)
  v_at := least(NEW.created_at, coalesce(NEW.moved_at, NEW.created_at));
  IF public.sahl_import_mode() OR v_at >= now() - interval '1 minute' THEN RETURN NEW; END IF;
  IF public._is_shift_correction(NEW.id, NEW.category, NEW.reference_id) THEN RETURN NEW; END IF;
  SELECT opened_at INTO v_open FROM public.cashier_shifts WHERE branch_id = NEW.branch_id AND status = 'open' ORDER BY opened_at DESC LIMIT 1;
  IF FOUND THEN
    IF v_at < v_open THEN NEW.in_drawer := false; END IF;
  ELSE
    SELECT max(closed_at) INTO v_last FROM public.cashier_shifts WHERE branch_id = NEW.branch_id AND status <> 'open';
    IF v_last IS NOT NULL AND v_at < v_last THEN NEW.in_drawer := false; END IF;
  END IF;
  RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION public.treasury_off_drawer_trg() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zzzz_treasury_off_drawer ON public.treasury;
CREATE TRIGGER zzzz_treasury_off_drawer BEFORE INSERT ON public.treasury
  FOR EACH ROW EXECUTE FUNCTION public.treasury_off_drawer_trg();

-- the live سكة rows (by voucher number; the cancel row of PV-9818 references the voucher)
UPDATE public.treasury t SET in_drawer = false
  FROM public.vouchers v
 WHERE v.tenant_id = t.tenant_id AND v.branch_id = '1329f6cc-a4a5-418c-9e91-cccd651b3142'
   AND ((t.id = v.treasury_id AND v.status = 'active'
         AND v.voucher_number IN ('PV-9840','PV-9841','PV-9842','PV-9843','PV-9844','PV-9846',
                                  'PV-9883','PV-9884','PV-9885','PV-9886','PV-9887','PV-9888','PV-9889'))
     OR (t.category = 'إلغاء سند' AND t.reference_id = v.id AND v.voucher_number = 'PV-9818'))
   AND t.in_drawer IS NOT FALSE AND t.drawer_shift_id IS NULL;
