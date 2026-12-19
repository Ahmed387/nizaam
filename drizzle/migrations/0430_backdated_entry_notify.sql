-- APPLIED 2026-12-19 (together with 0429) after the owner's «ابعت».
-- 0430 (owner 2026-12-19 «يتعلم التعديل بلون مختلف عشان اعرف والمالك يتبلغ بالتعديل زى ما اتفقنا فى الحتة دى», with 0429):
-- a voucher written with a day BEFORE today notifies the owner / admins, like a direct edit (0323 `_notify_direct_edit`):
-- who wrote it, the amount, its day, and — for cash — where the money went: «برا الدرج» (0429, no drawer counts it) or
-- «اتخصم من الوردية المفتوحة» (0381 «نعم»). Type `backdated_entry`, link to the voucher. Not for: Sahl import, cancel /
-- correction / opening rows, transfers between branches (accepted late, 0427), fee vouchers. The screens show the same rows in
-- another colour next to the date (src/components/treasury/LateEntryTag.tsx, src/lib/lateEntry.ts). Nothing else changes.
CREATE OR REPLACE FUNCTION public.voucher_backdated_notify_trg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE t record; v_where text := ''; v_by text;
BEGIN
  IF NEW.status <> 'active' OR NEW.voucher_date IS NULL OR NEW.voucher_date >= public.cairo_today() OR public.sahl_import_mode()
     OR NEW.treasury_id IS NULL OR coalesce(NEW.source_type, '') = 'voucher_fee' THEN RETURN NEW; END IF;
  SELECT * INTO t FROM public.treasury WHERE id = NEW.treasury_id;
  IF NOT FOUND OR t.category IN ('إلغاء سند', 'تصحيح قيد عكسي', 'رصيد افتتاحي', 'transfer') THEN RETURN NEW; END IF;
  IF coalesce(nullif(t.payment_method, ''), 'cash') = 'cash' THEN
    v_where := CASE WHEN t.drawer_shift_id IS NOT NULL THEN ' — اتخصم من الوردية المفتوحة'
                    WHEN t.in_drawer IS FALSE THEN ' — برا الدرج (مااتحسبش في أي وردية)' ELSE '' END;
  END IF;
  v_by := coalesce(NEW.created_by_name, (SELECT name FROM public.profiles WHERE id = NEW.created_by), 'موظف');
  -- the same people as a direct edit (0323 `_notify_direct_edit`): owner / admins, not the writer himself
  INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  SELECT DISTINCT NEW.tenant_id, ur.user_id,
         'سند بتاريخ قديم: ' || NEW.voucher_number,
         v_by || ' سجّل ' || CASE WHEN NEW.type = 'receipt' THEN 'قبض ' ELSE 'صرف ' END || to_char(NEW.amount, 'FM999,999,990.##')
           || ' ج.م بتاريخ ' || to_char(NEW.voucher_date, 'DD/MM')
           || ' (اتسجل ' || to_char(now() AT TIME ZONE 'Africa/Cairo', 'DD/MM HH24:MI') || ')' || v_where,
         'backdated_entry', '/branch/' || NEW.branch_id || '/vouchers/' || NEW.id, 'voucher', NEW.id
    FROM public.user_roles ur
   WHERE ur.tenant_id = NEW.tenant_id AND ur.role IN ('owner', 'admin') AND ur.user_id IS DISTINCT FROM coalesce(auth.uid(), NEW.created_by);
  RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION public.voucher_backdated_notify_trg() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_voucher_backdated_notify ON public.vouchers;
CREATE TRIGGER zz_voucher_backdated_notify AFTER INSERT ON public.vouchers
  FOR EACH ROW EXECUTE FUNCTION public.voucher_backdated_notify_trg();
