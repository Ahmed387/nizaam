-- 0428 (owner 2026-12-19 «أبدأ بالقايمة كلها»): «فحص تصرفات الموظفين» on «فحص النظام».
-- The same checks we run by hand, saved as one read-only audit: anything an employee did that needs a look.
-- The owner's own actions are left out (he is the one reviewing). Real-time checks (shift, device, hour, backdating)
-- start at the first shift that was not voided (the real start of work on the system); document checks read all of 2026.
-- Areas: shift = الورديات, treasury = الخزينة, sales = الفواتير والمرتجعات, vouchers = السندات, prices = الأسعار,
--        stock = المخزون, time = الوقت والجهاز.
-- Codes:
--   S1 document saved with no open shift          S2 shift closed with a cash difference   S3 opening ≠ last close
--   S4 shift closed by the system / not counted    S5 shift voided by someone else than the owner
--   T1 till row dated another day than its entry  T2 drawer cash with no shift             T3 money moved between tills
--   T4 big manual payment with no party
--   I1 sold under cost                             I2 discount with no reason / big discount / line discount unapproved
--   I3 cancelled his own invoice                   I4 cancelled more than a day later       I5 return on an old invoice
--   I6 cancellations / discounts jump this week
--   V1 voucher edited                              V2 voucher cancelled
--   P1 price lowered, a sale, price put back       P2 cost price changed by an employee
--   K1 stock adjustment with no reason / big value
--   O1 work at night (03:00–08:00 Cairo; the shops close late)           O2 shift opened on the weekly day off    O3 new device / outside the branch
-- Read only: nothing in the data changes.
-- Tested 2026-12-19 on the live database as pg_temp (A & N: 3 employees). APPLIED 2026-12-19 after the owner's «طبّق»:
-- as the owner it answers in 122 ms with 195 findings (14 of the 22 checks have rows); security_exposed_definer_functions() = 0.

CREATE OR REPLACE FUNCTION public._staff_behavior_rows(p_tenant uuid)
 RETURNS TABLE (check_code text, severity text, area text, title text, details text,
                employee_id uuid, employee_name text, branch_id uuid, branch_name text,
                doc_type text, doc_id uuid, doc_number text, amount numeric, happened_at timestamptz)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
#variable_conflict use_column
DECLARE
  v_live timestamptz;
  v_owners uuid[];
BEGIN
  SELECT coalesce(array_agg(DISTINCT ur.user_id), ARRAY[]::uuid[]) INTO v_owners
    FROM user_roles ur WHERE ur.tenant_id = p_tenant AND ur.role::text IN ('owner', 'super_admin');
  SELECT min(s.opened_at) INTO v_live FROM cashier_shifts s WHERE s.tenant_id = p_tenant AND s.voided_at IS NULL;
  v_live := coalesce(v_live, now());

  RETURN QUERY
  WITH
  emp AS (SELECT p.id, p.name FROM profiles p WHERE p.tenant_id = p_tenant AND NOT (p.id = ANY (v_owners))),
  br AS (SELECT b.id, b.name FROM branches b WHERE b.tenant_id = p_tenant),
  sh AS (SELECT s.* FROM cashier_shifts s WHERE s.tenant_id = p_tenant),
  exempt AS (SELECT e.user_id, e.branch_id FROM shift_exempt_users e WHERE e.tenant_id = p_tenant),
  -- ───────────── S1: a document saved while the employee had no open shift on that branch ─────────────
  docs_live AS (
    SELECT 'invoice'::text AS dt, i.id, i.invoice_number::text AS num, i.cashier_id AS uid, i.branch_id AS bid, i.total AS amt, i.created_at AS at, 'فاتورة بيع'::text AS lbl
      FROM invoices i WHERE i.tenant_id = p_tenant AND i.created_at >= v_live
    UNION ALL
    SELECT 'voucher', v.id, v.voucher_number::text, v.created_by, v.branch_id, v.amount, v.created_at,
           CASE WHEN v.type::text ILIKE '%receipt%' THEN 'سند قبض' ELSE 'سند صرف' END
      FROM vouchers v WHERE v.tenant_id = p_tenant AND v.created_at >= v_live AND v.source::text = 'manual'
    UNION ALL
    SELECT 'return', r.id, r.return_number::text, r.created_by, r.branch_id, r.total_refund, r.created_at, 'مرتجع بيع'
      FROM returns r WHERE r.tenant_id = p_tenant AND r.created_at >= v_live
  ),
  s1 AS (
    SELECT 'S1'::text, 'error'::text, 'shift'::text, (d.lbl || ' بدون وردية مفتوحة')::text,
           ('سُجّل ' || to_char(d.at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD HH24:MI') || ' ولم تكن للموظف وردية مفتوحة في هذا الفرع')::text,
           d.uid, e.name, d.bid, b.name, d.dt, d.id, d.num, d.amt, d.at
      FROM docs_live d JOIN emp e ON e.id = d.uid LEFT JOIN br b ON b.id = d.bid
     WHERE NOT EXISTS (SELECT 1 FROM sh s WHERE s.cashier_id = d.uid AND s.branch_id = d.bid AND s.voided_at IS NULL
                         AND d.at >= s.opened_at - interval '2 minutes' AND d.at <= coalesce(s.closed_at, now()) + interval '2 minutes')
       AND NOT EXISTS (SELECT 1 FROM exempt x WHERE x.user_id = d.uid AND x.branch_id = d.bid)
  ),
  -- ───────────── S2: shift closed with a cash difference ─────────────
  s2 AS (
    SELECT 'S2'::text,
           CASE WHEN s.closing_diff_state = 'cancelled' THEN CASE WHEN abs(s.variance) >= 1000 THEN 'warning' ELSE 'info' END
                ELSE CASE WHEN abs(s.variance) >= 50 THEN 'error' ELSE 'warning' END END::text,
           'shift'::text,
           (CASE WHEN s.variance < 0 THEN 'عجز ' ELSE 'زيادة ' END || 'في إغلاق الوردية')::text,
           ('المتوقع في الدرج ' || round(s.expected_cash, 2) || ' — المعدود فعلياً ' || round(s.closing_cash, 2)
             || CASE WHEN s.closing_diff_state = 'cancelled' THEN ' — أُلغي الفرق بقرار المالك'
                       || CASE WHEN abs(s.variance) >= 1000 AND s.variance = round(s.variance, -3) THEN '؛ رقم مُقرّب: غالباً دخل الدرج أو خرج منه مبلغ دون سند' ELSE '' END
                     WHEN s.closing_settlement IS NOT NULL THEN ' — تمت تسويته'
                     ELSE ' — لم تتم تسويته بعد' END)::text,
           s.cashier_id, e.name, s.branch_id, b.name, 'shift'::text, s.id, NULL::text, s.variance, s.closed_at
      FROM sh s JOIN emp e ON e.id = s.cashier_id LEFT JOIN br b ON b.id = s.branch_id
     WHERE s.voided_at IS NULL AND coalesce(s.variance, 0) <> 0
  ),
  -- ───────────── S3: opened with a number other than what the last shift left ─────────────
  s3 AS (
    SELECT 'S3'::text, CASE WHEN abs(s.reported_opening_cash - s.expected_opening_cash) >= 50 THEN 'warning' ELSE 'info' END::text,
           'shift'::text, 'فتح الوردية برصيد يختلف عن إقفال الوردية السابقة'::text,
           ('المتوقع ' || round(s.expected_opening_cash, 2) || ' — المُدخل ' || round(s.reported_opening_cash, 2)
             || coalesce(' — ' || nullif(s.opening_settlement->>'reason', ''), ''))::text,
           s.cashier_id, e.name, s.branch_id, b.name, 'shift'::text, s.id, NULL::text,
           s.reported_opening_cash - s.expected_opening_cash, s.opened_at
      FROM sh s JOIN emp e ON e.id = s.cashier_id LEFT JOIN br b ON b.id = s.branch_id
     WHERE s.voided_at IS NULL AND s.reported_opening_cash IS NOT NULL AND s.expected_opening_cash IS NOT NULL
       AND s.reported_opening_cash <> s.expected_opening_cash
       AND coalesce((s.opening_settlement->>'merged')::boolean, false) = false
  ),
  -- ───────────── S4: the employee left the shift open (closed by the system) / never counted the drawer ─────────────
  s4 AS (
    SELECT 'S4'::text, CASE WHEN s.closing_diff_state = 'uncounted' THEN 'warning' ELSE 'info' END::text, 'shift'::text,
           CASE WHEN s.closing_diff_state = 'uncounted' THEN 'أُغلقت الوردية دون عدّ الدرج' ELSE 'ترك الموظف الوردية مفتوحة فأغلقها النظام' END::text,
           ('السبب: ' || CASE s.auto_close_reason WHEN 'presence' THEN 'خروج من البرنامج' WHEN 'hours' THEN 'تجاوز الساعات المسموحة' ELSE coalesce(s.auto_close_reason, '—') END
             || ' — من ' || to_char(s.opened_at AT TIME ZONE 'Africa/Cairo', 'MM-DD HH24:MI') || ' إلى ' || to_char(s.closed_at AT TIME ZONE 'Africa/Cairo', 'MM-DD HH24:MI'))::text,
           s.cashier_id, e.name, s.branch_id, b.name, 'shift'::text, s.id, NULL::text, s.expected_cash, s.closed_at
      FROM sh s JOIN emp e ON e.id = s.cashier_id LEFT JOIN br b ON b.id = s.branch_id
     WHERE s.voided_at IS NULL AND (s.status = 'auto_closed' OR s.closing_diff_state = 'uncounted')
  ),
  -- ───────────── S5: shift voided by an employee (voided_by NULL = the owner's go-live decision, 2026-12-09) ─────────────
  s5 AS (
    SELECT 'S5'::text, 'warning'::text, 'shift'::text, 'وردية ملغاة'::text,
           ('ألغاها ' || coalesce(vb.name, '—') || ' — السبب: ' || coalesce(s.void_reason, '—'))::text,
           s.cashier_id, e.name, s.branch_id, b.name, 'shift'::text, s.id, NULL::text, s.variance, s.voided_at
      FROM sh s JOIN emp e ON e.id = s.cashier_id LEFT JOIN br b ON b.id = s.branch_id LEFT JOIN profiles vb ON vb.id = s.voided_by
     WHERE s.voided_at IS NOT NULL AND s.voided_by IS NOT NULL AND NOT (s.voided_by = ANY (v_owners))
  ),
  -- ───────────── T1: till row dated another day than the day it was entered ─────────────
  t1 AS (
    SELECT 'T1'::text, CASE WHEN t.transaction_date < (t.created_at AT TIME ZONE 'Africa/Cairo')::date - 1 THEN 'warning' ELSE 'info' END::text,
           'treasury'::text, 'حركة خزينة بتاريخ يختلف عن يوم تسجيلها'::text,
           ('سُجّلت ' || to_char(t.created_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD HH24:MI') || ' بتاريخ ' || t.transaction_date
             || ' — ' || coalesce(t.category, '') || coalesce(' — ' || nullif(left(t.description, 80), ''), ''))::text,
           t.created_by, e.name, t.branch_id, b.name, 'treasury'::text, t.id, t.reference_number,
           CASE WHEN t.type::text = 'expense' THEN -t.amount ELSE t.amount END, t.created_at
      FROM treasury t JOIN emp e ON e.id = t.created_by LEFT JOIN br b ON b.id = t.branch_id
     WHERE t.tenant_id = p_tenant AND t.created_at >= v_live
       AND t.transaction_date <> (t.created_at AT TIME ZONE 'Africa/Cairo')::date
       AND coalesce(t.category, '') NOT IN ('إلغاء سند')
  ),
  -- ───────────── T2: cash in the drawer with no shift behind it ─────────────
  t2 AS (
    SELECT 'T2'::text, 'warning'::text, 'treasury'::text, 'نقدية في الدرج دون وردية'::text,
           (coalesce(t.category, '') || coalesce(' — ' || nullif(left(t.description, 80), ''), ''))::text,
           t.created_by, e.name, t.branch_id, b.name, 'treasury'::text, t.id, t.reference_number,
           CASE WHEN t.type::text = 'expense' THEN -t.amount ELSE t.amount END, t.created_at
      FROM treasury t JOIN emp e ON e.id = t.created_by LEFT JOIN br b ON b.id = t.branch_id
     WHERE t.tenant_id = p_tenant AND t.created_at >= v_live AND t.in_drawer AND t.drawer_shift_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM exempt x WHERE x.user_id = t.created_by AND x.branch_id = t.branch_id)
  ),
  -- ───────────── T3: money moved from one till / wallet to another by an employee ─────────────
  t3 AS (
    SELECT 'T3'::text, CASE WHEN vt.amount >= 5000 THEN 'warning' ELSE 'info' END::text, 'treasury'::text,
           'تحويل بين الخزائن والمحافظ'::text,
           ('من ' || coalesce(vt.from_method, '') || coalesce(' (' || vt.from_account || ')', '') || ' إلى ' || coalesce(vt.to_method, '')
             || coalesce(' (' || vt.to_account || ')', '') || CASE WHEN vt.fee_amount > 0 THEN ' — عمولة ' || round(vt.fee_amount, 2) ELSE '' END
             || coalesce(' — ' || nullif(vt.notes, ''), ''))::text,
           vt.created_by, e.name, vt.branch_id, b.name, 'vessel_transfer'::text, vt.id, vt.doc_number, vt.amount, vt.created_at
      FROM vessel_transfers vt JOIN emp e ON e.id = vt.created_by LEFT JOIN br b ON b.id = vt.branch_id
     WHERE vt.tenant_id = p_tenant AND vt.cancelled_at IS NULL
  ),
  -- ───────────── T4: big manual payment with no party (money out of the till to nobody named) ─────────────
  t4 AS (
    SELECT 'T4'::text, CASE WHEN v.amount >= 5000 THEN 'warning' ELSE 'info' END::text, 'treasury'::text,
           'صرف مبلغ كبير دون تحديد المستفيد'::text,
           (coalesce(vc.name, 'بدون تصنيف') || coalesce(' — ' || nullif(left(v.description, 80), ''), ''))::text,
           v.created_by, e.name, v.branch_id, b.name, 'voucher'::text, v.id, v.voucher_number::text, v.amount, v.created_at
      FROM vouchers v JOIN emp e ON e.id = v.created_by LEFT JOIN br b ON b.id = v.branch_id
      LEFT JOIN voucher_categories vc ON vc.id = v.category_id
     WHERE v.tenant_id = p_tenant AND v.source::text = 'manual' AND v.status::text <> 'cancelled'
       AND v.type::text NOT ILIKE '%receipt%' AND v.party_id IS NULL AND coalesce(v.party_name, '') = '' AND v.amount >= 1000
  ),
  -- ───────────── I1: sold under cost ─────────────
  i1 AS (
    SELECT 'I1'::text,
           CASE WHEN ii.selling_price < c.cost * 0.5 THEN 'info' ELSE 'warning' END::text, 'sales'::text,
           CASE WHEN ii.selling_price < c.cost * 0.5 THEN 'بيع بأقل من التكلفة (غالباً التكلفة مسجلة خطأ)' ELSE 'بيع بأقل من التكلفة' END::text,
           (ii.product_name || ' — بيع بـ ' || round(ii.selling_price, 2) || ' والتكلفة ' || round(c.cost, 2) || ' × ' || ii.quantity
             || ' = خسارة ' || round((c.cost - ii.selling_price) * ii.quantity, 2))::text,
           i.cashier_id, e.name, i.branch_id, b.name, 'invoice'::text, i.id, i.invoice_number::text,
           round((c.cost - ii.selling_price) * ii.quantity, 2), i.created_at
      FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
      CROSS JOIN LATERAL (SELECT coalesce(nullif(ii.unit_cost_at_sale, 0), ii.cost_price) AS cost) c
      JOIN emp e ON e.id = i.cashier_id LEFT JOIN br b ON b.id = i.branch_id
     WHERE i.tenant_id = p_tenant AND i.status::text = 'active' AND c.cost > 0 AND ii.selling_price < c.cost
       AND i.invoice_date >= '2026-01-01'
  ),
  -- ───────────── I2: discounts ─────────────
  i2 AS (
    SELECT 'I2'::text, CASE WHEN coalesce(i.discount_reason, '') = '' THEN 'warning' ELSE 'info' END::text, 'sales'::text,
           CASE WHEN coalesce(i.discount_reason, '') = '' THEN 'خصم على الفاتورة دون سبب' ELSE 'خصم كبير على الفاتورة' END::text,
           ('خصم ' || round(i.discount_amount, 2) || ' من ' || round(i.subtotal, 2) || ' (' || round(i.discount_amount / nullif(i.subtotal, 0) * 100, 1) || '%)'
             || coalesce(' — السبب: ' || nullif(i.discount_reason, ''), ''))::text,
           i.cashier_id, e.name, i.branch_id, b.name, 'invoice'::text, i.id, i.invoice_number::text, i.discount_amount, i.created_at
      FROM invoices i JOIN emp e ON e.id = i.cashier_id LEFT JOIN br b ON b.id = i.branch_id
     WHERE i.tenant_id = p_tenant AND i.status::text = 'active' AND i.discount_amount > 0
       AND (coalesce(i.discount_reason, '') = '' OR i.discount_amount >= 0.10 * nullif(i.subtotal, 0))
    UNION ALL
    SELECT 'I2', 'warning', 'sales', 'خصم على صنف دون موافقة',
           (ii.product_name || ' — السعر الأصلي ' || round(coalesce(ii.original_price, ii.selling_price + ii.line_discount), 2)
             || ' — بيع بـ ' || round(coalesce(ii.final_price, ii.selling_price), 2) || ' — خصم ' || round(ii.line_discount, 2))::text,
           i.cashier_id, e.name, i.branch_id, b.name, 'invoice', i.id, i.invoice_number::text, ii.line_discount * ii.quantity, i.created_at
      FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id JOIN emp e ON e.id = i.cashier_id LEFT JOIN br b ON b.id = i.branch_id
     WHERE i.tenant_id = p_tenant AND i.status::text = 'active' AND coalesce(ii.line_discount, 0) > 0 AND ii.discount_approved_by IS NULL
  ),
  -- ───────────── I3 / I4: cancellations ─────────────
  i34 AS (
    SELECT CASE WHEN i.cancelled_by = i.cashier_id THEN 'I3' ELSE 'I4' END::text,
           CASE WHEN i.cancelled_by = i.cashier_id AND i.cancelled_at - i.created_at > interval '1 day' THEN 'error' ELSE 'warning' END::text,
           'sales'::text,
           CASE WHEN i.cancelled_by = i.cashier_id THEN 'ألغى فاتورة أنشأها بنفسه' ELSE 'إلغاء فاتورة بعد أكثر من يوم' END::text,
           ('أُنشئت ' || to_char(i.created_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD HH24:MI') || ' وأُلغيت ' || to_char(i.cancelled_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD HH24:MI')
             || CASE WHEN i.cancelled_by <> i.cashier_id THEN ' — أنشأها ' || coalesce(mk.name, '—') ELSE '' END
             || CASE WHEN coalesce(i.refund_amount, 0) > 0 THEN ' — رُدّ مبلغ ' || round(i.refund_amount, 2) ELSE '' END
             || ' — السبب: ' || coalesce(nullif(i.cancel_reason, ''), 'دون سبب'))::text,
           i.cancelled_by, e.name, i.branch_id, b.name, 'invoice'::text, i.id, i.invoice_number::text, i.total, i.cancelled_at
      FROM invoices i JOIN emp e ON e.id = i.cancelled_by LEFT JOIN br b ON b.id = i.branch_id LEFT JOIN profiles mk ON mk.id = i.cashier_id
     WHERE i.tenant_id = p_tenant AND i.status::text = 'cancelled' AND i.cancelled_at IS NOT NULL
       AND (i.cancelled_by = i.cashier_id OR i.cancelled_at - i.created_at > interval '1 day')
  ),
  -- ───────────── I5: return on an old invoice (> 14 days) or a cash refund the same day of the sale ─────────────
  i5 AS (
    SELECT 'I5'::text,
           CASE WHEN r.created_by = i.cashier_id AND coalesce(r.refund_cash_amount, 0) > 0 THEN 'warning' ELSE 'info' END::text,
           'sales'::text,
           CASE WHEN r.created_at - i.created_at > interval '14 days' THEN 'مرتجع على فاتورة قديمة' ELSE 'مرتجع نقدي في نفس يوم البيع' END::text,
           ('الفاتورة ' || i.invoice_number || ' بتاريخ ' || to_char(i.invoice_date AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD')
             || ' — المرتجع ' || to_char(r.created_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD')
             || CASE WHEN r.created_by = i.cashier_id THEN ' — نفس البائع' ELSE ' — البائع ' || coalesce(mk.name, '—') END
             || CASE WHEN coalesce(r.refund_cash_amount, 0) > 0 THEN ' — رُدّ نقداً ' || round(r.refund_cash_amount, 2) ELSE '' END)::text,
           r.created_by, e.name, r.branch_id, b.name, 'return'::text, r.id, r.return_number::text, r.total_refund, r.created_at
      FROM returns r JOIN invoices i ON i.id = r.invoice_id JOIN emp e ON e.id = r.created_by
      LEFT JOIN br b ON b.id = r.branch_id LEFT JOIN profiles mk ON mk.id = i.cashier_id
     WHERE r.tenant_id = p_tenant AND coalesce(r.status::text, 'active') <> 'cancelled'
       AND (r.created_at - greatest(i.created_at, i.invoice_date) > interval '14 days'
            OR (coalesce(r.refund_cash_amount, 0) > 0 AND (r.created_at AT TIME ZONE 'Africa/Cairo')::date = (i.created_at AT TIME ZONE 'Africa/Cairo')::date))
  ),
  -- ───────────── I6: this week's cancellations / discounts jump against the employee's own average ─────────────
  wk AS (
    SELECT e.id, e.name,
      (SELECT count(*) FROM invoices i WHERE i.tenant_id = p_tenant AND i.cancelled_by = e.id AND i.cancelled_at >= now() - interval '7 days') AS c_now,
      (SELECT count(*) / 4.0 FROM invoices i WHERE i.tenant_id = p_tenant AND i.cancelled_by = e.id AND i.cancelled_at >= now() - interval '35 days' AND i.cancelled_at < now() - interval '7 days') AS c_avg,
      (SELECT coalesce(sum(i.discount_amount), 0) FROM invoices i WHERE i.tenant_id = p_tenant AND i.cashier_id = e.id AND i.status::text = 'active' AND i.created_at >= now() - interval '7 days') AS d_now,
      (SELECT coalesce(sum(i.discount_amount), 0) / 4.0 FROM invoices i WHERE i.tenant_id = p_tenant AND i.cashier_id = e.id AND i.status::text = 'active' AND i.created_at >= now() - interval '35 days' AND i.created_at < now() - interval '7 days') AS d_avg
    FROM emp e
  ),
  i6 AS (
    SELECT 'I6'::text, 'warning'::text, 'sales'::text, 'زيادة مفاجئة في إلغاءات الموظف هذا الأسبوع'::text,
           ('ألغى ' || w.c_now || ' فاتورة في آخر 7 أيام — متوسطه ' || round(w.c_avg, 1) || ' في الأسبوع')::text,
           w.id, w.name, NULL::uuid, NULL::text, NULL::text, NULL::uuid, NULL::text, w.c_now::numeric, now()
      FROM wk w WHERE w.c_now >= 3 AND w.c_now > greatest(w.c_avg, 0.5) * 2
    UNION ALL
    SELECT 'I6', 'warning', 'sales', 'زيادة مفاجئة في خصومات الموظف هذا الأسبوع',
           ('خصومات آخر 7 أيام ' || round(w.d_now, 2) || ' — متوسطه ' || round(w.d_avg, 2) || ' في الأسبوع')::text,
           w.id, w.name, NULL, NULL, NULL, NULL, NULL, w.d_now, now()
      FROM wk w WHERE w.d_now >= 300 AND w.d_now > greatest(w.d_avg, 1) * 1.8
  ),
  -- ───────────── V1: voucher edited ─────────────
  v1 AS (
    SELECT 'V1'::text, 'warning'::text, 'vouchers'::text, 'تعديل سند بعد إنشائه'::text,
           ('السبب: ' || coalesce(nullif(l.reason, ''), '—') || ' — التغييرات: '
             || coalesce((SELECT string_agg(CASE k WHEN 'amount' THEN 'المبلغ' WHEN 'fee_amount' THEN 'العمولة' WHEN 'payment_method' THEN 'طريقة الدفع'
                                         WHEN 'description' THEN 'البيان' WHEN 'voucher_date' THEN 'التاريخ' WHEN 'party_name' THEN 'الحساب'
                                         WHEN 'fee_on_customer' THEN 'العمولة على العميل' WHEN 'category_id' THEN 'البند' ELSE k END || ' ' || coalesce(l.changes->k->>'old', '—') || ' ← ' || coalesce(l.changes->k->>'new', '—'), '، ')
                            FROM jsonb_object_keys(l.changes) k), '—'))::text,
           l.edited_by, e.name, v.branch_id, b.name, 'voucher'::text, v.id, v.voucher_number::text, v.amount, l.edited_at
      FROM voucher_edit_log l JOIN vouchers v ON v.id = l.voucher_id JOIN emp e ON e.id = l.edited_by LEFT JOIN br b ON b.id = v.branch_id
     WHERE l.tenant_id = p_tenant
  ),
  -- ───────────── V2: voucher cancelled ─────────────
  v2 AS (
    SELECT 'V2'::text, CASE WHEN v.cancelled_by = v.created_by AND v.amount >= 1000 THEN 'warning' ELSE 'info' END::text, 'vouchers'::text,
           CASE WHEN v.cancelled_by = v.created_by THEN 'ألغى سنداً أنشأه بنفسه' ELSE 'ألغى سنداً' END::text,
           (CASE WHEN v.type::text ILIKE '%receipt%' THEN 'قبض' ELSE 'صرف' END || coalesce(' — ' || nullif(v.party_name, ''), '')
             || CASE WHEN v.cancelled_by <> v.created_by THEN ' — أنشأه ' || coalesce(mk.name, '—') ELSE '' END
             || ' — السبب: ' || coalesce(nullif(v.cancel_reason, ''), 'دون سبب'))::text,
           v.cancelled_by, e.name, v.branch_id, b.name, 'voucher'::text, v.id, v.voucher_number::text, v.amount, v.cancelled_at
      FROM vouchers v JOIN emp e ON e.id = v.cancelled_by LEFT JOIN br b ON b.id = v.branch_id LEFT JOIN profiles mk ON mk.id = v.created_by
     WHERE v.tenant_id = p_tenant AND v.status::text = 'cancelled'
  ),
  -- ───────────── P1: selling price lowered by an employee, sold, then put back ─────────────
  pl AS (
    SELECT a.*, (SELECT min(a2.created_at) FROM price_audit_log a2
                  WHERE a2.entity_id = a.entity_id AND a2.price_type = 'selling_price' AND a2.created_at > a.created_at
                    AND a2.created_at <= a.created_at + interval '3 days' AND a2.new_value >= a.old_value) AS back_at
      FROM price_audit_log a JOIN emp e ON e.id = a.changed_by
     WHERE a.tenant_id = p_tenant AND a.price_type = 'selling_price' AND a.new_value < a.old_value
  ),
  p1 AS (
    SELECT 'P1'::text, 'error'::text, 'prices'::text, 'خفض سعر صنف وباع به ثم أعاد السعر'::text,
           (pl.entity_name || ' — من ' || round(pl.old_value, 2) || ' إلى ' || round(pl.new_value, 2)
             || ' يوم ' || to_char(pl.created_at AT TIME ZONE 'Africa/Cairo', 'MM-DD HH24:MI') || ' وأُعيد ' || to_char(pl.back_at AT TIME ZONE 'Africa/Cairo', 'MM-DD HH24:MI')
             || ' — بيع ' || s.q || ' قطعة خلال هذه المدة')::text,
           pl.changed_by, pl.changed_by_name, pl.branch_id, b.name, 'product'::text, pl.entity_id, NULL::text,
           round((pl.old_value - pl.new_value) * s.q, 2), pl.created_at
      FROM pl LEFT JOIN br b ON b.id = pl.branch_id
      CROSS JOIN LATERAL (SELECT coalesce(sum(ii.quantity), 0) AS q FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
                           WHERE ii.product_id = pl.entity_id AND i.status::text = 'active'
                             AND i.created_at BETWEEN pl.created_at AND pl.back_at) s
     WHERE pl.back_at IS NOT NULL AND s.q > 0
  ),
  -- ───────────── P2: cost price changed by hand by an employee (old NULL = a new product, not a change) ─────────────
  p2 AS (
    SELECT 'P2'::text, 'warning'::text, 'prices'::text, 'تعديل يدوي لتكلفة صنف'::text,
           (a.entity_name || ' — من ' || round(a.old_value, 2) || ' إلى ' || round(a.new_value, 2) || coalesce(' — السبب: ' || nullif(a.change_reason, ''), ''))::text,
           a.changed_by, e.name, a.branch_id, b.name, 'product'::text, a.entity_id, NULL::text,
           round((a.new_value - a.old_value) * coalesce(a.quantity_at_change, 1), 2), a.created_at
      FROM price_audit_log a JOIN emp e ON e.id = a.changed_by LEFT JOIN br b ON b.id = a.branch_id
     WHERE a.tenant_id = p_tenant AND a.price_type = 'cost_price' AND a.source = 'manual' AND a.old_value IS NOT NULL AND a.old_value <> a.new_value
  ),
  -- ───────────── K1: stock adjustment by an employee ─────────────
  k1 AS (
    SELECT 'K1'::text, CASE WHEN coalesce(sa.reason, '') = '' OR abs(v.val) >= 1000 THEN 'warning' ELSE 'info' END::text, 'stock'::text,
           'تسوية مخزون أجراها موظف'::text,
           (v.n || ' صنف — قيمة الفرق ' || round(v.val, 2) || ' — السبب: ' || coalesce(nullif(sa.reason, ''), 'دون سبب'))::text,
           sa.created_by, e.name, sa.branch_id, b.name, 'stock_adjustment'::text, sa.id, sa.adjustment_number::text, v.val, sa.created_at
      FROM stock_adjustments sa JOIN emp e ON e.id = sa.created_by LEFT JOIN br b ON b.id = sa.branch_id
      CROSS JOIN LATERAL (SELECT count(*) AS n, coalesce(sum(x.difference * coalesce(x.unit_cost, 0)), 0) AS val
                            FROM stock_adjustment_items x WHERE x.adjustment_id = sa.id) v
     WHERE sa.tenant_id = p_tenant
  ),
  -- ───────────── O1: work at night (03:00–08:00 Cairo — سكة تلة closes after 2 AM, so earlier hours are normal) ─────────────
  o1 AS (
    SELECT 'O1'::text, 'info'::text, 'time'::text, ('عمل في وقت متأخر: ' || d.lbl)::text,
           ('سُجّل الساعة ' || to_char(d.at AT TIME ZONE 'Africa/Cairo', 'HH24:MI') || ' يوم ' || to_char(d.at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD'))::text,
           d.uid, e.name, d.bid, b.name, d.dt, d.id, d.num, d.amt, d.at
      FROM docs_live d JOIN emp e ON e.id = d.uid LEFT JOIN br b ON b.id = d.bid
     WHERE extract(hour FROM d.at AT TIME ZONE 'Africa/Cairo') BETWEEN 3 AND 7
  ),
  -- ───────────── O2: shift opened on the weekly day off ─────────────
  o2 AS (
    SELECT 'O2'::text, 'info'::text, 'time'::text, 'فتح وردية في يوم الإجازة'::text, s.opened_on_off_day::text,
           s.cashier_id, e.name, s.branch_id, b.name, 'shift'::text, s.id, NULL::text, s.cash_sales, s.opened_at
      FROM sh s JOIN emp e ON e.id = s.cashier_id LEFT JOIN br b ON b.id = s.branch_id
     WHERE s.voided_at IS NULL AND s.opened_on_off_day IS NOT NULL
  ),
  -- ───────────── O3: shift opened / closed from a new device, or outside the branch ─────────────
  o3 AS (
    SELECT 'O3'::text, CASE WHEN dl.outside THEN 'warning' ELSE 'info' END::text, 'time'::text,
           CASE WHEN dl.outside THEN 'فتح أو إغلاق الوردية من خارج الفرع' ELSE 'فتح أو إغلاق الوردية من جهاز جديد' END::text,
           (CASE dl.kind WHEN 'open' THEN 'فتح' ELSE 'إغلاق' END || ' — ' || coalesce(dl.device_kind, '') || ' ' || coalesce(dl.platform, '')
             || CASE WHEN dl.distance_m IS NOT NULL THEN ' — على بعد ' || round(dl.distance_m) || ' متر من الفرع' ELSE '' END)::text,
           dl.user_id, e.name, dl.branch_id, b.name, 'shift'::text, dl.shift_id, NULL::text, dl.distance_m::numeric, dl.at
      FROM shift_device_log dl JOIN emp e ON e.id = dl.user_id LEFT JOIN br b ON b.id = dl.branch_id
     WHERE dl.tenant_id = p_tenant
       AND (dl.outside
            OR (dl.device_token IS NOT NULL
                AND EXISTS (SELECT 1 FROM shift_device_log d0 WHERE d0.user_id = dl.user_id AND d0.at < dl.at)
                AND NOT EXISTS (SELECT 1 FROM shift_device_log d1 WHERE d1.user_id = dl.user_id AND d1.at < dl.at AND d1.device_token = dl.device_token)))
  )
  SELECT * FROM s1 UNION ALL SELECT * FROM s2 UNION ALL SELECT * FROM s3 UNION ALL SELECT * FROM s4 UNION ALL SELECT * FROM s5
  UNION ALL SELECT * FROM t1 UNION ALL SELECT * FROM t2 UNION ALL SELECT * FROM t3 UNION ALL SELECT * FROM t4
  UNION ALL SELECT * FROM i1 UNION ALL SELECT * FROM i2 UNION ALL SELECT * FROM i34 UNION ALL SELECT * FROM i5 UNION ALL SELECT * FROM i6
  UNION ALL SELECT * FROM v1 UNION ALL SELECT * FROM v2 UNION ALL SELECT * FROM p1 UNION ALL SELECT * FROM p2 UNION ALL SELECT * FROM k1
  UNION ALL SELECT * FROM o1 UNION ALL SELECT * FROM o2 UNION ALL SELECT * FROM o3;
END $f$;
REVOKE ALL ON FUNCTION public._staff_behavior_rows(uuid) FROM PUBLIC, anon, authenticated;

-- browser: admin / owner of the company only
CREATE OR REPLACE FUNCTION public.staff_behavior_audit()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE v_t uuid; v_rows jsonb; t0 timestamptz := clock_timestamp();
BEGIN
  v_t := public.assert_company_access(NULL);
  IF NOT (public.is_admin(auth.uid()) OR public.is_owner(auth.uid())) THEN
    RAISE EXCEPTION 'فحص تصرفات الموظفين للإدارة فقط' USING ERRCODE = '42501';
  END IF;
  -- employee_page_id = employees.id of the login (the employee page opens by it)
  SELECT coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object('employee_page_id', ep.id) ORDER BY r.happened_at DESC NULLS LAST), '[]'::jsonb)
    INTO v_rows
    FROM public._staff_behavior_rows(v_t) r
    LEFT JOIN LATERAL (SELECT em.id FROM public.employees em WHERE em.user_id = r.employee_id AND em.tenant_id = v_t LIMIT 1) ep ON true;
  RETURN jsonb_build_object('checked_at', now(), 'took_ms', (extract(epoch FROM clock_timestamp() - t0) * 1000)::int, 'rows', v_rows);
END $f$;
REVOKE ALL ON FUNCTION public.staff_behavior_audit() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_behavior_audit() TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('staff_behavior_audit', '0428', 'فحص تصرفات الموظفين على صفحة فحص النظام (قراءة فقط، للإدارة)')
ON CONFLICT (function_name) DO NOTHING;
