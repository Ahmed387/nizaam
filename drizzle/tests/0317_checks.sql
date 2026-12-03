-- 0317 checks (rollback-only): run after the migration in ONE transaction; always ends with RAISE.
DO $t$
DECLARE
  OWNER uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a'; SHALABY uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59';
  SEKKA uuid := '1329f6cc-a4a5-418c-9e91-cccd651b3142'; ACC uuid := 'f5f146e2-6d99-433e-81a0-243d81a8c8dd';
  REQ uuid := '90099065-3c07-4eac-97b7-8913c85ba736'; PV uuid := '9fa37fa5-89a6-4aa1-8a47-55162cb8f864';
  TAHA uuid := '22bd79c0-ba02-4775-9e93-7b95ae2ae453';
  seq jsonb; out text := ''; fails int := 0; tr uuid; st text; f numeric; n int; sent0 numeric; sent1 numeric;
BEGIN
  SELECT jsonb_object_agg(sequencename, last_value) INTO seq FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);

  -- 1) the owner approves ا/محمد طه's edit of PV-9510 (it failed with «ليس لديك صلاحية لتعديل السند»)
  BEGIN
    UPDATE approval_requests SET status = 'approved', admin_note = 'تجربة 0317' WHERE id = REQ;
    SELECT status::text INTO st FROM vouchers WHERE id = PV;
    SELECT count(*) INTO n FROM vouchers WHERE party_name = 'نقل ومواصلات' AND branch_id = SHALABY AND status = 'active' AND amount = 25 AND created_at > now() - interval '1 minute';
    IF st = 'cancelled' AND n = 1 THEN out := out || E'\nPASS 1 موافقة المالك على تعديل سند الموظف اتنفذت (القديم ملغي والجديد اتعمل)';
    ELSE fails := fails + 1; out := out || format(E'\nFAIL 1 old %s new %s', st, n); END IF;
  EXCEPTION WHEN OTHERS THEN fails := fails + 1; out := out || E'\nFAIL 1: ' || SQLERRM; END;
  -- the same employee alone still can't cancel a voucher (no approval)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', TAHA, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.assert_access(SHALABY, 'payment_vouchers.delete');
    fails := fails + 1; out := out || E'\nFAIL 1b employee passed without approval';
  EXCEPTION WHEN OTHERS THEN out := out || E'\nPASS 1b الموظف لوحده لسه ميقدرش يلغي سند'; END;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);

  -- 2) same account both sides: no commission even if one was typed, not counted on the account's limit
  UPDATE vessel_accounts SET daily_limit = 50 WHERE id = ACC;
  sent0 := vessel_account_sent(ACC, cairo_today(), cairo_today());
  BEGIN
    tr := transfer_treasury_atomic(SHALABY, SEKKA, 100, 'تجربة 0317 نفس الحساب', 'vodafone', 0, NULL, '01066565891', true, NULL, '01066565891', 'fixed', 10);
    SELECT fee_amount INTO f FROM treasury_transfers WHERE id = tr;
    sent1 := vessel_account_sent(ACC, cairo_today(), cairo_today());
    IF f = 0 AND NOT EXISTS (SELECT 1 FROM treasury WHERE reference_id = tr AND is_fee) AND sent1 = sent0
    THEN out := out || E'\nPASS 2 نفس الحساب: 100 اتحولت فوق ليميت 50 — عمولة 0 ومتحسبتش على الحساب';
    ELSE fails := fails + 1; out := out || format(E'\nFAIL 2 fee %s sent %s → %s', f, sent0, sent1); END IF;
    IF EXISTS (SELECT 1 FROM treasury_transfers WHERE id = tr AND acknowledged_at IS NULL AND rejected_at IS NULL)
    THEN out := out || E'\nPASS 3 لسه مستني «استلام» الفرع التاني';
    ELSE fails := fails + 1; out := out || E'\nFAIL 3 not waiting'; END IF;
  EXCEPTION WHEN OTHERS THEN fails := fails + 1; out := out || E'\nFAIL 2: ' || SQLERRM; END;

  -- 4) two different accounts: the limit and the commission stay
  BEGIN
    tr := transfer_treasury_atomic(SHALABY, SEKKA, 100, 'تجربة 0317 حساب تاني', 'vodafone', 0, NULL, '01032890092', true, NULL, '01066565891', 'fixed', 10);
    fails := fails + 1; out := out || E'\nFAIL 4 a different account passed the limit';
  EXCEPTION WHEN OTHERS THEN out := out || E'\nPASS 4 حساب مختلف: الليميت لسه شغال — ' || left(SQLERRM, 70); END;
  BEGIN
    UPDATE vessel_accounts SET daily_limit = 60000 WHERE id = ACC;
    tr := transfer_treasury_atomic(SHALABY, SEKKA, 100, 'تجربة 0317 حساب تاني', 'vodafone', 0, NULL, '01032890092', true, NULL, '01066565891', 'fixed', 10);
    SELECT fee_amount INTO f FROM treasury_transfers WHERE id = tr;
    IF f = 10 THEN out := out || E'\nPASS 5 حساب مختلف: العمولة 10 اتحسبت'; ELSE fails := fails + 1; out := out || format(E'\nFAIL 5 fee %s', f); END IF;
  EXCEPTION WHEN OTHERS THEN fails := fails + 1; out := out || E'\nFAIL 5: ' || SQLERRM; END;

  PERFORM setval(k, (seq->>k)::bigint) FROM jsonb_object_keys(seq) k WHERE (SELECT last_value FROM pg_sequences WHERE schemaname = 'public' AND sequencename = k) IS DISTINCT FROM (seq->>k)::bigint;
  RAISE EXCEPTION 'DRY 0317 (rolled back) — % fail(s):%', fails, out;
END $t$;
