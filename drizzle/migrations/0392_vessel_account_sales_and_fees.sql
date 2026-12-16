-- APPLIED to live 2026-12-16 (owner «طبّق دلوقتي»).
-- 0392 (owner 2026-12-16, «لما بعمل فاتورة … بمحفظة فودافون كاش او انستا … مش بتحسب من رصيد الوعاء»، «سند صرف او قبض مش بتنزل فيه العمولة»):
-- the money reached the VESSEL (فودافون كاش / إنستاباي …) but never the NUMBER («حسابات الأوعية», «كشف حركة الرقم»), because the
-- till row had no number on it, so `zz_treasury_vessel_account` left `vessel_account_id` empty:
--   (1) `process_sale` wrote ONE till row per method and dropped the payment's «على حساب / من حساب» (IN48508: invoice_payments has
--       01018232539, its till row RV-8065 had nothing). Now one row per method + numbers, carrying the numbers and «رقم العملية».
--   (2) the fee row of a voucher («عمولة سند …», `create_manual_voucher`) — and of every other door that writes a fee alone — has no
--       number. The trigger now gives a fee row with no number the number of the money row it belongs to (same company, branch,
--       vessel, user, same transaction), and a reversal row of a voucher the number of the voucher's own till row.
--   (3) the old rows (4 sales, 24 voucher fees, 4 fee reversals) get their number. Vessel totals do not move (the vessel was
--       already right); only the split per number and its statement change. «تسوية الوعاء» counts are per vessel — untouched.

-- (1) process_sale: one till row per method AND numbers
DO $mig$
DECLARE d text; n text;
BEGIN
  SELECT pg_get_functiondef('public.process_sale(uuid,uuid,numeric,numeric,numeric,text,numeric,text,jsonb,jsonb,numeric,numeric,date)'::regprocedure) INTO d;
  n := replace(d, $a$    INSERT INTO public.treasury(
      branch_id, type, category, amount, description,
      reference_id, created_by, tenant_id, payment_method, created_at
    )
    SELECT
      p_branch_id, 'income', 'sales',
      SUM(COALESCE((e->>'amount')::numeric, 0)),
      'فاتورة ' || v_invoice_number, v_invoice_id, v_user, v_tenant,
      COALESCE(NULLIF(e->>'payment_method',''), 'cash'), v_ts
    FROM jsonb_array_elements(p_payments) e
    GROUP BY COALESCE(NULLIF(e->>'payment_method',''), 'cash')
$a$, $b$    INSERT INTO public.treasury(
      branch_id, type, category, amount, description,
      reference_id, created_by, tenant_id, payment_method, created_at,
      transfer_to_account, transfer_from_account, reference_number
    )
    SELECT
      p_branch_id, 'income', 'sales',
      SUM(COALESCE((e->>'amount')::numeric, 0)),
      'فاتورة ' || v_invoice_number, v_invoice_id, v_user, v_tenant,
      COALESCE(NULLIF(e->>'payment_method',''), 'cash'), v_ts,
      -- 0392: the numbers of the payment, so the money reaches its number («حسابات الأوعية»)
      NULLIF(e->>'transfer_to_account',''), NULLIF(e->>'transfer_from_account',''),
      string_agg(DISTINCT NULLIF(e->>'reference_number',''), ' / ')
    FROM jsonb_array_elements(p_payments) e
    GROUP BY COALESCE(NULLIF(e->>'payment_method',''), 'cash'),
             NULLIF(e->>'transfer_to_account',''), NULLIF(e->>'transfer_from_account','')
$b$);
  IF n = d THEN RAISE EXCEPTION '0392: النص المطلوب لم يُوجد في process_sale'; END IF;
  EXECUTE n;
END $mig$;

-- (2) the trigger: a fee row / a voucher reversal with no number takes the number of the row it belongs to
CREATE OR REPLACE FUNCTION public.trg_treasury_vessel_account()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v uuid; v_num text;
BEGIN
  IF NEW.payment_method IS NULL OR NEW.payment_method = 'cash' THEN NEW.vessel_account_id := NULL; RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.vessel_account_id IS NOT DISTINCT FROM OLD.vessel_account_id
     AND NEW.transfer_to_account IS NOT DISTINCT FROM OLD.transfer_to_account
     AND NEW.transfer_from_account IS NOT DISTINCT FROM OLD.transfer_from_account
     AND NEW.payment_method IS NOT DISTINCT FROM OLD.payment_method THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.vessel_account_id IS NOT NULL THEN RETURN NEW; END IF;
  v := vessel_account_of(NEW.tenant_id, NEW.payment_method,
                         CASE WHEN NEW.type = 'income' THEN NEW.transfer_to_account ELSE NEW.transfer_from_account END);
  IF v IS NULL THEN
    v := vessel_account_of(NEW.tenant_id, NEW.payment_method,
                           CASE WHEN NEW.type = 'income' THEN NEW.transfer_from_account ELSE NEW.transfer_to_account END);
  END IF;
  IF v IS NULL AND TG_OP = 'INSERT' AND NEW.reference_id IS NOT NULL
     AND coalesce(NEW.transfer_to_account, NEW.transfer_from_account) IS NULL THEN
    SELECT t.vessel_account_id INTO v FROM treasury t
     WHERE t.tenant_id = NEW.tenant_id AND t.reference_id = NEW.reference_id AND t.payment_method = NEW.payment_method
       AND t.vessel_account_id IS NOT NULL AND t.type <> NEW.type
     ORDER BY t.created_at DESC LIMIT 1;
    -- 0392: a reversal of a voucher (reference = the voucher) → the number of that voucher's own till row
    IF v IS NULL THEN
      SELECT t.vessel_account_id INTO v FROM vouchers vv JOIN treasury t ON t.id = vv.treasury_id
       WHERE vv.id = NEW.reference_id AND t.tenant_id = NEW.tenant_id AND t.payment_method = NEW.payment_method
         AND t.vessel_account_id IS NOT NULL;
    END IF;
  END IF;
  -- 0392: a fee written alone (voucher fee, payment fee …) → the number of the money row of the same operation
  IF v IS NULL AND TG_OP = 'INSERT' AND coalesce(NEW.is_fee, false)
     AND coalesce(NEW.transfer_to_account, NEW.transfer_from_account) IS NULL THEN
    SELECT t.vessel_account_id INTO v FROM treasury t
     WHERE t.branch_id = NEW.branch_id AND t.created_at = now()
       AND t.tenant_id = NEW.tenant_id AND t.payment_method = NEW.payment_method
       AND NOT coalesce(t.is_fee, false) AND t.vessel_account_id IS NOT NULL
       AND t.created_by IS NOT DISTINCT FROM NEW.created_by
     ORDER BY t.moved_at DESC NULLS LAST LIMIT 1;
  END IF;
  -- a row that got its number from another row shows that number too
  IF v IS NOT NULL AND coalesce(NEW.transfer_to_account, NEW.transfer_from_account) IS NULL THEN
    SELECT a.account_number INTO v_num FROM vessel_accounts a WHERE a.id = v;
    IF NEW.type = 'income' THEN NEW.transfer_to_account := v_num; ELSE NEW.transfer_from_account := v_num; END IF;
  END IF;
  NEW.vessel_account_id := v;
  RETURN NEW;
END $function$;

-- (3) old rows: the number goes on the row (the trigger then fills vessel_account_id)
-- 3a sales written by process_sale without their numbers (one payment line per method only — never guess between two)
UPDATE public.treasury t
   SET transfer_to_account = ip.transfer_to_account, transfer_from_account = ip.transfer_from_account
  FROM (SELECT invoice_id, payment_method, min(transfer_to_account) transfer_to_account, min(transfer_from_account) transfer_from_account
          FROM public.invoice_payments
         WHERE voided_at IS NULL AND reverses_payment_id IS NULL AND payment_method <> 'cash'
         GROUP BY invoice_id, payment_method
        HAVING count(*) = 1) ip
 WHERE t.category = 'sales' AND t.type = 'income' AND t.reference_id = ip.invoice_id AND t.payment_method = ip.payment_method
   AND t.vessel_account_id IS NULL AND t.transfer_to_account IS NULL AND t.transfer_from_account IS NULL
   AND public.vessel_account_of(t.tenant_id, t.payment_method, coalesce(ip.transfer_to_account, ip.transfer_from_account)) IS NOT NULL;

-- 3b voucher fees («عمولة سند …») → the number of their voucher's money row
UPDATE public.treasury t
   SET transfer_from_account = CASE WHEN t.type = 'expense' THEN a.account_number ELSE t.transfer_from_account END,
       transfer_to_account   = CASE WHEN t.type = 'income'  THEN a.account_number ELSE t.transfer_to_account END
  FROM public.vouchers fv
  JOIN public.vouchers mv ON mv.id = fv.source_id
  JOIN public.treasury mt ON mt.id = mv.treasury_id
  JOIN public.vessel_accounts a ON a.id = mt.vessel_account_id
 WHERE fv.treasury_id = t.id AND fv.source_type = 'voucher_fee'
   AND t.is_fee AND t.vessel_account_id IS NULL AND t.transfer_to_account IS NULL AND t.transfer_from_account IS NULL
   AND mt.payment_method = t.payment_method;

-- 3c reversals of vouchers whose own row now has a number (the fee rows of 3b first)
UPDATE public.treasury t
   SET transfer_from_account = CASE WHEN t.type = 'expense' THEN a.account_number ELSE t.transfer_from_account END,
       transfer_to_account   = CASE WHEN t.type = 'income'  THEN a.account_number ELSE t.transfer_to_account END
  FROM public.vouchers vv
  JOIN public.treasury ot ON ot.id = vv.treasury_id
  JOIN public.vessel_accounts a ON a.id = ot.vessel_account_id
 WHERE vv.id = t.reference_id AND t.is_fee AND t.category = 'إلغاء سند'
   AND t.vessel_account_id IS NULL AND t.transfer_to_account IS NULL AND t.transfer_from_account IS NULL
   AND ot.payment_method = t.payment_method AND ot.id <> t.id;
