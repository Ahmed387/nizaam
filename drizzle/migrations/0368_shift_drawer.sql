-- 0368 «درج الوردية» (owner 2026-12-11 «ظبط نظام الورديات دة من أوله لآخره»; answers: a cash transfer sent leaves the
-- drawer at once; the owner / manager is ASKED «من الدرج؟» for his cash movements while somebody else's shift is open;
-- the 20,000 of 9/12 did leave the drawer).
--  1. every cash till row knows whether it is in the drawer (`treasury.in_drawer`): the shift's own cashier → yes; the
--     owner / a manager → what he chose on the form (`set_drawer_intent`, 15 minutes), not chosen → NO (listed apart on the
--     closing screen, `set_treasury_in_drawer` puts it in / out); no shift open → yes (it reaches the next opening, as
--     before); a voucher-cancel row follows the row it cancels. Old rows stay NULL = counted, as before.
--  2. the drawer never pays more than it holds: a cash expense IN the drawer is refused above opening + the shift's cash
--     moves (no shift open: the next opening's expected amount) — «الدرج فيه X ج.م فقط …». Cancels / corrections pass.
--  3. a count is never negative and never empty: opening, takeover (already) and closing refuse it (the system's own
--     auto-close is not a count and keeps the expected amount).
--  4. `shift_cash_ledger(shift)` = the drawer from the opening to the expected amount, row by row (time, what, document,
--     who, in / out); rows outside the drawer apart. `shift_pending_items(branch, shift)` = what waits for an answer
--     (money / goods transfers, requests) and what was answered since the person's last shift (who accepted / refused,
--     the reason) — information only, never part of the drawer.

ALTER TABLE public.treasury ADD COLUMN IF NOT EXISTS in_drawer boolean;
COMMENT ON COLUMN public.treasury.in_drawer IS '0368: cash row in the shift drawer? NULL = before 0368 (counted).';

CREATE TABLE IF NOT EXISTS public.drawer_intents (
  user_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  in_drawer boolean NOT NULL,
  expires_at timestamptz NOT NULL
);
ALTER TABLE public.drawer_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.drawer_intents FROM anon, authenticated;

-- the choice of the form the person has open («من درج الوردية» / «من خارج الدرج»); NULL clears it
CREATE OR REPLACE FUNCTION public.set_drawer_intent(p_branch uuid, p_in_drawer boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_t uuid := public.current_tenant_id();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = p_branch AND b.tenant_id = v_t) THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  IF NOT (public.is_owner(v_uid) OR public.is_admin(v_uid) OR public.user_in_branch(v_uid, p_branch)) THEN
    RAISE EXCEPTION 'غير مسموح لك بهذا الفرع' USING ERRCODE = '42501';
  END IF;
  IF p_in_drawer IS NULL THEN DELETE FROM public.drawer_intents WHERE user_id = v_uid; RETURN; END IF;
  INSERT INTO public.drawer_intents (user_id, tenant_id, branch_id, in_drawer, expires_at)
  VALUES (v_uid, v_t, p_branch, p_in_drawer, now() + interval '15 minutes')
  ON CONFLICT (user_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id, branch_id = EXCLUDED.branch_id,
    in_drawer = EXCLUDED.in_drawer, expires_at = EXCLUDED.expires_at;
END $function$;

-- the shift's drawer moves: only rows in the drawer (0368)
CREATE OR REPLACE FUNCTION public.shift_cash_movement(p_shift_id uuid)
 RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH s AS (
    SELECT branch_id, cashier_id, opened_at, closed_at
    FROM public.cashier_shifts WHERE id = p_shift_id
  )
  SELECT COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END),0)::NUMERIC
  FROM public.treasury t JOIN s ON true
  WHERE t.branch_id = s.branch_id
    AND COALESCE(t.payment_method,'cash') = 'cash'
    AND t.created_at >= s.opened_at
    -- an open shift has no end yet: a row written earlier in the SAME transaction counts too (0368: a voucher edit
    -- cancels + re-issues at once, the guard must see the cancel)
    AND (s.closed_at IS NULL OR t.created_at < s.closed_at)
    AND COALESCE(t.moved_at, t.created_at) >= s.opened_at
    AND t.in_drawer IS NOT FALSE
    AND NOT public._is_shift_correction(t.id, t.category, t.reference_id);
$function$;

CREATE OR REPLACE FUNCTION public.expected_opening_cash__unguarded(p_branch_id uuid)
 RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH last_shift AS (
    SELECT COALESCE(s.closing_cash, 0)::numeric AS closing_cash,
           COALESCE(s.closed_at, s.opened_at)    AS closed_at
    FROM public.cashier_shifts s
    WHERE s.branch_id = p_branch_id AND s.status <> 'open'
    ORDER BY s.closed_at DESC NULLS LAST
    LIMIT 1
  ),
  since AS (SELECT (SELECT closed_at FROM last_shift) AS at),
  moves AS (
    SELECT COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END), 0)::numeric AS delta
    FROM public.treasury t
    WHERE t.branch_id = p_branch_id
      AND COALESCE(t.payment_method,'cash') = 'cash'
      AND ((SELECT at FROM since) IS NULL OR (t.created_at >= (SELECT at FROM since) AND COALESCE(t.moved_at, t.created_at) >= (SELECT at FROM since)))
      AND t.in_drawer IS NOT FALSE
      AND NOT public._is_shift_correction(t.id, t.category, t.reference_id)
  ),
  transfers_out AS (
    SELECT COALESCE(SUM(tt.amount + COALESCE(tt.fee_amount,0)), 0)::numeric AS amt
    FROM public.treasury_transfers tt
    WHERE tt.from_branch_id = p_branch_id
      AND COALESCE(tt.payment_method,'cash') = 'cash'
      AND tt.rejected_at IS NULL
      AND ((SELECT at FROM since) IS NULL OR tt.created_at >= (SELECT at FROM since))
      AND NOT EXISTS (SELECT 1 FROM public.treasury t WHERE t.reference_id = tt.id AND t.branch_id = p_branch_id)
  ),
  transfers_in AS (
    SELECT COALESCE(SUM(tt.amount), 0)::numeric AS amt
    FROM public.treasury_transfers tt
    WHERE tt.to_branch_id = p_branch_id
      AND COALESCE(tt.payment_method,'cash') = 'cash'
      AND tt.rejected_at IS NULL
      AND tt.acknowledged_at IS NOT NULL
      AND ((SELECT at FROM since) IS NULL OR tt.acknowledged_at >= (SELECT at FROM since))
      AND NOT EXISTS (SELECT 1 FROM public.treasury t WHERE t.reference_id = tt.id AND t.branch_id = p_branch_id)
  )
  SELECT ROUND(
      COALESCE((SELECT closing_cash FROM last_shift), 0)
    + COALESCE((SELECT delta FROM moves), 0)
    + COALESCE((SELECT amt FROM transfers_in), 0)
    - COALESCE((SELECT amt FROM transfers_out), 0)
  , 2);
$function$;

-- what the drawer holds now (the open shift, else what the next opening should find)
CREATE OR REPLACE FUNCTION public._drawer_available(p_branch uuid)
RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE s record;
BEGIN
  SELECT id, opening_cash INTO s FROM public.cashier_shifts WHERE branch_id = p_branch AND status = 'open' ORDER BY opened_at DESC LIMIT 1;
  IF FOUND THEN RETURN round(COALESCE(s.opening_cash, 0) + COALESCE(public.shift_cash_movement(s.id), 0), 2); END IF;
  RETURN public.expected_opening_cash__unguarded(p_branch);
END $function$;
REVOKE ALL ON FUNCTION public._drawer_available(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.treasury_in_drawer_trg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid; s record; v_int boolean; v_ref boolean; v_avail numeric; v_guard boolean := false;
BEGIN
  IF COALESCE(NULLIF(NEW.payment_method, ''), 'cash') <> 'cash' THEN RETURN NEW; END IF;
  IF public.sahl_import_mode() THEN NEW.in_drawer := COALESCE(NEW.in_drawer, true); RETURN NEW; END IF;
  v_uid := COALESCE(NEW.created_by, auth.uid());
  IF NEW.in_drawer IS NULL THEN
    IF NEW.category = 'إلغاء سند' AND NEW.reference_id IS NOT NULL THEN
      SELECT t.in_drawer INTO v_ref FROM public.treasury t WHERE t.id = NEW.reference_id;
      NEW.in_drawer := COALESCE(v_ref, true);
    ELSIF v_uid IS NULL THEN
      NEW.in_drawer := true;
    ELSE
      SELECT id, cashier_id INTO s FROM public.cashier_shifts WHERE branch_id = NEW.branch_id AND status = 'open' ORDER BY opened_at DESC LIMIT 1;
      IF FOUND AND s.cashier_id = v_uid THEN
        NEW.in_drawer := true; v_guard := true;
      ELSE
        SELECT i.in_drawer INTO v_int FROM public.drawer_intents i WHERE i.user_id = v_uid AND i.branch_id = NEW.branch_id AND i.expires_at > now();
        IF FOUND THEN NEW.in_drawer := v_int; v_guard := v_int;
        ELSIF s.id IS NOT NULL THEN NEW.in_drawer := false;   -- somebody else's shift is open and he did not say «من الدرج»
        ELSE NEW.in_drawer := true;                           -- no shift open: reaches the next opening, as before
        END IF;
      END IF;
    END IF;
  END IF;
  -- the drawer never pays more than it holds (only for what the drawer's holder / the person's own choice put in it)
  IF v_guard AND NEW.type = 'expense' AND NEW.in_drawer
     AND NEW.category NOT IN ('إلغاء سند', 'تصحيح قيد عكسي', 'رصيد افتتاحي')
     AND COALESCE(current_setting('app.shared_wallet_move', true), '') <> '1' THEN
    v_avail := public._drawer_available(NEW.branch_id);
    IF v_avail < NEW.amount THEN
      RAISE EXCEPTION 'الدرج فيه % ج.م فقط والمطلوب % ج.م — اختر وسيلة دفع أخرى، أو سجّل أولًا ما دخل الدرج.',
        to_char(greatest(v_avail, 0), 'FM999,999,990.00'), to_char(NEW.amount, 'FM999,999,990.00')
        USING ERRCODE = 'check_violation', HINT = 'DRAWER_SHORT';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.treasury_in_drawer_trg() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a1_treasury_in_drawer ON public.treasury;
CREATE TRIGGER a1_treasury_in_drawer BEFORE INSERT ON public.treasury FOR EACH ROW EXECUTE FUNCTION public.treasury_in_drawer_trg();

-- the owner / a manager moves one cash row of the current drawer in or out (the books never move)
CREATE OR REPLACE FUNCTION public.set_treasury_in_drawer(p_id uuid, p_in boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE t record; v_last timestamptz;
BEGIN
  IF NOT (public.is_owner(auth.uid()) OR public.is_admin(auth.uid())) THEN RAISE EXCEPTION 'للمالك أو المدير العام فقط' USING ERRCODE = '42501'; END IF;
  SELECT * INTO t FROM public.treasury WHERE id = p_id AND tenant_id = public.current_tenant_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'الحركة غير موجودة'; END IF;
  IF COALESCE(NULLIF(t.payment_method, ''), 'cash') <> 'cash' THEN RAISE EXCEPTION 'الحركة ليست نقدية'; END IF;
  SELECT max(closed_at) INTO v_last FROM public.cashier_shifts WHERE branch_id = t.branch_id AND status <> 'open';
  IF v_last IS NOT NULL AND t.created_at < v_last THEN RAISE EXCEPTION 'الحركة في وردية أُغلقت — لا يمكن تغييرها'; END IF;
  UPDATE public.treasury SET in_drawer = p_in WHERE id = p_id;
  UPDATE public.treasury SET in_drawer = p_in WHERE category = 'إلغاء سند' AND reference_id = p_id;
END $function$;

-- the drawer row by row (owner 2026-12-11 «تظهرله شاشة بجميع المعاملات … المطابقة على النقدية فقط»)
CREATE OR REPLACE FUNCTION public.shift_cash_ledger(p_shift uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE s public.cashier_shifts%ROWTYPE; v_rows jsonb;
BEGIN
  PERFORM public.guard_read_shift(p_shift);
  SELECT * INTO s FROM public.cashier_shifts WHERE id = p_shift;
  IF NOT FOUND THEN RAISE EXCEPTION 'الوردية غير موجودة'; END IF;
  IF s.status = 'open' AND public._shift_blind_for(auth.uid(), s.branch_id) THEN RETURN jsonb_build_object('blind', true); END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', t.id, 'at', COALESCE(t.moved_at, t.created_at), 'type', t.type, 'amount', t.amount, 'category', t.category,
      'description', t.description,
      'doc', COALESCE((SELECT v.voucher_number FROM public.vouchers v WHERE v.treasury_id = t.id LIMIT 1), t.reference_number),
      'by', (SELECT p.name FROM public.profiles p WHERE p.id = t.created_by),
      'counted', t.in_drawer IS NOT FALSE) ORDER BY COALESCE(t.moved_at, t.created_at), t.created_at), '[]'::jsonb)
    INTO v_rows
    FROM public.treasury t
   WHERE t.branch_id = s.branch_id AND COALESCE(t.payment_method, 'cash') = 'cash'
     AND t.created_at >= s.opened_at AND (s.closed_at IS NULL OR t.created_at < s.closed_at)
     AND COALESCE(t.moved_at, t.created_at) >= s.opened_at
     AND NOT public._is_shift_correction(t.id, t.category, t.reference_id);
  RETURN jsonb_build_object('blind', false, 'opening', COALESCE(s.opening_cash, 0),
    'expected', round(COALESCE(s.opening_cash, 0) + COALESCE(public.shift_cash_movement(s.id), 0), 2),
    'opened_at', s.opened_at, 'closed_at', s.closed_at, 'rows', v_rows);
END $function$;

-- what waits for an answer, and what was answered since the person's last shift in this branch (information only)
CREATE OR REPLACE FUNCTION public.shift_pending_items(p_branch uuid, p_shift uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid; v_since timestamptz; v_pending jsonb; v_done jsonb; v_t uuid := public.current_tenant_id();
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  PERFORM public.assert_read_access(p_branch, NULL);
  v_uid := COALESCE((SELECT cashier_id FROM public.cashier_shifts WHERE id = p_shift AND branch_id = p_branch), auth.uid());
  -- answers since the end of his previous shift here (else the last 7 days)
  SELECT max(COALESCE(closed_at, opened_at)) INTO v_since FROM public.cashier_shifts
   WHERE branch_id = p_branch AND cashier_id = v_uid AND status <> 'open' AND (p_shift IS NULL OR id <> p_shift);
  v_since := COALESCE(v_since, now() - interval '7 days');

  SELECT COALESCE(jsonb_agg(x ORDER BY x->>'at'), '[]'::jsonb) INTO v_pending FROM (
    SELECT jsonb_build_object('kind', 'money_out', 'at', tt.created_at, 'amount', tt.amount, 'method', COALESCE(tt.payment_method, 'cash'),
      'other', (SELECT name FROM public.branches WHERE id = tt.to_branch_id), 'by', (SELECT name FROM public.profiles WHERE id = tt.transferred_by), 'note', tt.reason) x
      FROM public.treasury_transfers tt
     WHERE tt.tenant_id = v_t AND tt.from_branch_id = p_branch AND tt.acknowledged_at IS NULL AND tt.rejected_at IS NULL AND tt.cancelled_at IS NULL
    UNION ALL
    SELECT jsonb_build_object('kind', 'money_in', 'at', tt.created_at, 'amount', tt.amount, 'method', COALESCE(tt.payment_method, 'cash'),
      'other', (SELECT name FROM public.branches WHERE id = tt.from_branch_id), 'by', (SELECT name FROM public.profiles WHERE id = tt.transferred_by), 'note', tt.reason)
      FROM public.treasury_transfers tt
     WHERE tt.tenant_id = v_t AND tt.to_branch_id = p_branch AND tt.acknowledged_at IS NULL AND tt.rejected_at IS NULL AND tt.cancelled_at IS NULL
    UNION ALL
    SELECT jsonb_build_object('kind', CASE WHEN st.from_branch_id = p_branch THEN 'goods_out' ELSE 'goods_in' END, 'at', st.created_at,
      'qty', st.quantity, 'item', (SELECT name FROM public.products WHERE id = st.product_id),
      'other', (SELECT name FROM public.branches WHERE id = CASE WHEN st.from_branch_id = p_branch THEN st.to_branch_id ELSE st.from_branch_id END),
      'by', (SELECT name FROM public.profiles WHERE id = st.transferred_by), 'note', st.reason)
      FROM public.stock_transfers st
     WHERE st.tenant_id = v_t AND (st.from_branch_id = p_branch OR st.to_branch_id = p_branch) AND st.status IN ('pending', 'awaiting_approval')
    UNION ALL
    SELECT jsonb_build_object('kind', 'request', 'at', r.created_at, 'label', r.entity_label, 'entity', r.entity_type,
      'by', r.requested_by_name, 'note', r.reason)
      FROM public.approval_requests r
     WHERE r.tenant_id = v_t AND r.branch_id = p_branch AND r.status = 'pending' AND r.requested_by = v_uid
  ) q;

  SELECT COALESCE(jsonb_agg(x ORDER BY x->>'at'), '[]'::jsonb) INTO v_done FROM (
    SELECT jsonb_build_object('kind', 'money_out', 'at', COALESCE(tt.rejected_at, tt.acknowledged_at), 'amount', tt.amount,
      'method', COALESCE(tt.payment_method, 'cash'), 'other', (SELECT name FROM public.branches WHERE id = tt.to_branch_id),
      'result', CASE WHEN tt.rejected_at IS NOT NULL THEN 'rejected' WHEN COALESCE(tt.received_amount, tt.amount) < tt.amount THEN 'partial' ELSE 'accepted' END,
      'received', COALESCE(tt.received_amount, CASE WHEN tt.rejected_at IS NULL THEN tt.amount ELSE 0 END),
      'returned', COALESCE(tt.returned_amount, CASE WHEN tt.rejected_at IS NOT NULL THEN tt.amount ELSE 0 END),
      'who', (SELECT name FROM public.profiles WHERE id = COALESCE(tt.rejected_by, tt.acknowledged_by)), 'note', tt.rejection_reason) x
      FROM public.treasury_transfers tt
     WHERE tt.tenant_id = v_t AND tt.from_branch_id = p_branch AND COALESCE(tt.rejected_at, tt.acknowledged_at) > v_since
    UNION ALL
    SELECT jsonb_build_object('kind', 'goods_out', 'at', COALESCE(st.confirmed_at, st.created_at), 'qty', st.quantity,
      'item', (SELECT name FROM public.products WHERE id = st.product_id), 'other', (SELECT name FROM public.branches WHERE id = st.to_branch_id),
      'result', CASE WHEN st.status = 'confirmed' THEN CASE WHEN COALESCE(st.received_quantity, st.quantity) < st.quantity THEN 'partial' ELSE 'accepted' END ELSE 'rejected' END,
      'received', st.received_quantity, 'who', (SELECT name FROM public.profiles WHERE id = st.confirmed_by), 'note', st.rejection_reason)
      FROM public.stock_transfers st
     WHERE st.tenant_id = v_t AND st.from_branch_id = p_branch AND st.status IN ('confirmed', 'rejected', 'refused') AND COALESCE(st.confirmed_at, st.created_at) > v_since
    UNION ALL
    SELECT jsonb_build_object('kind', 'request', 'at', r.decided_at, 'label', r.entity_label, 'entity', r.entity_type,
      'result', CASE WHEN r.status = 'approved' THEN 'accepted' ELSE 'rejected' END,
      'who', (SELECT name FROM public.profiles WHERE id = r.admin_id), 'note', r.admin_note)
      FROM public.approval_requests r
     WHERE r.tenant_id = v_t AND r.branch_id = p_branch AND r.requested_by = v_uid AND r.status <> 'pending' AND r.decided_at > v_since
  ) q;
  RETURN jsonb_build_object('since', v_since, 'pending', v_pending, 'answered', v_done);
END $function$;

-- counts: never empty, never negative (opening here; takeover already refuses; closing below)
DO $patch$
DECLARE d text;
  o1 text := $o$  IF p_reason IS NOT NULL AND p_reason NOT IN ('took', 'added', 'unknown') THEN RAISE EXCEPTION 'سبب الفرق غير معروف'; END IF;$o$;
  n1 text := $n$  IF p_reason IS NOT NULL AND p_reason NOT IN ('took', 'added', 'unknown') THEN RAISE EXCEPTION 'سبب الفرق غير معروف'; END IF;
  -- 0368: the count is typed by the person, never empty and never below zero
  IF p_reported_cash IS NULL OR p_reported_cash < 0 THEN RAISE EXCEPTION 'اكتب المبلغ الذي عددته في الدرج — لا يُقبل رقم سالب'; END IF;$n$;
  o2 text := $o$  v_cash := public.shift_cash_sales__unguarded(p_shift_id);$o$;
  n2 text := $n$  -- 0368: a closing count is typed, never empty and never below zero (the system's auto-close is not a count)
  IF NOT v_is_system AND (p_closing_cash IS NULL OR p_closing_cash < 0) THEN RAISE EXCEPTION 'اكتب المبلغ الذي عددته في الدرج — لا يُقبل رقم سالب'; END IF;
  v_cash := public.shift_cash_sales__unguarded(p_shift_id);$n$;
BEGIN
  d := pg_get_functiondef('public.open_cashier_shift_secure(uuid,numeric,text,boolean,text,text)'::regprocedure);
  IF position('0368' IN d) = 0 THEN
    IF position(o1 IN d) = 0 THEN RAISE EXCEPTION '0368: open_cashier_shift_secure text not found'; END IF;
    EXECUTE replace(d, o1, n1);
  END IF;
  d := pg_get_functiondef('public.close_cashier_shift(uuid,numeric,text,boolean,boolean)'::regprocedure);
  IF position('0368' IN d) = 0 THEN
    IF position(o2 IN d) = 0 THEN RAISE EXCEPTION '0368: close_cashier_shift text not found'; END IF;
    EXECUTE replace(d, o2, n2);
  END IF;
END $patch$;

REVOKE ALL ON FUNCTION public.set_drawer_intent(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_treasury_in_drawer(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.shift_cash_ledger(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.shift_pending_items(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_drawer_intent(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_treasury_in_drawer(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.shift_cash_ledger(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.shift_pending_items(uuid, uuid) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('set_drawer_intent', '0368', 'the form''s «من درج الوردية / من خارج الدرج» choice (15 minutes)'),
  ('set_treasury_in_drawer', '0368', 'owner / admin moves a cash row of the current drawer in / out'),
  ('shift_cash_ledger', '0368', 'the shift drawer row by row'),
  ('shift_pending_items', '0368', 'transfers / requests waiting, and the answers since the last shift')
ON CONFLICT (function_name) DO NOTHING;
