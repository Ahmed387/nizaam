-- 0361: the voucher of a money transfer between branches is NOT cancelled from the vouchers screen (2026-12-09 PV-9689:
-- cancel_voucher put 20,000 back in عبدالمنعم's till while the transfer stayed active and شلبى received it — the money
-- counted on both sides and tills ≠ books by ±20,000). A transfer is cancelled / edited only from «تحويلات بين الفروع»
-- (`cancel_money_transfer` / `edit_money_transfer_full`, 0359), which reverse both sides and the books together.
DO $p$
DECLARE d text := pg_get_functiondef('public.cancel_voucher(uuid, text)'::regprocedure);
  a text := $a$  IF v.status = 'cancelled' THEN RAISE EXCEPTION 'السند ملغي بالفعل'; END IF;$a$;
  b text := $b$  IF v.status = 'cancelled' THEN RAISE EXCEPTION 'السند ملغي بالفعل'; END IF;
  -- 0361: a branch money transfer's voucher → cancel the transfer itself
  IF coalesce(current_setting('app.money_transfer_op', true), '') <> '1' AND (
       EXISTS (SELECT 1 FROM public.treasury_transfers x WHERE x.id = v.source_id OR x.send_row_id = v.treasury_id OR x.fee_row_id = v.treasury_id)
    OR EXISTS (SELECT 1 FROM public.treasury tt JOIN public.treasury_transfers x ON x.id = tt.reference_id
                WHERE tt.id = v.treasury_id AND tt.category = 'transfer')) THEN
    RAISE EXCEPTION 'هذا سند تحويل فلوس بين الفروع — يُلغى أو يُعدّل من الخزينة ← «تحويلات بين الفروع» حتى يرجع من الجهتين ومن الدفاتر معًا';
  END IF;$b$;
BEGIN
  IF position(a IN d) = 0 THEN RAISE EXCEPTION '0361: text not found'; END IF;
  EXECUTE replace(d, a, b);
END $p$;
