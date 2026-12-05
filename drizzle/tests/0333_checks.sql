-- 0333 checks (rollback-only; run in the same call AFTER the migration). Sequences put back.
-- customer «زبون  ابو قرقاص» → supplier «شركة قنوات» 1,000 in شلبى; then supplier → customer; employee before / after the owner's grant; cancel.
DO $t$
DECLARE
  OWNER constant uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a';
  EMP constant uuid := '22bd79c0-ba02-4775-9e93-7b95ae2ae453';
  B constant uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59';
  CU constant uuid := '913e9702-ba27-419f-9182-50934ec83e57';
  SU constant uuid := '45995133-bfde-4c39-8351-930d297d3da1';
  out text := ''; seqs jsonb; s record; res jsonb; res2 jsonb; ok boolean; msg text;
  c0 numeric; s0 numeric; c1 numeric; s1 numeric; c2 numeric; s2 numeric;
  till0 numeric; till1 numeric; hw numeric; prof0 numeric; prof1 numeric; tb numeric;
BEGIN
  SELECT jsonb_object_agg(sequencename, last_value) INTO seqs FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  c0 := public._contact_side_net(CU, B, 'customer'); s0 := public._contact_side_net(SU, B, 'supplier');
  SELECT coalesce(sum(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0) INTO till0 FROM treasury WHERE branch_id = B AND payment_method <> 'hawala';
  SELECT coalesce(sum(l.credit - l.debit) FILTER (WHERE left(a.code, 1) IN ('4', '5', '6')), 0) INTO prof0
    FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN chart_of_accounts a ON a.id = l.account_id
   WHERE e.branch_id = B AND e.status = 'posted';
  -- 1 owner: customer → supplier 1,000
  EXECUTE 'SET LOCAL ROLE authenticated';
  res := create_contact_transfer(B, CU, 'customer', SU, 'supplier', 1000, cairo_today(), NULL, 'تجربة 0333', 'vodafone', '01011111111', NULL, 'OP-1');
  EXECUTE 'RESET ROLE';
  SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
  c1 := public._contact_side_net(CU, B, 'customer'); s1 := public._contact_side_net(SU, B, 'supplier');
  SELECT coalesce(sum(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0) INTO till1 FROM treasury WHERE branch_id = B AND payment_method <> 'hawala';
  SELECT coalesce(sum(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0) INTO hw FROM treasury WHERE branch_id = B AND payment_method = 'hawala';
  SELECT coalesce(sum(l.credit - l.debit) FILTER (WHERE left(a.code, 1) IN ('4', '5', '6')), 0) INTO prof1
    FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN chart_of_accounts a ON a.id = l.account_id
   WHERE e.branch_id = B AND e.status = 'posted';
  out := '1 ' || (res->>'transfer_number') || ' customer ' || c0 || '→' || c1 || ' (−1000? ' || (round(c0 - c1, 2) = 1000)::text || ')'
      || ' supplier ' || s0 || '→' || s1 || ' (we owe 1000 less? ' || (round(s0 - s1, 2) = 1000)::text || ')'
      || ' real tills moved=' || (till1 - till0) || ' book vessel=' || hw || ' profit moved=' || (prof1 - prof0);
  SELECT string_agg(v.voucher_number || ' ' || v.type || ' ' || vc.name || ' ' || v.flow_class || ' acc=' || coalesce(t.vessel_account_id::text, '-'), ' ; ') INTO msg
    FROM vouchers v JOIN voucher_categories vc ON vc.id = v.category_id JOIN treasury t ON t.id = v.treasury_id
   WHERE v.id IN ((res->>'from_voucher_id')::uuid, (res->>'to_voucher_id')::uuid);
  out := out || ' [' || msg || ']';
  SELECT ' saved: ' || pay_method || ' from=' || coalesce(pay_from_account, '-') || ' to=' || coalesce(pay_to_account, '-') || ' ref=' || coalesce(pay_reference, '-') INTO msg
    FROM contact_transfers WHERE id = (res->>'id')::uuid;
  out := out || msg;
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM create_contact_transfer(B, CU, 'customer', SU, 'supplier', 5, cairo_today(), NULL, NULL, NULL); ok := true;
  EXCEPTION WHEN others THEN ok := false; msg := SQLERRM; END;
  EXECUTE 'RESET ROLE';
  out := out || ' | 1b no method refused=' || (NOT ok)::text || ' «' || left(coalesce(msg, ''), 40) || '»';
  -- 2 the other way: supplier → customer 400
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN res2 := create_contact_transfer(B, SU, 'supplier', CU, 'customer', 400, cairo_today(), NULL, 'تجربة عكسية', 'cash'); ok := true;
  EXCEPTION WHEN others THEN ok := false; msg := SQLERRM; END;
  EXECUTE 'RESET ROLE';
  SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
  out := out || ' | 2 supplier→customer ' || CASE WHEN ok THEN 'ok: customer ' || public._contact_side_net(CU, B, 'customer') || ' supplier ' || public._contact_side_net(SU, B, 'supplier')
                                               ELSE 'FAILED «' || left(msg, 120) || '»' END;
  -- 3 employee without the key → refused; owner grants it for شلبى → accepted
  PERFORM set_config('request.jwt.claims', json_build_object('sub', EMP, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM create_contact_transfer(B, CU, 'customer', SU, 'supplier', 10, cairo_today(), NULL, NULL, 'cash'); ok := true;
  EXCEPTION WHEN others THEN ok := false; msg := SQLERRM; END;
  EXECUTE 'RESET ROLE';
  out := out || ' | 3 employee refused=' || (NOT ok)::text || ' «' || left(coalesce(msg, ''), 60) || '»';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM save_user_permissions(EMP, jsonb_build_array(jsonb_build_object('key', 'contact_transfer.create', 'allowed', true, 'branch', B)));
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', EMP, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM create_contact_transfer(B, CU, 'customer', SU, 'supplier', 10, cairo_today(), NULL, NULL, 'cash'); ok := true; msg := NULL;
  EXCEPTION WHEN others THEN ok := false; msg := SQLERRM; END;
  EXECUTE 'RESET ROLE';
  out := out || ' after grant=' || ok::text || coalesce(' «' || left(msg, 90) || '»', '');
  -- 3b one voucher of a transfer cannot be cancelled alone (even by the owner)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM cancel_voucher((res->>'from_voucher_id')::uuid, 'تجربة'); ok := true; msg := NULL;
  EXCEPTION WHEN others THEN ok := false; msg := SQLERRM; END;
  EXECUTE 'RESET ROLE';
  out := out || ' | 3b single voucher cancel refused=' || (NOT ok)::text || ' «' || left(coalesce(msg, ''), 50) || '»';
  -- 4 owner cancels the first one → balances back by 1,000
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  c1 := public._contact_side_net(CU, B, 'customer'); s1 := public._contact_side_net(SU, B, 'supplier');
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM cancel_contact_transfer((res->>'id')::uuid, 'تجربة الإلغاء');
  EXECUTE 'RESET ROLE';
  SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
  c2 := public._contact_side_net(CU, B, 'customer'); s2 := public._contact_side_net(SU, B, 'supplier');
  out := out || ' | 4 cancel: customer +' || round(c2 - c1, 2) || ' supplier +' || round(s2 - s1, 2);
  -- 5 tills = books in the branch, book vessel nets 0, cancelled stays listed
  SELECT round((SELECT coalesce(sum(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0) FROM treasury WHERE branch_id = B)
             - (SELECT coalesce(sum(l.debit - l.credit), 0) FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
                  JOIN chart_of_accounts a ON a.id = l.account_id WHERE e.branch_id = B AND e.status = 'posted' AND a.code IN ('1100', '1110')), 2) INTO tb;
  SELECT coalesce(sum(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0) INTO hw FROM treasury WHERE branch_id = B AND payment_method = 'hawala';
  out := out || ' | 5 till-books=' || tb || ' book vessel=' || hw || ' rows=' || (SELECT count(*) || '/' || count(*) FILTER (WHERE status = 'cancelled') FROM contact_transfers)
      || ' | exposed ' || (SELECT count(*) FROM security_exposed_definer_functions());
  FOR s IN SELECT key, value FROM jsonb_each_text(seqs) LOOP PERFORM setval(format('public.%I', s.key), s.value::bigint, true); END LOOP;
  RAISE EXCEPTION 'DRY 0333: %', out;
END $t$;
