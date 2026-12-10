-- 0363 (owner «طبق» 2026-12-10): a SHARED wallet is ONE balance for every branch — every branch pays from it and receives on it.
--   The 0339 switch «مشترك لكل الفروع / مخصص لفرع» (vessel_accounts.branch_id NULL / a branch) now also drives the money check:
--   * a payment on a shared vessel (its method has a shared number, and the row is on a shared number or on no number) is
--     checked against the WHOLE wallet (every branch's rows of the method, except numbers dedicated to another branch), and,
--     when a number is chosen, against that number's whole balance. The paying branch's own part may go below zero;
--     the shared count (0357/0360) settles the parts.
--   * cash and dedicated numbers: unchanged (the branch's own balance of the method), and the branch total check now leaves
--     the shared wallets out (their parts can be negative by design).
--   * branch_spendable(branch): per method shared / what the branch may pay now / its own book part — read by the voucher,
--     transfer, sale and purchase screens and the vessels card, so the screen and the server say the same number.
--   Books are not touched: every movement stays in its own branch's till and ledger, as before.

CREATE OR REPLACE FUNCTION public._shared_methods(p_tenant uuid)
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT coalesce(array_agg(DISTINCT a.payment_method), '{}'::text[])
    FROM public.vessel_accounts a WHERE a.tenant_id = p_tenant AND a.branch_id IS NULL AND a.payment_method <> 'cash'
$function$;

-- what a branch may pay now from one method: the whole shared wallet, or its own balance
CREATE OR REPLACE FUNCTION public._spendable(p_tenant uuid, p_branch uuid, p_pm text)
RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_pm text := coalesce(nullif(p_pm, ''), 'cash'); v_sh boolean; v numeric;
BEGIN
  v_sh := v_pm = ANY (public._shared_methods(p_tenant));
  SELECT sum(CASE WHEN t.type::text = 'income' THEN t.amount ELSE -t.amount END) INTO v
    FROM public.treasury t LEFT JOIN public.vessel_accounts a ON a.id = t.vessel_account_id
   WHERE t.tenant_id = p_tenant AND coalesce(nullif(t.payment_method, ''), 'cash') = v_pm
     AND (t.branch_id = p_branch OR (v_sh AND (t.vessel_account_id IS NULL OR a.branch_id IS NULL)));
  RETURN coalesce(v, 0);
END $function$;

-- one number's whole balance (every branch), as the vessels card adds it (till rows + the opening split onto numbers)
CREATE OR REPLACE FUNCTION public._vessel_number_balance(p_account uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT coalesce((SELECT sum(CASE WHEN t.type::text = 'income' THEN t.amount ELSE -t.amount END)
                     FROM public.treasury t WHERE t.vessel_account_id = p_account), 0)
       + coalesce((SELECT sum(l.amount) FROM public.vessel_allocation_lines l WHERE l.vessel_account_id = p_account), 0)
$function$;

REVOKE ALL ON FUNCTION public._shared_methods(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._spendable(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._vessel_number_balance(uuid) FROM PUBLIC, anon, authenticated;

-- SECURITY DEFINER now: the shared wallet holds other branches' rows, which the paying user's RLS does not show
CREATE OR REPLACE FUNCTION public.check_treasury_balance()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_balance numeric; v_method_balance numeric;
  v_pm text := COALESCE(NULLIF(NEW.payment_method, ''), 'cash');
  v_label text; v_shared text[]; v_acc uuid; v_a record; v_wallet numeric; v_num numeric;
BEGIN
  IF public.sahl_import_mode() THEN RETURN NEW; END IF;
  -- 0357: the moves of a shared-wallet count between branches
  IF NEW.category = 'transfer' AND coalesce(current_setting('app.shared_wallet_move', true), '') = '1' THEN RETURN NEW; END IF;
  IF NEW.category = 'رصيد افتتاحي'
     AND COALESCE(current_setting('app.opening_reversal', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  IF NEW.category = 'تصحيح قيد عكسي'
     AND COALESCE(current_setting('app.treasury_correction_override', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  IF NEW.category = 'إلغاء سند'
     AND COALESCE(current_setting('app.voucher_cancel_reversal', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  -- 0139: a virtual vessel («خصومات / عروض الشركات») is not money in hand and may go below zero
  IF NEW.type = 'expense' AND EXISTS (SELECT 1 FROM public.transfer_fees f
       WHERE f.tenant_id = NEW.tenant_id AND f.payment_method = v_pm AND f.kind = 'virtual') THEN
    RETURN NEW;
  END IF;
  IF NEW.type <> 'expense' THEN RETURN NEW; END IF;

  v_label := CASE v_pm
    WHEN 'cash' THEN 'النقدي' WHEN 'instapay' THEN 'انستاباي' WHEN 'bank' THEN 'الحساب البنكي'
    WHEN 'bank_transfer' THEN 'التحويل البنكي' WHEN 'vodafone' THEN 'فودافون كاش' WHEN 'wallet' THEN 'المحفظة'
    WHEN 'paymob' THEN 'PayMob' ELSE v_pm END;
  v_shared := public._shared_methods(NEW.tenant_id);

  -- 0363: a shared wallet is one balance for every branch
  IF v_pm <> 'cash' AND v_pm = ANY (v_shared) THEN
    v_acc := NEW.vessel_account_id;
    IF v_acc IS NULL THEN v_acc := public.vessel_account_of(NEW.tenant_id, v_pm, NEW.transfer_from_account); END IF;
    IF v_acc IS NULL THEN v_acc := public.vessel_account_of(NEW.tenant_id, v_pm, NEW.transfer_to_account); END IF;
    IF v_acc IS NOT NULL THEN
      SELECT a.branch_id, a.holder_name, a.account_number INTO v_a FROM public.vessel_accounts a WHERE a.id = v_acc;
    END IF;
    IF v_acc IS NULL OR v_a.branch_id IS NULL THEN
      v_wallet := public._spendable(NEW.tenant_id, NEW.branch_id, v_pm);
      IF v_wallet < NEW.amount THEN
        RAISE EXCEPTION 'رصيد % (محفظة مشتركة بين كل الفروع) غير كافٍ — المتاح % ج.م والمطلوب % ج.م.',
          v_label, round(v_wallet, 2), NEW.amount USING ERRCODE = 'check_violation';
      END IF;
      IF v_acc IS NOT NULL THEN
        v_num := public._vessel_number_balance(v_acc);
        IF v_num < NEW.amount THEN
          RAISE EXCEPTION 'رصيد الرقم «% — %» غير كافٍ — فيه % ج.م والمطلوب % ج.م. اختر رقمًا آخر من نفس الوعاء.',
            v_a.holder_name, v_a.account_number, round(v_num, 2), NEW.amount USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      RETURN NEW;
    END IF;
  END IF;

  -- cash and dedicated numbers: the branch's own money (the shared wallets are left out of the branch total)
  SELECT COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END), 0)
    INTO v_balance FROM public.treasury t LEFT JOIN public.vessel_accounts a ON a.id = t.vessel_account_id
   WHERE t.branch_id = NEW.branch_id
     AND NOT (COALESCE(NULLIF(t.payment_method, ''), 'cash') = ANY (v_shared) AND (t.vessel_account_id IS NULL OR a.branch_id IS NULL));
  IF v_balance < NEW.amount THEN
    RAISE EXCEPTION 'رصيد الخزنة غير كافٍ — الرصيد الحالي: % جنيه', v_balance USING ERRCODE = 'check_violation';
  END IF;
  SELECT COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE -amount END), 0)
    INTO v_method_balance FROM public.treasury
    WHERE branch_id = NEW.branch_id AND COALESCE(NULLIF(payment_method, ''), 'cash') = v_pm;
  IF v_method_balance < NEW.amount THEN
    RAISE EXCEPTION 'رصيد % غير كافٍ — المتاح % جنيه والمطلوب % جنيه. اختر وسيلة دفع أخرى أو حوّل رصيدًا لهذه الوسيلة أولًا.',
      v_label, v_method_balance, NEW.amount USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END; $function$;
REVOKE ALL ON FUNCTION public.check_treasury_balance() FROM PUBLIC, anon, authenticated;

-- per method: shared?, what the branch may pay now, and its own book part
CREATE OR REPLACE FUNCTION public.branch_spendable(p_branch uuid)
RETURNS TABLE(payment_method text, shared boolean, spendable numeric, branch_part numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_t uuid; v_sh text[]; v_hm text[] := public.my_hidden_methods();
BEGIN
  PERFORM public.assert_read_access(p_branch, NULL);
  SELECT b.tenant_id INTO v_t FROM public.branches b WHERE b.id = p_branch;
  IF v_t IS NULL THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  v_sh := public._shared_methods(v_t);
  RETURN QUERY
  WITH pms AS (
    SELECT 'cash'::text AS pm
    UNION SELECT DISTINCT coalesce(nullif(t.payment_method, ''), 'cash') FROM public.treasury t WHERE t.tenant_id = v_t
    UNION SELECT DISTINCT a.payment_method FROM public.vessel_accounts a WHERE a.tenant_id = v_t),
  own AS (
    SELECT coalesce(nullif(t.payment_method, ''), 'cash') AS pm,
           sum(CASE WHEN t.type::text = 'income' THEN t.amount ELSE -t.amount END) AS v
      FROM public.treasury t WHERE t.branch_id = p_branch GROUP BY 1)
  SELECT p.pm, p.pm = ANY (v_sh),
         round(CASE WHEN p.pm = ANY (v_sh) THEN public._spendable(v_t, p_branch, p.pm) ELSE coalesce(o.v, 0) END, 2),
         round(coalesce(o.v, 0), 2)
    FROM pms p LEFT JOIN own o ON o.pm = p.pm
   WHERE NOT (p.pm = ANY (v_hm))
   ORDER BY 1;
END $function$;
REVOKE ALL ON FUNCTION public.branch_spendable(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.branch_spendable(uuid) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note)
VALUES ('branch_spendable', '0363', 'per method: shared wallet or own balance the branch may pay from')
ON CONFLICT (function_name) DO NOTHING;
