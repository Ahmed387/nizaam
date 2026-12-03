-- 0315 checks (rollback-only: paste the migration above; ends with RAISE).
DO $t$
DECLARE
  TAHA uuid := '22bd79c0-ba02-4775-9e93-7b95ae2ae453'; OWNER uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a';
  B uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59';
  seq jsonb; out text := ''; fails int := 0; inv uuid; r jsonb; rid uuid; st text; n int;
  items jsonb := jsonb_build_array(jsonb_build_object('product_id', '0dfd66f1-62a0-459d-b285-2d0a132dc9d4', 'product_name', 'غسالة فريش جراند حلة استانلس 12Kg هاف',
                   'quantity', 1, 'selling_price', 7000, 'cost_price', 7200, 'line_discount', 0));
  pays jsonb := jsonb_build_array(jsonb_build_object('payment_method', 'cash', 'amount', 7000));
BEGIN
  SELECT jsonb_object_agg(sequencename, last_value) INTO seq FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL;
  -- ا/محمد طه on «يستنى موافقتك»: .create off, .request on
  UPDATE user_permissions SET allowed = false WHERE user_id = TAHA AND permission_key = 'sell_below_cost.create';
  INSERT INTO user_permissions (tenant_id, user_id, permission_key, allowed) VALUES ('5316fbfe-b862-4c91-b48b-1d81c8aa5a71', TAHA, 'sell_below_cost.request', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', TAHA, 'role', 'authenticated')::text, true);
  BEGIN
    inv := public.process_sale_once(gen_random_uuid(), B, NULL, 7000, 0, 0, NULL, 7000, 'cash', items, pays, 0, 0, NULL, NULL, 'تجربة 0315', 0, NULL);
    fails := fails + 1; out := out || E'\nFAIL 1 saved before approval';
  EXCEPTION WHEN OTHERS THEN out := out || E'\nPASS 1 قبل الموافقة: اترفضت'; END;
  BEGIN
    r := public.request_below_cost_sale(B, items, 'زبون دايم');
    rid := (r->>'id')::uuid;
    SELECT count(*) INTO n FROM notifications WHERE related_entity_id = rid AND user_id = OWNER;
    IF jsonb_array_length(r->'items') = 1 AND (r->>'total_loss')::numeric > 0 AND n = 1
    THEN out := out || format(E'\nPASS 2 الطلب %s اتبعت — خسارة %s — وصلك إشعار', r->>'number', r->>'total_loss');
    ELSE fails := fails + 1; out := out || format(E'\nFAIL 2 %s notif %s', r, n); END IF;
  EXCEPTION WHEN OTHERS THEN fails := fails + 1; out := out || E'\nFAIL 2: ' || SQLERRM; END;
  BEGIN
    PERFORM public.decide_below_cost_request(rid, true, NULL);
    fails := fails + 1; out := out || E'\nFAIL 3 the employee approved himself';
  EXCEPTION WHEN OTHERS THEN out := out || E'\nPASS 3 الموظف ميقدرش يوافق لنفسه: ' || SQLERRM; END;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  PERFORM public.decide_below_cost_request(rid, true, 'تمام');
  SELECT count(*) INTO n FROM notifications WHERE related_entity_id = rid AND user_id = TAHA;
  out := out || format(E'\nPASS 4 المالك وافق — والموظف وصله %s إشعار', n);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', TAHA, 'role', 'authenticated')::text, true);
  BEGIN
    inv := public.process_sale_once(gen_random_uuid(), B, NULL, 7000, 0, 0, NULL, 7000, 'cash', items, pays, 0, 0, NULL, NULL, 'تجربة 0315', 0, NULL);
    SET CONSTRAINTS ALL IMMEDIATE;
    SELECT status INTO st FROM below_cost_requests WHERE id = rid;
    IF inv IS NOT NULL AND st = 'used' AND (SELECT invoice_id FROM below_cost_requests WHERE id = rid) = inv
    THEN out := out || E'\nPASS 5 بعد الموافقة: الفاتورة اتحفظت والطلب اتعلّم «اتستخدم»';
    ELSE fails := fails + 1; out := out || format(E'\nFAIL 5 inv %s status %s', inv, st); END IF;
  EXCEPTION WHEN OTHERS THEN fails := fails + 1; out := out || E'\nFAIL 5: ' || SQLERRM; END;
  BEGIN
    inv := public.process_sale_once(gen_random_uuid(), B, NULL, 7000, 0, 0, NULL, 7000, 'cash', items, pays, 0, 0, NULL, NULL, 'تجربة 0315 تاني', 0, NULL);
    fails := fails + 1; out := out || E'\nFAIL 6 the same approval sold twice';
  EXCEPTION WHEN OTHERS THEN out := out || E'\nPASS 6 الموافقة لفاتورة واحدة بس — التانية اترفضت'; END;
  -- rejected
  r := public.request_below_cost_sale(B, items, NULL); rid := (r->>'id')::uuid;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  PERFORM public.decide_below_cost_request(rid, false, 'السعر قليل');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', TAHA, 'role', 'authenticated')::text, true);
  BEGIN
    inv := public.process_sale_once(gen_random_uuid(), B, NULL, 7000, 0, 0, NULL, 7000, 'cash', items, pays, 0, 0, NULL, NULL, 'تجربة 0315 رفض', 0, NULL);
    fails := fails + 1; out := out || E'\nFAIL 7 saved after a rejection';
  EXCEPTION WHEN OTHERS THEN out := out || E'\nPASS 7 بعد الرفض: اترفضت'; END;
  PERFORM setval(k, (seq->>k)::bigint) FROM jsonb_object_keys(seq) k WHERE (SELECT last_value FROM pg_sequences WHERE schemaname = 'public' AND sequencename = k) IS DISTINCT FROM (seq->>k)::bigint;
  RAISE EXCEPTION 'DRY 0315 (rolled back) — % fail(s):%', fails, out;
END $t$;
