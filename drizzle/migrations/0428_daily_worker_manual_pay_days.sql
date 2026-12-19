-- APPLIED 2026-12-19 after the owner's «نفذها». Dry run: payroll_run December before = 700 (5 days) to pay again, after = 0; 16 days / 1,690 marked; journal and till unchanged.
-- 0428 (owner 2026-12-19 «ايوا تمام نفذها», answering the shifts / till audit point 3): the day-wage worker عبدالله عبدالعزيز
-- (140/day) was paid in December by hand-written salary vouchers (category «مرتبات», PV-9462 … PV-9907), never through
-- «مسير الشهر» / pay_daily_wage, so NO day carried a `daily_wages` row and `payroll_run` (_payroll_daily_row: attended days with
-- no active daily_wages row) would pay those same days a second time.
-- Fix (data only): one `daily_wages` row per day that has an active salary voucher for him, amount = what that voucher paid,
-- marked with the voucher number(s) in notes. NO till row, NO voucher, NO journal entry is written (the vouchers already booked
-- the expense and took the cash) — the rows only mark the days as paid. Cancelling one later (cancel_daily_wage) finds no till
-- row / journal for it and only un-marks the day. Lunch vouchers («غداء», another category) are left as they are.
INSERT INTO public.daily_wages (tenant_id, branch_id, employee_id, day, units, wage, amount, bonuses, deductions, advance_deduct,
                                net, status, notes, paid_by, paid_at)
SELECT e.tenant_id, e.branch_id, e.id, v.voucher_date, 1, sum(v.amount), sum(v.amount), 0, 0, 0, sum(v.amount), 'active',
       'اتصرفت بسند يدوي قبل التسجيل: ' || string_agg(v.voucher_number, ' + ' ORDER BY v.voucher_number),
       (array_agg(v.created_by ORDER BY v.created_at))[1], min(v.created_at)
  FROM public.employees e
  JOIN public.vouchers v ON v.tenant_id = e.tenant_id
   AND (v.party_id = e.id OR v.voucher_number = 'PV-9462')          -- PV-9462 «راتب عبدالله عامل» 01/12, written with no party
 WHERE e.name = 'عبدالله عبدالعزيز' AND e.pay_type = 'daily'
   AND v.category_id = '8091125c-3631-4b96-b005-6cc644e73b6e'          -- «مرتبات»
   AND v.status = 'active' AND v.type = 'payment'
   AND v.voucher_date BETWEEN '2026-12-01' AND '2026-12-31'
   AND NOT EXISTS (SELECT 1 FROM public.daily_wages w WHERE w.employee_id = e.id AND w.day = v.voucher_date AND w.status = 'active')
 GROUP BY e.tenant_id, e.branch_id, e.id, v.voucher_date;
