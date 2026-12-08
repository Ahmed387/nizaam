-- 0339 (owner «نفذ» 2026-12-08): a vessel NUMBER is shared by every branch or dedicated to one branch.
--   * vessel_accounts.branch_id: NULL = «مشترك لكل الفروع» (one wallet, every branch sees its whole balance and its last
--     movement live), a branch = «مخصص لفرع» (only that branch sees / uses it). The nine numbers that exist start shared.
--     A new number must say which (the settings form refuses to save without the choice). Old rows are never moved:
--     movements of other branches already on a number that becomes dedicated stay where they are (owner answer 1).
--   * Nothing moves between branches and no book changes: every movement stays in its own branch's till and books.
--   * Server: a NEW till row on a number dedicated to another branch is refused (reversals / cancels / import mode pass).
--   * vessel_account_last_moves(ids, from, to): per number its scope, its LAST movement in the whole company (branch, day,
--     time, signed amount, who) and its in / out / fees in the period in every branch — read by every branch, so it is
--     SECURITY DEFINER and returns no document, party or note.

-- 1) the scope
ALTER TABLE public.vessel_accounts ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES public.branches(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.vessel_accounts.branch_id IS 'NULL = shared by every branch (one wallet); a branch = dedicated to that branch only (0339)';

CREATE OR REPLACE FUNCTION public.a0_guard_vessel_account_branch()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.branch_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.branches b WHERE b.id = NEW.branch_id AND b.tenant_id = NEW.tenant_id AND NOT coalesce(b.is_system, false)) THEN
    RAISE EXCEPTION 'الفرع المختار ليس من فروع الشركة' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS a0_guard_vessel_account_branch ON public.vessel_accounts;
CREATE TRIGGER a0_guard_vessel_account_branch BEFORE INSERT OR UPDATE OF branch_id ON public.vessel_accounts
  FOR EACH ROW EXECUTE FUNCTION public.a0_guard_vessel_account_branch();

-- 2) a dedicated number is used only by its branch (runs after zz_treasury_vessel_account filled vessel_account_id)
CREATE OR REPLACE FUNCTION public.trg_treasury_account_branch()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_b uuid; v_name text;
BEGIN
  IF NEW.vessel_account_id IS NULL OR auth.uid() IS NULL OR public.sahl_import_mode() THEN RETURN NEW; END IF;
  IF NEW.category IN ('إلغاء سند', 'return_cancel', 'purchase_return_cancel', 'sales_refund', 'payment_edit_reversal', 'payment_in_void',
                      'payment_out_void', 'fee_void', 'تصحيح قيد عكسي', 'partner_cancel', 'vessel_transfer_cancel', 'transfer_back')
     OR NEW.category ILIKE '%cancel%' OR NEW.category ILIKE '%reversal%' OR NEW.category ILIKE '%void%' THEN
    RETURN NEW;
  END IF;
  SELECT a.branch_id, a.holder_name || ' ' || a.account_number INTO v_b, v_name FROM public.vessel_accounts a WHERE a.id = NEW.vessel_account_id;
  IF v_b IS NOT NULL AND v_b IS DISTINCT FROM NEW.branch_id THEN
    RAISE EXCEPTION 'الرقم % مخصص لفرع % — اختر رقمًا مشتركًا أو مخصصًا لهذا الفرع', v_name, public.tr_branch(v_b) USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS zzz_guard_treasury_account_branch ON public.treasury;
CREATE TRIGGER zzz_guard_treasury_account_branch BEFORE INSERT ON public.treasury
  FOR EACH ROW EXECUTE FUNCTION public.trg_treasury_account_branch();

-- 3) scope + last movement of each number + what it did in the period, company-wide
CREATE OR REPLACE FUNCTION public.vessel_account_last_moves(p_ids uuid[] DEFAULT NULL, p_from date DEFAULT NULL, p_to date DEFAULT NULL)
RETURNS TABLE(id uuid, scope_branch_id uuid, scope_branch_name text, last_branch_id uuid, last_branch_name text,
              last_date date, last_at timestamptz, last_amount numeric, last_user text,
              period_in numeric, period_out numeric, period_fee numeric, fee_count integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_t uuid;
BEGIN
  v_t := public.assert_company_access(NULL);
  RETURN QUERY
  SELECT a.id, a.branch_id, CASE WHEN a.branch_id IS NULL THEN NULL ELSE public.tr_branch(a.branch_id) END,
         l.branch_id, CASE WHEN l.branch_id IS NULL THEN NULL ELSE public.tr_branch(l.branch_id) END,
         l.transaction_date, l.created_at,
         CASE WHEN l.id IS NULL THEN NULL WHEN l.type::text = 'income' THEN l.amount ELSE -l.amount END,
         CASE WHEN l.id IS NULL THEN NULL ELSE public.tr_person(l.created_by) END,
         coalesce(p.p_in, 0), coalesce(p.p_out, 0), coalesce(p.p_fee, 0), coalesce(p.p_fees, 0)
    FROM public.vessel_accounts a
    LEFT JOIN LATERAL (
      SELECT t.id, t.branch_id, t.transaction_date, t.created_at, t.type, t.amount, t.created_by
        FROM public.treasury t
       WHERE t.vessel_account_id = a.id AND NOT coalesce(t.is_fee, false)
         AND t.category IS DISTINCT FROM 'إلغاء سند' AND NOT public._treasury_is_cancelled(t.id)
       ORDER BY t.created_at DESC, t.id DESC LIMIT 1) l ON true
    LEFT JOIN LATERAL (
      -- same rule as the branch card: every till row of the number in the period, fees apart (an income fee row = −)
      SELECT sum(t.amount) FILTER (WHERE NOT coalesce(t.is_fee, false) AND t.type::text = 'income') AS p_in,
             sum(t.amount) FILTER (WHERE NOT coalesce(t.is_fee, false) AND t.type::text <> 'income') AS p_out,
             sum(CASE WHEN t.type::text = 'income' THEN -t.amount ELSE t.amount END) FILTER (WHERE coalesce(t.is_fee, false)) AS p_fee,
             sum(CASE WHEN t.type::text = 'income' THEN -1 ELSE 1 END) FILTER (WHERE coalesce(t.is_fee, false))::int AS p_fees
        FROM public.treasury t
       WHERE t.vessel_account_id = a.id
         AND (p_from IS NULL OR t.transaction_date >= p_from) AND (p_to IS NULL OR t.transaction_date <= p_to)) p ON true
   WHERE a.tenant_id = v_t AND (p_ids IS NULL OR a.id = ANY (p_ids));
END $function$;
REVOKE ALL ON FUNCTION public.vessel_account_last_moves(uuid[], date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vessel_account_last_moves(uuid[], date, date) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('vessel_account_last_moves', '0339', 'per vessel number: shared / dedicated branch, its last movement and its period in / out / fees company-wide (branch, day, time, amount, who); read only, own company')
ON CONFLICT (function_name) DO NOTHING;

REVOKE ALL ON FUNCTION public.trg_treasury_account_branch() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.a0_guard_vessel_account_branch() FROM PUBLIC, anon, authenticated;
