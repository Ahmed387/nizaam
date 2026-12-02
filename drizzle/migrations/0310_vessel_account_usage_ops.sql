-- 0310 — «عدد العمليات النهارده وآخر عملية» لكل حساب وعاء (owner 2026-12-02 «عدد العمليات أو آخر عملية … نفذها»).
-- vessel_account_usage يرجّع كمان: sent_count_today (عدد عمليات الإرسال النهارده، بدون العمولات) و last_sent_at
-- (وقت تسجيل آخر عملية إرسال). الباقي زي ما هو. الرجوع: أعد تعريف الدالة من 0246.
DROP FUNCTION IF EXISTS public.vessel_account_usage(uuid[]);
CREATE OR REPLACE FUNCTION public.vessel_account_usage(p_ids uuid[] DEFAULT NULL)
 RETURNS TABLE (id uuid, payment_method text, holder_name text, account_number text, is_active boolean,
                daily_limit numeric, monthly_limit numeric, sent_today numeric, sent_month numeric, balance numeric,
                sent_count_today integer, last_sent_at timestamptz)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_t uuid; v_day date := public.cairo_today(); v_m0 date := date_trunc('month', public.cairo_today())::date;
BEGIN
  v_t := public.assert_company_access(NULL);
  RETURN QUERY
  SELECT a.id, a.payment_method, a.holder_name, a.account_number, a.is_active, a.daily_limit, a.monthly_limit,
         vessel_account_sent(a.id, v_day, v_day),
         vessel_account_sent(a.id, v_m0, (v_m0 + interval '1 month' - interval '1 day')::date),
         coalesce((SELECT round(sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END), 2)
                     FROM treasury t WHERE t.vessel_account_id = a.id), 0),
         (SELECT count(*)::int FROM treasury t WHERE t.vessel_account_id = a.id AND t.type = 'expense'
             AND NOT coalesce(t.is_fee, false) AND t.transaction_date = v_day),
         (SELECT max(t.created_at) FROM treasury t WHERE t.vessel_account_id = a.id AND t.type = 'expense'
             AND NOT coalesce(t.is_fee, false))
    FROM vessel_accounts a
   WHERE a.tenant_id = v_t AND (p_ids IS NULL OR a.id = ANY (p_ids))
   ORDER BY a.payment_method, a.sort_order, a.holder_name;
END $$;
REVOKE ALL ON FUNCTION public.vessel_account_usage(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vessel_account_usage(uuid[]) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('vessel_account_usage', '0310', 'limits / sent / balance / ops count + last op per vessel account')
ON CONFLICT DO NOTHING;
DO $chk$
BEGIN
  IF EXISTS (SELECT 1 FROM public.security_exposed_definer_functions()) THEN RAISE EXCEPTION '0310: exposed'; END IF;
END $chk$;
