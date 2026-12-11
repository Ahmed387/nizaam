-- 0369 «متابعة الورديات» (owner 2026-12-11: «صلح القفل التلقائي.. نفذ»، «كل حاجة تخص الورديات تكون موجودة بصفحة سجل
-- الورديات … اقدر اظبط الاعدادات»، «السؤال العشوائي … لو مردش تجيلوا رسالة تانية بعد 3 دقايق و … صوت جرس … مردش يقفل
-- الوردية اوتوماتيك … لو الجهاز اتقفل يفصل الحساب والوردية تتقفل»، «الموظف اللي يفتح الوردية يبان لي كل معلومات الجهاز
-- … و اللوكيشن»، «اقتراحك الإضافي تمام ونفذ» = distance from the branch).
--  1. the auto-close REALLY happens now: nothing on the server ever closed a shift — the bar said «القفل التلقائي بعد 0 ساعة»
--     for 30 hours. pg_cron «shifts-auto-close» (every 2 minutes) closes a shift open ≥ «القفل التلقائي بعد» hours, or whose
--     cashier did not answer «إنت موجود؟» (no answer for every + reply + close minutes — a closed device answers nothing).
--  2. an automatic close is «بدون عدّ» (closing_diff_state 'uncounted', closing_cash NULL): the next opening's count settles
--     it — the difference is booked on THAT shift and waits for the owner; the new shift opens with no difference.
--  3. settings per branch (owner / admin, `shift_settings_save`): the closing-time message (lead / repeat / who sees it), the
--     auto-close hours, «إنت موجود؟» (on, every, reply, close) and the branch's place on the map (+ radius).
--  4. every shift open / close sends the device and the location (`shift_device_report`); away from the branch or no
--     location → the owner is told. `shift_devices(shift)` lists them (owner / admin).

ALTER TABLE public.branch_schedules
  ADD COLUMN IF NOT EXISTS presence_enabled boolean NOT NULL DEFAULT false,  -- off until the owner switches it on (screens must be published first)
  ADD COLUMN IF NOT EXISTS presence_every_minutes int NOT NULL DEFAULT 60 CHECK (presence_every_minutes BETWEEN 10 AND 720),
  ADD COLUMN IF NOT EXISTS presence_reply_minutes int NOT NULL DEFAULT 3 CHECK (presence_reply_minutes BETWEEN 1 AND 60),
  ADD COLUMN IF NOT EXISTS presence_close_minutes int NOT NULL DEFAULT 3 CHECK (presence_close_minutes BETWEEN 1 AND 120),
  ADD COLUMN IF NOT EXISTS alert_lead_minutes int NOT NULL DEFAULT 60 CHECK (alert_lead_minutes BETWEEN 0 AND 1440),
  ADD COLUMN IF NOT EXISTS alert_audience text NOT NULL DEFAULT 'all' CHECK (alert_audience IN ('cashier', 'all'));
ALTER TABLE public.branches
  ADD COLUMN IF NOT EXISTS geo_lat double precision,
  ADD COLUMN IF NOT EXISTS geo_lng double precision,
  ADD COLUMN IF NOT EXISTS geo_radius_m int NOT NULL DEFAULT 200 CHECK (geo_radius_m BETWEEN 20 AND 20000);
ALTER TABLE public.cashier_shifts
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz,
  ADD COLUMN IF NOT EXISTS auto_close_reason text;
ALTER TABLE public.cashier_shifts DROP CONSTRAINT IF EXISTS cashier_shifts_closing_diff_state_check;
ALTER TABLE public.cashier_shifts ADD CONSTRAINT cashier_shifts_closing_diff_state_check
  CHECK (closing_diff_state = ANY (ARRAY['none', 'open', 'settled', 'cancelled', 'uncounted']));

-- settings of one branch with the defaults (a branch may have no schedule row)
CREATE OR REPLACE FUNCTION public._shift_settings(p_branch uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'branch_id', b.id, 'name', b.name,
    'auto_close_hours', COALESCE(s.auto_close_hours, 16),
    'long_alert_enabled', COALESCE(s.long_alert_enabled, true),
    'long_alert_repeat_minutes', COALESCE(s.long_alert_repeat_minutes, 15),
    'alert_lead_minutes', COALESCE(s.alert_lead_minutes, 60),
    'alert_audience', COALESCE(s.alert_audience, 'all'),
    'presence_enabled', COALESCE(s.presence_enabled, false),
    'presence_every_minutes', COALESCE(s.presence_every_minutes, 60),
    'presence_reply_minutes', COALESCE(s.presence_reply_minutes, 3),
    'presence_close_minutes', COALESCE(s.presence_close_minutes, 3),
    'geo_lat', b.geo_lat, 'geo_lng', b.geo_lng, 'geo_radius_m', b.geo_radius_m)
  FROM public.branches b LEFT JOIN public.branch_schedules s ON s.branch_id = b.id
  WHERE b.id = p_branch;
$function$;
REVOKE ALL ON FUNCTION public._shift_settings(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.shift_settings_get()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_t uuid := public.current_tenant_id();
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(public._shift_settings(b.id) ORDER BY b.name)
    FROM public.branches b WHERE b.tenant_id = v_t AND NOT b.is_system AND b.is_active), '[]'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION public.shift_settings_save(p_branch uuid, p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_t uuid := public.current_tenant_id(); v_n int;
  f_int text[] := ARRAY['auto_close_hours', 'long_alert_repeat_minutes', 'alert_lead_minutes', 'presence_every_minutes', 'presence_reply_minutes', 'presence_close_minutes'];
BEGIN
  IF NOT (public.is_owner(auth.uid()) OR public.is_admin(auth.uid())) THEN RAISE EXCEPTION 'للمالك أو المدير العام فقط' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_branch AND tenant_id = v_t) THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  IF (p ? 'auto_close_hours') AND ((p->>'auto_close_hours')::int NOT BETWEEN 1 AND 72) THEN RAISE EXCEPTION 'القفل التلقائي بين ساعة و72 ساعة'; END IF;
  IF (p ? 'long_alert_repeat_minutes') AND ((p->>'long_alert_repeat_minutes')::int NOT BETWEEN 5 AND 1440) THEN RAISE EXCEPTION 'تكرار الرسالة بين 5 دقائق و24 ساعة'; END IF;
  INSERT INTO public.branch_schedules (tenant_id, branch_id) VALUES (v_t, p_branch) ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF NOT EXISTS (SELECT 1 FROM public.branch_schedules WHERE branch_id = p_branch) THEN RAISE EXCEPTION 'تعذّر إنشاء إعدادات الفرع'; END IF;
  UPDATE public.branch_schedules SET
    auto_close_hours = COALESCE((p->>'auto_close_hours')::int, auto_close_hours),
    long_alert_enabled = COALESCE((p->>'long_alert_enabled')::boolean, long_alert_enabled),
    long_alert_repeat_minutes = COALESCE((p->>'long_alert_repeat_minutes')::int, long_alert_repeat_minutes),
    alert_lead_minutes = COALESCE((p->>'alert_lead_minutes')::int, alert_lead_minutes),
    alert_audience = COALESCE(p->>'alert_audience', alert_audience),
    presence_enabled = COALESCE((p->>'presence_enabled')::boolean, presence_enabled),
    presence_every_minutes = COALESCE((p->>'presence_every_minutes')::int, presence_every_minutes),
    presence_reply_minutes = COALESCE((p->>'presence_reply_minutes')::int, presence_reply_minutes),
    presence_close_minutes = COALESCE((p->>'presence_close_minutes')::int, presence_close_minutes),
    updated_at = now()
  WHERE branch_id = p_branch;
  IF p ? 'geo_lat' OR p ? 'geo_lng' OR p ? 'geo_radius_m' THEN
    IF (p->>'geo_lat') IS NOT NULL AND ((p->>'geo_lat')::float NOT BETWEEN -90 AND 90 OR (p->>'geo_lng')::float NOT BETWEEN -180 AND 180) THEN
      RAISE EXCEPTION 'إحداثيات غير صحيحة';
    END IF;
    UPDATE public.branches SET
      geo_lat = CASE WHEN p ? 'geo_lat' THEN (p->>'geo_lat')::float ELSE geo_lat END,
      geo_lng = CASE WHEN p ? 'geo_lng' THEN (p->>'geo_lng')::float ELSE geo_lng END,
      geo_radius_m = COALESCE((p->>'geo_radius_m')::int, geo_radius_m)
    WHERE id = p_branch;
  END IF;
  RETURN public._shift_settings(p_branch);
END $function$;

-- the next opening counts the shift closed «بدون عدّ»: its expected amount is what the drawer should hold
CREATE OR REPLACE FUNCTION public.expected_opening_cash__unguarded(p_branch_id uuid)
 RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH last_shift AS (
    SELECT CASE WHEN s.closing_diff_state = 'uncounted' THEN COALESCE(s.expected_cash, 0) ELSE COALESCE(s.closing_cash, 0) END::numeric AS closing_cash,
           COALESCE(s.closed_at, s.opened_at)    AS closed_at
    FROM public.cashier_shifts s
    WHERE s.branch_id = p_branch_id AND s.status <> 'open'
    ORDER BY s.closed_at DESC NULLS LAST
    LIMIT 1
  ),
  since AS (SELECT (SELECT closed_at FROM last_shift) AS at),
  moves AS (
    SELECT COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END), 0)::numeric AS delta
    FROM public.treasury t
    WHERE t.branch_id = p_branch_id
      AND COALESCE(t.payment_method,'cash') = 'cash'
      AND ((SELECT at FROM since) IS NULL OR (t.created_at >= (SELECT at FROM since) AND COALESCE(t.moved_at, t.created_at) >= (SELECT at FROM since)))
      AND t.in_drawer IS NOT FALSE
      AND NOT public._is_shift_correction(t.id, t.category, t.reference_id)
  ),
  transfers_out AS (
    SELECT COALESCE(SUM(tt.amount + COALESCE(tt.fee_amount,0)), 0)::numeric AS amt
    FROM public.treasury_transfers tt
    WHERE tt.from_branch_id = p_branch_id
      AND COALESCE(tt.payment_method,'cash') = 'cash'
      AND tt.rejected_at IS NULL
      AND ((SELECT at FROM since) IS NULL OR tt.created_at >= (SELECT at FROM since))
      AND NOT EXISTS (SELECT 1 FROM public.treasury t WHERE t.reference_id = tt.id AND t.branch_id = p_branch_id)
  ),
  transfers_in AS (
    SELECT COALESCE(SUM(tt.amount), 0)::numeric AS amt
    FROM public.treasury_transfers tt
    WHERE tt.to_branch_id = p_branch_id
      AND COALESCE(tt.payment_method,'cash') = 'cash'
      AND tt.rejected_at IS NULL
      AND tt.acknowledged_at IS NOT NULL
      AND ((SELECT at FROM since) IS NULL OR tt.acknowledged_at >= (SELECT at FROM since))
      AND NOT EXISTS (SELECT 1 FROM public.treasury t WHERE t.reference_id = tt.id AND t.branch_id = p_branch_id)
  )
  SELECT ROUND(
      COALESCE((SELECT closing_cash FROM last_shift), 0)
    + COALESCE((SELECT delta FROM moves), 0)
    + COALESCE((SELECT amt FROM transfers_in), 0)
    - COALESCE((SELECT amt FROM transfers_out), 0)
  , 2);
$function$;

-- close one shift «بدون عدّ» (internal: the cron job)
CREATE OR REPLACE FUNCTION public._shift_auto_close(p_shift uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE s public.cashier_shifts%ROWTYPE; v_exp numeric; v_emp uuid; v_name text; v_branch text; v_why text; v_out timestamptz;
BEGIN
  SELECT * INTO s FROM public.cashier_shifts WHERE id = p_shift FOR UPDATE;
  IF NOT FOUND OR s.status <> 'open' THEN RETURN; END IF;
  v_exp := round(COALESCE(s.opening_cash, 0) + COALESCE(public.shift_cash_movement(s.id), 0), 2);
  v_why := CASE p_reason WHEN 'presence' THEN 'لم يرد أمين الصندوق على سؤال «هل أنت موجود؟» أو أُغلق الجهاز'
                         ELSE 'مرّت مدة القفل التلقائي للفرع' END;
  v_out := CASE WHEN p_reason = 'presence' THEN COALESCE(s.last_seen_at, s.opened_at) ELSE now() END;
  UPDATE public.cashier_shifts SET
    status = 'auto_closed', closed_at = now(), closing_cash = NULL, expected_cash = v_exp,
    cash_sales = public.shift_cash_sales__unguarded(s.id), variance = NULL, closed_by = NULL,
    closing_diff_state = 'uncounted', auto_close_reason = p_reason,
    close_notes = concat_ws(' — ', nullif(close_notes, ''), 'أُغلقت تلقائيًا بدون عدّ: ' || v_why)
  WHERE id = s.id;
  SELECT id INTO v_emp FROM public.employees WHERE user_id = s.cashier_id AND branch_id = s.branch_id AND is_active = true LIMIT 1;
  IF v_emp IS NOT NULL THEN
    UPDATE public.attendance SET check_out = greatest(v_out, check_in), auto_checkout = true,
           notes = COALESCE(notes, '') || ' | انصراف تلقائي مع القفل التلقائي للوردية'
     WHERE employee_id = v_emp AND date >= public.cairo_today() - 2 AND check_in IS NOT NULL AND check_out IS NULL;
  END IF;
  SELECT name INTO v_name FROM public.profiles WHERE id = s.cashier_id;
  SELECT name INTO v_branch FROM public.branches WHERE id = s.branch_id;
  PERFORM public._shift_tell_owners(s.tenant_id, 'أُغلقت وردية ' || COALESCE(v_name, 'أمين الصندوق') || ' تلقائيًا بدون عدّ',
    'فرع ' || COALESCE(v_branch, '') || ' — ' || v_why || '. المتوقع في الدرج ' || to_char(v_exp, 'FM999,999,990.00')
      || '. عند فتح الوردية التالية يُعدّ الدرج ويُسجَّل أي فرق على هذه الوردية لقرارك.',
    'shift_auto_closed', '/admin/shifts', s.id, true);
  INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  VALUES (s.tenant_id, s.cashier_id, 'أُغلقت ورديتك تلقائيًا',
    v_why || '. عند فتح ورديتك التالية ستراجع ما حدث فيها وتكتب ما كان في الدرج.', 'shift_auto_closed',
    '/branch/' || s.branch_id || '/shifts/open', 'cashier_shifts', s.id);
END $function$;
REVOKE ALL ON FUNCTION public._shift_auto_close(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.shift_auto_close_tick()
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN
    SELECT s.id, CASE WHEN now() - s.opened_at >= make_interval(hours => (st->>'auto_close_hours')::int) THEN 'hours' ELSE 'presence' END AS why
      FROM public.cashier_shifts s
      CROSS JOIN LATERAL public._shift_settings(s.branch_id) st
     WHERE s.status = 'open' AND s.voided_at IS NULL
       AND (now() - s.opened_at >= make_interval(hours => (st->>'auto_close_hours')::int)
            OR ((st->>'presence_enabled')::boolean
                AND now() - greatest(s.opened_at, COALESCE(s.last_seen_at, s.opened_at))
                    >= make_interval(mins => (st->>'presence_every_minutes')::int + (st->>'presence_reply_minutes')::int + (st->>'presence_close_minutes')::int)))
  LOOP
    PERFORM public._shift_auto_close(r.id, r.why);
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public.shift_auto_close_tick() FROM PUBLIC, anon, authenticated;

-- «إنت موجود؟»: the cashier answered (p_answered) — or the screen only asks the state
CREATE OR REPLACE FUNCTION public.shift_presence(p_shift uuid, p_answered boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE s public.cashier_shifts%ROWTYPE;
BEGIN
  PERFORM public.guard_read_shift(p_shift);
  SELECT * INTO s FROM public.cashier_shifts WHERE id = p_shift;
  IF p_answered AND s.status = 'open' AND s.cashier_id = auth.uid() THEN
    UPDATE public.cashier_shifts SET last_seen_at = now() WHERE id = p_shift RETURNING * INTO s;
  END IF;
  RETURN jsonb_build_object('status', s.status, 'reason', s.auto_close_reason,
    'last_seen_at', COALESCE(s.last_seen_at, s.opened_at), 'opened_at', s.opened_at, 'settings', public._shift_settings(s.branch_id));
END $function$;

-- the last shift of the branch closed «بدون عدّ» and not counted yet (the opening screen)
CREATE OR REPLACE FUNCTION public.shift_last_uncounted(p_branch uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE s record;
BEGIN
  PERFORM public.assert_read_access(p_branch, NULL);
  SELECT c.*, p.name AS cashier_name INTO s FROM public.cashier_shifts c LEFT JOIN public.profiles p ON p.id = c.cashier_id
   WHERE c.branch_id = p_branch AND c.status <> 'open' ORDER BY c.closed_at DESC NULLS LAST LIMIT 1;
  IF s.id IS NULL OR s.closing_diff_state IS DISTINCT FROM 'uncounted' THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', s.id, 'cashier_id', s.cashier_id, 'cashier_name', s.cashier_name, 'opened_at', s.opened_at,
    'closed_at', s.closed_at, 'reason', s.auto_close_reason, 'expected', s.expected_cash, 'mine', s.cashier_id = auth.uid());
END $function$;

-- devices and places of shift openings / closings
CREATE TABLE IF NOT EXISTS public.shift_device_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  shift_id uuid NOT NULL REFERENCES public.cashier_shifts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('open', 'close')),
  at timestamptz NOT NULL DEFAULT now(),
  device_token text, device_kind text, user_agent text, platform text, screen text, lang text, time_zone text, ip text,
  geo_status text NOT NULL CHECK (geo_status IN ('ok', 'denied', 'unavailable')),
  lat double precision, lng double precision, accuracy_m double precision,
  distance_m int, outside boolean
);
CREATE INDEX IF NOT EXISTS shift_device_log_shift ON public.shift_device_log (shift_id);
ALTER TABLE public.shift_device_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shift_device_log FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.shift_device_report(p_shift uuid, p_kind text, p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE s public.cashier_shifts%ROWTYPE; b record; v_geo text; v_lat float; v_lng float; v_d int; v_out boolean; v_ip text; v_name text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM public.cashier_shifts WHERE id = p_shift AND tenant_id = public.current_tenant_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'الوردية غير موجودة'; END IF;
  IF p_kind NOT IN ('open', 'close') THEN RAISE EXCEPTION 'نوع غير معروف'; END IF;
  IF NOT (s.cashier_id = auth.uid() OR s.closed_by = auth.uid() OR public.is_owner(auth.uid()) OR public.is_admin(auth.uid())) THEN
    RAISE EXCEPTION 'غير مسموح' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.shift_device_log WHERE shift_id = p_shift AND kind = p_kind AND user_id = auth.uid()) THEN RETURN NULL; END IF;
  SELECT id, name, geo_lat, geo_lng, geo_radius_m INTO b FROM public.branches WHERE id = s.branch_id;
  v_geo := CASE WHEN p->>'geo_status' IN ('ok', 'denied', 'unavailable') THEN p->>'geo_status' ELSE 'unavailable' END;
  v_lat := (p->>'lat')::float; v_lng := (p->>'lng')::float;
  IF v_geo = 'ok' AND (v_lat IS NULL OR v_lng IS NULL OR v_lat NOT BETWEEN -90 AND 90 OR v_lng NOT BETWEEN -180 AND 180) THEN v_geo := 'unavailable'; END IF;
  IF v_geo = 'ok' AND b.geo_lat IS NOT NULL THEN
    v_d := round(2 * 6371000 * asin(sqrt(power(sin(radians(v_lat - b.geo_lat) / 2), 2)
             + cos(radians(b.geo_lat)) * cos(radians(v_lat)) * power(sin(radians(v_lng - b.geo_lng) / 2), 2))))::int;
    v_out := v_d > b.geo_radius_m + LEAST(COALESCE((p->>'accuracy')::float, 0), 1000);
  END IF;
  v_ip := nullif(btrim(split_part(COALESCE(current_setting('request.headers', true)::json->>'x-forwarded-for', ''), ',', 1)), '');
  INSERT INTO public.shift_device_log (tenant_id, branch_id, shift_id, user_id, kind, device_token, device_kind, user_agent, platform, screen,
    lang, time_zone, ip, geo_status, lat, lng, accuracy_m, distance_m, outside)
  VALUES (s.tenant_id, s.branch_id, s.id, auth.uid(), p_kind, left(p->>'device_token', 100), left(p->>'device_kind', 20), left(p->>'ua', 400),
    left(p->>'platform', 80), left(p->>'screen', 40), left(p->>'lang', 20), left(p->>'tz', 60), left(v_ip, 60), v_geo,
    CASE WHEN v_geo = 'ok' THEN v_lat END, CASE WHEN v_geo = 'ok' THEN v_lng END, (p->>'accuracy')::float, v_d, v_out);
  SELECT name INTO v_name FROM public.profiles WHERE id = auth.uid();
  IF v_geo <> 'ok' OR v_out THEN
    PERFORM public._shift_tell_owners(s.tenant_id,
      CASE WHEN v_geo <> 'ok' THEN CASE p_kind WHEN 'open' THEN 'فتح وردية بدون معرفة الموقع' ELSE 'قفل وردية بدون معرفة الموقع' END
           ELSE CASE p_kind WHEN 'open' THEN 'فتح وردية من مكان بعيد عن الفرع' ELSE 'قفل وردية من مكان بعيد عن الفرع' END END,
      COALESCE(v_name, 'موظف') || ' — فرع ' || COALESCE(b.name, '') || ' — '
        || CASE WHEN v_geo = 'denied' THEN 'رفض إعطاء الموقع' WHEN v_geo <> 'ok' THEN 'الجهاز لم يعطِ الموقع'
                ELSE 'على بعد ' || v_d || ' متر من الفرع (المسموح ' || b.geo_radius_m || ' متر)' END || '.',
      'shift_location', '/admin/shifts', s.id, true);
  END IF;
  RETURN jsonb_build_object('geo_status', v_geo, 'distance_m', v_d, 'outside', COALESCE(v_out, false));
END $function$;

CREATE OR REPLACE FUNCTION public.shift_devices(p_shift uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT (public.is_owner(auth.uid()) OR public.is_admin(auth.uid())) THEN RAISE EXCEPTION 'للمالك أو المدير العام فقط' USING ERRCODE = '42501'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('kind', d.kind, 'at', d.at, 'by', p.name, 'device_kind', d.device_kind,
      'user_agent', d.user_agent, 'platform', d.platform, 'screen', d.screen, 'lang', d.lang, 'time_zone', d.time_zone, 'ip', d.ip,
      'geo_status', d.geo_status, 'lat', d.lat, 'lng', d.lng, 'accuracy_m', d.accuracy_m, 'distance_m', d.distance_m, 'outside', d.outside,
      'device_token', d.device_token) ORDER BY d.at)
    FROM public.shift_device_log d LEFT JOIN public.profiles p ON p.id = d.user_id
   WHERE d.shift_id = p_shift AND d.tenant_id = public.current_tenant_id()), '[]'::jsonb);
END $function$;

-- the opening's count settles the shift closed «بدون عدّ» (its difference is booked on it; the new shift opens clean)
DO $patch$
DECLARE d text;
  o1 text := $o$v_off TEXT; v_other record;$o$;
  n1 text := $n$v_off TEXT; v_other record; v_unc record;$n$;
  o2 text := $o$  v_diff := round(COALESCE(p_reported_cash,0) - v_expected, 2);
$o$;
  n2 text := $n$  v_diff := round(COALESCE(p_reported_cash,0) - v_expected, 2);
  -- 0369: the last shift closed «بدون عدّ» is counted by this opening
  SELECT c.id, c.expected_cash, c.closing_diff_state, c.cashier_id, c.opened_at, p.name AS cashier_name INTO v_unc
    FROM public.cashier_shifts c LEFT JOIN public.profiles p ON p.id = c.cashier_id
   WHERE c.branch_id = p_branch_id AND c.status <> 'open' ORDER BY c.closed_at DESC NULLS LAST LIMIT 1;
  IF v_unc.id IS NOT NULL AND v_unc.closing_diff_state = 'uncounted' THEN
    UPDATE public.cashier_shifts SET closing_cash = round(COALESCE(v_unc.expected_cash, 0) + v_diff, 2), variance = v_diff,
      closing_diff_state = CASE WHEN abs(v_diff) < 0.01 THEN 'none' ELSE 'open' END,
      close_notes = concat_ws(' — ', nullif(close_notes, ''), 'عُدّ الدرج عند فتح الوردية التالية: ' || to_char(COALESCE(p_reported_cash, 0), 'FM999,999,990.00'))
    WHERE id = v_unc.id;
    IF abs(v_diff) >= 0.01 THEN
      PERFORM public._shift_tell_owners(v_tenant,
        CASE WHEN v_diff < 0 THEN 'عجز ' ELSE 'زيادة ' END || to_char(abs(v_diff), 'FM999,999,990.00') || ' في وردية ' || COALESCE(v_unc.cashier_name, 'أمين الصندوق') || ' المقفولة تلقائيًا',
        'فرع ' || COALESCE(v_branch, '') || ' — عُدّ الدرج عند فتح الوردية التالية: ' || to_char(COALESCE(p_reported_cash, 0), 'FM999,999,990.00')
          || ' والمتوقع ' || to_char(v_expected, 'FM999,999,990.00') || '. مستني قرارك: على الكاشير أم على الشركة.',
        'shift_closing_diff', '/admin/inbox?cat=shift_diffs', v_unc.id, false);
    END IF;
    v_diff := 0;
  END IF;
$n$;
BEGIN
  d := pg_get_functiondef('public.open_cashier_shift_secure(uuid,numeric,text,boolean,text,text)'::regprocedure);
  IF position('0369' IN d) = 0 THEN
    IF position(o1 IN d) = 0 OR position(o2 IN d) = 0 THEN RAISE EXCEPTION '0369: open_cashier_shift_secure text not found'; END IF;
    EXECUTE replace(replace(d, o1, n1), o2, n2);
  END IF;
  d := pg_get_functiondef('public.background_jobs_status__all'::regproc);
  IF position('shifts-auto-close' IN d) = 0 THEN
    IF position($o$  WITH names(jobname, label, advice) AS (VALUES
$o$ IN d) = 0 THEN RAISE EXCEPTION '0369: background_jobs_status__all text not found'; END IF;
    EXECUTE replace(d, $o$  WITH names(jobname, label, advice) AS (VALUES
$o$, $o$  WITH names(jobname, label, advice) AS (VALUES
    ('shifts-auto-close',          'القفل التلقائي للورديات',          'ستُعاد تلقائياً بعد دقيقتين'),
$o$);
  END IF;
END $patch$;

REVOKE ALL ON FUNCTION public.shift_settings_get() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.shift_settings_save(uuid, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.shift_presence(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.shift_last_uncounted(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.shift_device_report(uuid, text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.shift_devices(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shift_settings_get() TO authenticated;
GRANT EXECUTE ON FUNCTION public.shift_settings_save(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.shift_presence(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.shift_last_uncounted(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.shift_device_report(uuid, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.shift_devices(uuid) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('shift_settings_get', '0369', 'shift settings of every branch (messages, auto-close, presence, place)'),
  ('shift_settings_save', '0369', 'owner / admin saves one branch''s shift settings'),
  ('shift_presence', '0369', '«هل أنت موجود؟» answer / state of the shift'),
  ('shift_last_uncounted', '0369', 'the last shift closed without a count (opening screen)'),
  ('shift_device_report', '0369', 'device + location of a shift opening / closing'),
  ('shift_devices', '0369', 'owner / admin reads a shift''s devices and places')
ON CONFLICT (function_name) DO NOTHING;

SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'shifts-auto-close';
SELECT cron.schedule('shifts-auto-close', '*/2 * * * *', 'SELECT public.shift_auto_close_tick()');
