-- 0384 (owner 2026-12-13 «شيلني من قايمة الموظفين»): the company owner had an employee row in معرض عبدالمنعم (base 0, no
-- salary / advance / adjustment rows, 12 attendance rows). It is STOPPED (is_active = false), not deleted: the attendance
-- history stays, it leaves «الموظفين» / «الحضور» / «مسير الشهر» and shows only under «الموقوفين». Login is not touched:
-- login_account_state() returns 'ok' for an owner before it looks at employee rows. Undo = set is_active back to true.
UPDATE public.employees e
   SET is_active = false
 WHERE e.is_active
   AND e.tenant_id = '5316fbfe-b862-4c91-b48b-1d81c8aa5a71'
   AND e.user_id = '85c76e60-3d27-4a99-8cd7-c8f8b39d914a'
   AND public.is_owner(e.user_id)
   AND coalesce(e.base_salary, 0) = 0
   AND NOT EXISTS (SELECT 1 FROM public.salaries s WHERE s.employee_id = e.id)
   AND NOT EXISTS (SELECT 1 FROM public.advances a WHERE a.employee_id = e.id AND a.status = 'active');
