-- 0394 (owner 2026-12-16, «(ب)، ابدا» — spec SPEC-vessel-review.md, المرحلة 0):
-- العمولة = الفرق بين اللي اتحرك في الوعاء وبين اللي اتسجل على الطرف.
--   * لصالحنا (العمولة على العميل / المورد / الموظف / المحوِّل …) → إيراد «عمولات تحويل» تحت حساب الوعاء (4251 …) — ربح.
--   * علينا → مصروف «عمولات تحويل» تحت حساب الوعاء (5801 …) — خسارة.
-- الكاشير بيكتب المبلغ اللي اتحرك في الوعاء فعلاً (V)، والشاشة بتحسب مبلغ الطرف (P) وتبعته — السيرفر بيستقبل P زي النهارده
-- ومعاه «العمولة على مين» (p_fee_on_customer). صفوف الخزنة فضلت زي ما هي: صف الفلوس (P) + صف العمولة (F) = حركة الوعاء (V).
--
-- (A) حسابات العمولة لكل وعاء (اختيار ب): 4250 «عمولات تحويل (إيراد)» تحت 4000 وتحته حساب لكل وعاء، و5800 وتحته حساب لكل وعاء.
--     بتتعمل لوحدها أول ما الوعاء يحتاجها (`fee_gl_account`). الكاش/الخزينة مالهمش حساب فرعي (بيفضلوا على 4250 / 5800).
-- (B) تصنيف سند قبض «عمولات تحويل» (system_key = transfer_fee_income، حسابه 4250، بيتحسب في الربح).
-- (C) `map_treasury_to_category_key`: صف عمولة «وارد» = transfer_fee_income.
-- (D) `post_voucher_journal`: سند تصنيفه عمولة بيتقيد على حساب الوعاء الفرعي.
-- (E) القيود القديمة على 5800 بتتنقل للحساب الفرعي بتاع وعائها (نفس اليوم، نفس المبلغ — الإجمالي تحت 5800 ما بيتغيرش).

-- ───────────────────────── (A) accounts per vessel ─────────────────────────
CREATE TABLE IF NOT EXISTS public.vessel_fee_accounts (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  payment_method text NOT NULL,
  is_income boolean NOT NULL,
  account_code text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, payment_method, is_income)
);
ALTER TABLE public.vessel_fee_accounts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vessel_fee_accounts_read ON public.vessel_fee_accounts;
CREATE POLICY vessel_fee_accounts_read ON public.vessel_fee_accounts FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_tenant_id()));
GRANT SELECT ON public.vessel_fee_accounts TO authenticated;

CREATE OR REPLACE FUNCTION public.fee_vessel_label(p_tenant uuid, p_method text)
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT coalesce((SELECT nullif(label, '') FROM transfer_fees WHERE tenant_id = p_tenant AND payment_method = p_method LIMIT 1),
    CASE p_method WHEN 'vodafone' THEN 'فودافون كاش' WHEN 'vodafone_cash' THEN 'فودافون كاش' WHEN 'instapay' THEN 'إنستاباي'
                  WHEN 'bank' THEN 'البنك' WHEN 'bank_transfer' THEN 'البنك' WHEN 'paymob' THEN 'باي موب'
                  ELSE p_method END)
$function$;

-- the GL account of a transfer fee: income (لصالحنا) or expense (علينا), per vessel; created the first time it is needed.
-- NULL for cash / the safe / no method → the caller keeps 4250 / 5800.
CREATE OR REPLACE FUNCTION public.fee_gl_account(p_tenant uuid, p_method text, p_income boolean)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_code text; v_parent_code text; v_parent uuid; v_root uuid; v_next int; v_type public.account_type; v_bal public.normal_balance;
BEGIN
  IF p_tenant IS NULL OR coalesce(p_method, '') IN ('', 'cash', 'safe', 'old_drawer', 'credit', 'hawala', 'company_offers') THEN
    RETURN NULL;
  END IF;
  SELECT account_code INTO v_code FROM vessel_fee_accounts
   WHERE tenant_id = p_tenant AND payment_method = p_method AND is_income = p_income;
  IF v_code IS NOT NULL THEN RETURN v_code; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('fee_gl_account:' || p_tenant::text));
  SELECT account_code INTO v_code FROM vessel_fee_accounts
   WHERE tenant_id = p_tenant AND payment_method = p_method AND is_income = p_income;
  IF v_code IS NOT NULL THEN RETURN v_code; END IF;

  v_parent_code := CASE WHEN p_income THEN '4250' ELSE '5800' END;
  v_type := CASE WHEN p_income THEN 'revenue' ELSE 'expense' END;
  v_bal := CASE WHEN p_income THEN 'credit' ELSE 'debit' END;
  SELECT id INTO v_parent FROM chart_of_accounts WHERE tenant_id = p_tenant AND code = v_parent_code;
  IF v_parent IS NULL THEN
    SELECT id INTO v_root FROM chart_of_accounts WHERE tenant_id = p_tenant AND code = CASE WHEN p_income THEN '4000' ELSE '5000' END;
    INSERT INTO chart_of_accounts (tenant_id, code, name, name_ar, account_type, normal_balance, parent_id, is_system, is_active, description)
    VALUES (p_tenant, v_parent_code,
            CASE WHEN p_income THEN 'Transfer fee income' ELSE 'Transfer fees and bank charges' END,
            CASE WHEN p_income THEN 'عمولات تحويل (إيراد)' ELSE 'عمولات تحويل ومصاريف بنكية' END,
            v_type, v_bal, v_root, true, true, 'عمولات التحويل حسب الوعاء (0394)')
    RETURNING id INTO v_parent;
  END IF;

  SELECT coalesce(max(c.n), v_parent_code::int) + 1 INTO v_next
    FROM (SELECT CASE WHEN code ~ '^\d+$' THEN code::int END AS n
            FROM chart_of_accounts WHERE tenant_id = p_tenant AND parent_id = v_parent) c
   WHERE c.n BETWEEN v_parent_code::int + 1 AND v_parent_code::int + 49;
  v_code := v_next::text;
  IF EXISTS (SELECT 1 FROM chart_of_accounts WHERE tenant_id = p_tenant AND code = v_code) THEN
    RETURN NULL;   -- the code is taken by something else: stay on the parent rather than post to a foreign account
  END IF;
  INSERT INTO chart_of_accounts (tenant_id, code, name, name_ar, account_type, normal_balance, parent_id, is_system, is_active, description)
  VALUES (p_tenant, v_code, 'Transfer fees ' || p_method, 'عمولات ' || public.fee_vessel_label(p_tenant, p_method),
          v_type, v_bal, v_parent, true, true, 'عمولة التحويل لوعاء ' || p_method || ' (0394)');
  INSERT INTO vessel_fee_accounts (tenant_id, payment_method, is_income, account_code) VALUES (p_tenant, p_method, p_income, v_code);
  RETURN v_code;
END $function$;
REVOKE ALL ON FUNCTION public.fee_gl_account(uuid, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fee_vessel_label(uuid, text) FROM PUBLIC, anon, authenticated;

-- ───────────────────────── (B) receipt category «عمولات تحويل» ─────────────────────────
DO $mig$
DECLARE t record; v_root uuid;
BEGIN
  FOR t IN SELECT DISTINCT tenant_id FROM voucher_categories LOOP
    -- 4250 parent for every company (children come on first use)
    IF NOT EXISTS (SELECT 1 FROM chart_of_accounts WHERE tenant_id = t.tenant_id AND code = '4250')
       AND EXISTS (SELECT 1 FROM chart_of_accounts WHERE tenant_id = t.tenant_id AND code = '4000') THEN
      SELECT id INTO v_root FROM chart_of_accounts WHERE tenant_id = t.tenant_id AND code = '4000';
      INSERT INTO chart_of_accounts (tenant_id, code, name, name_ar, account_type, normal_balance, parent_id, is_system, is_active, description)
      VALUES (t.tenant_id, '4250', 'Transfer fee income', 'عمولات تحويل (إيراد)', 'revenue', 'credit', v_root, true, true,
              'عمولات التحويل حسب الوعاء (0394)');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM voucher_categories WHERE tenant_id = t.tenant_id AND type = 'receipt' AND system_key = 'transfer_fee_income') THEN
      UPDATE voucher_categories SET system_key = 'transfer_fee_income', is_system = true, gl_account_code = '4250',
             is_added_to_profit = true, is_active = true
       WHERE id = (SELECT id FROM voucher_categories WHERE tenant_id = t.tenant_id AND type = 'receipt'
                     AND name = 'عمولات تحويل' AND system_key IS NULL ORDER BY parent_id NULLS FIRST, created_at LIMIT 1);
      IF NOT FOUND THEN
        INSERT INTO voucher_categories (tenant_id, name, type, is_system, system_key, is_active, gl_account_code,
                                        is_added_to_profit, is_deductible_from_profit)
        VALUES (t.tenant_id, 'عمولات تحويل', 'receipt', true, 'transfer_fee_income', true, '4250', true, false);
      END IF;
    END IF;
  END LOOP;
END $mig$;

-- ───────────────────────── (C) the till row of an incoming fee ─────────────────────────
DO $mig$
DECLARE d text; n text;
BEGIN
  SELECT pg_get_functiondef('public.map_treasury_to_category_key(treasury)'::regprocedure) INTO d;
  n := replace(d, $a$  IF _t.is_fee THEN RETURN 'transfer_fee'; END IF;$a$,
    $b$  -- 0394: an incoming fee (العمولة لصالحنا) is income «عمولات تحويل»; a reversal row («إلغاء سند») makes no voucher
  IF _t.is_fee THEN RETURN CASE WHEN _t.type = 'income' AND cat NOT IN ('إلغاء سند', 'fee_void', 'fee_edit')
                                THEN 'transfer_fee_income' ELSE 'transfer_fee' END; END IF;$b$);
  IF n = d THEN RAISE EXCEPTION '0394: النص المطلوب لم يُوجد في map_treasury_to_category_key'; END IF;
  EXECUTE n;
END $mig$;

-- the old «على العميل» door: its row is a fee row now (number trigger, limits, reports)
DO $mig$
DECLARE d text; n text;
BEGIN
  SELECT pg_get_functiondef('public.record_customer_fee_income(uuid,uuid,text,numeric,timestamp with time zone,text,text)'::regprocedure) INTO d;
  n := replace(replace(d,
    $a$reference_number, transaction_date, created_at)$a$, $b$reference_number, transaction_date, created_at, is_fee)$b$),
    $a$(p_ts AT TIME ZONE 'Africa/Cairo')::date, p_ts)$a$, $b$(p_ts AT TIME ZONE 'Africa/Cairo')::date, p_ts, true)$b$);
  n := replace(n, $a$'عمولة تحويل على العميل — '$a$, $b$'عمولة تحويل لصالحنا — '$b$);
  IF n = d OR position('p_ts, true)' in n) = 0 THEN RAISE EXCEPTION '0394: النص المطلوب لم يُوجد في record_customer_fee_income'; END IF;
  EXECUTE n;
END $mig$;

-- ───────────────────────── (D) the journal of a fee voucher ─────────────────────────
ALTER TABLE public.vouchers ADD COLUMN IF NOT EXISTS fee_on_customer boolean NOT NULL DEFAULT false;
ALTER TABLE public.vouchers ADD COLUMN IF NOT EXISTS fee_gl_method text;
COMMENT ON COLUMN public.vouchers.fee_on_customer IS '0394: العمولة على الطرف (لصالحنا → إيراد) بدل ما تكون علينا';
COMMENT ON COLUMN public.vouchers.fee_gl_method IS '0394: الوعاء اللي حساب عمولته يتقيد عليه لو مختلف عن payment_method (الحوالة)';

DO $mig$
DECLARE d text; n text;
BEGIN
  SELECT pg_get_functiondef('public.post_voucher_journal(uuid)'::regprocedure) INTO d;
  n := replace(d, $a$  SELECT gl_account_code INTO v_cat_code FROM public.voucher_categories WHERE id = v.category_id;
$a$, $b$  SELECT gl_account_code INTO v_cat_code FROM public.voucher_categories WHERE id = v.category_id;
  -- 0394: a transfer fee posts to its vessel's own account (4251… income / 5801… expense)
  IF EXISTS (SELECT 1 FROM public.voucher_categories c WHERE c.id = v.category_id
              AND c.system_key IN ('transfer_fee', 'transfer_fee_income')) THEN
    v_cat_code := coalesce(public.fee_gl_account(v.tenant_id, coalesce(v.fee_gl_method, v.payment_method), v.type = 'receipt'), v_cat_code);
  END IF;
$b$);
  IF n = d THEN RAISE EXCEPTION '0394: النص المطلوب لم يُوجد في post_voucher_journal'; END IF;
  EXECUTE n;
END $mig$;

-- ───────────────────────── (E) old fee entries → their vessel's account ─────────────────────────
-- same entry, same day, same amount: only the line's account moves from 5800 to its child (5801 …); 5800's total is unchanged.
-- the reversal entries of those vouchers follow them. Closed periods are left alone.
DO $mig$
DECLARE r record; v_code text; v_acc uuid;
BEGIN
  FOR r IN
    SELECT l.id AS line_id, je.tenant_id, coalesce(v.fee_gl_method, v.payment_method) AS method
      FROM journal_entry_lines l
      JOIN journal_entries je ON je.id = l.entry_id AND je.source_type IN ('voucher', 'voucher_reversal')
      JOIN chart_of_accounts a ON a.id = l.account_id AND a.code = '5800'
      JOIN vouchers v ON v.id = je.source_id
      JOIN voucher_categories c ON c.id = v.category_id AND c.system_key = 'transfer_fee'
     WHERE NOT EXISTS (SELECT 1 FROM fiscal_periods f WHERE f.tenant_id = je.tenant_id AND f.status = 'closed'
                        AND je.entry_date BETWEEN f.period_start AND f.period_end)
  LOOP
    v_code := public.fee_gl_account(r.tenant_id, r.method, false);
    CONTINUE WHEN v_code IS NULL;
    SELECT id INTO v_acc FROM chart_of_accounts WHERE tenant_id = r.tenant_id AND code = v_code;
    UPDATE journal_entry_lines SET account_id = v_acc WHERE id = r.line_id;
  END LOOP;
END $mig$;

-- ═════════════════════════ (F) the doors ═════════════════════════
-- every door keeps its body; a text patch from `pg_get_functiondef` that raises unless the old text is there EXACTLY once.
-- a door that gets a new parameter is dropped and created again with the same privileges.
CREATE OR REPLACE FUNCTION pg_temp.p0394(p_sig text, p_pairs text[], p_new_sig boolean DEFAULT false)
 RETURNS void LANGUAGE plpgsql AS $p$
DECLARE d text; n text; i int; v_cnt int; v_auth boolean; v_name text;
BEGIN
  d := pg_get_functiondef(p_sig::regprocedure);
  n := d;
  FOR i IN 1 .. coalesce(array_length(p_pairs, 1), 0) BY 2 LOOP
    v_cnt := (length(n) - length(replace(n, p_pairs[i], ''))) / greatest(length(p_pairs[i]), 1);
    IF v_cnt <> 1 THEN
      RAISE EXCEPTION '0394: النص رقم % لقيته % مرة في % (لازم مرة واحدة)', (i + 1) / 2, v_cnt, p_sig;
    END IF;
    n := replace(n, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  IF p_new_sig THEN
    v_auth := has_function_privilege('authenticated', p_sig::regprocedure, 'EXECUTE');
    v_name := (SELECT p.proname FROM pg_proc p WHERE p.oid = p_sig::regprocedure);
    EXECUTE 'DROP FUNCTION ' || p_sig::regprocedure::text;
    EXECUTE n;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I FROM PUBLIC, anon', v_name);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I TO service_role', v_name);
    IF v_auth THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I TO authenticated', v_name); END IF;
  ELSE
    EXECUTE n;
  END IF;
END $p$;

-- (F1) سند قبض / صرف: p_fee_on_customer — العمولة على الطرف = سند قبض «عمولات تحويل» (إيراد) بدل سند الصرف
SELECT pg_temp.p0394('public.create_manual_voucher(uuid,voucher_type,uuid,numeric,text,text,text,numeric,voucher_party_type,uuid,text,text,date,text)', ARRAY[
$a$p_transferred_from text DEFAULT NULL::text)
 RETURNS uuid$a$,
$b$p_transferred_from text DEFAULT NULL::text, p_fee_on_customer boolean DEFAULT false)
 RETURNS uuid$b$,
$a$  p_fee_amount := public.payment_fee_of(p_payment_method, p_amount, p_fee_amount);  -- 0286: typed by the user
$a$,
$b$  p_fee_amount := public.payment_fee_of(p_payment_method, p_amount, p_fee_amount);  -- 0286: typed by the user
  p_fee_on_customer := coalesce(p_fee_on_customer, false) AND coalesce(p_fee_amount, 0) > 0;  -- 0394
$b$,
$a$    voucher_date, created_by, created_by_name
  ) VALUES (
    v_tenant, p_branch_id, vnum, p_type, 'manual',$a$,
$b$    voucher_date, created_by, created_by_name, fee_on_customer
  ) VALUES (
    v_tenant, p_branch_id, vnum, p_type, 'manual',$b$,
$a$    p_voucher_date, auth.uid(), uname
  ) RETURNING id INTO v_id;$a$,
$b$    p_voucher_date, auth.uid(), uname, p_fee_on_customer
  ) RETURNING id INTO v_id;$b$,
$a$      v_tenant, p_branch_id, 'expense'::treasury_type, 'عمولات تحويل',
      p_fee_amount, 'عمولة سند ' || vnum, p_payment_method, true, auth.uid()$a$,
$b$      v_tenant, p_branch_id, CASE WHEN p_fee_on_customer THEN 'income' ELSE 'expense' END::treasury_type, 'عمولات تحويل',
      p_fee_amount, CASE WHEN p_fee_on_customer THEN 'عمولة لصالحنا سند ' ELSE 'عمولة سند ' END || vnum, p_payment_method, true, auth.uid()$b$,
$a$      v_tenant, p_branch_id, next_voucher_number(v_tenant,'payment'),
      'payment', 'system', 'voucher_fee', v_id,
      fee_tr_id, get_system_category(v_tenant,'payment','transfer_fee'),$a$,
$b$      v_tenant, p_branch_id, next_voucher_number(v_tenant, CASE WHEN p_fee_on_customer THEN 'receipt' ELSE 'payment' END::voucher_type),
      CASE WHEN p_fee_on_customer THEN 'receipt' ELSE 'payment' END::voucher_type, 'system', 'voucher_fee', v_id,
      fee_tr_id, get_system_category(v_tenant, CASE WHEN p_fee_on_customer THEN 'receipt' ELSE 'payment' END::voucher_type,
                                     CASE WHEN p_fee_on_customer THEN 'transfer_fee_income' ELSE 'transfer_fee' END),$b$,
$a$'عمولة تحويل سند ' || vnum$a$,
$b$CASE WHEN p_fee_on_customer THEN 'عمولة تحويل لصالحنا سند ' ELSE 'عمولة تحويل سند ' END || vnum$b$
], true);

SELECT pg_temp.p0394('public.create_manual_voucher_at(uuid,voucher_type,uuid,numeric,text,text,text,numeric,voucher_party_type,uuid,text,text,date,text,time without time zone)', ARRAY[
$a$p_time time without time zone DEFAULT NULL::time without time zone)
 RETURNS uuid$a$,
$b$p_time time without time zone DEFAULT NULL::time without time zone, p_fee_on_customer boolean DEFAULT false)
 RETURNS uuid$b$,
$a$coalesce(p_voucher_date, public.cairo_today()), p_transferred_from);$a$,
$b$coalesce(p_voucher_date, public.cairo_today()), p_transferred_from, coalesce(p_fee_on_customer, false));$b$
], true);

SELECT pg_temp.p0394('public.edit_voucher(uuid,uuid,numeric,text,date,voucher_party_type,uuid,text,text,text,text,text,numeric,text)', ARRAY[
$a$p_edit_reason text DEFAULT NULL::text)
 RETURNS jsonb$a$,
$b$p_edit_reason text DEFAULT NULL::text, p_fee_on_customer boolean DEFAULT NULL::boolean)
 RETURNS jsonb$b$,
$a$  IF v_changes = '{}'::jsonb THEN$a$,
$b$  -- 0394: العمولة على مين (NULL = زي ما هي)
  p_fee_on_customer := coalesce(p_fee_on_customer, v_old.fee_on_customer, false);
  IF coalesce(p_fee_amount, 0) > 0 AND coalesce(v_old.fee_on_customer, false) <> p_fee_on_customer THEN
    v_changes := v_changes || jsonb_build_object('fee_on_customer', jsonb_build_object('old', v_old.fee_on_customer, 'new', p_fee_on_customer));
  END IF;

  IF v_changes = '{}'::jsonb THEN$b$,
$a$    p_transferred_from => p_transferred_from
  );$a$,
$b$    p_transferred_from => p_transferred_from,
    p_fee_on_customer => p_fee_on_customer
  );$b$
], true);

SELECT pg_temp.p0394('public.apply_document_edit(jsonb)', ARRAY[
$a$nullif(a->>'p_fee_amount', '')::numeric, a->>'p_edit_reason'));$a$,
$b$nullif(a->>'p_fee_amount', '')::numeric, a->>'p_edit_reason', nullif(a->>'p_fee_on_customer', '')::boolean));$b$
]);

-- (F2) دفعة خطة (بيع / شراء): العمولة على الطرف في الاتجاهين
SELECT pg_temp.p0394('public.record_payment_transaction(uuid,uuid,numeric,text,text,text,text,numeric,text,boolean,text,text,date)', ARRAY[
$a$IF COALESCE(p_fee_amount,0) > 0 AND p_fee_on_customer AND p_direction = 'in' THEN$a$,
$b$IF COALESCE(p_fee_amount,0) > 0 AND p_fee_on_customer THEN  -- 0394: in and out$b$
]);

-- (F3) تحصيل / سداد من ملف الحساب: صف الفلوس = مبلغ الطرف، والعمولة لصالحنا صف إيراد لوحده
SELECT pg_temp.p0394('public.record_contact_payment(uuid,uuid,text,numeric,text,text,text,text,numeric,text,boolean,text,text,uuid)', ARRAY[
$a$      v_total_with_fee,
      COALESCE(p_notes, CASE WHEN p_direction='in'$a$,
$b$      p_amount,  -- 0394: the party's amount; a fee in our favour is its own income row below
      COALESCE(p_notes, CASE WHEN p_direction='in'$b$,
$a$      RETURNING id INTO v_fee_treasury_id;
    END IF;
  END IF;
$a$,
$b$      RETURNING id INTO v_fee_treasury_id;
    END IF;
    -- 0394: العمولة على العميل / المورد = إيراد «عمولات تحويل» في نفس الوعاء
    IF COALESCE(p_fee_amount,0) > 0 AND p_fee_on_customer THEN
      v_fee_treasury_id := public.record_customer_fee_income(p_branch_id, v_tenant, p_payment_method, p_fee_amount, now(),
        v_contact.name, p_reference_number);
    END IF;
  END IF;
$b$
]);

-- (F4) دفعة على فاتورة
SELECT pg_temp.p0394('public.add_invoice_payment(uuid,text,numeric,text,text,text,numeric,boolean,text)', ARRAY[
$a$      CURRENT_DATE, p_payment_method, NULLIF(p_reference_number,''), true, v_uid, v_inv.tenant_id
    );
  END IF;
$a$,
$b$      CURRENT_DATE, p_payment_method, NULLIF(p_reference_number,''), true, v_uid, v_inv.tenant_id
    );
  ELSIF COALESCE(p_fee_amount, 0) > 0 THEN
    -- 0394: العمولة على العميل = إيراد «عمولات تحويل» في نفس الوعاء
    UPDATE public.invoice_payments
       SET fee_treasury_id = public.record_customer_fee_income(v_inv.branch_id, v_inv.tenant_id, p_payment_method, p_fee_amount, now(),
                               'فاتورة ' || COALESCE(v_inv.invoice_number, ''), NULLIF(p_reference_number,''))
     WHERE id = v_new_id;
  END IF;
$b$
]);

-- (F5) تعديل دفعة فيها عمولة لصالحنا: إلغاء ودفعة جديدة (التعديل بالفرق بيعرف المصروف بس)
SELECT pg_temp.p0394('public.edit_invoice_payment(uuid,numeric,text,text,text,text,numeric,boolean,text,text)', ARRAY[
$a$  v_amount_delta := v_new_amount - COALESCE(v_pay.amount, 0);
$a$,
$b$  v_amount_delta := v_new_amount - COALESCE(v_pay.amount, 0);
  IF (v_new_fee_on_cust OR COALESCE(v_pay.fee_on_customer, false)) AND v_pay.fee_treasury_id IS NOT NULL
     AND (v_new_fee <> COALESCE(v_pay.fee_amount, 0) OR v_new_fee_on_cust <> COALESCE(v_pay.fee_on_customer, false)
          OR p_payment_method IS DISTINCT FROM v_pay.payment_method) THEN
    RAISE EXCEPTION 'الدفعة دي عليها عمولة لصالحنا — الغي الدفعة واعمل واحدة جديدة بالعمولة الصح';
  END IF;
$b$
]);

-- (F6) عمولة المرتجع / عمولة حركة الخزنة: «على الطرف» = other_fixed / other_percent → إيراد
SELECT pg_temp.p0394('public.record_till_fee_recent(uuid,text,numeric,text,text,numeric)', ARRAY[
$a$DECLARE v_t uuid := public.current_tenant_id(); r record; v_fee numeric; v_tr uuid; v_v uuid; uname text;
BEGIN
  IF coalesce(p_fee_mode, 'none') NOT IN ('fixed', 'percent') THEN RETURN NULL; END IF;$a$,
$b$DECLARE v_t uuid := public.current_tenant_id(); r record; v_fee numeric; v_tr uuid; v_v uuid; uname text;
  v_in boolean := coalesce(p_fee_mode, '') IN ('other_fixed', 'other_percent');  -- 0394: العمولة على الطرف = إيراد
BEGIN
  IF coalesce(p_fee_mode, 'none') NOT IN ('fixed', 'percent', 'other_fixed', 'other_percent') THEN RETURN NULL; END IF;$b$,
$a$v_fee := public.money_transfer_fee(p_method, r.amount, p_fee_mode, p_fee_value);$a$,
$b$v_fee := public.money_transfer_fee(p_method, r.amount, replace(p_fee_mode, 'other_', ''), p_fee_value);$b$,
$a$VALUES (v_t, r.branch_id, 'expense'::treasury_type, 'عمولات تحويل'$a$,
$b$VALUES (v_t, r.branch_id, CASE WHEN v_in THEN 'income' ELSE 'expense' END::treasury_type, 'عمولات تحويل'$b$,
$a$VALUES (v_t, r.branch_id, public.next_voucher_number(v_t, 'payment'), 'payment', 'system', 'till_fee', r.id,
          v_tr, public.get_system_category(v_t, 'payment', 'transfer_fee'),$a$,
$b$VALUES (v_t, r.branch_id, public.next_voucher_number(v_t, CASE WHEN v_in THEN 'receipt' ELSE 'payment' END::voucher_type),
          CASE WHEN v_in THEN 'receipt' ELSE 'payment' END::voucher_type, 'system', 'till_fee', r.id,
          v_tr, public.get_system_category(v_t, CASE WHEN v_in THEN 'receipt' ELSE 'payment' END::voucher_type,
                                           CASE WHEN v_in THEN 'transfer_fee_income' ELSE 'transfer_fee' END),$b$
]);

SELECT pg_temp.p0394('public.record_return_fee(text,uuid,text,numeric)', ARRAY[
$a$  v_method text; v_transfer numeric; v_fee numeric; v_tr uuid; v_v uuid; uname text;
BEGIN$a$,
$b$  v_method text; v_transfer numeric; v_fee numeric; v_tr uuid; v_v uuid; uname text;
  v_in boolean := coalesce(p_fee_mode, '') IN ('other_fixed', 'other_percent');  -- 0394: العمولة على الطرف = إيراد
BEGIN$b$,
$a$v_fee := public.money_transfer_fee(v_method, v_transfer, coalesce(p_fee_mode, 'none'), p_fee_value);$a$,
$b$v_fee := public.money_transfer_fee(v_method, v_transfer, replace(coalesce(p_fee_mode, 'none'), 'other_', ''), p_fee_value);$b$,
$a$VALUES (v_tenant, v_branch, 'expense'::treasury_type, 'عمولات تحويل'$a$,
$b$VALUES (v_tenant, v_branch, CASE WHEN v_in THEN 'income' ELSE 'expense' END::treasury_type, 'عمولات تحويل'$b$,
$a$VALUES (v_tenant, v_branch, public.next_voucher_number(v_tenant, 'payment'), 'payment', 'system', 'return_fee', p_return_id,
          v_tr, public.get_system_category(v_tenant, 'payment', 'transfer_fee'),$a$,
$b$VALUES (v_tenant, v_branch, public.next_voucher_number(v_tenant, CASE WHEN v_in THEN 'receipt' ELSE 'payment' END::voucher_type),
          CASE WHEN v_in THEN 'receipt' ELSE 'payment' END::voucher_type, 'system', 'return_fee', p_return_id,
          v_tr, public.get_system_category(v_tenant, CASE WHEN v_in THEN 'receipt' ELSE 'payment' END::voucher_type,
                                           CASE WHEN v_in THEN 'transfer_fee_income' ELSE 'transfer_fee' END),$b$
]);

-- (F7) المرتبات والسلف (ع3): العمولة على الموظف = إيراد
SELECT pg_temp.p0394('public.pay_employee_salary(uuid,text,numeric,numeric,numeric,text,text,text,text,numeric,text)', ARRAY[
$a$p_notes text DEFAULT NULL::text)
 RETURNS uuid$a$,
$b$p_notes text DEFAULT NULL::text, p_fee_on_customer boolean DEFAULT false)
 RETURNS uuid$b$,
$a$VALUES (v_emp.branch_id, 'expense', 'transfer_fee', v_fee, 'عمولة ' || p_payment_method || ' - راتب ' || v_emp.name,$a$,
$b$VALUES (v_emp.branch_id, CASE WHEN coalesce(p_fee_on_customer, false) THEN 'income' ELSE 'expense' END::treasury_type, 'transfer_fee', v_fee,
              CASE WHEN coalesce(p_fee_on_customer, false) THEN 'عمولة على الموظف ' ELSE 'عمولة ' END || p_payment_method || ' - راتب ' || v_emp.name,$b$
], true);

SELECT pg_temp.p0394('public.payroll_pay(uuid,text,numeric,numeric,numeric,numeric,numeric,text,text,text,text,numeric,text)', ARRAY[
$a$p_notes text DEFAULT NULL::text)
 RETURNS uuid$a$,
$b$p_notes text DEFAULT NULL::text, p_fee_on_customer boolean DEFAULT false)
 RETURNS uuid$b$,
$a$p_transfer_to_account, p_transfer_from_account, p_fee_amount, p_notes);$a$,
$b$p_transfer_to_account, p_transfer_from_account, p_fee_amount, p_notes, coalesce(p_fee_on_customer, false));$b$
], true);

SELECT pg_temp.p0394('public.disburse_employee_advance(uuid,numeric,numeric,text,text,text,text,text,numeric)', ARRAY[
$a$p_fee_amount numeric DEFAULT 0)
 RETURNS jsonb$a$,
$b$p_fee_amount numeric DEFAULT 0, p_fee_on_customer boolean DEFAULT false)
 RETURNS jsonb$b$,
$a$VALUES (v_emp.tenant_id, v_emp.branch_id, 'expense', 'transfer_fee', p_fee_amount,$a$,
$b$VALUES (v_emp.tenant_id, v_emp.branch_id, CASE WHEN coalesce(p_fee_on_customer, false) THEN 'income' ELSE 'expense' END::treasury_type,
            'transfer_fee', p_fee_amount,$b$
], true);

-- (F8) الحوالة بين حسابين: «العمولة على مين؟» payer | receiver | us | none (جدول المواصفات):
--   على المحوِّل: له م − ع، والمحوَّل له عليه م → إيراد ع · على المحوَّل له: له م، عليه م + ع → إيراد ع
--   علينا: له م + ع، عليه م → مصروف ع.  الثلاث سندات في الوعاء الدفتري «حوالات» فرصيده صفر، والعمولة على حساب
--   «طريقة الدفع» بتاعة الحوالة (fee_gl_method) وفي الفرع اللي طلع منه الطلب (ع4).
ALTER TABLE public.contact_transfers ADD COLUMN IF NOT EXISTS fee_amount numeric NOT NULL DEFAULT 0;
ALTER TABLE public.contact_transfers ADD COLUMN IF NOT EXISTS fee_bearer text NOT NULL DEFAULT 'none';
ALTER TABLE public.contact_transfers ADD COLUMN IF NOT EXISTS fee_voucher_id uuid REFERENCES public.vouchers(id);
DO $mig$ BEGIN
  ALTER TABLE public.contact_transfers ADD CONSTRAINT contact_transfers_fee_bearer_chk
    CHECK (fee_bearer IN ('none', 'payer', 'receiver', 'us') AND fee_amount >= 0 AND (fee_bearer = 'none') = (fee_amount = 0));
EXCEPTION WHEN duplicate_object THEN NULL; END $mig$;

-- the journal of a fee voucher in the hawala book vessel uses the hawala's real method (set only inside the hawala door)
SELECT pg_temp.p0394('public.post_voucher_journal(uuid)', ARRAY[
$a$coalesce(v.fee_gl_method, v.payment_method), v.type = 'receipt')$a$,
$b$coalesce(v.fee_gl_method, nullif(current_setting('app.fee_gl_method', true), ''), v.payment_method), v.type = 'receipt')$b$
]);

CREATE OR REPLACE FUNCTION public._ct_fee_amounts(p_amount numeric, p_fee numeric, p_bearer text)
 RETURNS TABLE (from_amount numeric, to_amount numeric) LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $function$
  SELECT round(p_amount - CASE WHEN p_bearer = 'payer' THEN p_fee ELSE 0 END + CASE WHEN p_bearer = 'us' THEN p_fee ELSE 0 END, 2),
         round(p_amount + CASE WHEN p_bearer = 'receiver' THEN p_fee ELSE 0 END, 2)
$function$;

-- the fee voucher of a hawala (called inside the hawala door, with app.contact_transfer_op on)
CREATE OR REPLACE FUNCTION public._ct_fee_voucher(p_tenant uuid, p_branch uuid, p_bearer text, p_fee numeric, p_method text,
                                                  p_num text, p_desc text, p_day date, p_time time)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_in boolean := p_bearer IN ('payer', 'receiver'); v_id uuid;
BEGIN
  IF coalesce(p_fee, 0) <= 0 OR coalesce(p_bearer, 'none') = 'none' THEN RETURN NULL; END IF;
  PERFORM set_config('app.fee_gl_method', p_method, true);
  v_id := public.create_manual_voucher_at(p_branch, CASE WHEN v_in THEN 'receipt' ELSE 'payment' END::voucher_type,
            public.get_system_category(p_tenant, CASE WHEN v_in THEN 'receipt' ELSE 'payment' END::voucher_type,
                                       CASE WHEN v_in THEN 'transfer_fee_income' ELSE 'transfer_fee' END),
            round(p_fee, 2), 'hawala', p_num, 'حوالة', 0, 'other', NULL,
            CASE WHEN v_in THEN 'عمولة حوالة (لصالحنا)' ELSE 'عمولة حوالة (علينا)' END,
            'عمولة ' || p_desc, p_day, 'حوالة', p_time);
  PERFORM set_config('app.fee_gl_method', '', true);
  UPDATE public.vouchers SET fee_gl_method = p_method WHERE id = v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public._ct_fee_voucher(uuid, uuid, text, numeric, text, text, text, date, time) FROM PUBLIC, anon, authenticated;

SELECT pg_temp.p0394('public.create_contact_transfer(uuid,uuid,text,uuid,text,numeric,date,time without time zone,text,text,text,text,text)', ARRAY[
$a$p_reference text DEFAULT NULL::text)
 RETURNS jsonb$a$,
$b$p_reference text DEFAULT NULL::text, p_fee_amount numeric DEFAULT 0, p_fee_bearer text DEFAULT 'none'::text)
 RETURNS jsonb$b$,
$a$  v_ref text := nullif(btrim(coalesce(p_reference, '')), '');
BEGIN$a$,
$b$  v_ref text := nullif(btrim(coalesce(p_reference, '')), '');
  v_fee numeric := round(coalesce(p_fee_amount, 0), 2); v_bearer text := coalesce(nullif(p_fee_bearer, ''), 'none'); v_fee_v uuid;
  v_famt numeric; v_tamt numeric;
BEGIN$b$,
$a$  IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'يجب أن يكون المبلغ أكبر من صفر'; END IF;
$a$,
$b$  IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'يجب أن يكون المبلغ أكبر من صفر'; END IF;
  -- 0394: عمولة الحوالة
  IF v_bearer NOT IN ('none', 'payer', 'receiver', 'us') THEN RAISE EXCEPTION 'اختار العمولة على مين'; END IF;
  IF v_fee < 0 THEN RAISE EXCEPTION 'عمولة غير صالحة'; END IF;
  IF v_bearer = 'none' OR v_fee = 0 THEN v_bearer := 'none'; v_fee := 0; END IF;
  IF v_fee >= v_amt THEN RAISE EXCEPTION 'العمولة لازم تبقى أقل من مبلغ الحوالة'; END IF;
  SELECT a.from_amount, a.to_amount INTO v_famt, v_tamt FROM public._ct_fee_amounts(v_amt, v_fee, v_bearer) a;
$b$,
$a$  v_fv := public.create_manual_voucher_at(p_branch, 'receipt', v_cat_from, v_amt, 'hawala',$a$,
$b$  v_fv := public.create_manual_voucher_at(p_branch, 'receipt', v_cat_from, v_famt, 'hawala',$b$,
$a$  v_tv := public.create_manual_voucher_at(p_branch, 'payment', v_cat_to, v_amt, 'hawala',$a$,
$b$  v_tv := public.create_manual_voucher_at(p_branch, 'payment', v_cat_to, v_tamt, 'hawala',$b$,
$a$  PERFORM set_config('app.contact_transfer_op', '', true);
  UPDATE public.vouchers SET flow_class = 'internal' WHERE id IN (v_fv, v_tv);$a$,
$b$  v_fee_v := public._ct_fee_voucher(v_t, p_branch, v_bearer, v_fee, v_m, coalesce(v_ref, v_num), v_desc, v_day, p_time);
  PERFORM set_config('app.contact_transfer_op', '', true);
  UPDATE public.vouchers SET flow_class = 'internal' WHERE id IN (v_fv, v_tv);$b$,
$a$                                        pay_method, pay_from_account, pay_to_account, pay_reference)
  VALUES (v_t, p_branch, v_num, v_day, p_time, f.id, p_from_side, t.id, p_to_side, v_amt, v_note, v_fv, v_tv, v_uid, v_m, v_fa, v_ta, v_ref)$a$,
$b$                                        pay_method, pay_from_account, pay_to_account, pay_reference, fee_amount, fee_bearer, fee_voucher_id)
  VALUES (v_t, p_branch, v_num, v_day, p_time, f.id, p_from_side, t.id, p_to_side, v_amt, v_note, v_fv, v_tv, v_uid, v_m, v_fa, v_ta, v_ref,
          v_fee, v_bearer, v_fee_v)$b$
], true);

SELECT pg_temp.p0394('public.create_contact_transfer_x(uuid,uuid,uuid,text,uuid,uuid,text,numeric,date,time without time zone,text,text,text,text,text)', ARRAY[
$a$p_reference text DEFAULT NULL::text)
 RETURNS jsonb$a$,
$b$p_reference text DEFAULT NULL::text, p_fee_amount numeric DEFAULT 0, p_fee_bearer text DEFAULT 'none'::text)
 RETURNS jsonb$b$,
$a$  v_m text := nullif(btrim(coalesce(p_method, '')), ''); v_owner boolean;
BEGIN$a$,
$b$  v_m text := nullif(btrim(coalesce(p_method, '')), ''); v_owner boolean;
  v_fee numeric := round(coalesce(p_fee_amount, 0), 2); v_bearer text := coalesce(nullif(p_fee_bearer, ''), 'none');
BEGIN$b$,
$a$                                          p_from_account, p_to_account, p_reference);$a$,
$b$                                          p_from_account, p_to_account, p_reference, p_fee_amount, p_fee_bearer);$b$,
$a$  IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'يجب أن يكون المبلغ أكبر من صفر'; END IF;
$a$,
$b$  IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'يجب أن يكون المبلغ أكبر من صفر'; END IF;
  -- 0394: عمولة الحوالة
  IF v_bearer NOT IN ('none', 'payer', 'receiver', 'us') THEN RAISE EXCEPTION 'اختار العمولة على مين'; END IF;
  IF v_fee < 0 THEN RAISE EXCEPTION 'عمولة غير صالحة'; END IF;
  IF v_bearer = 'none' OR v_fee = 0 THEN v_bearer := 'none'; v_fee := 0; END IF;
  IF v_fee >= v_amt THEN RAISE EXCEPTION 'العمولة لازم تبقى أقل من مبلغ الحوالة'; END IF;
$b$,
$a$pay_reference, approval_status)$a$,
$b$pay_reference, approval_status, fee_amount, fee_bearer)$b$,
$a$nullif(btrim(coalesce(p_reference, '')), ''), 'pending')$a$,
$b$nullif(btrim(coalesce(p_reference, '')), ''), 'pending', v_fee, v_bearer)$b$
], true);

SELECT pg_temp.p0394('public._ct_execute(uuid,uuid)', ARRAY[
$a$  v_cat_from uuid; v_cat_to uuid; v_mlabel text; v_desc text;
BEGIN$a$,
$b$  v_cat_from uuid; v_cat_to uuid; v_mlabel text; v_desc text; v_famt numeric; v_tamt numeric; v_fee_v uuid;
BEGIN$b$,
$a$  v_old := public._ct_as_owner(r.tenant_id);$a$,
$b$  SELECT a.from_amount, a.to_amount INTO v_famt, v_tamt FROM public._ct_fee_amounts(r.amount, r.fee_amount, r.fee_bearer) a;  -- 0394
  v_old := public._ct_as_owner(r.tenant_id);$b$,
$a$create_manual_voucher_at(r.branch_id, 'receipt', v_cat_from, r.amount, 'hawala'$a$,
$b$create_manual_voucher_at(r.branch_id, 'receipt', v_cat_from, v_famt, 'hawala'$b$,
$a$create_manual_voucher_at(r.to_branch_id, 'payment', v_cat_to, r.amount, 'hawala'$a$,
$b$create_manual_voucher_at(r.to_branch_id, 'payment', v_cat_to, v_tamt, 'hawala'$b$,
$a$  PERFORM set_config('app.contact_transfer_op', '', true);$a$,
$b$  v_fee_v := public._ct_fee_voucher(r.tenant_id, coalesce(r.requested_branch_id, r.branch_id), r.fee_bearer, r.fee_amount, r.pay_method,
                                     coalesce(r.pay_reference, r.transfer_number), v_desc, r.transfer_date, r.transfer_time);
  PERFORM set_config('app.contact_transfer_op', '', true);$b$,
$a$  UPDATE public.contact_transfers SET from_voucher_id = v_fv, to_voucher_id = v_tv, approval_status = 'approved',$a$,
$b$  UPDATE public.contact_transfers SET from_voucher_id = v_fv, to_voucher_id = v_tv, fee_voucher_id = v_fee_v, approval_status = 'approved',$b$
]);

SELECT pg_temp.p0394('public.cancel_contact_transfer(uuid,text)', ARRAY[
$a$WHERE v.id IN (r.from_voucher_id, r.to_voucher_id) AND v.status::text = 'active' LOOP$a$,
$b$WHERE v.id IN (r.from_voucher_id, r.to_voucher_id, r.fee_voucher_id) AND v.status::text = 'active' LOOP$b$
]);

SELECT pg_temp.p0394('public.guard_contact_transfer_voucher()', ARRAY[
$a$AND (ct.from_voucher_id = OLD.id OR ct.to_voucher_id = OLD.id))$a$,
$b$AND (ct.from_voucher_id = OLD.id OR ct.to_voucher_id = OLD.id OR ct.fee_voucher_id = OLD.id))$b$
]);

-- (F9) فاتورة الشراء: كل دفعة بتقول العمولة على مين (على المورد = إيراد لصالحنا)
SELECT pg_temp.p0394('public.record_shipment_with_credit(jsonb,jsonb,jsonb)', ARRAY[
$a$NULLIF(v_p->>'fee_type', ''), false, 'out',$a$,
$b$NULLIF(v_p->>'fee_type', ''), COALESCE((v_p->>'fee_on_customer')::boolean, false), 'out',$b$
]);

DROP FUNCTION pg_temp.p0394(text, text[], boolean);
