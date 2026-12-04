-- 0325 checks (rollback-only: run after the migration in ONE call; the final RAISE undoes everything).
-- A & N is switched to 1 computer + 1 phone for the test only. assert_access has no browser grant: it is run as the
-- system with the same JWT claims (as the write RPCs that call it do).
-- Passed on live 2026-12-04:
--   features=82 basic=42 business=75 | 1 emp first: blocked/owner_first | 2 owner: ok reg=true | 3 emp pc: blocked/full
--   | 4 emp mobile: pending write=false notif+1 owner on his device write=true | 5 owner sees 2 devices, this=1
--   approve=active re-decide=false | 6 emp phone: ok write=true | stolen session write=false | 7 replace notif+1
--   | 8 super sees 2 devices, 1 req emp phone after remove write=false new request=pending | owner changes limits=false
--   | 9 unlimited: write=true check=ok
DO $t$
DECLARE
  T constant uuid := '5316fbfe-b862-4c91-b48b-1d81c8aa5a71';
  OWNER constant uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a';
  EMP constant uuid := '22bd79c0-ba02-4775-9e93-7b95ae2ae453';
  SUPER constant uuid := '6739ed29-f36f-4bec-8f72-0fba66b01232';
  B constant uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59';
  TOK_A constant text := repeat('a', 40); TOK_B constant text := repeat('b', 40); TOK_C constant text := repeat('c', 40);
  r jsonb; out text := ''; v_dev uuid; n0 int; n1 int; ok boolean; msg text;
BEGIN
  out := out || 'features=' || (SELECT count(*) FROM platform_features)
             || ' basic=' || (SELECT count(*) FROM platform_plan_features pf JOIN platform_plans p ON p.id = pf.plan_id WHERE p.name = 'أساسي')
             || ' business=' || (SELECT count(*) FROM platform_plan_features pf JOIN platform_plans p ON p.id = pf.plan_id WHERE p.name = 'أعمال')
             || ' A&N limits=' || public.tenant_device_limits(T)::text;
  UPDATE tenants SET device_mode = 'custom', device_pc = 1, device_mobile = 1 WHERE id = T;   -- as the system (no JWT)

  -- 1. employee before any device: blocked (owner first)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', EMP, 'role', 'authenticated', 'session_id', 's-emp-1')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  r := device_check(TOK_B, 'pc', 'Windows Chrome');
  out := out || ' | 1 emp first: ' || (r->>'state') || '/' || coalesce(r->>'reason', '');
  EXECUTE 'RESET ROLE';
  -- 2. owner registers automatically
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated', 'session_id', 's-own-1')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  r := device_check(TOK_A, 'pc', 'Mac Safari');
  out := out || ' | 2 owner: ' || (r->>'state') || ' reg=' || coalesce(r->>'registered', '');
  EXECUTE 'RESET ROLE';
  -- 3. computers full (1 of 1)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', EMP, 'role', 'authenticated', 'session_id', 's-emp-1')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  r := device_check(TOK_B, 'pc', 'Windows Chrome');
  out := out || ' | 3 emp pc: ' || (r->>'state') || '/' || coalesce(r->>'reason', '');
  EXECUTE 'RESET ROLE';
  -- 4. phone waits + owner notified; no writes while waiting
  SELECT count(*) INTO n0 FROM notifications WHERE type = 'device_request' AND user_id = OWNER;
  EXECUTE 'SET LOCAL ROLE authenticated';
  r := device_check(TOK_C, 'mobile', 'Android Chrome');
  out := out || ' | 4 emp mobile: ' || (r->>'state');
  EXECUTE 'RESET ROLE';
  BEGIN PERFORM assert_access(B, NULL); ok := true; EXCEPTION WHEN others THEN ok := false; msg := SQLERRM; END;
  out := out || ' write=' || ok::text;
  SELECT count(*) INTO n1 FROM notifications WHERE type = 'device_request' AND user_id = OWNER;
  out := out || ' notif+' || (n1 - n0);
  SELECT id INTO v_dev FROM tenant_devices WHERE tenant_id = T AND status = 'pending' AND kind = 'mobile';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated', 'session_id', 's-own-1')::text, true);
  BEGIN PERFORM assert_access(B, NULL); ok := true; EXCEPTION WHEN others THEN ok := false; msg := SQLERRM; END;
  out := out || ' owner on his device write=' || ok::text;
  -- 5. owner sees and approves once; a second decision is refused
  EXECUTE 'SET LOCAL ROLE authenticated';
  r := my_devices(TOK_A);
  out := out || ' | 5 owner sees ' || jsonb_array_length(r->'devices') || ' devices, this=' ||
         (SELECT count(*) FROM jsonb_array_elements(r->'devices') x WHERE (x->>'this_device')::boolean);
  r := device_decide(v_dev, 'approve', 'موبايل مخزن شلبى');
  out := out || ' approve=' || (r->>'status');
  BEGIN PERFORM device_decide(v_dev, 'reject', NULL); ok := true; EXCEPTION WHEN others THEN ok := false; END;
  out := out || ' re-decide=' || ok::text;
  EXECUTE 'RESET ROLE';
  -- 6. approved phone writes; a stolen password on another browser does not
  PERFORM set_config('request.jwt.claims', json_build_object('sub', EMP, 'role', 'authenticated', 'session_id', 's-emp-2')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  r := device_check(TOK_C, 'mobile', 'Android Chrome');
  EXECUTE 'RESET ROLE';
  BEGIN PERFORM assert_access(B, NULL); ok := true; EXCEPTION WHEN others THEN ok := false; msg := SQLERRM; END;
  out := out || ' | 6 emp phone: ' || (r->>'state') || ' write=' || ok::text;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', EMP, 'role', 'authenticated', 'session_id', 's-thief')::text, true);
  BEGIN PERFORM assert_access(B, NULL); ok := true; EXCEPTION WHEN others THEN ok := false; msg := SQLERRM; END;
  out := out || ' | stolen session write=' || ok::text || ' (' || left(coalesce(msg, ''), 40) || ')';
  -- 7. replace request reaches the platform owner
  SELECT count(*) INTO n0 FROM notifications WHERE type = 'device_replace' AND user_id = SUPER;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated', 'session_id', 's-own-1')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM device_replace_request(v_dev, 'الموبايل اتكسر');
  EXECUTE 'RESET ROLE';
  SELECT count(*) INTO n1 FROM notifications WHERE type = 'device_replace' AND user_id = SUPER;
  out := out || ' | 7 replace notif+' || (n1 - n0);
  -- 8. platform owner sees and removes; the phone stops writing and asks again
  PERFORM set_config('request.jwt.claims', json_build_object('sub', SUPER, 'role', 'authenticated', 'session_id', 's-sup')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  r := super_tenant_devices(T);
  out := out || ' | 8 super sees ' || jsonb_array_length(r->'devices') || ' devices, ' || jsonb_array_length(r->'replace_requests') || ' req';
  PERFORM super_device_remove(v_dev, 'استبدال');
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', EMP, 'role', 'authenticated', 'session_id', 's-emp-2')::text, true);
  BEGIN PERFORM assert_access(B, NULL); ok := true; EXCEPTION WHEN others THEN ok := false; END;
  out := out || ' emp phone after remove write=' || ok::text;
  EXECUTE 'SET LOCAL ROLE authenticated';
  r := device_check(TOK_C, 'mobile', 'Android Chrome');
  out := out || ' new request=' || (r->>'state');
  EXECUTE 'RESET ROLE';
  -- the company owner cannot change the limits
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated', 'session_id', 's-own-1')::text, true);
  BEGIN UPDATE tenants SET device_mode = 'unlimited' WHERE id = T; ok := true; EXCEPTION WHEN others THEN ok := false; END;
  out := out || ' | owner changes limits=' || ok::text;
  -- 9. unlimited company: any browser writes
  PERFORM set_config('request.jwt.claims', '', true);   -- as the system again
  UPDATE tenants SET device_mode = 'unlimited', device_pc = NULL, device_mobile = NULL WHERE id = T;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', EMP, 'role', 'authenticated', 'session_id', 's-thief')::text, true);
  BEGIN PERFORM assert_access(B, NULL); ok := true; EXCEPTION WHEN others THEN ok := false; END;
  EXECUTE 'SET LOCAL ROLE authenticated';
  r := device_check(TOK_B, 'pc', NULL);
  out := out || ' | 9 unlimited: write=' || ok::text || ' check=' || (r->>'state');
  EXECUTE 'RESET ROLE';
  RAISE EXCEPTION 'DRY 0325 — %', out;
END $t$;
