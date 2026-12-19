-- 0417 «حركات قديمة بدون رقم» رجعت تظهر + رصيد رقم انستاباي احمد ناصر زايد 3950 (owner 2026-12-19):
--   0392 (2026-12-16) gave a number to OLD till rows that had none (sales / fees whose number was only in the text).
--   But those rows had already been settled on 2026-12-10 by the shared-wallet settlement (VC00038 / VC00064 …), which moved
--   the branch's part out as a row WITHOUT a number. So after 0392 the number got the money a second time and «بدون رقم»
--   went negative by the same amount:
--     عبدالمنعم · انستاباي  : احمد ناصر +3950 (فاتورة IN48396 2500 + IN48408 1450) → بدون رقم −3950
--     عبدالمنعم · بنكي      : A&N +1570 (فاتورة IN48460)                          → بدون رقم −1570
--     عبدالمنعم · فودافون   : عمولات قبل التسوية محمود علاء −6، نور ناصر −2         → بدون رقم +8
--     سكة تلة   · فودافون   : عمولات قبل التسوية محمود علاء 01032890092 −616          → بدون رقم +616
--   Fix: one «توزيع» per branch/vessel that moves those amounts back from the number to «بدون رقم» (same as the settlement
--   did). No vessel total and no branch total changes; احمد ناصر انستاباي becomes 4526.43 in all branches.
--   Each block runs only if «بدون رقم» is still exactly the amount above (safe to run twice).

DO $f$
DECLARE
  v_t uuid := '5316fbfe-b862-4c91-b48b-1d81c8aa5a71';
  r record; l record; v_id uuid; v_un numeric; v_sys numeric; v_before numeric;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('7a9f9e1b-d6ae-47c0-9965-bf23d0d31213'::uuid, 'instapay', -3950.00::numeric),
      ('7a9f9e1b-d6ae-47c0-9965-bf23d0d31213'::uuid, 'bank',     -1570.00),
      ('7a9f9e1b-d6ae-47c0-9965-bf23d0d31213'::uuid, 'vodafone',     8.00),
      ('1329f6cc-a4a5-418c-9e91-cccd651b3142'::uuid, 'vodafone',   616.00)) x(branch, pm, unassigned)
  LOOP
    SELECT round(coalesce(sum(v), 0), 2) INTO v_un FROM (
      SELECT CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END v FROM treasury t
       WHERE t.tenant_id = v_t AND t.branch_id = r.branch AND t.payment_method = r.pm AND t.vessel_account_id IS NULL
      UNION ALL SELECT -l2.amount FROM vessel_allocation_lines l2
       WHERE l2.tenant_id = v_t AND l2.branch_id = r.branch AND l2.payment_method = r.pm) s;
    IF v_un IS DISTINCT FROM r.unassigned THEN
      RAISE NOTICE '0417 skip % %: بدون رقم = % (expected %)', r.branch, r.pm, v_un, r.unassigned;
      CONTINUE;
    END IF;
    SELECT round(coalesce(sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END), 0), 2) INTO v_sys
      FROM treasury t WHERE t.tenant_id = v_t AND t.branch_id = r.branch AND t.payment_method = r.pm;
    INSERT INTO vessel_allocations (tenant_id, branch_id, alloc_number, payment_method, alloc_date, system_balance, numbers_total, difference, note)
    VALUES (v_t, r.branch, 'VA' || lpad(nextval('public.vessel_allocation_seq')::text, 5, '0'), r.pm, current_date, v_sys, v_sys, 0,
            'تصحيح: حركات قديمة اتسوّت يوم 10/12 وبعدين اتربطت برقم (0392) — رجوعها لـ«بدون رقم»')
    RETURNING id INTO v_id;
    FOR l IN SELECT * FROM (VALUES
        ('7a9f9e1b-d6ae-47c0-9965-bf23d0d31213'::uuid, 'instapay', '2f5df077-c1ee-45d0-a7d7-ebe94eb86768'::uuid, -3950.00::numeric),
        ('7a9f9e1b-d6ae-47c0-9965-bf23d0d31213'::uuid, 'bank',     '9c3c8f22-7669-4101-bbe8-94144ba1e104'::uuid, -1570.00),
        ('7a9f9e1b-d6ae-47c0-9965-bf23d0d31213'::uuid, 'vodafone', 'ecf80a0b-7f3d-4f8f-a2c5-ef8af3f2b183'::uuid,     6.00),
        ('7a9f9e1b-d6ae-47c0-9965-bf23d0d31213'::uuid, 'vodafone', 'f5f146e2-6d99-433e-81a0-243d81a8c8dd'::uuid,     2.00),
        ('1329f6cc-a4a5-418c-9e91-cccd651b3142'::uuid, 'vodafone', 'ecf80a0b-7f3d-4f8f-a2c5-ef8af3f2b183'::uuid,   616.00)) y(branch, pm, acc, amount)
      WHERE y.branch = r.branch AND y.pm = r.pm
    LOOP
      SELECT round(coalesce(sum(v), 0), 2) INTO v_before FROM (
        SELECT CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END v FROM treasury t
         WHERE t.tenant_id = v_t AND t.branch_id = r.branch AND t.vessel_account_id = l.acc
        UNION ALL SELECT l2.amount FROM vessel_allocation_lines l2
         WHERE l2.tenant_id = v_t AND l2.branch_id = r.branch AND l2.vessel_account_id = l.acc) s;
      INSERT INTO vessel_allocation_lines (allocation_id, tenant_id, branch_id, payment_method, vessel_account_id, before_balance, target, amount)
      VALUES (v_id, v_t, r.branch, r.pm, l.acc, v_before, v_before + l.amount, l.amount);
    END LOOP;
  END LOOP;
END $f$;

-- 0417b (applied as its own migration, owner 2026-12-19 «رقم د/نور فى فودافون ظبطوا على 280.75 … انا غيرت ولعبت فى سندات»):
--   the +2 above on د/نور (عبدالمنعم) is taken back with one «توزيع» of −2 → the number = 280.75 in all branches;
--   عبدالمنعم فودافون «بدون رقم» = +2 until the owner says which number holds it.
DO $f$
DECLARE v_t uuid := '5316fbfe-b862-4c91-b48b-1d81c8aa5a71'; v_b uuid := '7a9f9e1b-d6ae-47c0-9965-bf23d0d31213';
  v_acc uuid := 'f5f146e2-6d99-433e-81a0-243d81a8c8dd'; v_id uuid; v_before numeric; v_whole numeric; v_sys numeric;
BEGIN
  SELECT round(sum(v),2) INTO v_whole FROM (
    SELECT CASE WHEN type='income' THEN amount ELSE -amount END v FROM treasury WHERE tenant_id=v_t AND vessel_account_id=v_acc
    UNION ALL SELECT amount FROM vessel_allocation_lines WHERE tenant_id=v_t AND vessel_account_id=v_acc) s;
  IF v_whole IS DISTINCT FROM 282.75 THEN RAISE NOTICE '0417b skip: whole = %', v_whole; RETURN; END IF;
  SELECT round(sum(v),2) INTO v_before FROM (
    SELECT CASE WHEN type='income' THEN amount ELSE -amount END v FROM treasury WHERE tenant_id=v_t AND branch_id=v_b AND vessel_account_id=v_acc
    UNION ALL SELECT amount FROM vessel_allocation_lines WHERE tenant_id=v_t AND branch_id=v_b AND vessel_account_id=v_acc) s;
  SELECT round(sum(CASE WHEN type='income' THEN amount ELSE -amount END),2) INTO v_sys FROM treasury WHERE tenant_id=v_t AND branch_id=v_b AND payment_method='vodafone';
  INSERT INTO vessel_allocations (tenant_id, branch_id, alloc_number, payment_method, alloc_date, system_balance, numbers_total, difference, note)
  VALUES (v_t, v_b, 'VA' || lpad(nextval('public.vessel_allocation_seq')::text, 5, '0'), 'vodafone', current_date, v_sys, v_sys, 0,
          'تصحيح: رقم د/نور ناصر فودافون = 280.75 (المالك)') RETURNING id INTO v_id;
  INSERT INTO vessel_allocation_lines (allocation_id, tenant_id, branch_id, payment_method, vessel_account_id, before_balance, target, amount)
  VALUES (v_id, v_t, v_b, 'vodafone', v_acc, v_before, v_before - 2, -2);
END $f$;
