-- 0427 (audit round 3, 2026-12-19): the «وضع الدعم» gate (`super_support_gate`, RESTRICTIVE, on 72 tables) was evaluated
-- once PER ROW for every user: `(SELECT super_reads_tenant(tbl.tenant_id))` is a correlated sub-plan, and the function is
-- SECURITY DEFINER (not inlined), so each row re-ran `is_super_admin(auth.uid())`. On the branch till page (مكتب ومخزن شلبى,
-- 7,489 treasury rows) the gate alone cost 0.56 s of a 0.80 s scan, and the page reads the till in pages → 3–4.4 s requests.
-- Now the gate first asks, once per query, whether the caller is a platform admin at all; only a platform admin reaches the
-- per-row tenant check. The rule itself is unchanged: a normal user is never blocked by this gate, a platform admin reads
-- another company only during an open support session.
--
-- «صحة النظام» false alarms (same migration):
--   * T4 «تحويل خزنة معلق» listed a transfer that was CANCELLED (عبدالمنعم → شلبى 2,500 of 2026-12-05, cancelled 8 minutes
--     later): the check ignored `cancelled_at`. A cancelled transfer is not pending.
--   * G1 «الحساب الجاري بين الفروع (1910) مش صفر» fires as an ERROR while a money transfer between branches is on its way:
--     the send posts Dr 1910 at once and the receive posts Cr 1910 later (AGENTS 0140: «1910 is back to 0 once received»).
--     Today's 35,000 عبدالمنعم → شلبى (not received yet) raised it. G1 now compares 1910 with the money still on its way
--     (transfers not received / rejected / cancelled) and says how much is on its way; anything else is still an error.
-- Both checks are patched in place from `pg_get_functiondef` (raises if the text is not found).
-- APPLIED 2026-12-19 after the owner's «طبّق»: 72 gates on the new form, T4 and G1 false alarms gone (checks D1:2 L3:2 S1:45 S2:5 S3:1506), شلبى till as branch manager 0.074 s for 7,489 rows, super admin still reads 15,187.

DO $g$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname = 'super_support_gate' LOOP
    EXECUTE format(
      'ALTER POLICY super_support_gate ON public.%I USING ((SELECT NOT public.is_super_admin((SELECT auth.uid()))) OR public.super_reads_tenant(tenant_id))',
      t);
  END LOOP;
END $g$;

DO $p$
DECLARE d text; d2 text;
BEGIN
  d := pg_get_functiondef('public.system_integrity_audit(uuid)'::regprocedure);
  d2 := replace(d, $a$   WHERE tt.tenant_id = v_t AND tt.rejected_at IS NULL
     AND ((tt.acknowledged_at IS NULL$a$, $b$   WHERE tt.tenant_id = v_t AND tt.rejected_at IS NULL AND tt.cancelled_at IS NULL   -- 0427
     AND ((tt.acknowledged_at IS NULL$b$);
  IF d2 = d THEN RAISE EXCEPTION '0427: T4 text not found'; END IF;
  EXECUTE d2;

  d := pg_get_functiondef('public.system_integrity_audit_gl(uuid)'::regprocedure);
  d2 := replace(d, $a$DECLARE r jsonb; r2 record;
BEGIN
  r := public.ledger_gl_reconciliation(p_tenant);
  IF abs((r->>'inter_branch_1910_total')::numeric) > 0.005 THEN
    check_code := 'G1'; severity := 'error'; area := 'journal'; title := 'الحساب الجاري بين الفروع (1910) مش صفر على مستوى الشركة';
    details := 'رصيد 1910 = ' || (r->>'inter_branch_1910_total'); amount := (r->>'inter_branch_1910_total')::numeric;$a$,
  $b$DECLARE r jsonb; r2 record; v_transit numeric;
BEGIN
  r := public.ledger_gl_reconciliation(p_tenant);
  -- 0427: money sent to another branch and not received yet sits on 1910 until it is received (AGENTS 0140)
  SELECT coalesce(sum(tt.amount), 0) INTO v_transit FROM treasury_transfers tt
   WHERE tt.tenant_id = p_tenant AND tt.received_by IS NULL AND tt.dest_credited_at IS NULL AND tt.acknowledged_at IS NULL
     AND tt.rejected_at IS NULL AND tt.cancelled_at IS NULL;
  IF abs((r->>'inter_branch_1910_total')::numeric - v_transit) > 0.005 THEN
    check_code := 'G1'; severity := 'error'; area := 'journal'; title := 'الحساب الجاري بين الفروع (1910) مش صفر على مستوى الشركة';
    details := 'رصيد 1910 = ' || (r->>'inter_branch_1910_total')
               || CASE WHEN v_transit <> 0 THEN ' — منه ' || v_transit || ' تحويلات لسه ما اتستلمتش' ELSE '' END;
    amount := round((r->>'inter_branch_1910_total')::numeric - v_transit, 2);$b$);
  IF d2 = d THEN RAISE EXCEPTION '0427: G1 text not found'; END IF;
  EXECUTE d2;
END $p$;
