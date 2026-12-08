-- 0340 checks (live dry-run 2026-12-08, one call ending in RAISE):
--   owner  before: product_merges=9 partner_pay_rules=2 eta_documents=ERROR «permission denied for function has_permission» pcs=0
--   owner  after:  product_merges=9 partner_pay_rules=2 eta_documents=322                                                 pcs=0
--   employee (محمد طه, no admin_eta.view) before: 0 / 0 / ERROR / 0 — after: 0 / 0 / 0 / 0
--   attendance: one unique index on (employee_id, date) left; security_exposed_definer_functions() = 0
SELECT count(*) = 1 AS one_attendance_unique FROM pg_indexes WHERE tablename = 'attendance' AND indexdef LIKE '%(employee_id, date)%';
SELECT count(*) = 5 AS five_new_indexes FROM pg_indexes WHERE indexname IN ('vouchers_category_id_idx', 'invoices_cashier_id_idx',
  'invoice_payments_voided_by_payment_id_idx', 'payment_transactions_installment_id_idx', 'treasury_created_by_idx');
SELECT has_function_privilege('authenticated', 'public.my_has_permission(text)', 'EXECUTE') AS helper_granted,
       NOT has_function_privilege('authenticated', 'public.has_permission(uuid,text)', 'EXECUTE') AS has_permission_still_closed;
SELECT count(*) = 0 AS nothing_exposed FROM public.security_exposed_definer_functions();
