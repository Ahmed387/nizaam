-- 0419 ترقيم سندات الصرف والقبض بعد 9999 (owner 2026-12-19: «أيوه صلّحه وارفعه»).
--   Bug: next_voucher_number used lpad(n, 4) and lpad CUTS a longer text: 10000 → 'PV-1000', which already exists
--   (vouchers_tenant_id_voucher_number_key) → every till payment fails once payment vouchers pass 9999 (PV-9897 on 2026-12-19).
--   Fix: pad to at least 4 digits, never cut (PV-0012, PV-9999, PV-10000, …). Old vouchers keep their numbers.

CREATE OR REPLACE FUNCTION public.next_voucher_number(_tenant uuid, _type voucher_type)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  n INT;
  prefix TEXT;
BEGIN
  INSERT INTO voucher_sequences (tenant_id, type, last_number)
  VALUES (_tenant, _type, 1)
  ON CONFLICT (tenant_id, type) DO UPDATE SET last_number = voucher_sequences.last_number + 1
  RETURNING last_number INTO n;
  prefix := CASE WHEN _type = 'receipt' THEN 'RV' ELSE 'PV' END;
  RETURN prefix || '-' || lpad(n::text, greatest(4, length(n::text)), '0');
END;
$function$;

DO $$
BEGIN
  IF lpad('10000', greatest(4, length('10000')), '0') <> '10000' OR lpad('12', greatest(4, length('12')), '0') <> '0012' THEN
    RAISE EXCEPTION '0419: voucher padding check failed';
  END IF;
END $$;
