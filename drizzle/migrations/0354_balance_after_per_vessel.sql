-- 0354 «رصيد الوعاء بعد الحركة» (owner «طبق» 2026-12-09: «الرصيد بعد كل حركة تحسب علي وعائها يعني الحركة كانت فودافون الرصيد
-- بعد الحركة في حساب الفودافون، السند نقدي يبقي وعاء النقدي بعد الحركة اصبح كذا، هو ماله ومال الاوعية كلها ووعاء عروض الشركة»).
-- Before: one running sum over EVERY vessel of the branch (cash + wallets + bank + the disabled «خصومات / عروض الشركات» …), so the
-- column read 2.38M on a cash voucher. Now each row carries the running balance of ITS OWN vessel only (PARTITION BY the vessel):
-- a cash row → the cash after it, a Vodafone row → Vodafone after it; other vessels never enter. p_method (one vessel picked in the
-- filter) gives the same numbers. The last row of each vessel equals that vessel's balance (get_branch_wallet_balances).
CREATE OR REPLACE FUNCTION public.treasury_balance_after(p_branch uuid, p_ids uuid[], p_method text DEFAULT NULL::text)
 RETURNS TABLE(id uuid, balance_after numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT x.id, x.bal FROM (
    SELECT t.id, round(sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END)
                   OVER (PARTITION BY COALESCE(t.payment_method, 'cash')
                         ORDER BY t.moved_at, t.created_at, t.id ROWS UNBOUNDED PRECEDING), 2) AS bal
      FROM treasury t
     WHERE t.branch_id = p_branch AND (p_method IS NULL OR COALESCE(t.payment_method, 'cash') = p_method)
  ) x WHERE x.id = ANY (p_ids)
$function$;
