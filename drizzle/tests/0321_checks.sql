-- 0321 checks (rollback-only: ends with RAISE). Run AFTER the migration. Owner asks سكة from عبدالمنعم, sends 2 of 3 → partial;
-- money rejected (empty reason refused), money cancelled; defaults: branch manager may ask, cashier may not.
DO $dry$
DECLARE OWNER uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a'; SEKKA uuid := '1329f6cc-a4a5-418c-9e91-cccd651b3142';
  MON uuid := '7a9f9e1b-d6ae-47c0-9965-bf23d0d31213'; p record; r jsonb; r2 jsonb; g uuid; st text; n int; v_money uuid; out text := '';
  q_before numeric; mgr uuid; csh uuid;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  -- what عبدالمنعم sees of سكة
  SELECT count(*) INTO n FROM public.branch_request_source_products(MON, SEKKA, NULL);
  out := out || 'source list=' || n;
  SELECT * INTO p FROM public.branch_request_source_products(MON, SEKKA, NULL) WHERE quantity >= 3 LIMIT 1;
  out := out || ' | item=' || p.name || ' qty=' || p.quantity;
  r := public.create_branch_request('goods', SEKKA, MON, jsonb_build_array(jsonb_build_object('product_id', p.id, 'quantity', 3)), NULL, 'تجربة');
  SELECT count(*) INTO n FROM public.notifications WHERE related_entity = 'branch_request' AND related_entity_id = (r->>'id')::uuid;
  out := out || ' | created ' || (r->>'number') || ' notified=' || n;
  -- duplicates / own branch refused
  BEGIN PERFORM public.create_branch_request('goods', MON, MON, '[]'::jsonb); out := out || ' | SAME BRANCH NOT REFUSED';
  EXCEPTION WHEN others THEN out := out || ' | same branch refused'; END;
  -- send 2 of 3 (partial) through the normal send, then link
  SELECT quantity INTO q_before FROM public.products WHERE id = p.id;
  g := public.transfer_stock_multi_atomic(SEKKA, MON, jsonb_build_array(jsonb_build_object('product_id', p.id, 'quantity', 2)), 'طلب', NULL);
  r2 := public.fulfill_branch_request((r->>'id')::uuid, g, NULL);
  SELECT status INTO st FROM public.branch_requests WHERE id = (r->>'id')::uuid;
  out := out || ' | sent 2 → ' || st || ' stock ' || q_before || '→' || (SELECT quantity FROM public.products WHERE id = p.id);
  BEGIN PERFORM public.fulfill_branch_request((r->>'id')::uuid, g, NULL); out := out || ' | TWICE NOT REFUSED';
  EXCEPTION WHEN others THEN out := out || ' | twice refused'; END;
  -- money: ask, reject without reason refused, reject
  r := public.create_branch_request('money', SEKKA, MON, NULL, 1500, 'مصاريف');
  BEGIN PERFORM public.reject_branch_request((r->>'id')::uuid, ''); out := out || ' | EMPTY REASON OK?';
  EXCEPTION WHEN others THEN out := out || ' | empty reason refused'; END;
  PERFORM public.reject_branch_request((r->>'id')::uuid, 'مفيش سيولة');
  SELECT status INTO st FROM public.branch_requests WHERE id = (r->>'id')::uuid; out := out || ' | money → ' || st;
  -- money ask, cancel by asker
  r := public.create_branch_request('money', SEKKA, MON, NULL, 700, NULL);
  PERFORM public.cancel_branch_request((r->>'id')::uuid);
  SELECT status INTO st FROM public.branch_requests WHERE id = (r->>'id')::uuid; out := out || ' | cancel → ' || st;
  -- defaults
  SELECT bu.user_id INTO mgr FROM public.branch_users bu JOIN public.user_roles ur ON ur.user_id = bu.user_id AND ur.role = 'branch_manager'
   WHERE bu.branch_id = MON LIMIT 1;
  SELECT bu.user_id INTO csh FROM public.branch_users bu JOIN public.user_roles ur ON ur.user_id = bu.user_id AND ur.role = 'cashier'
   WHERE bu.branch_id = MON AND NOT EXISTS (SELECT 1 FROM public.user_roles x WHERE x.user_id = bu.user_id AND x.role::text IN ('admin','owner','branch_manager')) LIMIT 1;
  out := out || ' | mgr request=' || coalesce(public.perm_resolve(mgr, 'transfers.request', MON)::text, 'no mgr')
    || ' cashier request=' || coalesce(public.perm_resolve(csh, 'transfers.request', MON)::text, 'no cashier');
  -- cashier refused
  IF csh IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', csh, 'role', 'authenticated')::text, true);
    BEGIN PERFORM public.create_branch_request('money', SEKKA, MON, NULL, 100, NULL); out := out || ' | CASHIER NOT REFUSED';
    EXCEPTION WHEN others THEN out := out || ' | cashier refused: ' || left(SQLERRM, 60); END;
  END IF;
  RAISE EXCEPTION 'DRY0321 %', out;
END $dry$;
