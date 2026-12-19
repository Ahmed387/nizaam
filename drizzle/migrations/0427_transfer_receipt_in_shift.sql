-- APPLIED 2026-12-19 to production after the owner's «طبّق» (live check: received today → written at the moment accepted; received a day late → stamped to the open shift; T4 skips cancelled).
-- 0427 (owner 2026-12-19 «افحص سجل الورديات والخزنة … فحص شامل ودقيق جداً»): what the shifts / till audit found against the
-- agreed shift rules (0368: «the shift's cashier → in the drawer»; 0358: the drawer counts a till row by the moment it was written).
--   1. Accepting a money transfer from another branch («استلام» in تحويل الفلوس بين الفروع) wrote the receiving till row with the
--      SENDER's time (`created_at` = sent + 1 second), not the moment it was accepted. When a shift opened / closed between the
--      two, the money reached NO drawer: not the shift that accepted it (row older than its opening) and not the next opening
--      (row older than the last closing). Live examples, all at «مكتب ومخزن شلبى» (cashier ا/محمد طه):
--        • 60,000 sent from سكة 12/12 00:20, accepted 12/12 13:57 inside shift c8fcff19 → the close counted 60,812 against an
--          expected 812 = a false +60,000 «زيادة» (the owner cancelled the difference).
--        • 52,000 (سكة, sent 15/12 01:15) + 7,000 (عبدالمنعم, sent 14/12 22:41), both accepted inside shift a6b861db on 15/12
--          → the next close (7ced6ff2) a false +59,000 (cancelled).
--        • 30,000 (سكة, sent 17/12 01:07, accepted 17/12 16:28 with no shift open) → shift 0cdba5c6 a false +30,000 (cancelled),
--          then «المتوقع عند الفتح» of 08cb0f33 = −27,273 (a negative drawer).
--      Fix: a receipt (or a refused / partly refused transfer's money back) accepted on the transfer's own day is written at the
--      moment it is accepted (date unchanged — books, periods and reports keep the same day). Accepted on a LATER day it keeps
--      the transfer's day as before, and when a shift is open and the money is in its drawer the row is stamped for that shift
--      (`drawer_shift_id`, the 0381 mechanism) so the drawer counts it now. Editing a transfer later never stamps (0358).
--   2. `system_integrity_audit` T4 listed a CANCELLED transfer as «تحويل خزنة معلق» (2,500, 05/12, عبدالمنعم → شلبى): cancelled
--      transfers are left out like rejected ones.
-- Nothing on screen changes; no existing row is changed.

-- 1a -------------------------------------------------------------------------------------------------------------------
DO $patch$
DECLARE v_def text; v_new text;
BEGIN
  v_def := pg_get_functiondef('public.receive_treasury_transfer(uuid, numeric, text, text, text)'::regprocedure);
  v_new := replace(v_def,
    $o$v_ts := greatest(tr.created_at + interval '1 second', (v_day + time '00:00') AT TIME ZONE 'Africa/Cairo');$o$,
    $n$-- 0427: accepted on the transfer's own day → the moment it was accepted (the drawer that took it counts it)
  v_ts := CASE WHEN (now() AT TIME ZONE 'Africa/Cairo')::date = v_day THEN now()
               ELSE greatest(tr.created_at + interval '1 second', (v_day + time '00:00') AT TIME ZONE 'Africa/Cairo') END;$n$);
  IF v_new = v_def THEN RAISE EXCEPTION '0427: receive_treasury_transfer body not as expected'; END IF;
  EXECUTE v_new;
END $patch$;

-- 1b -------------------------------------------------------------------------------------------------------------------
DO $patch$
DECLARE v_def text; v_new text;
BEGIN
  v_def := pg_get_functiondef('public.treasury_in_drawer_trg()'::regprocedure);
  v_new := replace(v_def,
    $o$      IF v_stamp AND NEW.in_drawer AND s.id IS NOT NULL AND NEW.drawer_shift_id IS NULL$o$,
    $n$      -- 0427: a transfer from another branch accepted now, dated before this shift opened (accepted on a later day),
      -- is in this drawer now — the first receipt only (an edit of an old transfer never touches the current drawer, 0358)
      IF NOT v_stamp AND NEW.in_drawer AND s.id IS NOT NULL AND NEW.category = 'transfer' AND NEW.type = 'income'
         AND NEW.reference_id IS NOT NULL
         AND NEW.created_at < (SELECT c.opened_at FROM public.cashier_shifts c WHERE c.id = s.id)
         AND EXISTS (SELECT 1 FROM public.treasury_transfers x
                      WHERE x.id = NEW.reference_id AND x.to_branch_id = NEW.branch_id
                        AND x.acknowledged_at IS NULL AND x.rejected_at IS NULL) THEN
        v_stamp := true;
      END IF;
      IF v_stamp AND NEW.in_drawer AND s.id IS NOT NULL AND NEW.drawer_shift_id IS NULL$n$);
  IF v_new = v_def THEN RAISE EXCEPTION '0427: treasury_in_drawer_trg body not as expected'; END IF;
  EXECUTE v_new;
END $patch$;

-- 2 --------------------------------------------------------------------------------------------------------------------
DO $patch$
DECLARE v_oid regprocedure; v_def text; v_new text;
BEGIN
  SELECT p.oid::regprocedure INTO v_oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'system_integrity_audit';
  v_def := pg_get_functiondef(v_oid);
  v_new := replace(v_def,
    $o$WHERE tt.tenant_id = v_t AND tt.rejected_at IS NULL$o$,
    $n$WHERE tt.tenant_id = v_t AND tt.rejected_at IS NULL AND tt.cancelled_at IS NULL$n$);
  IF v_new = v_def THEN RAISE EXCEPTION '0427: system_integrity_audit T4 not as expected'; END IF;
  EXECUTE v_new;
END $patch$;
