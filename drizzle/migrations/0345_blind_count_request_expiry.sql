-- 0345 (owner «طبق» 2026-12-09 15:38):
-- 1) «إخفاء المتوقع عن الكاشير» (blind count): a company switch + a per-branch override (hidden / shown / like the company).
--    For a hidden cashier the server never returns the expected drawer (expected_opening_cash, branch_open_shift,
--    shift_expected_cash → NULL); `shift_count_check` answers only «مطابق / غير مطابق» (8 checks per 10 minutes).
--    Owner / admin always see it. The opening / takeover / closing row returned after saving carries the expected amount, so
--    the screen can say «المفترض في الدرج X — تم إرسال إشعار إلى المسؤول» once the cashier confirmed his count twice.
-- 2) Shift-difference notices also reach the branch's managers (_shift_tell_owners).
-- 3) A shift difference can be CANCELLED (state 'cancelled', no till row, no entry, nothing in the employee file).
-- 4) «مدة الطلبات»: per company and request kind a number of hours (no row = never expires). pg_cron «request-expiry» every
--    15 minutes rejects what waited longer, through the system's own reject paths run as the company owner:
--    a stock / money transfer goes back to the sender (reject_transfer(_group) / reject_treasury_transfer), the rest changes
--    nothing. Reason «انتهت المدة بدون رد»; each attempt is logged in request_expiry_log.
-- 5) `inbox_closed_requests(days)`: every rejected / cancelled / expired request for the «الطلبات الملغاة» tab.
-- 6) One-off: the 4 open opening differences and the 7 approval requests made before 2026-12-01 are cancelled
--    «أُلغي بقرار المالك» with NO effect (no till row, no voucher change, their rejection notifications removed).

-- ── tables ──────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.shift_count_settings (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.branches(id) ON DELETE CASCADE,
  hidden boolean NOT NULL,
  updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS shift_count_settings_one ON public.shift_count_settings (tenant_id, branch_id) NULLS NOT DISTINCT;
ALTER TABLE public.shift_count_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shift_count_settings FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.request_expiry_settings (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('doc_edit', 'discount', 'below_cost', 'advance', 'branch_request', 'contact_transfer', 'stock_transfer', 'treasury_transfer', 'shift_diff')),
  hours numeric(8, 2) NOT NULL CHECK (hours > 0),
  updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kind)
);
ALTER TABLE public.request_expiry_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.request_expiry_settings FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.request_expiry_log (
  id bigserial PRIMARY KEY, tenant_id uuid NOT NULL, kind text NOT NULL, ref_id uuid, at timestamptz NOT NULL DEFAULT now(), ok boolean NOT NULL, error text
);
ALTER TABLE public.request_expiry_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.request_expiry_log FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.shift_count_checks (user_id uuid NOT NULL, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS shift_count_checks_user ON public.shift_count_checks (user_id, at);
ALTER TABLE public.shift_count_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shift_count_checks FROM PUBLIC, anon, authenticated;

-- ── cancelled state for shift differences ───────────────────────────────────────────────────────────────
DO $$ DECLARE c record; BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.cashier_shifts'::regclass AND contype = 'c'
            AND (pg_get_constraintdef(oid) LIKE '%opening_diff_state%' OR pg_get_constraintdef(oid) LIKE '%closing_diff_state%') LOOP
    EXECUTE format('ALTER TABLE public.cashier_shifts DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE public.cashier_shifts ADD CONSTRAINT cashier_shifts_opening_diff_state_check CHECK (opening_diff_state IN ('none', 'open', 'fixed', 'settled', 'cancelled'));
ALTER TABLE public.cashier_shifts ADD CONSTRAINT cashier_shifts_closing_diff_state_check CHECK (closing_diff_state IN ('none', 'open', 'settled', 'cancelled'));

-- ── blind count ─────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._shift_blind_for(p_user uuid, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE WHEN p_user IS NULL OR public.is_owner(p_user) OR public.is_admin(p_user) OR public.is_super_admin(p_user) THEN false
    ELSE COALESCE((SELECT s.hidden FROM public.shift_count_settings s WHERE s.branch_id = p_branch),
                  (SELECT s.hidden FROM public.shift_count_settings s JOIN public.branches b ON b.tenant_id = s.tenant_id
                    WHERE b.id = p_branch AND s.branch_id IS NULL), false) END
$$;

CREATE OR REPLACE FUNCTION public.shift_blind_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid := public.current_tenant_id(); v_company boolean;
BEGIN
  IF NOT (public.is_owner(auth.uid()) OR public.is_admin(auth.uid())) THEN RAISE EXCEPTION 'غير مسموح' USING ERRCODE = '42501'; END IF;
  SELECT hidden INTO v_company FROM public.shift_count_settings WHERE tenant_id = v_t AND branch_id IS NULL;
  RETURN jsonb_build_object('company', COALESCE(v_company, false), 'can_edit', public.is_owner(auth.uid()),
    'branches', COALESCE((SELECT jsonb_agg(jsonb_build_object('branch_id', b.id, 'name', b.name,
        'mode', CASE WHEN s.hidden IS NULL THEN 'inherit' WHEN s.hidden THEN 'hidden' ELSE 'shown' END,
        'hidden', COALESCE(s.hidden, v_company, false)) ORDER BY b.name)
      FROM public.branches b LEFT JOIN public.shift_count_settings s ON s.branch_id = b.id
     WHERE b.tenant_id = v_t AND COALESCE(b.is_system, false) = false AND COALESCE(b.is_active, true)), '[]'::jsonb));
END $function$;

CREATE OR REPLACE FUNCTION public.set_shift_blind_count(p_branch uuid, p_mode text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid := public.current_tenant_id();
BEGIN
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'هذا الإعداد لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  IF p_branch IS NULL THEN
    IF p_mode NOT IN ('hidden', 'shown') THEN RAISE EXCEPTION 'اختيار غير معروف'; END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_branch AND tenant_id = v_t) THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
    IF p_mode NOT IN ('hidden', 'shown', 'inherit') THEN RAISE EXCEPTION 'اختيار غير معروف'; END IF;
  END IF;
  IF p_mode = 'inherit' THEN
    DELETE FROM public.shift_count_settings WHERE tenant_id = v_t AND branch_id = p_branch;
  ELSE
    INSERT INTO public.shift_count_settings (tenant_id, branch_id, hidden, updated_by) VALUES (v_t, p_branch, p_mode = 'hidden', auth.uid())
    ON CONFLICT (tenant_id, branch_id) DO UPDATE SET hidden = EXCLUDED.hidden, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
  RETURN public.shift_blind_state();
END $function$;

CREATE OR REPLACE FUNCTION public.shift_count_view(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  PERFORM public.guard_read_branch(p_branch);
  RETURN jsonb_build_object('blind', public._shift_blind_for(auth.uid(), p_branch));
END $function$;

CREATE OR REPLACE FUNCTION public.shift_count_check(p_kind text, p_branch uuid, p_shift uuid, p_counted numeric) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v numeric; n int; s public.cashier_shifts%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_branch AND tenant_id = public.current_tenant_id()) THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  IF NOT (public.is_admin(auth.uid()) OR public.is_owner(auth.uid()) OR public.user_in_branch(auth.uid(), p_branch)) THEN
    RAISE EXCEPTION 'غير مسموح لك بهذا الفرع' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(p_counted, -1) < 0 THEN RAISE EXCEPTION 'اكتب المبلغ الذي عددته في الدرج'; END IF;
  SELECT count(*) INTO n FROM public.shift_count_checks WHERE user_id = auth.uid() AND at > now() - interval '10 minutes';
  IF n >= 8 THEN RAISE EXCEPTION 'محاولات كثيرة — انتظر بضع دقائق ثم أعد العدّ'; END IF;
  INSERT INTO public.shift_count_checks (user_id) VALUES (auth.uid());
  DELETE FROM public.shift_count_checks WHERE at < now() - interval '1 day';
  IF p_kind = 'open' THEN
    v := public.expected_opening_cash__unguarded(p_branch);
  ELSIF p_kind = 'takeover' THEN
    SELECT * INTO s FROM public.cashier_shifts WHERE branch_id = p_branch AND status = 'open' AND cashier_id IS DISTINCT FROM auth.uid() LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'لا توجد وردية مفتوحة لزميل في هذا الفرع'; END IF;
    v := round(COALESCE(s.opening_cash, 0) + COALESCE(public.shift_cash_movement(s.id), public.shift_cash_sales__unguarded(s.id), 0), 2);
  ELSIF p_kind = 'close' THEN
    SELECT * INTO s FROM public.cashier_shifts WHERE id = p_shift AND branch_id = p_branch AND status = 'open';
    IF NOT FOUND THEN RAISE EXCEPTION 'الوردية غير موجودة أو مغلقة'; END IF;
    IF s.cashier_id <> auth.uid() AND NOT (public.is_admin(auth.uid()) OR public.is_owner(auth.uid())) THEN
      RAISE EXCEPTION 'مسموح فقط لصاحب الوردية أو الأدمن' USING ERRCODE = '42501';
    END IF;
    v := round(COALESCE(s.opening_cash, 0) + COALESCE(public.shift_cash_movement(s.id), public.shift_cash_sales__unguarded(s.id), 0), 2);
  ELSE
    RAISE EXCEPTION 'نوع العدّ غير معروف';
  END IF;
  RETURN jsonb_build_object('match', abs(round(COALESCE(p_counted, 0), 2) - COALESCE(v, 0)) < 0.01);
END $function$;

-- the readers that show the expected drawer give nothing to a blind cashier
CREATE OR REPLACE FUNCTION public.expected_opening_cash(p_branch_id uuid) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  -- Step 6D (SEC-007): company / branch guard in front of the original body
  PERFORM public.guard_read_branch(p_branch_id);
  -- 0345: a blind cashier never reads the expected drawer
  IF public._shift_blind_for(auth.uid(), p_branch_id) THEN RETURN NULL; END IF;
  RETURN public.expected_opening_cash__unguarded(p_branch_id);
END $function$;

CREATE OR REPLACE FUNCTION public.shift_expected_cash(p_shift uuid) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s public.cashier_shifts%ROWTYPE;
BEGIN
  PERFORM public.guard_read_shift(p_shift);
  SELECT * INTO s FROM public.cashier_shifts WHERE id = p_shift;
  IF NOT FOUND THEN RAISE EXCEPTION 'الوردية غير موجودة'; END IF;
  IF s.status = 'open' AND public._shift_blind_for(auth.uid(), s.branch_id) THEN RETURN NULL; END IF;
  RETURN round(COALESCE(s.opening_cash, 0) + COALESCE(public.shift_cash_movement(s.id), public.shift_cash_sales__unguarded(s.id), 0), 2);
END $function$;

CREATE OR REPLACE FUNCTION public.branch_open_shift(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s public.cashier_shifts%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = p_branch AND b.tenant_id = public.current_tenant_id()) THEN
    RAISE EXCEPTION 'الفرع غير موجود';
  END IF;
  IF NOT (public.is_admin(auth.uid()) OR public.is_owner(auth.uid()) OR public.user_in_branch(auth.uid(), p_branch)) THEN
    RAISE EXCEPTION 'غير مسموح لك بهذا الفرع' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM public.cashier_shifts WHERE branch_id = p_branch AND status = 'open' ORDER BY opened_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', s.id, 'cashier_id', s.cashier_id, 'mine', s.cashier_id = auth.uid(),
    'cashier_name', (SELECT name FROM public.profiles WHERE id = s.cashier_id), 'opened_at', s.opened_at,
    'opening_cash', CASE WHEN public._shift_blind_for(auth.uid(), p_branch) THEN NULL ELSE COALESCE(s.opening_cash, 0) END,
    'expected', CASE WHEN public._shift_blind_for(auth.uid(), p_branch) THEN NULL
      ELSE round(COALESCE(s.opening_cash, 0) + COALESCE(public.shift_cash_movement(s.id), public.shift_cash_sales__unguarded(s.id), 0), 2) END);
END $function$;

-- differences also reach the managers of the shift's branch («المسؤول / مديرك»)
CREATE OR REPLACE FUNCTION public._shift_tell_owners(p_tenant uuid, p_title text, p_body text, p_type text, p_link text, p_shift uuid, p_tg boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  SELECT DISTINCT p_tenant, x.user_id, p_title, p_body, p_type, p_link, 'cashier_shifts', p_shift
    FROM (SELECT ur.user_id FROM public.user_roles ur WHERE ur.tenant_id = p_tenant AND ur.role IN ('owner', 'admin')
          UNION
          SELECT ur.user_id FROM public.user_roles ur
            JOIN public.branch_users bu ON bu.user_id = ur.user_id
            JOIN public.cashier_shifts s ON s.id = p_shift AND s.branch_id = bu.branch_id
           WHERE ur.tenant_id = p_tenant AND ur.role = 'branch_manager') x
   WHERE x.user_id IS DISTINCT FROM auth.uid();
  IF p_tg AND public.tenant_feature_allowed(p_tenant, 'svc.telegram_shift_alerts') THEN
    INSERT INTO public.tg_text_queue (tenant_id, text, what) VALUES (p_tenant, '🔔 ' || p_title || E'\n' || p_body, 'فتح وردية يوم إجازة');
  END IF;
END $$;

-- ── cancel a shift difference (no money, nothing in the employee file) ──────────────────────────────────
CREATE OR REPLACE FUNCTION public._shift_diff_cancel(p_shift uuid, p_moment text, p_reason text, p_by uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v jsonb := jsonb_build_object('cancelled', true, 'reason', p_reason, 'by', p_by, 'at', now());
BEGIN
  IF p_moment = 'opening' THEN
    UPDATE public.cashier_shifts SET opening_diff_state = 'cancelled', opening_settlement = v
     WHERE id = p_shift AND opening_diff_state = 'open';
  ELSIF p_moment = 'closing' THEN
    UPDATE public.cashier_shifts SET closing_diff_state = 'cancelled', closing_settlement = v
     WHERE id = p_shift AND closing_diff_state = 'open';
  ELSE RAISE EXCEPTION 'نوع الفرق غير معروف';
  END IF;
  RETURN FOUND;
END $function$;

CREATE OR REPLACE FUNCTION public.cancel_shift_diff(p_shift uuid, p_moment text, p_reason text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'إلغاء فرق العهدة لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cashier_shifts WHERE id = p_shift AND tenant_id = public.current_tenant_id()) THEN RAISE EXCEPTION 'الوردية غير موجودة'; END IF;
  IF NOT public._shift_diff_cancel(p_shift, p_moment, COALESCE(nullif(btrim(p_reason), ''), 'أُلغي بقرار المالك'), auth.uid()) THEN
    RAISE EXCEPTION 'لا يوجد فرق بانتظار القرار في هذه الوردية';
  END IF;
END $function$;

-- ── «مدة الطلبات» ───────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.request_expiry_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF NOT (public.is_owner(auth.uid()) OR public.is_admin(auth.uid())) THEN RAISE EXCEPTION 'غير مسموح' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('can_edit', public.is_owner(auth.uid()),
    'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object('kind', kind, 'hours', hours)) FROM public.request_expiry_settings WHERE tenant_id = public.current_tenant_id()), '[]'::jsonb),
    'last', (SELECT jsonb_build_object('at', max(at), 'ok', count(*) FILTER (WHERE ok), 'failed', count(*) FILTER (WHERE NOT ok))
               FROM public.request_expiry_log WHERE tenant_id = public.current_tenant_id() AND at > now() - interval '7 days'));
END $function$;

CREATE OR REPLACE FUNCTION public.set_request_expiry(p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid := public.current_tenant_id(); r jsonb; v_h numeric;
BEGIN
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'هذا الإعداد لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) LOOP
    v_h := nullif(r->>'hours', '')::numeric;
    IF v_h IS NULL OR v_h <= 0 THEN
      DELETE FROM public.request_expiry_settings WHERE tenant_id = v_t AND kind = r->>'kind';
    ELSE
      IF v_h > 24 * 90 THEN RAISE EXCEPTION 'أقصى مدة 90 يوماً'; END IF;
      INSERT INTO public.request_expiry_settings (tenant_id, kind, hours, updated_by) VALUES (v_t, r->>'kind', v_h, auth.uid())
      ON CONFLICT (tenant_id, kind) DO UPDATE SET hours = EXCLUDED.hours, updated_by = EXCLUDED.updated_by, updated_at = now();
    END IF;
  END LOOP;
  RETURN public.request_expiry_get();
END $function$;

CREATE OR REPLACE FUNCTION public._expiry_log(p_tenant uuid, p_kind text, p_ref uuid, p_ok boolean, p_err text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  INSERT INTO public.request_expiry_log (tenant_id, kind, ref_id, ok, error) VALUES (p_tenant, p_kind, p_ref, p_ok, p_err);
$$;

CREATE OR REPLACE FUNCTION public.expire_requests() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE t record; k record; r record; v_cut timestamptz; v_n int := 0; v_reason text := 'انتهت المدة بدون رد';
BEGIN
  FOR t IN SELECT DISTINCT s.tenant_id, te.owner_user_id FROM public.request_expiry_settings s JOIN public.tenants te ON te.id = s.tenant_id
            WHERE te.owner_user_id IS NOT NULL AND NOT COALESCE(te.is_suspended, false) LOOP
    -- the system's own reject paths run as the company owner
    PERFORM set_config('request.jwt.claims', json_build_object('sub', t.owner_user_id, 'role', 'authenticated')::text, true);
    FOR k IN SELECT kind, hours FROM public.request_expiry_settings WHERE tenant_id = t.tenant_id LOOP
      v_cut := now() - make_interval(secs => (k.hours * 3600)::double precision);
      IF k.kind IN ('doc_edit', 'stock_transfer', 'treasury_transfer') THEN
        FOR r IN SELECT id FROM public.approval_requests WHERE tenant_id = t.tenant_id AND status = 'pending' AND created_at < v_cut
                   AND CASE k.kind WHEN 'doc_edit' THEN entity_type NOT IN ('treasury_transfer', 'stock_transfer') ELSE entity_type = k.kind END LOOP
          BEGIN
            UPDATE public.approval_requests SET status = 'rejected', admin_note = v_reason, admin_id = t.owner_user_id WHERE id = r.id AND status = 'pending';
            PERFORM public._expiry_log(t.tenant_id, k.kind, r.id, true, NULL); v_n := v_n + 1;
          EXCEPTION WHEN OTHERS THEN PERFORM public._expiry_log(t.tenant_id, k.kind, r.id, false, SQLERRM); END;
        END LOOP;
      END IF;
      IF k.kind = 'discount' THEN
        FOR r IN SELECT id, cashier_id, branch_id FROM public.discount_approval_requests WHERE tenant_id = t.tenant_id AND status = 'pending' AND created_at < v_cut LOOP
          BEGIN
            UPDATE public.discount_approval_requests SET status = 'rejected', admin_note = v_reason, decided_by = t.owner_user_id, decided_at = now() WHERE id = r.id;
            INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
            VALUES (t.tenant_id, r.cashier_id, 'انتهت مدة طلب الخصم', 'لم يُرد على طلب الخصم خلال المدة المحددة فأُلغي.', 'general', '/branch/' || r.branch_id || '/sales/new', 'discount_approval_requests', r.id);
            PERFORM public._expiry_log(t.tenant_id, k.kind, r.id, true, NULL); v_n := v_n + 1;
          EXCEPTION WHEN OTHERS THEN PERFORM public._expiry_log(t.tenant_id, k.kind, r.id, false, SQLERRM); END;
        END LOOP;
      ELSIF k.kind = 'below_cost' THEN
        FOR r IN SELECT id FROM public.below_cost_requests WHERE tenant_id = t.tenant_id AND status = 'pending' AND created_at < v_cut LOOP
          BEGIN PERFORM public.decide_below_cost_request(r.id, false, v_reason); PERFORM public._expiry_log(t.tenant_id, k.kind, r.id, true, NULL); v_n := v_n + 1;
          EXCEPTION WHEN OTHERS THEN PERFORM public._expiry_log(t.tenant_id, k.kind, r.id, false, SQLERRM); END;
        END LOOP;
      ELSIF k.kind = 'advance' THEN
        FOR r IN SELECT id, requested_by FROM public.advance_requests WHERE tenant_id = t.tenant_id AND status IN ('pending_branch_manager', 'pending_admin') AND created_at < v_cut LOOP
          BEGIN
            UPDATE public.advance_requests SET status = 'rejected', rejection_reason = v_reason, admin_id = t.owner_user_id, admin_decision_at = now() WHERE id = r.id;
            IF r.requested_by IS NOT NULL THEN
              INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
              VALUES (t.tenant_id, r.requested_by, 'انتهت مدة طلب السلفة', 'لم يُرد على طلب السلفة خلال المدة المحددة فأُلغي.', 'general', NULL, 'advance_requests', r.id);
            END IF;
            PERFORM public._expiry_log(t.tenant_id, k.kind, r.id, true, NULL); v_n := v_n + 1;
          EXCEPTION WHEN OTHERS THEN PERFORM public._expiry_log(t.tenant_id, k.kind, r.id, false, SQLERRM); END;
        END LOOP;
      ELSIF k.kind = 'branch_request' THEN
        FOR r IN SELECT id FROM public.branch_requests WHERE tenant_id = t.tenant_id AND status = 'pending' AND created_at < v_cut LOOP
          BEGIN PERFORM public.reject_branch_request(r.id, v_reason); PERFORM public._expiry_log(t.tenant_id, k.kind, r.id, true, NULL); v_n := v_n + 1;
          EXCEPTION WHEN OTHERS THEN PERFORM public._expiry_log(t.tenant_id, k.kind, r.id, false, SQLERRM); END;
        END LOOP;
      ELSIF k.kind = 'contact_transfer' THEN
        FOR r IN SELECT id FROM public.contact_transfers WHERE tenant_id = t.tenant_id AND approval_status = 'pending' AND status = 'active' AND created_at < v_cut LOOP
          BEGIN PERFORM public.decide_contact_transfer(r.id, false, v_reason); PERFORM public._expiry_log(t.tenant_id, k.kind, r.id, true, NULL); v_n := v_n + 1;
          EXCEPTION WHEN OTHERS THEN PERFORM public._expiry_log(t.tenant_id, k.kind, r.id, false, SQLERRM); END;
        END LOOP;
      ELSIF k.kind = 'stock_transfer' THEN
        -- the goods go back to the sender (the reject path), one group at a time
        FOR r IN SELECT COALESCE(group_id, id) AS gid, (group_id IS NOT NULL) AS grouped FROM public.stock_transfers
                  WHERE tenant_id = t.tenant_id AND status = 'pending' GROUP BY 1, 2 HAVING min(created_at) < v_cut LOOP
          BEGIN
            IF r.grouped THEN PERFORM public.reject_transfer_group(r.gid, v_reason); ELSE PERFORM public.reject_transfer(r.gid, v_reason); END IF;
            PERFORM public._expiry_log(t.tenant_id, k.kind, r.gid, true, NULL); v_n := v_n + 1;
          EXCEPTION WHEN OTHERS THEN PERFORM public._expiry_log(t.tenant_id, k.kind, r.gid, false, SQLERRM); END;
        END LOOP;
      ELSIF k.kind = 'treasury_transfer' THEN
        -- the money goes back to the sender's till (receive 0)
        FOR r IN SELECT id FROM public.treasury_transfers WHERE tenant_id = t.tenant_id AND COALESCE(approval_status, 'approved') = 'approved'
                    AND acknowledged_at IS NULL AND rejected_at IS NULL AND cancelled_at IS NULL AND created_at < v_cut LOOP
          BEGIN PERFORM public.reject_treasury_transfer(r.id, v_reason); PERFORM public._expiry_log(t.tenant_id, k.kind, r.id, true, NULL); v_n := v_n + 1;
          EXCEPTION WHEN OTHERS THEN PERFORM public._expiry_log(t.tenant_id, k.kind, r.id, false, SQLERRM); END;
        END LOOP;
      ELSIF k.kind = 'shift_diff' THEN
        FOR r IN SELECT id, 'opening'::text AS m FROM public.cashier_shifts WHERE tenant_id = t.tenant_id AND opening_diff_state = 'open' AND opened_at < v_cut
                 UNION ALL
                 SELECT id, 'closing' FROM public.cashier_shifts WHERE tenant_id = t.tenant_id AND closing_diff_state = 'open' AND closed_at < v_cut LOOP
          BEGIN PERFORM public._shift_diff_cancel(r.id, r.m, v_reason, NULL); PERFORM public._expiry_log(t.tenant_id, k.kind, r.id, true, NULL); v_n := v_n + 1;
          EXCEPTION WHEN OTHERS THEN PERFORM public._expiry_log(t.tenant_id, k.kind, r.id, false, SQLERRM); END;
        END LOOP;
      END IF;
    END LOOP;
  END LOOP;
  DELETE FROM public.request_expiry_log WHERE at < now() - interval '90 days';
  RETURN v_n;
END $function$;

-- ── «الطلبات الملغاة» ───────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.inbox_closed_requests(p_days int DEFAULT 90)
RETURNS TABLE (kind text, kind_label text, ref_id uuid, branch_name text, title text, requested_by text,
               created_at timestamptz, decided_at timestamptz, outcome text, reason text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid := public.current_tenant_id(); v_from timestamptz := now() - make_interval(days => GREATEST(COALESCE(p_days, 90), 1));
BEGIN
  IF NOT (public.is_owner(auth.uid()) OR public.is_admin(auth.uid())) THEN RAISE EXCEPTION 'غير مسموح' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  WITH x AS (
    SELECT 'doc_edit'::text k, 'تعديل / إلغاء مستند'::text kl, a.id, a.branch_id, COALESCE(a.entity_label, '')::text ttl, a.requested_by_name::text who,
           a.created_at c, a.decided_at d, COALESCE(a.admin_note, '')::text note, a.reason::text why
      FROM public.approval_requests a WHERE a.tenant_id = v_t AND a.status = 'rejected' AND a.created_at >= v_from
    UNION ALL
    SELECT 'discount', 'طلب خصم', d.id, d.branch_id, COALESCE(d.product_name, ''), d.cashier_name, d.created_at, d.decided_at, COALESCE(d.admin_note, ''), d.reason
      FROM public.discount_approval_requests d WHERE d.tenant_id = v_t AND d.status::text = 'rejected' AND d.created_at >= v_from
    UNION ALL
    SELECT 'below_cost', 'بيع تحت التكلفة', b.id, b.branch_id, COALESCE(b.request_number::text, ''), (SELECT name FROM public.profiles WHERE id = b.cashier_id),
           b.created_at, b.decided_at, COALESCE(b.decision_note, ''), b.note
      FROM public.below_cost_requests b WHERE b.tenant_id = v_t AND b.status IN ('rejected', 'cancelled') AND b.created_at >= v_from
    UNION ALL
    SELECT 'advance', 'طلب سلفة', ar.id, ar.branch_id, COALESCE(ar.amount::text, ''), (SELECT name FROM public.profiles WHERE id = ar.requested_by),
           ar.created_at, COALESCE(ar.admin_decision_at, ar.branch_manager_decision_at), COALESCE(ar.rejection_reason, ''), ar.reason
      FROM public.advance_requests ar WHERE ar.tenant_id = v_t AND ar.status::text = 'rejected' AND ar.created_at >= v_from
    UNION ALL
    SELECT 'branch_request', 'طلب من فرع', br.id, br.to_branch_id, COALESCE(br.request_number::text, '') || CASE WHEN br.kind = 'money' THEN ' (أموال)' ELSE ' (بضاعة)' END,
           (SELECT name FROM public.profiles WHERE id = br.requested_by), br.created_at, br.decided_at, COALESCE(br.decision_note, ''), br.reason
      FROM public.branch_requests br WHERE br.tenant_id = v_t AND br.status IN ('rejected', 'cancelled') AND br.created_at >= v_from
    UNION ALL
    SELECT 'contact_transfer', 'حوالة بين حسابين', ct.id, ct.branch_id, COALESCE(ct.transfer_number::text, '') || ' — ' || to_char(ct.amount, 'FM999,999,990.00'),
           (SELECT name FROM public.profiles WHERE id = ct.created_by), ct.created_at, COALESCE(ct.decided_at, ct.cancelled_at), COALESCE(ct.reject_reason, ct.cancel_reason, ''), ct.notes
      FROM public.contact_transfers ct WHERE ct.tenant_id = v_t AND (ct.approval_status = 'rejected' OR ct.status = 'cancelled') AND ct.created_at >= v_from
    UNION ALL
    SELECT 'stock_transfer', 'تحويل بضاعة', (array_agg(st.id))[1], (array_agg(st.to_branch_id))[1], count(*)::text || ' صنف',
           (SELECT name FROM public.profiles WHERE id = (array_agg(st.transferred_by))[1]), min(st.created_at), max(st.confirmed_at), COALESCE(max(st.rejection_reason), ''), max(st.reason)
      FROM public.stock_transfers st WHERE st.tenant_id = v_t AND st.status::text IN ('rejected', 'refused', 'cancelled') AND st.created_at >= v_from
     GROUP BY COALESCE(st.group_id, st.id)
    UNION ALL
    SELECT 'treasury_transfer', 'تحويل أموال لفرع', tt.id, tt.to_branch_id, to_char(tt.amount, 'FM999,999,990.00'),
           (SELECT name FROM public.profiles WHERE id = tt.transferred_by), tt.created_at, COALESCE(tt.rejected_at, tt.cancelled_at), COALESCE(tt.rejection_reason, tt.cancel_reason, ''), tt.reason
      FROM public.treasury_transfers tt WHERE tt.tenant_id = v_t AND (tt.rejected_at IS NOT NULL OR tt.cancelled_at IS NOT NULL OR tt.approval_status = 'refused') AND tt.created_at >= v_from
    UNION ALL
    SELECT 'shift_diff', 'فرق عهدة وردية', s.id, s.branch_id,
           CASE WHEN s.opening_diff_state = 'cancelled' THEN 'عند الفتح: ' || to_char(COALESCE(s.reported_opening_cash, 0) - COALESCE(s.expected_opening_cash, 0), 'FM999,999,990.00')
                ELSE 'عند القفل: ' || to_char(COALESCE(s.variance, 0), 'FM999,999,990.00') END,
           (SELECT name FROM public.profiles WHERE id = s.cashier_id), s.opened_at,
           COALESCE((s.opening_settlement->>'at')::timestamptz, (s.closing_settlement->>'at')::timestamptz),
           COALESCE(s.opening_settlement->>'reason', s.closing_settlement->>'reason', ''), NULL::text
      FROM public.cashier_shifts s WHERE s.tenant_id = v_t AND (s.opening_diff_state = 'cancelled' OR s.closing_diff_state = 'cancelled') AND s.opened_at >= v_from
  )
  SELECT x.k, x.kl, x.id, b.name, x.ttl, x.who, x.c, x.d,
         CASE WHEN x.note LIKE 'انتهت المدة%' THEN 'انتهت المدة' WHEN x.note LIKE 'أُلغي بقرار المالك%' THEN 'أُلغي بقرار المالك'
              WHEN x.k IN ('shift_diff') THEN 'أُلغي' ELSE 'مرفوض' END,
         NULLIF(COALESCE(NULLIF(x.note, ''), x.why), '')
    FROM x LEFT JOIN public.branches b ON b.id = x.branch_id
   ORDER BY COALESCE(x.d, x.c) DESC
   LIMIT 1000;
END $function$;

-- ── grants ──────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public._shift_blind_for(uuid, uuid), public._shift_diff_cancel(uuid, text, text, uuid), public.expire_requests(),
  public._expiry_log(uuid, text, uuid, boolean, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.shift_blind_state(), public.set_shift_blind_count(uuid, text), public.shift_count_view(uuid),
  public.shift_count_check(text, uuid, uuid, numeric), public.cancel_shift_diff(uuid, text, text), public.request_expiry_get(),
  public.set_request_expiry(jsonb), public.inbox_closed_requests(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shift_blind_state(), public.set_shift_blind_count(uuid, text), public.shift_count_view(uuid),
  public.shift_count_check(text, uuid, uuid, numeric), public.cancel_shift_diff(uuid, text, text), public.request_expiry_get(),
  public.set_request_expiry(jsonb), public.inbox_closed_requests(int) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('shift_blind_state', '0345', 'read: «إخفاء المتوقع عن الكاشير» company + branches (owner / admin)'),
  ('set_shift_blind_count', '0345', 'owner: hide / show the expected drawer for the company or one branch'),
  ('shift_count_view', '0345', 'read: is the expected drawer hidden from me in this branch'),
  ('shift_count_check', '0345', 'blind count: does my count match (yes / no only, 8 per 10 minutes)'),
  ('cancel_shift_diff', '0345', 'owner: cancel a shift difference with no money effect'),
  ('request_expiry_get', '0345', 'read: «مدة الطلبات» (owner / admin)'),
  ('set_request_expiry', '0345', 'owner: hours per request kind before it is cancelled by itself'),
  ('inbox_closed_requests', '0345', 'read: rejected / cancelled / expired requests for «الطلبات الملغاة» (owner / admin)')
ON CONFLICT (function_name) DO NOTHING;

-- ── the job + its label in «مهام أوتوماتيك» ────────────────────────────────────────────────────────────
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'request-expiry') THEN PERFORM cron.unschedule('request-expiry'); END IF;
  PERFORM cron.schedule('request-expiry', '*/15 * * * *', 'SELECT public.expire_requests()');
END $$;
DO $$ DECLARE d text; n text; BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname = 'background_jobs_status__all' AND p.pronamespace = 'public'::regnamespace;
  IF d IS NOT NULL AND position('request-expiry' in d) = 0 THEN
    n := replace(d, E'    (''integrity-cache'',', E'    (''request-expiry'',             ''إلغاء الطلبات التي انتهت مدتها'', ''ستُعاد تلقائياً بعد ربع ساعة''),\n    (''integrity-cache'',');
    IF n <> d THEN EXECUTE n; END IF;
  END IF;
END $$;

-- ── one-off (owner 2026-12-09): cancel the 4 open opening differences and the 7 requests before December, no effect ──
DO $$
DECLARE v_owner uuid; v_t uuid := '5316fbfe-b862-4c91-b48b-1d81c8aa5a71'; v_ids uuid[];
BEGIN
  SELECT owner_user_id INTO v_owner FROM public.tenants WHERE id = v_t;
  IF v_owner IS NULL THEN RETURN; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  PERFORM public._shift_diff_cancel(s.id, 'opening', 'أُلغي بقرار المالك', v_owner)
     FROM public.cashier_shifts s WHERE s.tenant_id = v_t AND s.opening_diff_state = 'open' AND s.opened_at < '2026-12-09 15:40+02';
  PERFORM public._shift_diff_cancel(s.id, 'closing', 'أُلغي بقرار المالك', v_owner)
     FROM public.cashier_shifts s WHERE s.tenant_id = v_t AND s.closing_diff_state = 'open' AND s.opened_at < '2026-12-09 15:40+02';
  SELECT array_agg(id) INTO v_ids FROM public.approval_requests WHERE tenant_id = v_t AND status = 'pending' AND created_at < '2026-12-01 00:00+02';
  IF v_ids IS NOT NULL THEN
    UPDATE public.approval_requests SET status = 'rejected', admin_note = 'أُلغي بقرار المالك', admin_id = v_owner WHERE id = ANY (v_ids);
    -- «كأنها ما حصلتش»: no «تم رفض طلبك» notice for these
    DELETE FROM public.notifications WHERE related_entity = 'approval_request' AND related_entity_id = ANY (v_ids) AND created_at > now() - interval '1 minute';
  END IF;
END $$;
