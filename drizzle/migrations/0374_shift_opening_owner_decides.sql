-- 0374 «رقم الافتتاح في الوردية» (owner «تمام» 2026-12-12 on the design, «طبق» 2026-12-12 01:59):
-- A number the cashier types when he opens a shift never becomes the drawer by itself. Until the owner decides:
--   * the drawer runs on the SYSTEM number (expected + the documents ticked «يخص ما قبل الوردية»);
--   * the owner's decision «على الشركة / على أمين الصندوق / على السابق» books the difference (as before) and from then the
--     drawer runs on the COUNTED number;
--   * «إلغاء الفرق» (now worded «كتب الرقم خطأ») books nothing and the drawer stays on the system number;
--   * a shift closed (or taken over) while its opening difference still waits: the opening difference is closed «دخل في فرق
--     القفل» — the closing count (made against the system number) carries it, so the owner decides ONCE, at the closing.
-- Also: at every opening, if the branch's cash in the till is not what the last closing count says (example سكة 10/12:
-- closed on 82,250 while the till had 8,065), the owner and managers get a notice with both numbers.
-- Nothing already recorded changes: the trigger only acts on an OPEN shift when its opening state / numbers change.

ALTER TABLE public.cashier_shifts ADD COLUMN IF NOT EXISTS opening_till_cash numeric(14, 2);

-- the drawer's opening amount of a shift by the rule above
CREATE OR REPLACE FUNCTION public._shift_opening_drawer(p_state text, p_expected numeric, p_reported numeric, p_shift uuid, p_current numeric)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE
    WHEN p_expected IS NULL OR p_reported IS NULL OR p_state = 'none' THEN p_current
    WHEN p_state = 'settled' THEN p_reported
    ELSE round(p_expected + COALESCE((SELECT SUM(f.amount) FROM public.shift_opening_fixes f
                                       WHERE f.shift_id = p_shift AND f.kind = 'fix' AND NOT public._treasury_is_cancelled(f.treasury_id)), 0), 2)
  END;
$$;
REVOKE ALL ON FUNCTION public._shift_opening_drawer(text, numeric, numeric, uuid, numeric) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.tg_shift_opening_drawer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM 'open' THEN RETURN NEW; END IF;
  -- closing / takeover while the opening difference still waits → it is carried by the closing count
  IF NEW.status IS DISTINCT FROM 'open' THEN
    IF NEW.opening_diff_state = 'open' THEN
      NEW.opening_diff_state := 'cancelled';
      NEW.opening_settlement := jsonb_build_object('cancelled', true, 'merged', true, 'at', now(),
        'reason', 'دخل في فرق قفل الوردية — الدرج كان على رقم النظام، فقرار واحد عند القفل');
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.opening_diff_state IS DISTINCT FROM OLD.opening_diff_state
     OR NEW.expected_opening_cash IS DISTINCT FROM OLD.expected_opening_cash
     OR NEW.reported_opening_cash IS DISTINCT FROM OLD.reported_opening_cash THEN
    NEW.opening_cash := public._shift_opening_drawer(NEW.opening_diff_state, NEW.expected_opening_cash, NEW.reported_opening_cash, NEW.id, NEW.opening_cash);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_shift_opening_drawer ON public.cashier_shifts;
CREATE TRIGGER trg_shift_opening_drawer BEFORE UPDATE ON public.cashier_shifts FOR EACH ROW EXECUTE FUNCTION public.tg_shift_opening_drawer();

-- ticking / unticking a document «يخص ما قبل الوردية» moves the system number of an open shift
CREATE OR REPLACE FUNCTION public.tg_shift_fix_drawer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_shift uuid := COALESCE(NEW.shift_id, OLD.shift_id);
BEGIN
  IF COALESCE(NEW.kind, OLD.kind) = 'fix' THEN
    UPDATE public.cashier_shifts s
       SET opening_cash = public._shift_opening_drawer(s.opening_diff_state, s.expected_opening_cash, s.reported_opening_cash, s.id, s.opening_cash)
     WHERE s.id = v_shift AND s.status = 'open' AND s.opening_diff_state IN ('open', 'fixed', 'cancelled');
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_shift_fix_drawer ON public.shift_opening_fixes;
CREATE TRIGGER trg_shift_fix_drawer AFTER INSERT OR DELETE ON public.shift_opening_fixes FOR EACH ROW EXECUTE FUNCTION public.tg_shift_fix_drawer();

-- at the opening: the till's cash against the last closing count
CREATE OR REPLACE FUNCTION public.tg_shift_open_till_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_till numeric; v_exp numeric; v_pending numeric; v_drift numeric; v_branch text;
BEGIN
  IF NEW.status IS DISTINCT FROM 'open' THEN RETURN NULL; END IF;
  SELECT COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END), 0) INTO v_till
    FROM public.treasury t
   WHERE t.branch_id = NEW.branch_id AND COALESCE(nullif(t.payment_method, ''), 'cash') = 'cash' AND t.in_drawer IS NOT FALSE;
  v_exp := public.expected_opening_cash__unguarded(NEW.branch_id);
  -- a closing difference that still waits for the owner is in the count but not yet in the till
  SELECT COALESCE(SUM(COALESCE(s.closing_cash, 0) - COALESCE(s.expected_cash, 0)), 0) INTO v_pending
    FROM public.cashier_shifts s WHERE s.branch_id = NEW.branch_id AND s.id <> NEW.id AND s.closing_diff_state = 'open';
  v_drift := round(v_till - (v_exp - v_pending), 2);
  UPDATE public.cashier_shifts SET opening_till_cash = round(v_till, 2) WHERE id = NEW.id;
  IF abs(v_drift) >= 1 THEN
    SELECT name INTO v_branch FROM public.branches WHERE id = NEW.branch_id;
    PERFORM public._shift_tell_owners(NEW.tenant_id,
      'نقدي خزينة الفرع لا يساوي رقم آخر قفل — ' || COALESCE(v_branch, ''),
      'عند فتح الوردية: النقدي المسجل في خزينة الفرع ' || to_char(v_till, 'FM999,999,990.00')
        || '، ورقم آخر قفل مع حركات ما بعده ' || to_char(v_exp, 'FM999,999,990.00')
        || ' — الفرق ' || to_char(v_drift, 'FM999,999,990.00') || '. راجع آخر قفل قبل قرار فرق العهدة.',
      'shift_opening_diff', '/admin/shifts', NEW.id, false);
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_shift_open_till_check ON public.cashier_shifts;
CREATE TRIGGER trg_shift_open_till_check AFTER INSERT ON public.cashier_shifts FOR EACH ROW EXECUTE FUNCTION public.tg_shift_open_till_check();

REVOKE ALL ON FUNCTION public.tg_shift_opening_drawer() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_shift_fix_drawer() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_shift_open_till_check() FROM PUBLIC, anon, authenticated;
