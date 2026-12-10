-- 0364 (owner «نفذ» 2026-12-10 «أضيف عمود الرصيد بعدها في حركات الرقم»): one number's statement carries the
--   number's WHOLE balance after every row (every branch, the opening split onto numbers counted first), in the same
--   order as the till's running balance (`treasury_balance_after`: moved_at, created_at, id), plus the row's voucher.
--   Example 01018232539 on 10/12: 8,238.58 → 5,238.58 → 238.58 → 8,238.58 → 6,398.58 → 5,873.58.
--   Read only; the return type changes, so the function is dropped and made again (same name, same allow-list row).

DROP FUNCTION IF EXISTS public.vessel_account_statement(uuid, date, date);
CREATE FUNCTION public.vessel_account_statement(p_account uuid, p_from date, p_to date)
RETURNS TABLE(id uuid, transaction_date date, created_at timestamp with time zone, branch_name text, type text, category text,
              amount numeric, is_fee boolean, description text, reference_number text, other_account text,
              voucher_number text, moved_at timestamp with time zone, balance_after numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_t uuid; v_base numeric;
BEGIN
  v_t := public.assert_company_access(NULL);
  IF NOT EXISTS (SELECT 1 FROM vessel_accounts va WHERE va.id = p_account AND va.tenant_id = v_t) THEN
    RAISE EXCEPTION 'الحساب غير موجود';
  END IF;
  -- the opening split onto numbers (no day: it is before every row)
  SELECT coalesce(sum(l.amount), 0) INTO v_base FROM vessel_allocation_lines l WHERE l.vessel_account_id = p_account;
  RETURN QUERY
  WITH r AS (
    SELECT t.id, t.transaction_date, t.created_at, t.branch_id, t.type, t.category, t.amount, t.is_fee, t.description,
           t.reference_number, t.transfer_from_account, t.transfer_to_account, t.moved_at,
           v_base + sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END)
             OVER (ORDER BY t.moved_at, t.created_at, t.id ROWS UNBOUNDED PRECEDING) AS bal
      FROM treasury t
     WHERE t.vessel_account_id = p_account)
  SELECT r.id, r.transaction_date, r.created_at, b.name, r.type::text, r.category::text, r.amount, coalesce(r.is_fee, false), r.description,
         r.reference_number, CASE WHEN r.type = 'income' THEN r.transfer_from_account ELSE r.transfer_to_account END,
         (SELECT v.voucher_number FROM vouchers v WHERE v.treasury_id = r.id ORDER BY v.created_at LIMIT 1),
         r.moved_at, round(r.bal, 2)
    FROM r LEFT JOIN branches b ON b.id = r.branch_id
   WHERE r.transaction_date BETWEEN p_from AND p_to
   ORDER BY r.moved_at, r.created_at, r.id;
END $function$;
REVOKE ALL ON FUNCTION public.vessel_account_statement(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vessel_account_statement(uuid, date, date) TO authenticated;
