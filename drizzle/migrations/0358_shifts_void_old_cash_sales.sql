-- 0358 (owner «طبق» 2026-12-09, «خلصوا ونفذوا كلهم» 2026-12-10): the shifts items 6 / 7 / 8.
--  6) the 26 shifts from before 9/12 (the real start) go to «الورديات الملغاة»: out of the table, the cards and the
--     comparison. Display only — no till row, invoice or entry moves; the drawer's «المتوقع» still starts from the
--     branch's last closed shift.
--  7) «المبيعات النقدية» of a shift counts active invoices only (a cancelled one left on account kept counting).
--  8) a correction (cancel / edit) of a voucher from before the shift never touches the shift's drawer: the drawer
--     counts till rows whose MOMENT (moved_at) is inside the shift, and «المتوقع عند الفتح» counts rows whose moment
--     is after the last closing — a reversal written on the original day stays out.

ALTER TABLE public.cashier_shifts
  ADD COLUMN IF NOT EXISTS voided_at timestamptz,
  ADD COLUMN IF NOT EXISTS void_reason text,
  ADD COLUMN IF NOT EXISTS voided_by uuid;

CREATE OR REPLACE VIEW public.v_shifts_history WITH (security_invoker = true) AS
 SELECT s.id, s.tenant_id, s.branch_id, s.cashier_id, s.opened_at, s.closed_at, s.opening_cash, s.closing_cash, s.expected_cash,
    s.cash_sales, s.variance, s.status, s.open_notes, s.close_notes, s.closed_by, s.created_at, s.updated_at, s.reminder_sent_at,
    s.pre_close_warned_at, b.name AS branch_name, p.name AS cashier_name, pc.name AS closed_by_name,
    s.reported_opening_cash, s.expected_opening_cash, s.voided_at, s.void_reason
   FROM cashier_shifts s
     LEFT JOIN branches b ON b.id = s.branch_id
     LEFT JOIN profiles p ON p.id = s.cashier_id
     LEFT JOIN profiles pc ON pc.id = s.closed_by;

-- 6) the shifts opened before 2026-12-09 (Cairo), closed ones only
UPDATE public.cashier_shifts
   SET voided_at = now(), void_reason = 'وردية قبل 9/12 — أُلغيت بقرار المالك (بداية التشغيل الفعلي)'
 WHERE opened_at < (timestamp '2026-12-09 00:00' AT TIME ZONE 'Africa/Cairo') AND status <> 'open' AND voided_at IS NULL;

-- 7) cash sales: active invoices only
CREATE OR REPLACE FUNCTION public.shift_cash_sales__unguarded(p_shift_id uuid)
 RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH s AS (
    SELECT branch_id, cashier_id, opened_at, COALESCE(closed_at, now()) AS closed_at
    FROM public.cashier_shifts WHERE id = p_shift_id
  )
  SELECT COALESCE(SUM(ip.amount),0)::NUMERIC
  FROM public.invoice_payments ip
  JOIN public.invoices inv ON inv.id = ip.invoice_id
  JOIN s ON true
  WHERE inv.branch_id  = s.branch_id
    AND inv.cashier_id = s.cashier_id
    AND inv.status::text = 'active'
    AND ip.payment_method = 'cash'
    AND ip.voided_at IS NULL
    AND ip.created_at >= s.opened_at
    AND ip.created_at <  s.closed_at;
$function$;

-- 8) the drawer: rows written in the shift whose moment is in the shift
CREATE OR REPLACE FUNCTION public.shift_cash_movement(p_shift_id uuid)
 RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH s AS (
    SELECT branch_id, cashier_id, opened_at, COALESCE(closed_at, now()) AS closed_at
    FROM public.cashier_shifts WHERE id = p_shift_id
  )
  SELECT COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END),0)::NUMERIC
  FROM public.treasury t JOIN s ON true
  WHERE t.branch_id = s.branch_id
    AND COALESCE(t.payment_method,'cash') = 'cash'
    AND t.created_at >= s.opened_at
    AND t.created_at <  s.closed_at
    AND COALESCE(t.moved_at, t.created_at) >= s.opened_at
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

-- the stored «المبيعات النقدية» of the shifts since 9/12 follow the rule (a display figure: no money moves)
UPDATE public.cashier_shifts s SET cash_sales = public.shift_cash_sales__unguarded(s.id)
 WHERE s.status <> 'open' AND s.voided_at IS NULL AND s.cash_sales IS DISTINCT FROM public.shift_cash_sales__unguarded(s.id);
