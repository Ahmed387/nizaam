-- 0385 (owner 2026-12-13 «المدير بيشوف زرار «صرف المسير نقدًا» … المفروض له صلاحيات لما اظهرها»): «صرف المرتبات»
-- (salaries.create) is no longer ON by default for مدير فرع / محاسب. Only who the owner switches it on for (a user_permissions
-- row) sees «مسير الشهر» / «صرف المسير» and can pay a salary or a day's wage. Existing explicit grants stay as they are.
-- Same change in src/lib/roles.ts DEFAULT_ROLE_PERMISSIONS (the panel's defaults).
CREATE OR REPLACE FUNCTION public.role_permission_default(p_role text, p_key text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT (p_key = 'returns.update' AND p_role NOT IN ('viewer', 'partner')) OR CASE p_role
    -- branch_manager: every action of every branch page
    WHEN 'branch_manager' THEN p_key = ANY (ARRAY[
      'dashboard.view',
      'sales.view','sales.create','sales.update','sales.delete',
      'invoices.view','invoices.update','invoices.delete',
      'preorders.view','preorders.create','preorders.update','preorders.delete',
      'shipments.view','shipments.create','shipments.update','shipments.delete',
      'inventory.view','inventory.create','inventory.update','inventory.delete',
      'transfers.view','transfers.create','transfers.update',
      'money_transfers.view','money_transfers.create','money_transfers.update',
      'customers.view','customers.create','customers.update','customers.delete',
      'suppliers.view','suppliers.create','suppliers.update','suppliers.delete',
      'treasury.view',
      'receipt_vouchers.view','receipt_vouchers.create','receipt_vouchers.delete',
      'payment_vouchers.view','payment_vouchers.create','payment_vouchers.delete',
      'employees.view','employees.create','employees.update','employees.delete',
      'advances.view','advances.create','advances.update',
      'attendance.view','attendance.create','attendance.update',
      'reports.view',
      'attachments.view','attachments.create','attachments.update','attachments.delete',
      'doc_class.update','vessel_transfers.create','vessel_counts.create','treasury_balances.view','transfers.request','money_transfers.request','stock_count.create','stock_count.update'])
    WHEN 'accountant' THEN p_key = ANY (ARRAY[
      'dashboard.view','sales.view','invoices.view','invoices.update',
      'preorders.view','shipments.view','inventory.view',
      'customers.view','suppliers.view','treasury.view',
      'receipt_vouchers.view','receipt_vouchers.create',
      'payment_vouchers.view','payment_vouchers.create',
      'employees.view','employees.create','employees.update',
      'advances.view','advances.create','advances.update',
      'attendance.view','attendance.create','attendance.update',
      'reports.view','money_transfers.view','transfers.view'])
    WHEN 'cashier' THEN p_key = ANY (ARRAY[
      'dashboard.view','sales.view','sales.create',
      'invoices.view','preorders.view','preorders.create',
      'inventory.view','customers.view','customers.create',
      'receipt_vouchers.view','receipt_vouchers.create',
      'attendance.view','attendance.create'])
    WHEN 'warehouse' THEN p_key = ANY (ARRAY[
      'dashboard.view','stock_count.create','transfers.request','inventory.view','inventory.create','inventory.update',
      'transfers.view','transfers.create','transfers.update',
      'shipments.view','shipments.create','shipments.update',
      'suppliers.view','suppliers.create','suppliers.update',
      'customers.view','customers.create','customers.update',
      'employees.view','employees.create','employees.update',
      'advances.view','advances.create',
      'attendance.view','attendance.create'])
    WHEN 'supervisor' THEN p_key = ANY (ARRAY[
      'employees.view','attendance.view','attendance.create','attendance.update'])
    WHEN 'viewer' THEN p_key LIKE '%.view'
    ELSE false
  END
$function$;
