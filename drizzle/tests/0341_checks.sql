-- 0341 dry-run checks: run AFTER the migration in the same transaction; ends with RAISE (rollback). Restore contact_transfer_seq after.
DO $t$
DECLARE r jsonb := '{}'; v jsonb; v_id uuid; v_id2 uuid; n int; e text;
  shal uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59'; mon uuid := '7a9f9e1b-d6ae-47c0-9965-bf23d0d31213'; sek uuid := '1329f6cc-a4a5-418c-9e91-cccd651b3142';
  sup uuid := '45995133-bfde-4c39-8351-930d297d3da1'; cus uuid := '02ec75a1-a6bc-4d49-8572-65093aeea57f';
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '85c76e60-3d27-4a99-8cd7-c8f8b39d914a', 'role', 'authenticated')::text, true);
  -- backfill
  r := r || jsonb_build_object('backfill', (SELECT jsonb_agg(jsonb_build_object('kind', kind, 'n', c, 'sum', s)) FROM (SELECT kind, count(*) c, sum(amount) s FROM internal_branch_lines GROUP BY kind) x));
  r := r || jsonb_build_object('pairs_zero', (SELECT bool_and(s = 0) FROM (SELECT source_id, sum(amount) s FROM internal_branch_lines GROUP BY source_id) x));
  r := r || jsonb_build_object('acc_shal', public.ib_accounts(shal));
  -- owner hawala across branches → runs at once
  v := public.create_contact_transfer_x(shal, shal, sup, 'supplier', mon, cus, 'customer', 150, NULL, NULL, 'تجربة', 'cash', '0100', '0111', 'OP1');
  v_id := (v->>'id')::uuid;
  r := r || jsonb_build_object('owner_x', v, 'owner_vouchers', (SELECT jsonb_agg(jsonb_build_object('b', branch_id = shal, 't', type, 'a', amount, 'fc', flow_class)) FROM vouchers WHERE id IN (SELECT unnest(ARRAY[from_voucher_id, to_voucher_id]) FROM contact_transfers WHERE id = v_id)));
  r := r || jsonb_build_object('hw_lines', (SELECT jsonb_agg(jsonb_build_object('shal', branch_id = shal, 'a', amount)) FROM internal_branch_lines WHERE source_id = v_id));
  -- wrong branch contact refused
  BEGIN PERFORM public.create_contact_transfer_x(shal, shal, cus, 'customer', mon, sup, 'supplier', 10, NULL, NULL, NULL, 'cash'); e := 'no error';
  EXCEPTION WHEN OTHERS THEN e := SQLERRM; END;
  r := r || jsonb_build_object('wrong_branch', e);
  -- pending → approve (owner)
  INSERT INTO contact_transfers (tenant_id, branch_id, to_branch_id, requested_branch_id, transfer_number, transfer_date, from_contact_id, from_side, to_contact_id, to_side, amount, created_by, pay_method, approval_status)
  VALUES ('5316fbfe-b862-4c91-b48b-1d81c8aa5a71', shal, mon, shal, 'HWTEST1', cairo_today(), sup, 'supplier', cus, 'customer', 70, '85c76e60-3d27-4a99-8cd7-c8f8b39d914a', 'cash', 'pending') RETURNING id INTO v_id2;
  SELECT count(*) INTO n FROM internal_branch_lines WHERE source_id = v_id2;
  r := r || jsonb_build_object('pending_lines', n);
  r := r || jsonb_build_object('approve', public.decide_contact_transfer(v_id2, true, NULL));
  r := r || jsonb_build_object('approved_lines', (SELECT count(*) FROM internal_branch_lines WHERE source_id = v_id2 AND NOT voided));
  -- reject needs reason
  INSERT INTO contact_transfers (tenant_id, branch_id, to_branch_id, requested_branch_id, transfer_number, transfer_date, from_contact_id, from_side, to_contact_id, to_side, amount, created_by, pay_method, approval_status)
  VALUES ('5316fbfe-b862-4c91-b48b-1d81c8aa5a71', shal, mon, mon, 'HWTEST2', cairo_today(), sup, 'supplier', cus, 'customer', 30, '85c76e60-3d27-4a99-8cd7-c8f8b39d914a', 'cash', 'pending') RETURNING id INTO v_id2;
  BEGIN PERFORM public.decide_contact_transfer(v_id2, false, ''); e := 'no error'; EXCEPTION WHEN OTHERS THEN e := SQLERRM; END;
  r := r || jsonb_build_object('reject_noreason', e, 'reject', public.decide_contact_transfer(v_id2, false, 'حساب خطأ'));
  r := r || jsonb_build_object('rejected_row', (SELECT jsonb_build_object('s', status, 'a', approval_status, 'why', reject_reason) FROM contact_transfers WHERE id = v_id2));
  -- cancel the owner one → lines voided
  r := r || jsonb_build_object('cancel', public.cancel_contact_transfer(v_id, 'تسجيل مكرر'));
  r := r || jsonb_build_object('after_cancel', (SELECT jsonb_agg(voided) FROM internal_branch_lines WHERE source_id = v_id),
        'vouchers_after', (SELECT jsonb_agg(status) FROM vouchers WHERE id IN (SELECT unnest(ARRAY[from_voucher_id, to_voucher_id]) FROM contact_transfers WHERE id = v_id)));
  r := r || jsonb_build_object('stmt', (SELECT jsonb_agg(to_jsonb(s)) FROM (SELECT * FROM public.ib_statement(mon, shal, NULL, NULL) LIMIT 4) s));
  -- switches
  r := r || jsonb_build_object('set_branch', public.ib_set_branch(sek, false, 'track', 'skip')->'branches');
  r := r || jsonb_build_object('acc_sek_off', public.ib_accounts(sek));
  PERFORM public.ib_set_master(false);
  BEGIN PERFORM public.ib_set_branch(sek, true, 'debt', 'record'); e := 'no error'; EXCEPTION WHEN OTHERS THEN e := SQLERRM; END;
  r := r || jsonb_build_object('master_off_branch_locked', e, 'acc_shal_master_off', public.ib_accounts(shal)->'on');
  r := r || jsonb_build_object('perm_approve_owner_granted', position('contact_transfer\.(create|update)' in pg_get_functiondef('public.perm_resolve(uuid,text,uuid)'::regprocedure)) > 0);
  RAISE EXCEPTION 'DRYRUN %', r;
END $t$;
