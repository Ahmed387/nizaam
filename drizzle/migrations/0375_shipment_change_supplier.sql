-- 0375 (owner «طبق» 2026-12-12, «المرتجع يتنقل مع الفاتورة بدل الرفض»):
-- 1) The supplier of a purchase invoice can be changed from «تعديل فاتورة الشراء» (edit_shipment reads
--    p_header->>'contact_id'; before, the box changed nothing). The invoice keeps its number and day; everything that
--    belongs to it follows the new supplier: its purchase returns, its payment plan, the plan's payments, and the
--    vouchers of that money. Both accounts are rebuilt (ledger + books) in the same transaction. Refused in a closed
--    period, for an archived / merged / customer-only account, or another company's.
-- 2) «كاشير» stays the word (owner 2026-12-12 «رجعها لكاشير»): the shift functions' fallback name «أمين الصندوق» →
--    «الكاشير».

CREATE OR REPLACE FUNCTION public._shipment_change_supplier(p_shipment_id uuid, p_new uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  s public.shipments%ROWTYPE; c public.contacts%ROWTYPE; v_old uuid;
  v_plans uuid[]; v_rets uuid[]; v_rows uuid[];
BEGIN
  SELECT * INTO s FROM public.shipments WHERE id = p_shipment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'فاتورة الشراء غير موجودة'; END IF;
  v_old := s.contact_id;
  IF p_new IS NULL OR p_new IS NOT DISTINCT FROM v_old THEN RETURN; END IF;
  IF s.status <> 'active' THEN RAISE EXCEPTION 'فاتورة الشراء ملغاة — لا يتغير موردها'; END IF;

  SELECT * INTO c FROM public.contacts WHERE id = p_new;
  IF NOT FOUND OR c.tenant_id IS DISTINCT FROM s.tenant_id THEN RAISE EXCEPTION 'المورد غير موجود في شركتك'; END IF;
  IF coalesce(c.is_archived, false) OR c.merged_into IS NOT NULL THEN
    RAISE EXCEPTION 'الحساب «%» مؤرشف — اختر موردًا آخر', c.name;
  END IF;
  IF c.type = 'customer' THEN
    RAISE EXCEPTION '«%» عميل فقط — اجعله «عميل ومورد» من ملفه أولاً', c.name;
  END IF;
  IF public.ledger_period_closed(s.tenant_id, (coalesce(s.invoice_date, s.created_at) AT TIME ZONE 'Africa/Cairo')::date) THEN
    RAISE EXCEPTION 'فاتورة الشراء في فترة مقفولة — لا يتغير موردها';
  END IF;

  v_plans := ARRAY(SELECT id FROM public.payment_plans WHERE reference_type = 'shipment' AND reference_id = p_shipment_id);
  v_rets  := ARRAY(SELECT id FROM public.purchase_returns WHERE shipment_id = p_shipment_id);
  -- the till rows of the invoice's own money: its plan's payments, and rows that point at the invoice / plan / returns
  v_rows  := ARRAY(
    SELECT t.treasury_id FROM public.payment_transactions t WHERE t.payment_plan_id = ANY(v_plans) AND t.treasury_id IS NOT NULL
    UNION SELECT tr.id FROM public.treasury tr WHERE tr.reference_id = ANY(v_plans || v_rets || p_shipment_id));

  UPDATE public.shipments SET contact_id = p_new WHERE id = p_shipment_id;
  UPDATE public.purchase_returns SET contact_id = p_new WHERE id = ANY(v_rets) AND contact_id IS NOT DISTINCT FROM v_old;
  UPDATE public.payment_plans SET entity_id = p_new, entity_name = c.name WHERE id = ANY(v_plans) AND entity_id IS NOT DISTINCT FROM v_old;
  UPDATE public.payment_transactions SET contact_id = p_new WHERE payment_plan_id = ANY(v_plans) AND contact_id IS NOT DISTINCT FROM v_old;
  UPDATE public.vouchers SET party_id = p_new, party_name = c.name WHERE treasury_id = ANY(v_rows) AND party_id IS NOT DISTINCT FROM v_old;

  -- both accounts from their documents again, and their books (like merge_contacts 0231)
  IF v_old IS NOT NULL THEN PERFORM public.ledger_sync_contact(v_old); END IF;
  PERFORM public.ledger_sync_contact(p_new);
  IF v_old IS NOT NULL THEN PERFORM public.ledger_gl_sync(s.tenant_id, v_old); END IF;
  PERFORM public.ledger_gl_sync(s.tenant_id, p_new);
END $function$;

REVOKE ALL ON FUNCTION public._shipment_change_supplier(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- edit_shipment: a header with another contact_id changes the supplier first (same door, same guards: owner direct,
-- anybody else through «طلب موافقة» — 0141)
DO $$
DECLARE d text; d0 text;
BEGIN
  d := pg_get_functiondef('public.edit_shipment(uuid,jsonb,jsonb)'::regprocedure); d0 := d;
  d := replace(d,
    $a$  PERFORM public.assert_same_tenant((SELECT tenant_id FROM public.shipments WHERE id = p_shipment_id));$a$,
    $b$  PERFORM public.assert_same_tenant((SELECT tenant_id FROM public.shipments WHERE id = p_shipment_id));
  -- 0375: another supplier from «تعديل فاتورة الشراء» — the invoice and everything of it move to him
  IF NULLIF(p_header->>'contact_id', '') IS NOT NULL THEN
    PERFORM public._shipment_change_supplier(p_shipment_id, (p_header->>'contact_id')::uuid);
  END IF;$b$);
  IF d = d0 THEN RAISE EXCEPTION '0375: edit_shipment text not found'; END IF;
  EXECUTE d;
END $$;

-- «كاشير» again in the shift messages' fallback name
DO $$
DECLARE r record; d text; n int := 0;
BEGIN
  FOR r IN SELECT p.oid FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
            WHERE ns.nspname = 'public' AND p.prosrc LIKE '%أمين الصندوق%' LOOP
    d := pg_get_functiondef(r.oid);
    d := replace(replace(replace(d, 'لأمين الصندوق', 'للكاشير'), 'بأمين الصندوق', 'بالكاشير'), 'أمين الصندوق', 'الكاشير');
    EXECUTE d; n := n + 1;
  END LOOP;
  IF n = 0 THEN RAISE NOTICE '0375: no «أمين الصندوق» left'; END IF;
END $$;
