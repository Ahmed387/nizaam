-- 0319 (owner 2026-12-03): «سحب شركاء» on a payment voucher.
--   * The category (system_key partner_withdrawal / GL 3200, and its sub-items) needs party type «شريك» and one of
--     the company's active partners — any employee who may write a payment voucher can do it.
--   * The money is booked as the partner's ADVANCE (partner_advances, Dr 1400 instead of 3200): it shows in his
--     «السلف» card and distribute_profits takes it back from his next profit share first.
--   * Cancelling the voucher (and so editing it, which is cancel + new) cancels the advance; refused once part of it
--     was already taken back from a profit share. The partner's «حد السلفة» (max_advance) still applies.
--   * «شريك» is refused on any other category.

-- 1. who the category needs
CREATE OR REPLACE FUNCTION public.voucher_category_party_rule(p_category uuid)
RETURNS text LANGUAGE sql STABLE SET search_path TO 'public' AS $function$
  WITH RECURSIVE c AS (
    SELECT id, parent_id, system_key, gl_account_code, 0 AS lvl FROM public.voucher_categories WHERE id = p_category
    UNION ALL
    SELECT p.id, p.parent_id, p.system_key, p.gl_account_code, c.lvl + 1 FROM public.voucher_categories p JOIN c ON p.id = c.parent_id WHERE c.lvl < 5
  )
  SELECT r FROM (
    SELECT lvl, CASE WHEN gl_account_code = '1200' THEN 'customer'
                     WHEN gl_account_code = '2100' THEN 'supplier'
                     WHEN system_key IN ('salary', 'advance', 'advance_repayment') OR gl_account_code IN ('1450', '5200') THEN 'employee'
                     WHEN system_key = 'partner_withdrawal' OR gl_account_code = '3200' THEN 'partner'   -- 0319
                END AS r
      FROM c) x
   WHERE r IS NOT NULL ORDER BY lvl LIMIT 1
$function$;

-- 2. the guard
CREATE OR REPLACE FUNCTION public.guard_voucher_category_party()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE r text; v_cat text;
BEGIN
  IF public.sahl_import_mode() OR coalesce(current_setting('app.settlement_op', true), '') = '1' THEN RETURN NEW; END IF;
  IF NEW.source IS DISTINCT FROM 'manual' OR coalesce(NEW.status::text, 'active') <> 'active' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.category_id IS NOT DISTINCT FROM OLD.category_id AND NEW.party_type IS NOT DISTINCT FROM OLD.party_type
     AND NEW.party_id IS NOT DISTINCT FROM OLD.party_id THEN
    RETURN NEW;
  END IF;
  r := public.voucher_category_party_rule(NEW.category_id);
  SELECT name INTO v_cat FROM public.voucher_categories WHERE id = NEW.category_id;
  -- 0319: «شريك» belongs to «سحب شركاء» only
  IF NEW.party_type::text = 'partner' AND r IS DISTINCT FROM 'partner' THEN
    RAISE EXCEPTION 'نوع الجهة «شريك» لتصنيف «سحب شركاء» بس — التصنيف «%» مينفعش عليه شريك', v_cat USING ERRCODE = 'check_violation';
  END IF;
  IF r IS NULL THEN RETURN NEW; END IF;
  IF r IN ('customer', 'supplier') THEN
    IF NEW.party_id IS NULL OR NEW.party_type::text IS DISTINCT FROM r THEN
      RAISE EXCEPTION 'التصنيف «%» لازم تختار له %', v_cat, CASE r WHEN 'customer' THEN 'العميل' ELSE 'المورد' END USING ERRCODE = 'check_violation';
    END IF;
  ELSIF r = 'partner' THEN   -- 0319
    IF NEW.type::text <> 'payment' OR NEW.party_id IS NULL OR NEW.party_type::text IS DISTINCT FROM 'partner'
       OR NOT EXISTS (SELECT 1 FROM public.equity_partners p WHERE p.id = NEW.party_id AND p.tenant_id = NEW.tenant_id AND coalesce(p.is_active, true)) THEN
      RAISE EXCEPTION 'التصنيف «%» لازم تختار الشريك من الشركاء', v_cat USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.party_id IS NULL OR NEW.party_type::text IS DISTINCT FROM 'employee'
        OR NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.id = NEW.party_id AND e.tenant_id = NEW.tenant_id AND coalesce(e.is_active, true)) THEN
    RAISE EXCEPTION 'التصنيف «%» لازم تختار الموظف من الموظفين الشغالين', v_cat USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $function$;

-- 3. the voucher makes / cancels the partner's advance
CREATE OR REPLACE FUNCTION public.voucher_partner_advance_link()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE p public.equity_partners%ROWTYPE; a record; v_open numeric;
BEGIN
  IF public.sahl_import_mode() THEN RETURN NEW; END IF;
  IF NEW.source IS DISTINCT FROM 'manual' OR NEW.type::text <> 'payment' OR NEW.party_type::text IS DISTINCT FROM 'partner'
     OR NEW.party_id IS NULL OR public.voucher_category_party_rule(NEW.category_id) IS DISTINCT FROM 'partner' THEN
    RETURN NEW;
  END IF;
  IF NEW.status::text = 'active' AND (TG_OP = 'INSERT' OR OLD.status::text IS DISTINCT FROM 'active') THEN
    SELECT * INTO p FROM public.equity_partners WHERE id = NEW.party_id AND tenant_id = NEW.tenant_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'الشريك غير موجود' USING ERRCODE = 'check_violation'; END IF;
    SELECT coalesce(sum(remaining_amount), 0) INTO v_open FROM public.partner_advances
     WHERE partner_id = p.id AND status IN ('active', 'partially_paid');
    IF p.max_advance IS NOT NULL AND v_open + NEW.amount > p.max_advance + 0.005 THEN
      RAISE EXCEPTION 'حد السلفة لـ % هو % — عليه دلوقتي %، والسند ده هيعمل سلفة %', p.name, p.max_advance, round(v_open, 2), NEW.amount
        USING ERRCODE = 'check_violation';
    END IF;
    PERFORM set_config('app.partner_money', '1', true);   -- the voucher's own journal books 1400 (post_voucher_journal)
    INSERT INTO public.partner_advances (tenant_id, partner_id, amount, remaining_amount, advance_date, installments_count, monthly_deduction,
                                         status, reason, created_by, treasury_id)
    VALUES (NEW.tenant_id, p.id, NEW.amount, NEW.amount, NEW.voucher_date, 1, NEW.amount, 'active',
            'سحب شركاء — سند ' || NEW.voucher_number || coalesce(' — ' || nullif(btrim(NEW.description), ''), ''),
            coalesce(NEW.created_by, auth.uid()), NEW.treasury_id);
    PERFORM set_config('app.partner_money', '', true);
  ELSIF TG_OP = 'UPDATE' AND NEW.status::text = 'cancelled' AND OLD.status::text = 'active' THEN
    FOR a IN SELECT id, amount, remaining_amount FROM public.partner_advances
              WHERE treasury_id = NEW.treasury_id AND partner_id = NEW.party_id AND status <> 'cancelled' FOR UPDATE LOOP
      IF round(a.remaining_amount, 2) < round(a.amount, 2) THEN
        RAISE EXCEPTION 'السلفة دي اتخصم منها % من توزيع الأرباح — مينفعش تلغي السند', round(a.amount - a.remaining_amount, 2)
          USING ERRCODE = 'check_violation';
      END IF;
      UPDATE public.partner_advances SET status = 'cancelled', remaining_amount = 0 WHERE id = a.id;
    END LOOP;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.voucher_partner_advance_link() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zy_voucher_partner_advance_link ON public.vouchers;
CREATE TRIGGER zy_voucher_partner_advance_link AFTER INSERT OR UPDATE OF status ON public.vouchers
  FOR EACH ROW EXECUTE FUNCTION public.voucher_partner_advance_link();

-- 4. the journal: Dr 1400 (advance) instead of the category's 3200
DO $j$
DECLARE d text := pg_get_functiondef('public.post_voucher_journal(uuid)'::regprocedure);
  a text := '  SELECT gl_account_code INTO v_cat_code FROM public.voucher_categories WHERE id = v.category_id;';
  b text := '  SELECT gl_account_code INTO v_cat_code FROM public.voucher_categories WHERE id = v.category_id;
  -- 0319: «سحب شركاء» on a partner = his advance, taken back from his next profit share
  IF v.type = ''payment'' AND v.party_type::text = ''partner'' AND public.voucher_category_party_rule(v.category_id) = ''partner'' THEN
    v_cat_code := ''1400'';
  END IF;';
BEGIN
  IF position('0319' IN d) > 0 THEN RETURN; END IF;
  IF position(a IN d) = 0 THEN RAISE EXCEPTION '0319: post_voucher_journal is not the expected version'; END IF;
  EXECUTE replace(d, a, b);
END $j$;

-- 5. the partner names for the voucher form (an employee cannot read equity_partners)
CREATE OR REPLACE FUNCTION public.voucher_partner_options()
RETURNS TABLE(id uuid, name text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT p.id, p.name FROM public.equity_partners p
   WHERE auth.uid() IS NOT NULL AND p.tenant_id = public.current_tenant_id() AND coalesce(p.is_active, true)
   ORDER BY p.name
$function$;
REVOKE ALL ON FUNCTION public.voucher_partner_options() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.voucher_partner_options() TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('voucher_partner_options', '0319', 'names of the active partners for a «سحب شركاء» payment voucher (no money figures)')
ON CONFLICT DO NOTHING;

DO $chk$
BEGIN
  IF EXISTS (SELECT 1 FROM public.security_exposed_definer_functions()) THEN RAISE EXCEPTION '0319: exposed'; END IF;
END $chk$;
