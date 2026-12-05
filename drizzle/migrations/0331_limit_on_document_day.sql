-- 0331 (owner «تمام» 2026-12-05 «جيت اسجل الانستا والفودافون بتاريخ امس … مش بيرضي مع العلم ان مازال في ليمت شهري»):
-- a vessel number's daily / monthly limit (0246 / 0329) is checked on the day of the MOVEMENT, never on the day it was typed.
-- The old BEFORE INSERT trigger saw the till row as the voucher function first wrote it — dated today — and only afterwards the
-- voucher moved it to its own day (create_manual_voucher, process_sale, record_partner_advance_payment insert without a date).
-- So a voucher dated 4/12 was counted against 5/12: InstaPay 01018232539 had sent 114,000 of its 120,000 on 5/12 and every
-- payment above 6,000 dated 4/12 was refused although 4/12 was empty.
-- Now: ONE deferred check at the end of the save (constraint trigger, AFTER INSERT, deferred), reading the row as it was finally
-- saved (its day, amount, number, cancelled or not). Same rule and message as before; the row counts itself once.
-- Nothing else changes: no money, no limits, no usage numbers move.

CREATE OR REPLACE FUNCTION public.trg_treasury_account_limit_check()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE t public.treasury%ROWTYPE; a record; u record; v_kind text; v_dl numeric; v_ml numeric; v_day date;
  v_day_before numeric; v_month_before numeric; v_left numeric; v_word text;
BEGIN
  SELECT * INTO t FROM public.treasury WHERE id = NEW.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF t.vessel_account_id IS NULL OR coalesce(t.is_fee, false) OR t.category = 'إلغاء سند' OR public.sahl_import_mode()
     OR (t.category = 'transfer' AND public.same_vessel_account(t.transfer_from_account, t.transfer_to_account))
     OR public._treasury_is_cancelled(t.id) THEN RETURN NULL; END IF;
  SELECT * INTO a FROM public.vessel_accounts WHERE id = t.vessel_account_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_kind := CASE WHEN t.type = 'expense' THEN 'send' ELSE 'receive' END;
  v_dl := CASE WHEN v_kind = 'send' THEN a.daily_limit ELSE a.daily_receive_limit END;
  v_ml := CASE WHEN v_kind = 'send' THEN a.monthly_limit ELSE a.monthly_receive_limit END;
  IF v_dl IS NULL AND v_ml IS NULL THEN RETURN NULL; END IF;
  v_day := coalesce(t.transaction_date, public.cairo_today());
  SELECT * INTO u FROM public.vessel_account_used(a.id, v_kind, v_day);
  -- a row before the owner's «تصفير الليمت» is not counted (0329)
  IF u.reset_at IS NOT NULL AND t.moved_at <= u.reset_at THEN RETURN NULL; END IF;
  v_day_before := u.day_used - t.amount;
  v_month_before := u.month_used - t.amount;
  v_left := least(coalesce(v_dl - v_day_before, 'Infinity'::numeric), coalesce(v_ml - v_month_before, 'Infinity'::numeric));
  IF t.amount > v_left + 0.001 THEN
    v_word := CASE WHEN v_kind = 'send' THEN 'أُرسل' ELSE 'استُلم' END;
    RAISE EXCEPTION '%', format('حساب «%s» (%s) سيتجاوز حد %s: %s%s — المسموح %s ج.م',
      a.holder_name, a.account_number, CASE WHEN v_kind = 'send' THEN 'الإرسال' ELSE 'الاستلام' END,
      CASE WHEN v_dl IS NOT NULL THEN format('اليومي %s و%s %s يوم %s', v_dl, v_word, v_day_before, to_char(v_day, 'DD/MM')) ELSE '' END,
      CASE WHEN v_ml IS NOT NULL THEN format('%sالشهري %s و%s %s', CASE WHEN v_dl IS NOT NULL THEN '، ' ELSE '' END, v_ml, v_word, v_month_before) ELSE '' END,
      round(greatest(v_left, 0), 2))
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public.trg_treasury_account_limit_check() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zzz_treasury_account_limit ON public.treasury;
CREATE CONSTRAINT TRIGGER zzz_treasury_account_limit AFTER INSERT ON public.treasury
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.trg_treasury_account_limit_check();
