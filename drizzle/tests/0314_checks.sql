-- 0314 checks (rollback-only: paste the migration above; ends with RAISE). Ran 2026-12-03: 0 fails —
-- PASS 1 ا/محمد طه (has sell_below_cost.create) sold «غسالة فريش جراند حلة استانلس 12Kg هاف» at 7,000 → invoice + 1 notification;
-- PASS 2 the same employee with the permission switched off → «… أقل من سعر الشراء (8,099.00) — مش مسموحلك …».
DO $t$
DECLARE
  TAHA uuid := '22bd79c0-ba02-4775-9e93-7b95ae2ae453'; B uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59';
  seq jsonb; out text := ''; fails int := 0; inv uuid; n0 int; n1 int;
  items jsonb := jsonb_build_array(jsonb_build_object('product_id', '0dfd66f1-62a0-459d-b285-2d0a132dc9d4', 'product_name', 'غسالة فريش جراند حلة استانلس 12Kg هاف',
                   'quantity', 1, 'selling_price', 7000, 'cost_price', 7200, 'line_discount', 0));
  pays jsonb := jsonb_build_array(jsonb_build_object('payment_method', 'cash', 'amount', 7000));
BEGIN
  SELECT jsonb_object_agg(sequencename, last_value) INTO seq FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL;
  SELECT count(*) INTO n0 FROM notifications WHERE created_at > now() - interval '1 minute';
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', TAHA, 'role', 'authenticated')::text, true);
    inv := public.process_sale_once(gen_random_uuid(), B, NULL, 7000, 0, 0, NULL, 7000, 'cash', items, pays, 0, 0, NULL, NULL, 'تجربة 0314', 0, NULL);
    SET CONSTRAINTS ALL IMMEDIATE;
    SELECT count(*) INTO n1 FROM notifications WHERE created_at > now() - interval '1 minute';
    IF inv IS NOT NULL AND n1 > n0 THEN out := out || E'\nPASS 1 sold below cost with the permission, owner notified';
    ELSE fails := fails + 1; out := out || format(E'\nFAIL 1 inv %s notif %s→%s', inv, n0, n1); END IF;
  EXCEPTION WHEN OTHERS THEN fails := fails + 1; out := out || E'\nFAIL 1: ' || SQLERRM; END;
  BEGIN
    UPDATE user_permissions SET allowed = false WHERE user_id = TAHA AND permission_key = 'sell_below_cost.create';
    inv := public.process_sale_once(gen_random_uuid(), B, NULL, 7000, 0, 0, NULL, 7000, 'cash', items, pays, 0, 0, NULL, NULL, 'تجربة 0314', 0, NULL);
    fails := fails + 1; out := out || E'\nFAIL 2 saved without the permission';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%مش مسموحلك%' THEN out := out || E'\nPASS 2 refused: ' || SQLERRM; ELSE fails := fails + 1; out := out || E'\nFAIL 2 ' || SQLERRM; END IF;
  END;
  PERFORM setval(k, (seq->>k)::bigint) FROM jsonb_object_keys(seq) k WHERE (SELECT last_value FROM pg_sequences WHERE schemaname = 'public' AND sequencename = k) IS DISTINCT FROM (seq->>k)::bigint;
  RAISE EXCEPTION 'DRY 0314 (rolled back) — % fail(s):%', fails, out;
END $t$;
