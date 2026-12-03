-- 0313 — a cancelled voucher leaves the vessel number as if it never happened (owner 2026-12-03 «طبق»: InstaPay
--        RV-7834 9,999.96 cancelled «تسجيل خطأ» but the number احمد ناصر 01018232539 kept it, the limit did not come
--        back and «دخل / خرج» counted it twice).
-- Why: `till_cancel_on_original_date` wrote the reversal row WITHOUT the number (vessel_account_id / transfer_*), so
--   the number kept the cancelled movement and the reversal landed on «من غير حساب»; `vessel_account_sent` (the
--   limit) counted a cancelled send; a voucher's fee (system voucher `voucher_fee`) stayed when its voucher was cancelled.
-- What:
--   1. the reversal row carries the original's number and transfer accounts;
--   2. the limit: a cancelled send and the reversal rows are not «sent» (vessel_account_sent / vessel_account_usage),
--      and a reversal is never stopped by the limit trigger;
--   3. cancelling a manual voucher cancels its fee voucher too, on its own day — unless the owner says the bank really
--      took the fee (`cancel_voucher_ex(.., p_keep_fee => true)`);
--   4. `voucher_cancel_preview(voucher)`: what the cancel will do (number balance before → after, limit used today /
--      this month before → after, the fee), shown before «تأكيد الإلغاء»;
--   5. the one old reversal without its number (RV-7834's) gets it.
-- Tills, books and every vessel total are unchanged (the reversal amount / day / vessel do not move).

-- 1) the reversal row carries the number
DO $p1$
DECLARE d text := pg_get_functiondef('public.till_cancel_on_original_date(uuid,text)'::regprocedure);
BEGIN
  IF position('t.vessel_account_id, t.transfer_to_account' IN d) > 0 THEN RETURN; END IF;
  IF (SELECT count(*) FROM regexp_matches(d, 'payment_method, reference_number, is_fee, transaction_date, created_at\)', 'g')) <> 1
     OR (SELECT count(*) FROM regexp_matches(d, 'COALESCE\(t\.is_fee, false\), v_day, v_ts\)', 'g')) <> 1 THEN
    RAISE EXCEPTION '0313: till_cancel_on_original_date is not the expected version';
  END IF;
  d := replace(d, 'payment_method, reference_number, is_fee, transaction_date, created_at)',
                  'payment_method, reference_number, is_fee, transaction_date, created_at,
                        vessel_account_id, transfer_to_account, transfer_from_account)');
  d := replace(d, 'COALESCE(t.is_fee, false), v_day, v_ts)',
                  'COALESCE(t.is_fee, false), v_day, v_ts, t.vessel_account_id, t.transfer_to_account, t.transfer_from_account)');
  EXECUTE d;
END $p1$;

-- 2a) the limit trigger never stops a cancellation
DO $p2$
DECLARE d text := pg_get_functiondef('public.trg_treasury_account_limit()'::regprocedure);
  a text := 'IF NEW.vessel_account_id IS NULL OR NEW.type <> ''expense'' OR coalesce(NEW.is_fee, false) THEN RETURN NEW; END IF;';
BEGIN
  IF position('إلغاء سند' IN d) > 0 THEN RETURN; END IF;
  IF (SELECT count(*) FROM regexp_matches(d, 'OR coalesce\(NEW\.is_fee, false\) THEN RETURN NEW; END IF;', 'g')) <> 1 THEN
    RAISE EXCEPTION '0313: trg_treasury_account_limit is not the expected version';
  END IF;
  d := replace(d, a, 'IF NEW.vessel_account_id IS NULL OR NEW.type <> ''expense'' OR coalesce(NEW.is_fee, false)
     OR NEW.category = ''إلغاء سند'' THEN RETURN NEW; END IF;');
  EXECUTE d;
END $p2$;

-- 2b) a movement that was cancelled (its voucher cancelled, or a reversal points at it)
CREATE OR REPLACE FUNCTION public._treasury_is_cancelled(p_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public' AS $f$
  SELECT EXISTS (SELECT 1 FROM vouchers v WHERE v.treasury_id = p_id AND v.status = 'cancelled')
      OR EXISTS (SELECT 1 FROM treasury r WHERE r.reference_id = p_id AND r.category = 'إلغاء سند')
$f$;
REVOKE ALL ON FUNCTION public._treasury_is_cancelled(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.vessel_account_sent(p_account uuid, p_from date, p_to date)
 RETURNS numeric LANGUAGE sql STABLE SET search_path TO 'public' AS $function$
  SELECT coalesce(sum(t.amount), 0) FROM treasury t
   WHERE t.vessel_account_id = p_account AND t.type = 'expense' AND NOT coalesce(t.is_fee, false)
     AND t.category IS DISTINCT FROM 'إلغاء سند'
     AND t.transaction_date BETWEEN p_from AND p_to
     AND NOT public._treasury_is_cancelled(t.id)
$function$;

CREATE OR REPLACE FUNCTION public.vessel_account_usage(p_ids uuid[] DEFAULT NULL)
 RETURNS TABLE (id uuid, payment_method text, holder_name text, account_number text, is_active boolean,
                daily_limit numeric, monthly_limit numeric, sent_today numeric, sent_month numeric, balance numeric,
                sent_count_today integer, last_sent_at timestamptz)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_t uuid; v_day date := public.cairo_today(); v_m0 date := date_trunc('month', public.cairo_today())::date;
BEGIN
  v_t := public.assert_company_access(NULL);
  RETURN QUERY
  SELECT a.id, a.payment_method, a.holder_name, a.account_number, a.is_active, a.daily_limit, a.monthly_limit,
         vessel_account_sent(a.id, v_day, v_day),
         vessel_account_sent(a.id, v_m0, (v_m0 + interval '1 month' - interval '1 day')::date),
         public._vessel_account_balance(a.id, NULL),
         (SELECT count(*)::int FROM treasury t WHERE t.vessel_account_id = a.id AND t.type = 'expense'
             AND NOT coalesce(t.is_fee, false) AND t.transaction_date = v_day
             AND t.category IS DISTINCT FROM 'إلغاء سند' AND NOT public._treasury_is_cancelled(t.id)),
         (SELECT max(t.created_at) FROM treasury t WHERE t.vessel_account_id = a.id AND t.type = 'expense'
             AND NOT coalesce(t.is_fee, false) AND t.category IS DISTINCT FROM 'إلغاء سند' AND NOT public._treasury_is_cancelled(t.id))
    FROM vessel_accounts a
   WHERE a.tenant_id = v_t AND (p_ids IS NULL OR a.id = ANY (p_ids))
   ORDER BY a.payment_method, a.sort_order, a.holder_name;
END $$;

-- 3) a manual voucher's fee goes with it (unless app.keep_voucher_fee = '1')
DO $p3$
DECLARE d text := pg_get_functiondef('public.cancel_voucher(uuid,text)'::regprocedure);
  a text := '  IF v.treasury_id IS NOT NULL AND EXISTS (SELECT 1 FROM treasury WHERE id = v.treasury_id) THEN
    PERFORM public.till_cancel_on_original_date(v.treasury_id, p_reason);
  ELSE';
BEGIN
  IF position('app.keep_voucher_fee' IN d) > 0 THEN RETURN; END IF;
  IF (SELECT count(*) FROM regexp_matches(d, 'PERFORM public\.till_cancel_on_original_date\(v\.treasury_id, p_reason\);\n  ELSE', 'g')) <> 1 THEN
    RAISE EXCEPTION '0313: cancel_voucher is not the expected version';
  END IF;
  d := replace(d, a, '  IF v.treasury_id IS NOT NULL AND EXISTS (SELECT 1 FROM treasury WHERE id = v.treasury_id) THEN
    PERFORM public.till_cancel_on_original_date(v.treasury_id, p_reason);
    -- 0313: its fee voucher goes with it, on its own day, unless the bank really took the fee
    IF COALESCE(current_setting(''app.keep_voucher_fee'', true), '''') <> ''1'' THEN
      PERFORM public.till_cancel_on_original_date(fv.treasury_id, p_reason || '' — عمولة السند '' || v.voucher_number)
         FROM vouchers fv
        WHERE fv.source_type = ''voucher_fee'' AND fv.source_id = v.id AND fv.status = ''active'' AND fv.treasury_id IS NOT NULL;
    END IF;
  ELSE');
  EXECUTE d;
END $p3$;

CREATE OR REPLACE FUNCTION public.cancel_voucher_ex(p_voucher_id uuid, p_reason text, p_keep_fee boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  PERFORM set_config('app.keep_voucher_fee', CASE WHEN coalesce(p_keep_fee, false) THEN '1' ELSE '0' END, true);
  PERFORM public.cancel_voucher(p_voucher_id, p_reason);   -- every guard of cancel_voucher runs here
  PERFORM set_config('app.keep_voucher_fee', '0', true);
END $f$;

-- 4) what the cancel will do — read only
CREATE OR REPLACE FUNCTION public.voucher_cancel_preview(p_voucher_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v vouchers%ROWTYPE; t treasury%ROWTYPE; a vessel_accounts%ROWTYPE; fv vouchers%ROWTYPE; v_day date := public.cairo_today();
  v_m0 date := date_trunc('month', public.cairo_today())::date; v_eff numeric; v_bal numeric; v_sd numeric; v_sm numeric;
  v_send boolean; v_link jsonb; v_acc jsonb := NULL; v_fee jsonb := NULL;
BEGIN
  SELECT * INTO v FROM vouchers WHERE id = p_voucher_id;
  IF NOT FOUND OR v.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN RAISE EXCEPTION 'السند غير موجود'; END IF;
  PERFORM public.assert_read_access(v.branch_id, NULL);
  SELECT * INTO t FROM treasury WHERE id = v.treasury_id;
  IF FOUND THEN
    v_link := public.voucher_payment_link(t.id);
    IF t.vessel_account_id IS NOT NULL THEN
      SELECT * INTO a FROM vessel_accounts WHERE id = t.vessel_account_id;
      v_eff := CASE WHEN t.type = 'income' THEN -t.amount ELSE t.amount END;  -- what the cancel does to the number
      v_bal := public._vessel_account_balance(a.id, v.branch_id);
      v_send := t.type = 'expense' AND NOT coalesce(t.is_fee, false);
      v_sd := vessel_account_sent(a.id, v_day, v_day);
      v_sm := vessel_account_sent(a.id, v_m0, (v_m0 + interval '1 month' - interval '1 day')::date);
      v_acc := jsonb_build_object('holder', a.holder_name, 'number', a.account_number,
        'balance_before', v_bal, 'balance_after', round(v_bal + v_eff, 2),
        'is_send', v_send, 'daily_limit', a.daily_limit, 'monthly_limit', a.monthly_limit,
        'sent_today_before', v_sd, 'sent_today_after', CASE WHEN v_send AND t.transaction_date = v_day THEN round(v_sd - t.amount, 2) ELSE v_sd END,
        'sent_month_before', v_sm, 'sent_month_after', CASE WHEN v_send AND t.transaction_date BETWEEN v_m0 AND (v_m0 + interval '1 month' - interval '1 day')::date THEN round(v_sm - t.amount, 2) ELSE v_sm END);
    END IF;
  END IF;
  SELECT * INTO fv FROM vouchers WHERE source_type = 'voucher_fee' AND source_id = v.id AND status = 'active' LIMIT 1;
  IF FOUND THEN v_fee := jsonb_build_object('voucher_number', fv.voucher_number, 'amount', fv.amount); END IF;
  RETURN jsonb_build_object('voucher_number', v.voucher_number, 'type', v.type, 'amount', v.amount, 'status', v.status,
    'payment_method', t.payment_method, 'day', t.transaction_date, 'account', v_acc, 'fee', v_fee,
    'kind', coalesce(v_link->>'kind', 'plain'), 'blocked', CASE WHEN v_link->>'kind' = 'blocked' THEN v_link->>'message' END);
END $f$;

REVOKE ALL ON FUNCTION public.cancel_voucher_ex(uuid, text, boolean), public.voucher_cancel_preview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_voucher_ex(uuid, text, boolean), public.voucher_cancel_preview(uuid) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('cancel_voucher_ex', '0313', 'cancel_voucher + keep / cancel its fee (all guards of cancel_voucher)'),
  ('voucher_cancel_preview', '0313', 'read only: what cancelling a voucher does to its number / limit / fee')
ON CONFLICT DO NOTHING;

-- 5) the old reversal rows without their number get it (only RV-7834's on 2026-12-03). The number trigger runs on this
--    update and finds the same number from the copied transfer text (a trigger cannot be switched off here: the till
--    has pending deferred events in the same transaction).
UPDATE public.treasury r
   SET vessel_account_id = o.vessel_account_id, transfer_to_account = o.transfer_to_account, transfer_from_account = o.transfer_from_account
  FROM public.treasury o
 WHERE r.category = 'إلغاء سند' AND r.vessel_account_id IS NULL AND o.vessel_account_id IS NOT NULL
   AND o.payment_method = r.payment_method
   AND o.id = coalesce((SELECT v.treasury_id FROM public.vouchers v WHERE v.id = r.reference_id), r.reference_id);

DO $chk$
BEGIN
  IF EXISTS (SELECT 1 FROM public.security_exposed_definer_functions()) THEN RAISE EXCEPTION '0313: exposed'; END IF;
END $chk$;
