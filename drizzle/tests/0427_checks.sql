-- 0427 checks — run AFTER the migration in the same transaction; always raises (rollback-only), nothing stays.
-- Two cash transfers سكة → شلبى accepted by شلبى's cashier inside his open shift: A sent today, B sent yesterday.
-- Expected after 0427: A written at the moment it was accepted (m1 = m0 + 100), B kept on its own day and stamped for the
-- open shift (m2 = m1 + 250), T4 = t. Before 0427 (live 2026-12-19): m0 = m1 = m2 = 0, neither row reached the drawer.
DO $t$
DECLARE v_sh uuid; v_uid uuid; v_ten uuid; a uuid; b uuid; m0 numeric; m1 numeric; m2 numeric; ra record; rb record; e0 numeric; e1 numeric;
  v_sk uuid := '1329f6cc-a4a5-418c-9e91-cccd651b3142'; v_sh_b uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59';
BEGIN
  SELECT id, cashier_id, tenant_id INTO v_sh, v_uid, v_ten FROM cashier_shifts WHERE branch_id = v_sh_b AND status = 'open';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  m0 := shift_cash_movement(v_sh);
  PERFORM set_config('app.transfer_ctx', 'on', true);
  INSERT INTO treasury_transfers (from_branch_id, to_branch_id, amount, reason, transferred_by, created_at, tenant_id, payment_method, transfer_date, fee_amount)
  VALUES (v_sk, v_sh_b, 100, 'dry-run 0427 A', v_uid, '2026-12-19 10:00+00', v_ten, 'cash', '2026-12-19', 0) RETURNING id INTO a;
  INSERT INTO treasury_transfers (from_branch_id, to_branch_id, amount, reason, transferred_by, created_at, tenant_id, payment_method, transfer_date, fee_amount)
  VALUES (v_sk, v_sh_b, 250, 'dry-run 0427 B', v_uid, '2026-12-18 10:00+00', v_ten, 'cash', '2026-12-18', 0) RETURNING id INTO b;
  PERFORM set_config('app.transfer_ctx', 'off', true);
  PERFORM receive_treasury_transfer(a, 100);
  m1 := shift_cash_movement(v_sh);
  PERFORM receive_treasury_transfer(b, 250);
  m2 := shift_cash_movement(v_sh);
  SELECT to_char(created_at AT TIME ZONE 'Africa/Cairo','DD/MM HH24:MI') c, transaction_date d, in_drawer, drawer_shift_id = v_sh st INTO ra FROM treasury WHERE reference_id = a AND branch_id = v_sh_b;
  SELECT to_char(created_at AT TIME ZONE 'Africa/Cairo','DD/MM HH24:MI') c, transaction_date d, in_drawer, drawer_shift_id = v_sh st INTO rb FROM treasury WHERE reference_id = b AND branch_id = v_sh_b;
  RAISE EXCEPTION '0427 CHECK (rollback-only) m0=% m1=% m2=% | A: % % drawer=% stamped=% | B: % % drawer=% stamped=% | T4 has cancelled filter=%',
    m0, m1, m2, ra.c, ra.d, ra.in_drawer, ra.st, rb.c, rb.d, rb.in_drawer, rb.st,
    (SELECT prosrc LIKE '%tt.rejected_at IS NULL AND tt.cancelled_at IS NULL%' FROM pg_proc WHERE proname='system_integrity_audit');
END $t$;
