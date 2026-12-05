-- 0329 (owner «نفذ» 2026-12-05 «الأوعية كل أول شهر بتترست … ليمت … افتتاحي … من صفحة الرصيد الافتتاحي»، «ليمت استلام — ضيفها»):
--  * every vessel number (vessel_accounts) gets RECEIVING limits too: daily_receive_limit / monthly_receive_limit (NULL = open),
--    next to the sending ones (0246). Both restart by themselves: the day at midnight, the month on the 1st (calendar month).
--  * «اتصرف من الليمت قبل السيستم» — vessel_account_limit_marks(account, month, kind send|receive): used_before = what the
--    number had already sent / received this month before it was used in the system; counted on top of the rows, this month only.
--  * «تصفير الليمت» (owner): reset_at = now and used_before = 0 → from that moment until the end of the month (and day) only
--    later rows count (the provider reset or raised it, a new line).
--  * trg_treasury_account_limit checks both sides: an expense row (send) and an income row (receive) — fees, reversals,
--    cancelled rows and a transfer between two accounts of the same number never count.
--  * vessel_account_usage returns what each side used today / this month (incl. used_before and the reset) and the limits.
--  * save_vessel_account_limits(rows) / reset_vessel_account_limit(account, kind) — company owner only, from
--    «الأرصدة الافتتاحية ← أرصدة الأوعية بالأرقام». Nothing here moves money, the till or the books.

ALTER TABLE public.vessel_accounts ADD COLUMN IF NOT EXISTS daily_receive_limit numeric CHECK (daily_receive_limit IS NULL OR daily_receive_limit >= 0);
ALTER TABLE public.vessel_accounts ADD COLUMN IF NOT EXISTS monthly_receive_limit numeric CHECK (monthly_receive_limit IS NULL OR monthly_receive_limit >= 0);

CREATE TABLE IF NOT EXISTS public.vessel_account_limit_marks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.vessel_accounts(id) ON DELETE CASCADE,
  month date NOT NULL CHECK (month = date_trunc('month', month)::date),
  kind text NOT NULL CHECK (kind IN ('send', 'receive')),
  used_before numeric NOT NULL DEFAULT 0 CHECK (used_before >= 0),
  reset_at timestamptz,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, month, kind)
);
ALTER TABLE public.vessel_account_limit_marks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS limit_marks_read ON public.vessel_account_limit_marks;
CREATE POLICY limit_marks_read ON public.vessel_account_limit_marks FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_tenant_id()));
REVOKE INSERT, UPDATE, DELETE ON public.vessel_account_limit_marks FROM anon, authenticated;
GRANT SELECT ON public.vessel_account_limit_marks TO authenticated;

-- what one number sent / received on a day and in that day's month (used_before + rows, after a reset)
CREATE OR REPLACE FUNCTION public.vessel_account_used(p_account uuid, p_kind text, p_day date)
RETURNS TABLE(day_used numeric, month_used numeric, used_before numeric, reset_at timestamptz)
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $function$
DECLARE v_m0 date := date_trunc('month', p_day)::date; v_mark record; v_type treasury_type;
BEGIN
  v_type := CASE WHEN p_kind = 'receive' THEN 'income'::treasury_type ELSE 'expense'::treasury_type END;
  SELECT m.used_before, m.reset_at INTO v_mark FROM public.vessel_account_limit_marks m
   WHERE m.account_id = p_account AND m.month = v_m0 AND m.kind = p_kind;
  RETURN QUERY
  SELECT coalesce(sum(t.amount) FILTER (WHERE t.transaction_date = p_day), 0),
         coalesce(v_mark.used_before, 0) + coalesce(sum(t.amount), 0),
         coalesce(v_mark.used_before, 0), v_mark.reset_at
    FROM public.treasury t
   WHERE t.vessel_account_id = p_account AND t.type = v_type AND NOT coalesce(t.is_fee, false)
     AND t.category IS DISTINCT FROM 'إلغاء سند'
     AND t.transaction_date BETWEEN v_m0 AND (v_m0 + interval '1 month' - interval '1 day')::date
     AND (v_mark.reset_at IS NULL OR t.moved_at > v_mark.reset_at)
     AND NOT public._treasury_is_cancelled(t.id)
     AND NOT (t.category = 'transfer' AND public.same_vessel_account(t.transfer_from_account, t.transfer_to_account));
END $function$;
REVOKE ALL ON FUNCTION public.vessel_account_used(uuid, text, date) FROM PUBLIC, anon, authenticated;

-- the limit check, both sides
CREATE OR REPLACE FUNCTION public.trg_treasury_account_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE a record; v_day date; u record; v_left numeric; v_kind text; v_dl numeric; v_ml numeric; v_word text;
BEGIN
  IF NEW.vessel_account_id IS NULL OR coalesce(NEW.is_fee, false) OR NEW.category = 'إلغاء سند' OR public.sahl_import_mode()
     OR (NEW.category = 'transfer' AND public.same_vessel_account(NEW.transfer_from_account, NEW.transfer_to_account)) THEN RETURN NEW; END IF;   -- 0317
  SELECT * INTO a FROM vessel_accounts WHERE id = NEW.vessel_account_id;
  v_kind := CASE WHEN NEW.type = 'expense' THEN 'send' ELSE 'receive' END;
  v_dl := CASE WHEN v_kind = 'send' THEN a.daily_limit ELSE a.daily_receive_limit END;
  v_ml := CASE WHEN v_kind = 'send' THEN a.monthly_limit ELSE a.monthly_receive_limit END;
  IF v_dl IS NULL AND v_ml IS NULL THEN RETURN NEW; END IF;
  v_day := coalesce(NEW.transaction_date, public.cairo_today());
  SELECT * INTO u FROM public.vessel_account_used(a.id, v_kind, v_day);
  v_left := least(coalesce(v_dl - u.day_used, 'Infinity'::numeric), coalesce(v_ml - u.month_used, 'Infinity'::numeric));
  IF NEW.amount > v_left + 0.001 THEN
    v_word := CASE WHEN v_kind = 'send' THEN 'أُرسل' ELSE 'استُلم' END;
    RAISE EXCEPTION '%', format('حساب «%s» (%s) سيتجاوز حد %s: %s%s — المسموح الآن %s ج.م',
      a.holder_name, a.account_number, CASE WHEN v_kind = 'send' THEN 'الإرسال' ELSE 'الاستلام' END,
      CASE WHEN v_dl IS NOT NULL THEN format('اليومي %s و%s %s يوم %s', v_dl, v_word, u.day_used, v_day) ELSE '' END,
      CASE WHEN v_ml IS NOT NULL THEN format('%sالشهري %s و%s %s', CASE WHEN v_dl IS NOT NULL THEN '، ' ELSE '' END, v_ml, v_word, u.month_used) ELSE '' END,
      round(greatest(v_left, 0), 2))
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.trg_treasury_account_limit() FROM PUBLIC, anon, authenticated;

-- usage: both sides
DROP FUNCTION IF EXISTS public.vessel_account_usage(uuid[]);
CREATE OR REPLACE FUNCTION public.vessel_account_usage(p_ids uuid[] DEFAULT NULL::uuid[])
RETURNS TABLE(id uuid, payment_method text, holder_name text, account_number text, is_active boolean, daily_limit numeric, monthly_limit numeric,
  sent_today numeric, sent_month numeric, balance numeric, sent_count_today integer, last_sent_at timestamp with time zone,
  daily_receive_limit numeric, monthly_receive_limit numeric, received_today numeric, received_month numeric,
  sent_before numeric, received_before numeric, send_reset_at timestamptz, receive_reset_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid; v_day date := public.cairo_today();
BEGIN
  v_t := public.assert_company_access(NULL);
  RETURN QUERY
  SELECT a.id, a.payment_method, a.holder_name, a.account_number, a.is_active, a.daily_limit, a.monthly_limit,
         s.day_used, s.month_used,
         public._vessel_account_balance(a.id, NULL),
         (SELECT count(*)::int FROM treasury t WHERE t.vessel_account_id = a.id AND t.type = 'expense'
             AND NOT coalesce(t.is_fee, false) AND t.transaction_date = v_day
             AND t.category IS DISTINCT FROM 'إلغاء سند' AND NOT public._treasury_is_cancelled(t.id)),
         (SELECT max(t.created_at) FROM treasury t WHERE t.vessel_account_id = a.id AND t.type = 'expense'
             AND NOT coalesce(t.is_fee, false) AND t.category IS DISTINCT FROM 'إلغاء سند' AND NOT public._treasury_is_cancelled(t.id)),
         a.daily_receive_limit, a.monthly_receive_limit, r.day_used, r.month_used,
         s.used_before, r.used_before, s.reset_at, r.reset_at
    FROM vessel_accounts a
    CROSS JOIN LATERAL public.vessel_account_used(a.id, 'send', v_day) s
    CROSS JOIN LATERAL public.vessel_account_used(a.id, 'receive', v_day) r
   WHERE a.tenant_id = v_t AND (p_ids IS NULL OR a.id = ANY (p_ids))
   ORDER BY a.payment_method, a.sort_order, a.holder_name;
END $function$;

-- the owner sets the limits and what was used before the system this month
CREATE OR REPLACE FUNCTION public.save_vessel_account_limits(p_rows jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid := public.current_tenant_id(); v_uid uuid := auth.uid(); r jsonb; v_id uuid; v_m0 date := date_trunc('month', public.cairo_today())::date;
  n int := 0; k text; v numeric;
BEGIN
  IF NOT public.is_owner(v_uid) THEN RAISE EXCEPTION 'حدود أرقام الأوعية لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_rows) <> 'array' THEN RAISE EXCEPTION 'البيانات غير صحيحة'; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    v_id := (r->>'id')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.vessel_accounts WHERE id = v_id AND tenant_id = v_t) THEN RAISE EXCEPTION 'الرقم غير موجود'; END IF;
    FOREACH k IN ARRAY ARRAY['daily_limit', 'monthly_limit', 'daily_receive_limit', 'monthly_receive_limit', 'sent_before', 'received_before'] LOOP
      IF r ? k AND jsonb_typeof(r->k) NOT IN ('null', 'number') THEN RAISE EXCEPTION 'قيمة غير صحيحة في %', k; END IF;
      IF r ? k AND jsonb_typeof(r->k) = 'number' AND (r->>k)::numeric < 0 THEN RAISE EXCEPTION 'الحدود والمبالغ لا تكون بالسالب'; END IF;
    END LOOP;
    UPDATE public.vessel_accounts SET
      daily_limit = CASE WHEN r ? 'daily_limit' THEN (r->>'daily_limit')::numeric ELSE daily_limit END,
      monthly_limit = CASE WHEN r ? 'monthly_limit' THEN (r->>'monthly_limit')::numeric ELSE monthly_limit END,
      daily_receive_limit = CASE WHEN r ? 'daily_receive_limit' THEN (r->>'daily_receive_limit')::numeric ELSE daily_receive_limit END,
      monthly_receive_limit = CASE WHEN r ? 'monthly_receive_limit' THEN (r->>'monthly_receive_limit')::numeric ELSE monthly_receive_limit END,
      updated_at = now()
     WHERE id = v_id;
    FOREACH k IN ARRAY ARRAY['send', 'receive'] LOOP
      IF r ? (CASE k WHEN 'send' THEN 'sent_before' ELSE 'received_before' END) THEN
        v := coalesce((r->>(CASE k WHEN 'send' THEN 'sent_before' ELSE 'received_before' END))::numeric, 0);
        INSERT INTO public.vessel_account_limit_marks (tenant_id, account_id, month, kind, used_before, updated_by)
        VALUES (v_t, v_id, v_m0, k, round(v, 2), v_uid)
        ON CONFLICT (account_id, month, kind) DO UPDATE SET used_before = excluded.used_before, updated_by = v_uid, updated_at = now();
      END IF;
    END LOOP;
    n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('rows', n, 'month', v_m0);
END $function$;

CREATE OR REPLACE FUNCTION public.reset_vessel_account_limit(p_account uuid, p_kind text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid := public.current_tenant_id(); v_uid uuid := auth.uid(); v_m0 date := date_trunc('month', public.cairo_today())::date; k text;
BEGIN
  IF NOT public.is_owner(v_uid) THEN RAISE EXCEPTION 'تصفير الحد لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.vessel_accounts WHERE id = p_account AND tenant_id = v_t) THEN RAISE EXCEPTION 'الرقم غير موجود'; END IF;
  IF p_kind IS NOT NULL AND p_kind NOT IN ('send', 'receive') THEN RAISE EXCEPTION 'اختر: الإرسال أو الاستلام'; END IF;
  FOREACH k IN ARRAY CASE WHEN p_kind IS NULL THEN ARRAY['send', 'receive'] ELSE ARRAY[p_kind] END LOOP
    INSERT INTO public.vessel_account_limit_marks (tenant_id, account_id, month, kind, used_before, reset_at, updated_by)
    VALUES (v_t, p_account, v_m0, k, 0, now(), v_uid)
    ON CONFLICT (account_id, month, kind) DO UPDATE SET used_before = 0, reset_at = now(), updated_by = v_uid, updated_at = now();
  END LOOP;
  RETURN jsonb_build_object('account', p_account, 'reset_at', now());
END $function$;

REVOKE ALL ON FUNCTION public.vessel_account_usage(uuid[]), public.save_vessel_account_limits(jsonb), public.reset_vessel_account_limit(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vessel_account_usage(uuid[]), public.save_vessel_account_limits(jsonb), public.reset_vessel_account_limit(uuid, text) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('save_vessel_account_limits', '0329', 'company owner: send / receive limits of vessel numbers + what each used before the system this month'),
  ('reset_vessel_account_limit', '0329', 'company owner: restart a number''s limit from now until the end of the month')
ON CONFLICT (function_name) DO NOTHING;
