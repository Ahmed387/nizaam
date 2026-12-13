-- 0381 (owner 2026-12-13 03:24 «نفذ»; screenshots of سكة 13/12):
--  1. «تسجيل مستند بتاريخ قديم» works for a NEW purchase invoice. record_shipment_with_credit saves the shipment with today's
--     date and then moves it to the typed day with an UPDATE; the old trigger enforce_invoice_date_edit_permission read that
--     UPDATE as «editing the date» and refused everybody but the owner / general manager — ا/محمود علاء had the permission
--     and got «غير مسموح: تعديل تاريخ الفاتورة متاح لمالك الشركة …». The purchase now checks the same permission as the sale
--     (`can_datetime(uid, 'doc_backdate.create', branch)`, never a future day) and the trigger lets ONLY that first move of
--     the document it just made through (`app.new_doc_id`). Editing the date of an existing document is unchanged.
--  2. «الفلوس دي دخلت / طلعت من الدرج دلوقتي؟» (owner (ب)): a cash movement entered today with an OLD date used to fall out
--     of the open shift's drawer (the drawer counts by the movement's moment, 0358) — 13/12 01:35–02:19 ا/محمود entered
--     12/12's sale and vouchers (+24,030 cash), the drawer stayed 6,135 and refused a 9,000 payment. The form now asks; «آه»
--     is sent with `set_backdate_drawer(branch, true)` and the till row is stamped `treasury.drawer_shift_id` = the open
--     shift, so it counts in THAT shift's drawer (and in the «الدرج فيه …» check) whatever its date; «لا» = as before. A
--     manager who chose «من الدرج» (`set_drawer_intent`) is stamped the same way. A «إلغاء سند» of a stamped row follows
--     it while that shift is still open. Books, dates and reports do not move — only the drawer count.
--  3. «مين بيفتح وردية» per branch (owner «نفذ»): `shift_exempt_users` lists who does NOT open a shift in a branch
--     (default: everybody opens, as before). Set by the owner / general manager (`set_shift_required`), listed by
--     `shift_people(branch)`. An exempt person is never sent to «فتح الوردية» (`shift_exempt_branches()` for the app) and
--     may sell without a shift (`shift_sale_gate` → allowed, reason 'no_shift_needed'); his cash follows the drawer rules
--     for «somebody else's shift» (asked «من الدرج؟») or «no shift open» (counted at the next opening).

-- ── 1. backdated new purchase invoice ────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE d text; d0 text;
BEGIN
  d := pg_get_functiondef('public.enforce_invoice_date_edit_permission()'::regprocedure); d0 := d;
  d := replace(d, $a$BEGIN
  -- 0132: an edited return's replacement$a$, $b$BEGIN
  -- 0381: the first date of a document the same call just made (record_shipment_with_credit checked doc_backdate.create)
  IF NULLIF(current_setting('app.new_doc_id', true), '') = (to_jsonb(NEW) ->> 'id') THEN
    RETURN NEW;
  END IF;
  -- 0132: an edited return's replacement$b$);
  IF d = d0 THEN RAISE EXCEPTION '0381: enforce_invoice_date_edit_permission text not found'; END IF;
  EXECUTE d;

  d := pg_get_functiondef('public.record_shipment_with_credit(jsonb,jsonb,jsonb)'::regprocedure); d0 := d;
  d := replace(d, $a$  IF NULLIF(p_header->>'invoice_date','') IS NOT NULL THEN
    UPDATE public.shipments SET invoice_date = (p_header->>'invoice_date')::date WHERE id = v_ship;
  END IF;$a$, $b$  IF NULLIF(p_header->>'invoice_date','') IS NOT NULL THEN
    -- 0381: an old day needs «تسجيل مستند بتاريخ قديم» like the sale; never a future day
    IF NOT public.sahl_import_mode() AND (p_header->>'invoice_date')::date <> public.cairo_today() THEN
      IF (p_header->>'invoice_date')::date > public.cairo_today() THEN
        RAISE EXCEPTION 'تاريخ الفاتورة لا يكون في المستقبل' USING ERRCODE = '22023';
      END IF;
      IF NOT public.can_datetime(auth.uid(), 'doc_backdate.create', v_branch) THEN
        RAISE EXCEPTION 'تسجيل الفاتورة بتاريخ آخر يحتاج صلاحية «تسجيل مستند بتاريخ قديم» من صاحب الشركة' USING ERRCODE = '42501';
      END IF;
    END IF;
    PERFORM set_config('app.new_doc_id', v_ship::text, true);
    UPDATE public.shipments SET invoice_date = (p_header->>'invoice_date')::date WHERE id = v_ship;
    PERFORM set_config('app.new_doc_id', '', true);
  END IF;$b$);
  IF d = d0 THEN RAISE EXCEPTION '0381: record_shipment_with_credit text not found'; END IF;
  EXECUTE d;
END $$;

-- ── 2. old-dated cash in the open shift's drawer ─────────────────────────────────────────────────────────────────────
ALTER TABLE public.treasury ADD COLUMN IF NOT EXISTS drawer_shift_id uuid REFERENCES public.cashier_shifts(id);
COMMENT ON COLUMN public.treasury.drawer_shift_id IS '0381: counted in THIS shift''s drawer whatever its date («دخلت الدرج دلوقتي؟» = آه).';
CREATE INDEX IF NOT EXISTS treasury_drawer_shift_idx ON public.treasury (drawer_shift_id) WHERE drawer_shift_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.backdate_drawer_intents (
  user_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  in_drawer boolean NOT NULL,
  expires_at timestamptz NOT NULL
);
ALTER TABLE public.backdate_drawer_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.backdate_drawer_intents FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_backdate_drawer(p_branch uuid, p_in_drawer boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_uid uuid := auth.uid(); v_t uuid := public.current_tenant_id();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  IF p_in_drawer IS NULL THEN DELETE FROM public.backdate_drawer_intents WHERE user_id = v_uid; RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = p_branch AND b.tenant_id = v_t) THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  IF NOT (public.is_owner(v_uid) OR public.is_admin(v_uid) OR public.user_in_branch(v_uid, p_branch)) THEN
    RAISE EXCEPTION 'غير مسموح لك بهذا الفرع' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.backdate_drawer_intents (user_id, tenant_id, branch_id, in_drawer, expires_at)
  VALUES (v_uid, v_t, p_branch, p_in_drawer, now() + interval '10 minutes')
  ON CONFLICT (user_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id, branch_id = EXCLUDED.branch_id,
    in_drawer = EXCLUDED.in_drawer, expires_at = EXCLUDED.expires_at;
END $function$;

CREATE OR REPLACE FUNCTION public.treasury_in_drawer_trg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid; s record; v_int boolean; v_ref record; v_avail numeric; v_guard boolean := false; v_stamp boolean := false;
BEGIN
  IF COALESCE(NULLIF(NEW.payment_method, ''), 'cash') <> 'cash' THEN RETURN NEW; END IF;
  IF public.sahl_import_mode() THEN NEW.in_drawer := COALESCE(NEW.in_drawer, true); RETURN NEW; END IF;
  v_uid := COALESCE(NEW.created_by, auth.uid());
  IF NEW.category = 'إلغاء سند' AND NEW.reference_id IS NOT NULL THEN
    SELECT t.in_drawer, t.drawer_shift_id INTO v_ref FROM public.treasury t WHERE t.id = NEW.reference_id;
    IF NEW.in_drawer IS NULL THEN NEW.in_drawer := COALESCE(v_ref.in_drawer, true); END IF;
    -- 0381: the cancel of a stamped row follows it while its shift is still open
    IF NEW.drawer_shift_id IS NULL AND v_ref.drawer_shift_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.cashier_shifts c WHERE c.id = v_ref.drawer_shift_id AND c.status = 'open') THEN
      NEW.drawer_shift_id := v_ref.drawer_shift_id;
    END IF;
  ELSIF NEW.in_drawer IS NULL THEN
    IF v_uid IS NULL THEN
      NEW.in_drawer := true;
    ELSE
      SELECT id, cashier_id INTO s FROM public.cashier_shifts WHERE branch_id = NEW.branch_id AND status = 'open' ORDER BY opened_at DESC LIMIT 1;
      IF FOUND AND s.cashier_id = v_uid THEN
        NEW.in_drawer := true; v_guard := true;
        -- 0381: «الفلوس دي دخلت الدرج دلوقتي؟» = آه
        v_stamp := EXISTS (SELECT 1 FROM public.backdate_drawer_intents i
                            WHERE i.user_id = v_uid AND i.branch_id = NEW.branch_id AND i.expires_at > now() AND i.in_drawer);
      ELSE
        SELECT i.in_drawer INTO v_int FROM public.drawer_intents i WHERE i.user_id = v_uid AND i.branch_id = NEW.branch_id AND i.expires_at > now();
        IF FOUND THEN NEW.in_drawer := v_int; v_guard := v_int; v_stamp := v_int AND s.id IS NOT NULL;
        ELSIF s.id IS NOT NULL THEN NEW.in_drawer := false;   -- somebody else's shift is open and he did not say «من الدرج»
        ELSE NEW.in_drawer := true;                           -- no shift open: reaches the next opening, as before
        END IF;
      END IF;
      IF v_stamp AND NEW.in_drawer AND s.id IS NOT NULL AND NEW.drawer_shift_id IS NULL
         AND NEW.category NOT IN ('تصحيح قيد عكسي', 'رصيد افتتاحي') THEN
        NEW.drawer_shift_id := s.id;
      END IF;
    END IF;
  END IF;
  -- the drawer never pays more than it holds (only for what the drawer's holder / the person's own choice put in it)
  IF v_guard AND NEW.type = 'expense' AND NEW.in_drawer
     AND NEW.category NOT IN ('إلغاء سند', 'تصحيح قيد عكسي', 'رصيد افتتاحي')
     AND COALESCE(current_setting('app.shared_wallet_move', true), '') <> '1' THEN
    v_avail := public._drawer_available(NEW.branch_id);
    IF v_avail < NEW.amount THEN
      RAISE EXCEPTION 'الدرج فيه % ج.م فقط والمطلوب % ج.م — اختر وسيلة دفع أخرى، أو سجّل أولًا ما دخل الدرج.',
        to_char(greatest(v_avail, 0), 'FM999,999,990.00'), to_char(NEW.amount, 'FM999,999,990.00')
        USING ERRCODE = 'check_violation', HINT = 'DRAWER_SHORT';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.treasury_in_drawer_trg() FROM PUBLIC, anon, authenticated;

-- the drawer of a shift = rows stamped for it + (unstamped) rows written in it whose moment is in it
CREATE OR REPLACE FUNCTION public.shift_cash_movement(p_shift_id uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  WITH s AS (
    SELECT branch_id, cashier_id, opened_at, closed_at
    FROM public.cashier_shifts WHERE id = p_shift_id
  )
  SELECT COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END),0)::NUMERIC
  FROM public.treasury t JOIN s ON true
  WHERE t.branch_id = s.branch_id
    AND COALESCE(t.payment_method,'cash') = 'cash'
    AND t.in_drawer IS NOT FALSE
    AND NOT public._is_shift_correction(t.id, t.category, t.reference_id)
    AND (t.drawer_shift_id = p_shift_id
         OR (t.drawer_shift_id IS NULL
             AND t.created_at >= s.opened_at
             AND (s.closed_at IS NULL OR t.created_at < s.closed_at)
             AND COALESCE(t.moved_at, t.created_at) >= s.opened_at));
$function$;

DO $$
DECLARE d text; d0 text;
BEGIN
  -- the closing list shows the stamped rows too (flag «بتاريخ قديم»)
  d := pg_get_functiondef('public.shift_cash_ledger(uuid)'::regprocedure); d0 := d;
  d := replace(d, $a$      'counted', t.in_drawer IS NOT FALSE)$a$, $b$      'counted', t.in_drawer IS NOT FALSE, 'old_day', CASE WHEN t.drawer_shift_id IS NOT NULL THEN t.transaction_date END)$b$);
  d := replace(d, $a$     AND t.created_at >= s.opened_at AND (s.closed_at IS NULL OR t.created_at < s.closed_at)
     AND COALESCE(t.moved_at, t.created_at) >= s.opened_at
$a$, $b$     AND (t.drawer_shift_id = s.id
          OR (t.drawer_shift_id IS NULL
              AND t.created_at >= s.opened_at AND (s.closed_at IS NULL OR t.created_at < s.closed_at)
              AND COALESCE(t.moved_at, t.created_at) >= s.opened_at))
$b$);
  IF d = d0 OR position('drawer_shift_id = s.id' in d) = 0 OR position('old_day' in d) = 0 THEN RAISE EXCEPTION '0381: shift_cash_ledger text not found'; END IF;
  EXECUTE d;

  -- a row stamped for a shift belongs to that shift's count, never to the next opening
  d := pg_get_functiondef('public.expected_opening_cash__unguarded(uuid)'::regprocedure); d0 := d;
  d := replace(d, $a$      AND t.in_drawer IS NOT FALSE
      AND NOT public._is_shift_correction(t.id, t.category, t.reference_id)
  ),$a$, $b$      AND t.in_drawer IS NOT FALSE
      AND t.drawer_shift_id IS NULL
      AND NOT public._is_shift_correction(t.id, t.category, t.reference_id)
  ),$b$);
  IF d = d0 THEN RAISE EXCEPTION '0381: expected_opening_cash__unguarded text not found'; END IF;
  EXECUTE d;
END $$;

-- ── 3. who opens a shift in a branch ────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.shift_exempt_users (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  set_by uuid,
  set_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (branch_id, user_id)
);
ALTER TABLE public.shift_exempt_users ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shift_exempt_users FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.shift_is_exempt(p_uid uuid, p_branch uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT EXISTS (SELECT 1 FROM public.shift_exempt_users x WHERE x.user_id = p_uid AND x.branch_id = p_branch);
$function$;
REVOKE ALL ON FUNCTION public.shift_is_exempt(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- the branches where I do NOT open a shift (the app's «الوردية قبل أي حاجة» skips them)
CREATE OR REPLACE FUNCTION public.shift_exempt_branches()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT COALESCE(array_agg(x.branch_id), '{}') FROM public.shift_exempt_users x
   WHERE x.user_id = auth.uid() AND x.tenant_id = public.current_tenant_id();
$function$;

-- the people of a branch and whether each opens a shift (owner / general manager)
CREATE OR REPLACE FUNCTION public.shift_people(p_branch uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid := public.current_tenant_id(); v jsonb;
BEGIN
  IF NOT (public.is_owner(auth.uid()) OR public.is_admin(auth.uid())) THEN RAISE EXCEPTION 'للمالك أو المدير العام فقط' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = p_branch AND b.tenant_id = v_t) THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  WITH people AS (
    SELECT bu.user_id FROM public.branch_users bu WHERE bu.branch_id = p_branch AND bu.user_id IS NOT NULL
    UNION
    SELECT e.user_id FROM public.employees e WHERE e.branch_id = p_branch AND e.is_active AND e.user_id IS NOT NULL
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'user_id', p.user_id,
           'name', COALESCE(pr.name, e.name, pr.username),
           'job', COALESCE(e.job_title, ''),
           'role', (SELECT ur.role::text FROM public.user_roles ur WHERE ur.user_id = p.user_id AND ur.tenant_id = v_t
                     ORDER BY CASE ur.role::text WHEN 'branch_manager' THEN 1 WHEN 'cashier' THEN 2 WHEN 'warehouse' THEN 3 ELSE 9 END LIMIT 1),
           'opens', NOT public.shift_is_exempt(p.user_id, p_branch)) ORDER BY COALESCE(pr.name, e.name)), '[]'::jsonb)
    INTO v
    FROM people p
    JOIN public.profiles pr ON pr.id = p.user_id AND pr.tenant_id = v_t AND COALESCE(pr.is_active, true)
    LEFT JOIN LATERAL (SELECT e2.name, e2.job_title FROM public.employees e2 WHERE e2.user_id = p.user_id AND e2.is_active
                       ORDER BY (e2.branch_id = p_branch) DESC LIMIT 1) e ON true
   WHERE NOT public.is_owner(p.user_id) AND NOT public.is_admin(p.user_id) AND NOT public.is_super_admin(p.user_id)
     AND NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.user_id AND ur.tenant_id = v_t AND ur.role::text IN ('viewer', 'partner'));
  RETURN v;
END $function$;

CREATE OR REPLACE FUNCTION public.set_shift_required(p_branch uuid, p_user uuid, p_required boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid := public.current_tenant_id();
BEGIN
  IF NOT (public.is_owner(auth.uid()) OR public.is_admin(auth.uid())) THEN RAISE EXCEPTION 'للمالك أو المدير العام فقط' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = p_branch AND b.tenant_id = v_t) THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = p_user AND pr.tenant_id = v_t) THEN RAISE EXCEPTION 'الموظف غير موجود'; END IF;
  IF COALESCE(p_required, true) THEN
    DELETE FROM public.shift_exempt_users WHERE branch_id = p_branch AND user_id = p_user;
  ELSE
    INSERT INTO public.shift_exempt_users (tenant_id, branch_id, user_id, set_by) VALUES (v_t, p_branch, p_user, auth.uid())
    ON CONFLICT (branch_id, user_id) DO UPDATE SET set_by = EXCLUDED.set_by, set_at = now();
  END IF;
END $function$;

-- the sale gate: a person who does not open shifts in this branch sells without one
DO $$
DECLARE d text; d0 text;
BEGIN
  d := pg_get_functiondef('public.shift_sale_gate(uuid)'::regprocedure); d0 := d;
  d := replace(d, $a$  IF s.id IS NULL THEN
    shift_id := NULL; allowed := false; reason := 'no_shift';$a$, $b$  IF s.id IS NULL AND public.shift_is_exempt(auth.uid(), p_branch_id) THEN   -- 0381 «بدون وردية»
    shift_id := NULL; allowed := true; reason := 'no_shift_needed'; minutes_left := NULL; opening_status := NULL;
    RETURN NEXT; RETURN;
  END IF;
  IF s.id IS NULL THEN
    shift_id := NULL; allowed := false; reason := 'no_shift';$b$);
  IF d = d0 THEN RAISE EXCEPTION '0381: shift_sale_gate text not found'; END IF;
  EXECUTE d;
END $$;

REVOKE ALL ON FUNCTION public.set_backdate_drawer(uuid, boolean), public.shift_exempt_branches(), public.shift_people(uuid),
  public.set_shift_required(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_backdate_drawer(uuid, boolean), public.shift_exempt_branches(), public.shift_people(uuid),
  public.set_shift_required(uuid, uuid, boolean) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('set_backdate_drawer', '0381', '«الفلوس دي دخلت الدرج دلوقتي؟» لمستند بتاريخ قديم'),
  ('shift_exempt_branches', '0381', 'الفروع اللي مبفتحش فيها وردية'),
  ('shift_people', '0381', 'مين بيفتح وردية — المالك / المدير العام'),
  ('set_shift_required', '0381', 'مين بيفتح وردية — المالك / المدير العام')
ON CONFLICT DO NOTHING;
