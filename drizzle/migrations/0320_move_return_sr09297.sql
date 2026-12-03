-- 0320 (owner 2026-12-04 «خلي المرتجع SR09297 علي معرض عبدالمنعم … نفذ»): «سهل» return 1218 (3 × شاشة ارماديلو 32 = 12,900,
-- 23/9, on account) sits in «سهل» on «معرض عبد المنعم الغربى (حساب خاص)», but its invoice 8261 (IN47547) was edited in «سهل»
-- on 26/11 to عبدالله العجمى, so SR09297 followed the invoice onto العجمى. A sale return belongs to its invoice's customer:
-- SR09297 is cancelled (on its own day) and the same return is recorded on IN01322 (فاتورة 7511, 31/3, عبدالمنعم الخاص,
-- 5 × 4,300, none returned) dated 23/9 17:08 UTC, on account. IN47547 stays on العجمى. Branch copy PR09654 is unchanged.
DO $m$
DECLARE OWNER uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a'; OLD uuid := '952da77b-f22a-4397-ab1b-67bda6376416';
  INV uuid := '29dee050-daf0-475c-b294-9559f2998c90'; PRODUCT uuid := '19e8d2a4-3195-4e7c-9e99-b0af301de87a';
  r jsonb; new_id uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM returns WHERE notes = 'سهل — شلبى — مرتجع 1218 على فاتورة 8261 (اتسجل على فاتورة 7511 — حساب معرض عبدالمنعم)' AND status = 'active') THEN
    RETURN;   -- already done
  END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  PERFORM public.cancel_sale_return(OLD, 'المرتجع يخص معرض عبدالمنعم (حساب خاص) — اتسجل على فاتورة 7511 (أمر المالك 4/12)');
  r := public.register_sale_return_full(INV, 'سهل',
         'سهل — شلبى — مرتجع 1218 على فاتورة 8261 (اتسجل على فاتورة 7511 — حساب معرض عبدالمنعم)', 'active', 'balance', NULL, NULL,
         0, 0, 12900, jsonb_build_array(jsonb_build_object('product_id', PRODUCT, 'quantity', 3, 'refund', 12900)));
  new_id := (r->>'id')::uuid;
  UPDATE public.returns SET invoice_date = '2026-09-23 17:08:40+00' WHERE id = new_id;   -- the return's own day (journal / vouchers follow)
  -- both accounts' ledger and books now (cancel_sale_return refreshed العجمى BEFORE the cancel, and the deferred capture
  -- skips a contact already synced in the transaction — his return credit stayed active in the dry-run without this)
  PERFORM public.ledger_sync_contact('fa5fffdd-bbc5-49a3-b723-4e5113306af7');   -- عبدالله العجمى
  PERFORM public.ledger_sync_contact('24ff305a-d2f1-43ed-aea5-198dc61e32a8');   -- معرض عبد المنعم الغربى (حساب خاص)
  PERFORM public.ledger_gl_sync('5316fbfe-b862-4c91-b48b-1d81c8aa5a71', 'fa5fffdd-bbc5-49a3-b723-4e5113306af7', NULL);
  PERFORM public.ledger_gl_sync('5316fbfe-b862-4c91-b48b-1d81c8aa5a71', '24ff305a-d2f1-43ed-aea5-198dc61e32a8', NULL);
END $m$;
