-- 0340 (owner «نفذ» 2026-12-08, after moving to Supabase Pro: the server went from Nano to Micro at 22:43 and its
-- statistics were reset): small, safe speed-ups from the performance advisor. No data changes.
--   1) four read policies asked auth.uid() once per ROW — now once per query (same rule, wrapped in SELECT, like 0075)
--   2) attendance had the same unique index twice (the constraint attendance_employee_id_date_key stays)
--      (owner_expenses_access has a double too — left alone: owner rule 2026-10-23, no migration touches it)
--   3) five indexes on foreign keys that screens and reports filter / join on
--   4) fresh planner statistics (ANALYZE) after the restart
--   5) found on the way: eta_documents_read called has_permission(), which `authenticated` may not run (SEC-001), so any
--      reader who is not the owner / an admin got «permission denied for function has_permission» instead of the rows its
--      `admin_eta.view` key allows (0220). my_has_permission(key) answers ONLY for the caller (auth.uid()), same resolver.

-- 0) the caller's own permission, for read policies
CREATE OR REPLACE FUNCTION public.my_has_permission(p_key text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ SELECT coalesce(public.has_permission(auth.uid(), p_key), false) $function$;
REVOKE ALL ON FUNCTION public.my_has_permission(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_has_permission(text) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('my_has_permission', '0340', 'read-policy helper: has_permission for the CALLER only (auth.uid()); no other user can be asked')
ON CONFLICT (function_name) DO NOTHING;

-- 1) policies
ALTER POLICY product_merges_owner_read ON public.product_merges
  USING ((tenant_id = (SELECT public.current_tenant_id())) AND (SELECT public.is_owner((SELECT auth.uid()))));
ALTER POLICY partner_pay_rules_read ON public.partner_pay_rules
  USING ((tenant_id = (SELECT public.current_tenant_id()))
         AND ((SELECT public.is_owner((SELECT auth.uid()))) OR (SELECT public.is_admin((SELECT auth.uid()))) OR public.is_partner_owner(partner_id)));
ALTER POLICY eta_documents_read ON public.eta_documents
  USING ((tenant_id = (SELECT public.current_tenant_id()))
         AND ((SELECT public.is_owner((SELECT auth.uid()))) OR (SELECT public.is_admin((SELECT auth.uid())))
              OR (SELECT public.my_has_permission('admin_eta.view'::text))));
ALTER POLICY pcs_read ON public.partner_capital_settlements
  USING ((tenant_id = (SELECT public.current_tenant_id()))
         AND ((SELECT public.is_owner((SELECT auth.uid()))) OR (SELECT public.is_admin((SELECT auth.uid())))));

-- 2) the duplicate (a plain index identical to the constraint's)
DROP INDEX IF EXISTS public.uq_attendance_employee_date;

-- 3) foreign keys read often
CREATE INDEX IF NOT EXISTS vouchers_category_id_idx ON public.vouchers (category_id);
CREATE INDEX IF NOT EXISTS invoices_cashier_id_idx ON public.invoices (cashier_id);
CREATE INDEX IF NOT EXISTS invoice_payments_voided_by_payment_id_idx ON public.invoice_payments (voided_by_payment_id) WHERE voided_by_payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS payment_transactions_installment_id_idx ON public.payment_transactions (installment_id) WHERE installment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS treasury_created_by_idx ON public.treasury (created_by);

-- 4) statistics
ANALYZE;
