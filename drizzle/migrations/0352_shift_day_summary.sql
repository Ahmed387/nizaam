-- 0352 «قفل الوردية وخروج» (owner «طبق» 2026-12-09): before closing, the cashier sees what he did since the shift opened.
-- Read only. Everything is THIS shift's cashier in THIS branch from opened_at to now (or the close): sales, cancelled sales,
-- sale returns, hand-written receipt / payment vouchers, money in / out per vessel, money transfers sent / received, stock
-- transfers sent / received, the opening cash, and the expected drawer (null when the count is blind for him — 0345).
CREATE OR REPLACE FUNCTION public.shift_day_summary(p_shift uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE s public.cashier_shifts%ROWTYPE; v_to timestamptz;
BEGIN
  PERFORM public.guard_read_shift(p_shift);
  SELECT * INTO s FROM public.cashier_shifts WHERE id = p_shift;
  v_to := coalesce(s.closed_at, now());
  RETURN jsonb_build_object(
    'shift_id', s.id, 'status', s.status, 'branch_id', s.branch_id,
    'branch', (SELECT name FROM public.branches WHERE id = s.branch_id),
    'cashier', (SELECT name FROM public.profiles WHERE id = s.cashier_id),
    'opened_at', s.opened_at, 'until', v_to, 'opening_cash', s.opening_cash,
    'expected_cash', public.shift_expected_cash(p_shift),
    'sales', (SELECT jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0)) FROM public.invoices
               WHERE branch_id = s.branch_id AND cashier_id = s.cashier_id AND created_at >= s.opened_at AND created_at <= v_to
                 AND status::text <> 'cancelled'),
    'sales_cancelled', (SELECT count(*) FROM public.invoices
               WHERE branch_id = s.branch_id AND cashier_id = s.cashier_id AND created_at >= s.opened_at AND created_at <= v_to
                 AND status::text = 'cancelled'),
    'returns', (SELECT jsonb_build_object('count', count(*), 'total', coalesce(sum(total_refund), 0)) FROM public.returns
               WHERE branch_id = s.branch_id AND created_by = s.cashier_id AND created_at >= s.opened_at AND created_at <= v_to
                 AND coalesce(status, 'active') <> 'cancelled'),
    'receipts', (SELECT jsonb_build_object('count', count(*), 'total', coalesce(sum(amount), 0)) FROM public.vouchers
               WHERE branch_id = s.branch_id AND created_by = s.cashier_id AND created_at >= s.opened_at AND created_at <= v_to
                 AND type::text = 'receipt' AND source_type IS NULL AND coalesce(status::text, '') <> 'cancelled'),
    'payments', (SELECT jsonb_build_object('count', count(*), 'total', coalesce(sum(amount), 0)) FROM public.vouchers
               WHERE branch_id = s.branch_id AND created_by = s.cashier_id AND created_at >= s.opened_at AND created_at <= v_to
                 AND type::text = 'payment' AND source_type IS NULL AND coalesce(status::text, '') <> 'cancelled'),
    'money', (SELECT coalesce(jsonb_agg(jsonb_build_object('method', m, 'label', public._vessel_label(s.tenant_id, m), 'in', i, 'out', o) ORDER BY (m <> 'cash'), m), '[]'::jsonb)
               FROM (SELECT coalesce(nullif(payment_method, ''), 'cash') m,
                            sum(CASE WHEN type = 'income' THEN amount ELSE 0 END) i, sum(CASE WHEN type <> 'income' THEN amount ELSE 0 END) o
                       FROM public.treasury WHERE branch_id = s.branch_id AND created_by = s.cashier_id
                        AND created_at >= s.opened_at AND created_at <= v_to GROUP BY 1) x),
    'transfers_sent', (SELECT jsonb_build_object('count', count(*), 'total', coalesce(sum(amount), 0)) FROM public.treasury_transfers
               WHERE from_branch_id = s.branch_id AND transferred_by = s.cashier_id AND created_at >= s.opened_at AND created_at <= v_to
                 AND cancelled_at IS NULL),
    'transfers_received', (SELECT jsonb_build_object('count', count(*), 'total', coalesce(sum(coalesce(received_amount, amount)), 0)) FROM public.treasury_transfers
               WHERE to_branch_id = s.branch_id AND acknowledged_by = s.cashier_id AND acknowledged_at >= s.opened_at AND acknowledged_at <= v_to),
    'stock_sent', (SELECT jsonb_build_object('count', count(DISTINCT coalesce(group_id, id)), 'pieces', coalesce(sum(quantity), 0)) FROM public.stock_transfers
               WHERE from_branch_id = s.branch_id AND transferred_by = s.cashier_id AND created_at >= s.opened_at AND created_at <= v_to),
    'stock_received', (SELECT jsonb_build_object('count', count(DISTINCT coalesce(group_id, id)), 'pieces', coalesce(sum(coalesce(received_quantity, quantity)), 0)) FROM public.stock_transfers
               WHERE to_branch_id = s.branch_id AND confirmed_by = s.cashier_id AND confirmed_at >= s.opened_at AND confirmed_at <= v_to)
  );
END $$;
REVOKE ALL ON FUNCTION public.shift_day_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shift_day_summary(uuid) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('shift_day_summary', '0352', 'close shift: what the cashier did since the shift opened (read only, guard_read_shift)')
ON CONFLICT (function_name) DO NOTHING;
