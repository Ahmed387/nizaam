-- 0411 «تأكيد بعد الحركة» (spec https://claude.ai/artifact/R431FPyY4hwyd3RSrC3voe, owner answers 2026-12-18:
-- 1ج 2أ 3أ 4 = settings; س1 أ; س2 = second mismatch asks the owner, who may send it a third time; س3 ج = a settings switch;
-- س4 أ = the recount box is empty; «نفذ»).
-- An item counted, then sold / bought / returned / transferred AFTER its count, is counted again before approval:
--   * the counter counts it BLIND (`count_confirm_pending` shows no system figure, no earlier count, no moves);
--   * the server turns the new count back to the time of the first count: as_of_first = count − Σ moves since that time
--     (the documents of `_inv_item_docs` dated at / after it, except the ones linked to the line or made by «قارن مع جرد
--     فرع آخر»: those are paper fixes of the past, the shelf never moved), and compares it with the first count;
--   * two counts that agree close it: the first count (matched) or an earlier confirmation (the first count was wrong →
--     the line takes the agreed figure); round 1 not agreeing → the item goes back to count (round 2, an empty box);
--     round 2 not agreeing → the owner picks one of the figures or sends it a third time; round 3 → the owner picks.
-- «إرسال للاعتماد» and the approval refuse while a confirmation waits (`_count_assert_confirms_closed`).
-- When was an item counted: `inventory_session_items.counted_at / counted_by`, written by `upsert_inventory_counts` from
-- now on. Lines counted before 0411 have none → the last time the line was touched, never later than the hand-in of the
-- count (`_count_item_counted_at`, owner س1 أ: a line touched after its count can only cost one count more).
-- Who: four new switches (settings → الموظفين / القوالب, card «جرد المخزن»):
--   stock_count_confirm.request «يطلب تأكيد» (branch manager), stock_count_confirm.create «يعدّ أصناف التأكيد» (warehouse +
--   branch manager), stock_count_confirm.view «يشوف المتوقع والنتيجة» (branch manager), stock_count_approve.update «يعتمد
--   الجرد» (nobody by default: the owner always can; `approve_inventory_session` now accepts it).
-- Settings: `stock_count_settings.first_counter_confirms` (owner, default false = the person who counted the item first
-- may not count its confirmation; a line with no recorded counter is open to anyone).

-- 1) when each line was counted ---------------------------------------------------------------------------------------
ALTER TABLE public.inventory_session_items
  ADD COLUMN IF NOT EXISTS counted_at timestamptz,
  ADD COLUMN IF NOT EXISTS counted_by uuid;

CREATE OR REPLACE FUNCTION public._count_item_counted_at(p_item uuid)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(i.counted_at,
                  greatest(s.created_at, least(i.updated_at, coalesce(s.counted_at, i.updated_at))),
                  s.created_at)
    FROM inventory_session_items i JOIN inventory_sessions s ON s.id = i.session_id
   WHERE i.id = p_item
$$;
REVOKE ALL ON FUNCTION public._count_item_counted_at(uuid) FROM PUBLIC, anon, authenticated;

-- the documents that really moved the shelf of a count line since a time
CREATE OR REPLACE FUNCTION public._count_moves_since(p_item uuid, p_since timestamptz)
RETURNS TABLE(kind text, doc_id uuid, doc_number text, doc_at timestamptz, effect numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT d.kind, d.doc_id, d.doc_number, d.doc_at, d.effect
    FROM public._inv_item_docs(p_item) d
   WHERE d.doc_at IS NOT NULL AND d.doc_at >= p_since AND coalesce(d.effect, 0) <> 0
     AND NOT EXISTS (SELECT 1 FROM inventory_item_doc_links l WHERE l.item_id = p_item AND l.kind = d.kind AND l.doc_id = d.doc_id)
     AND NOT (d.kind IN ('transfer_out', 'transfer_in') AND EXISTS (
           SELECT 1 FROM count_compare_actions a JOIN stock_transfers t ON t.id = a.transfer_id
            WHERE coalesce(t.group_id, t.id) = d.doc_id))
$$;
REVOKE ALL ON FUNCTION public._count_moves_since(uuid, timestamptz) FROM PUBLIC, anon, authenticated;

-- 2) the confirmations ------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.count_confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  session_id uuid NOT NULL REFERENCES public.inventory_sessions(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.inventory_session_items(id) ON DELETE CASCADE,
  round integer NOT NULL CHECK (round BETWEEN 1 AND 3),
  since timestamptz NOT NULL,          -- when the item was first counted
  first_count numeric NOT NULL,        -- the line's count when the confirmation was asked (as of `since`)
  requested_by uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  reason text,
  confirm_count numeric,               -- what the counter found on the shelf
  counted_by uuid,
  counted_at timestamptz,
  moves numeric,                       -- Σ effect of the moves between `since` and `counted_at`
  moves_detail jsonb,
  as_of_first numeric,                 -- confirm_count − moves = the same figure at the time of the first count
  result text NOT NULL DEFAULT 'pending'
    CHECK (result IN ('pending', 'matched', 'recount', 'owner', 'decided', 'cancelled')),
  decided_qty numeric,
  decided_by uuid,
  decided_at timestamptz,
  decided_note text
);
CREATE UNIQUE INDEX IF NOT EXISTS count_confirmations_item_round ON public.count_confirmations (item_id, round)
  WHERE result <> 'cancelled';
CREATE INDEX IF NOT EXISTS count_confirmations_session ON public.count_confirmations (session_id);
ALTER TABLE public.count_confirmations ENABLE ROW LEVEL SECURITY;   -- no policy: read and written only by the functions below
REVOKE ALL ON public.count_confirmations FROM PUBLIC, anon, authenticated;

-- the count of a session for one of the new switches
CREATE OR REPLACE FUNCTION public._count_confirm_session(p_session uuid, p_key text, p_label text)
RETURNS public.inventory_sessions LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE s public.inventory_sessions;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'لازم تسجّل دخول'; END IF;
  SELECT * INTO s FROM inventory_sessions WHERE id = p_session;
  IF NOT FOUND OR s.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN RAISE EXCEPTION 'الجرد مش موجود'; END IF;
  PERFORM public.require_switch(p_key, s.branch_id, p_label);
  PERFORM public.assert_access(s.branch_id, p_key);
  RETURN s;
END $$;
REVOKE ALL ON FUNCTION public._count_confirm_session(uuid, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._count_first_counter_confirms(p_tenant uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce((SELECT (value->>'first_counter_confirms')::boolean FROM settings
                    WHERE tenant_id = p_tenant AND key = 'stock_count_settings' LIMIT 1), false)
$$;
REVOKE ALL ON FUNCTION public._count_first_counter_confirms(uuid) FROM PUBLIC, anon, authenticated;

-- «اتحرك بعد العدّ»: the counted lines with moves after their count, and every line that has a confirmation
CREATE OR REPLACE FUNCTION public.count_confirm_candidates(p_session uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE s public.inventory_sessions; out jsonb;
BEGIN
  s := public._count_confirm_session(p_session, 'stock_count_confirm.request', 'جرد المخزن ← يطلب تأكيد');
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'product_name'), '[]'::jsonb) INTO out FROM (
    SELECT jsonb_build_object(
             'item_id', i.id, 'product_code', i.product_code, 'product_name', i.product_name, 'unit', i.unit,
             'counted_at', t.at, 'recorded', i.counted_at IS NOT NULL, 'first_count', i.actual_quantity,
             'moves', coalesce(m.list, '[]'::jsonb), 'moved', coalesce(m.net, 0), 'moves_count', coalesce(m.n, 0),
             'state', c.result, 'round', c.round) AS x
      FROM inventory_session_items i
      CROSS JOIN LATERAL (SELECT public._count_item_counted_at(i.id) AS at) t
      LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('kind', d.kind, 'doc_number', d.doc_number, 'doc_at', d.doc_at,
                                                             'effect', d.effect) ORDER BY d.doc_at) AS list,
                                sum(d.effect) AS net, count(*) AS n
                           FROM public._count_moves_since(i.id, t.at) d) m ON true
      LEFT JOIN LATERAL (SELECT cc.result, cc.round FROM count_confirmations cc
                          WHERE cc.item_id = i.id AND cc.result <> 'cancelled' ORDER BY cc.round DESC LIMIT 1) c ON true
     WHERE i.session_id = p_session AND i.actual_quantity IS NOT NULL
       AND (coalesce(m.n, 0) > 0 OR c.result IS NOT NULL)
  ) q;
  RETURN out;
END $$;

-- «اطلب تأكيد»: the items the requester picked (any counted line of the count, not only the suggested ones)
CREATE OR REPLACE FUNCTION public.count_confirm_request(p_session uuid, p_items uuid[], p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE s public.inventory_sessions; i record; v_made int := 0; v_skipped int := 0;
BEGIN
  s := public._count_confirm_session(p_session, 'stock_count_confirm.request', 'جرد المخزن ← يطلب تأكيد');
  IF s.status NOT IN ('reviewing', 'pending_approval') THEN RAISE EXCEPTION 'التأكيد يُطلب والجرد في المراجعة'; END IF;
  IF coalesce(array_length(p_items, 1), 0) = 0 THEN RAISE EXCEPTION 'اختر صنفًا واحدًا على الأقل'; END IF;
  FOR i IN SELECT * FROM inventory_session_items WHERE session_id = p_session AND id = ANY (p_items) FOR UPDATE LOOP
    IF i.actual_quantity IS NULL OR EXISTS (SELECT 1 FROM count_confirmations c WHERE c.item_id = i.id AND c.result <> 'cancelled') THEN
      v_skipped := v_skipped + 1;   -- not counted, or already asked (one confirmation per item and count)
      CONTINUE;
    END IF;
    INSERT INTO count_confirmations (tenant_id, session_id, item_id, round, since, first_count, requested_by, reason)
    VALUES (s.tenant_id, p_session, i.id, 1, public._count_item_counted_at(i.id), i.actual_quantity, auth.uid(),
            left(nullif(btrim(coalesce(p_reason, '')), ''), 500));
    v_made := v_made + 1;
  END LOOP;
  IF v_made = 0 THEN RAISE EXCEPTION 'الأصناف المختارة طُلب تأكيدها من قبل أو لم تُعدّ'; END IF;
  RETURN jsonb_build_object('requested', v_made, 'skipped', v_skipped);
END $$;

-- the counter's list: names only — no system figure, no earlier count, no moves (2أ, س4 أ)
CREATE OR REPLACE FUNCTION public.count_confirm_pending(p_session uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE s public.inventory_sessions; v_free boolean; out jsonb; v_blocked int;
BEGIN
  s := public._count_confirm_session(p_session, 'stock_count_confirm.create', 'جرد المخزن ← يعدّ أصناف التأكيد');
  v_free := public._count_first_counter_confirms(s.tenant_id) OR public._count_is_owner(s.tenant_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'item_id', i.id, 'product_code', i.product_code,
           'product_name', i.product_name, 'unit', i.unit, 'brand', i.brand, 'model', i.model, 'color', i.color,
           'product_type', i.product_type, 'capacity', i.capacity, 'size', i.size, 'round', c.round)
           ORDER BY i.product_name), '[]'::jsonb)
    INTO out
    FROM count_confirmations c JOIN inventory_session_items i ON i.id = c.item_id
   WHERE c.session_id = p_session AND c.result = 'pending'
     AND (v_free OR i.counted_by IS NULL OR i.counted_by <> auth.uid());
  SELECT count(*) INTO v_blocked
    FROM count_confirmations c JOIN inventory_session_items i ON i.id = c.item_id
   WHERE c.session_id = p_session AND c.result = 'pending' AND NOT v_free AND i.counted_by = auth.uid();
  RETURN jsonb_build_object('status', s.status, 'items', out, 'blocked', v_blocked);
END $$;

-- the counter saves what he found; he is told «اتسجل» only
CREATE OR REPLACE FUNCTION public.count_confirm_submit(p_confirmation uuid, p_qty numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.count_confirmations; s public.inventory_sessions; i record; v_moves numeric; v_detail jsonb; v_as_of numeric;
  v_agree numeric; v_result text;
BEGIN
  SELECT * INTO c FROM count_confirmations WHERE id = p_confirmation FOR UPDATE;
  IF c.id IS NULL OR c.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN RAISE EXCEPTION 'طلب التأكيد غير موجود'; END IF;
  s := public._count_confirm_session(c.session_id, 'stock_count_confirm.create', 'جرد المخزن ← يعدّ أصناف التأكيد');
  IF s.status NOT IN ('reviewing', 'pending_approval') THEN RAISE EXCEPTION 'الجرد ليس في المراجعة'; END IF;
  IF c.result <> 'pending' THEN RAISE EXCEPTION 'هذا الصنف سُجّل تأكيده من قبل'; END IF;
  IF p_qty IS NULL OR p_qty < 0 OR p_qty <> trunc(p_qty) THEN RAISE EXCEPTION 'الكمية لازم تكون رقم صحيح مش سالب'; END IF;
  SELECT * INTO i FROM inventory_session_items WHERE id = c.item_id FOR UPDATE;
  IF NOT (public._count_first_counter_confirms(s.tenant_id) OR public._count_is_owner(s.tenant_id))
     AND i.counted_by = auth.uid() THEN
    RAISE EXCEPTION 'إنت اللي عدّيت الصنف ده أول مرة — تأكيده لازم يعدّه حد تاني (من إعدادات الجرد)';
  END IF;
  SELECT coalesce(sum(d.effect), 0),
         coalesce(jsonb_agg(jsonb_build_object('kind', d.kind, 'doc_number', d.doc_number, 'doc_at', d.doc_at, 'effect', d.effect)
                            ORDER BY d.doc_at) FILTER (WHERE d.kind IS NOT NULL), '[]'::jsonb)
    INTO v_moves, v_detail FROM public._count_moves_since(c.item_id, c.since) d;
  v_as_of := p_qty - v_moves;
  -- two counts that agree close it: the first count, or an earlier round of this item
  IF v_as_of = c.first_count THEN
    v_agree := c.first_count;
  ELSIF v_as_of >= 0 THEN
    SELECT p.as_of_first INTO v_agree FROM count_confirmations p
     WHERE p.item_id = c.item_id AND p.round < c.round AND p.result <> 'cancelled' AND p.as_of_first = v_as_of LIMIT 1;
  END IF;
  IF v_agree IS NOT NULL THEN
    v_result := 'matched';
    IF i.actual_quantity IS DISTINCT FROM v_agree THEN
      UPDATE inventory_session_items SET actual_quantity = v_agree, not_counted = false WHERE id = i.id;
    END IF;
  ELSIF c.round = 1 THEN
    v_result := 'recount';   -- back to count: round 2, an empty box
  ELSE
    v_result := 'owner';     -- round 2 or 3 agreeing with nothing: the owner decides
  END IF;
  UPDATE count_confirmations
     SET confirm_count = p_qty, counted_by = auth.uid(), counted_at = now(), moves = v_moves, moves_detail = v_detail,
         as_of_first = v_as_of, result = v_result
   WHERE id = c.id;
  IF v_result = 'recount' THEN
    INSERT INTO count_confirmations (tenant_id, session_id, item_id, round, since, first_count, requested_by, reason)
    VALUES (c.tenant_id, c.session_id, c.item_id, c.round + 1, c.since, c.first_count, c.requested_by, c.reason);
  END IF;
  RETURN jsonb_build_object('saved', true);
END $$;

-- the figures and the result of every round
CREATE OR REPLACE FUNCTION public.count_confirm_results(p_session uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE s public.inventory_sessions; out jsonb;
BEGIN
  s := public._count_confirm_session(p_session, 'stock_count_confirm.view', 'جرد المخزن ← يشوف نتيجة التأكيد');
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'item_id', c.item_id, 'product_code', i.product_code, 'product_name', i.product_name, 'unit', i.unit,
           'round', c.round, 'since', c.since, 'first_count', c.first_count, 'reason', c.reason,
           'requested_by', c.requested_by, 'requested_by_name', rp.name, 'requested_at', c.requested_at,
           'confirm_count', c.confirm_count, 'counted_by', c.counted_by, 'counted_by_name', cp.name, 'counted_at', c.counted_at,
           'moves', c.moves, 'moves_detail', c.moves_detail, 'as_of_first', c.as_of_first,
           'expected', CASE WHEN c.moves IS NOT NULL THEN c.first_count + c.moves END,
           'result', c.result, 'decided_qty', c.decided_qty, 'decided_note', c.decided_note, 'line_now', i.actual_quantity)
           ORDER BY i.product_name, c.round), '[]'::jsonb)
    INTO out
    FROM count_confirmations c JOIN inventory_session_items i ON i.id = c.item_id
    LEFT JOIN profiles rp ON rp.id = c.requested_by
    LEFT JOIN profiles cp ON cp.id = c.counted_by
   WHERE c.session_id = p_session AND c.result <> 'cancelled';
  RETURN out;
END $$;

-- the owner: one of the counted figures, or one more count (round 3 at most)
CREATE OR REPLACE FUNCTION public.count_confirm_decide(p_confirmation uuid, p_qty numeric, p_recount boolean DEFAULT false,
  p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.count_confirmations; s public.inventory_sessions;
BEGIN
  SELECT * INTO c FROM count_confirmations WHERE id = p_confirmation FOR UPDATE;
  IF c.id IS NULL OR c.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN RAISE EXCEPTION 'طلب التأكيد غير موجود'; END IF;
  IF NOT public._count_is_owner(c.tenant_id) THEN RAISE EXCEPTION 'قرار الصنف اللي اختلف عدّه لمالك الشركة فقط'; END IF;
  SELECT * INTO s FROM inventory_sessions WHERE id = c.session_id;
  IF s.status NOT IN ('reviewing', 'pending_approval') THEN RAISE EXCEPTION 'الجرد ليس في المراجعة'; END IF;
  IF c.result <> 'owner' THEN RAISE EXCEPTION 'الصنف ده مش مستني قرارك'; END IF;
  IF coalesce(p_recount, false) THEN
    IF c.round >= 3 THEN RAISE EXCEPTION 'الصنف اتعدّ 3 مرات — اختار رقم من الأرقام اللي اتعدّت'; END IF;
    UPDATE count_confirmations SET result = 'recount', decided_by = auth.uid(), decided_at = now(),
           decided_note = left(nullif(btrim(coalesce(p_note, '')), ''), 500) WHERE id = c.id;
    INSERT INTO count_confirmations (tenant_id, session_id, item_id, round, since, first_count, requested_by, reason)
    VALUES (c.tenant_id, c.session_id, c.item_id, c.round + 1, c.since, c.first_count, auth.uid(), c.reason);
    RETURN jsonb_build_object('recount', true, 'round', c.round + 1);
  END IF;
  IF p_qty IS NULL OR NOT (p_qty = c.first_count OR EXISTS (
       SELECT 1 FROM count_confirmations p WHERE p.item_id = c.item_id AND p.result <> 'cancelled' AND p.as_of_first = p_qty)) THEN
    RAISE EXCEPTION 'اختار رقم من الأرقام اللي اتعدّت';
  END IF;
  IF p_qty < 0 THEN RAISE EXCEPTION 'الكمية مينفعش تكون سالبة'; END IF;
  UPDATE inventory_session_items SET actual_quantity = p_qty, not_counted = false
   WHERE id = c.item_id AND actual_quantity IS DISTINCT FROM p_qty;
  UPDATE count_confirmations SET result = 'decided', decided_qty = p_qty, decided_by = auth.uid(), decided_at = now(),
         decided_note = left(nullif(btrim(coalesce(p_note, '')), ''), 500) WHERE id = c.id;
  RETURN jsonb_build_object('decided', p_qty);
END $$;

-- settings: may the first counter count the confirmation (س3 ج)
CREATE OR REPLACE FUNCTION public.set_stock_count_settings(p_first_counter_confirms boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_t uuid := public.current_tenant_id();
BEGIN
  IF NOT (public.is_owner(auth.uid()) OR public.is_super_admin(auth.uid())) THEN
    RAISE EXCEPTION 'إعدادات الجرد لصاحب الشركة فقط' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.settings (key, value, tenant_id, updated_at, updated_by)
  VALUES ('stock_count_settings', jsonb_build_object('first_counter_confirms', coalesce(p_first_counter_confirms, false)),
          v_t, now(), auth.uid())
  ON CONFLICT (scope, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = auth.uid();
  RETURN jsonb_build_object('first_counter_confirms', coalesce(p_first_counter_confirms, false));
END $$;

-- 3) a count waits for its confirmations --------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._count_assert_confirms_closed(p_session uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n integer; ex text;
BEGIN
  SELECT count(*), string_agg(coalesce(i.product_code, '') || CASE c.result WHEN 'owner' THEN ' (قرار المالك)' ELSE '' END, '، ')
    INTO n, ex
    FROM count_confirmations c JOIN inventory_session_items i ON i.id = c.item_id
   WHERE c.session_id = p_session AND c.result IN ('pending', 'owner');
  IF n > 0 THEN
    RAISE EXCEPTION 'فيه % صنف مستني تأكيد العدّ (%) — لازم يخلص التأكيد الأول', n, ex;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public._count_assert_confirms_closed(uuid) FROM PUBLIC, anon, authenticated;

-- upsert_inventory_counts: the time and the person of each count; a line counted again drops its open confirmation
CREATE OR REPLACE FUNCTION public.upsert_inventory_counts(_session_id uuid, _items jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s public.inventory_sessions; v_item jsonb; v_q numeric; v_count int := 0; n int; v_id uuid; v_old numeric;
BEGIN
  s := public.inv_count_session_for(_session_id, 'stock_count.create');
  IF s.status <> 'counting' THEN RAISE EXCEPTION 'الجرد ده اتسلّم خلاص — مينفعش تغيّر العد (المراجع يقدر يرجّعهولك)'; END IF;
  FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(_items, '[]'::jsonb)) LOOP
    v_q := NULLIF(btrim(coalesce(v_item->>'actual_quantity', '')), '')::numeric;
    IF v_q IS NOT NULL AND (v_q < 0 OR v_q <> trunc(v_q)) THEN RAISE EXCEPTION 'الكمية لازم تكون رقم صحيح مش سالب'; END IF;
    v_id := (v_item->>'id')::uuid;
    SELECT actual_quantity INTO v_old FROM inventory_session_items WHERE id = v_id AND session_id = _session_id;
    UPDATE inventory_session_items
       SET actual_quantity = v_q, updated_at = now(),
           counted_at = CASE WHEN v_old IS DISTINCT FROM v_q THEN CASE WHEN v_q IS NULL THEN NULL ELSE now() END ELSE counted_at END,
           counted_by = CASE WHEN v_old IS DISTINCT FROM v_q THEN CASE WHEN v_q IS NULL THEN NULL ELSE auth.uid() END ELSE counted_by END
     WHERE id = v_id AND session_id = _session_id;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 AND v_old IS DISTINCT FROM v_q THEN   -- 0411
      UPDATE count_confirmations SET result = 'cancelled' WHERE item_id = v_id AND result IN ('pending', 'owner');
    END IF;
    v_count := v_count + n;
  END LOOP;
  RETURN v_count;
END $function$;

-- review / approve wait for the confirmations; «يعتمد الجرد» opens the approval to a non-owner
DO $mig$
DECLARE d text;
  oldr text := $o$  PERFORM public._count_assert_docs_resolved(p_session);   -- 0404$o$;
  olda text := $o$  PERFORM public._count_assert_docs_resolved(p_session_id);   -- 0404$o$;
  oldo text := $o$          OR EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = v_user AND ur.role = 'owner' AND ur.tenant_id = v_sess.tenant_id)) THEN
    RAISE EXCEPTION 'اعتماد الجرد متاح لمالك الشركة فقط';$o$;
  newo text := $n$          OR EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = v_user AND ur.role = 'owner' AND ur.tenant_id = v_sess.tenant_id)
          OR public.perm_resolve(v_user, 'stock_count_approve.update', v_sess.branch_id)) THEN   -- 0411
    RAISE EXCEPTION 'اعتماد الجرد لمالك الشركة أو لمن معه صلاحية «جرد المخزن ← يعتمد الجرد» في الفرع ده';$n$;
BEGIN
  d := pg_get_functiondef('public.review_inventory_session(uuid,jsonb,text)'::regprocedure);
  IF position(oldr IN d) = 0 THEN RAISE EXCEPTION '0411: review_inventory_session text not found'; END IF;
  EXECUTE replace(d, oldr, oldr || E'\n  PERFORM public._count_assert_confirms_closed(p_session);   -- 0411');
  d := pg_get_functiondef('public.approve_inventory_session(uuid)'::regprocedure);
  IF position(olda IN d) = 0 THEN RAISE EXCEPTION '0411: approve_inventory_session (docs) text not found'; END IF;
  IF position(oldo IN d) = 0 THEN RAISE EXCEPTION '0411: approve_inventory_session (owner) text not found'; END IF;
  d := replace(d, olda, olda || E'\n  PERFORM public._count_assert_confirms_closed(p_session_id);   -- 0411');
  EXECUTE replace(d, oldo, newo);
END $mig$;

-- 4) the switches' defaults (keep `DEFAULT_ROLE_PERMISSIONS` in src/lib/roles.ts the same) ------------------------------
DO $mig$
DECLARE d text;
  oldm text := $o$'stock_count.create','stock_count.update'])$o$;
  newm text := $n$'stock_count.create','stock_count.update','stock_count_confirm.request','stock_count_confirm.create','stock_count_confirm.view'])$n$;
  oldw text := $o$'dashboard.view','stock_count.create','transfers.request',$o$;
  neww text := $n$'dashboard.view','stock_count.create','stock_count_confirm.create','transfers.request',$n$;
BEGIN
  d := pg_get_functiondef('public.role_permission_default(text,text)'::regprocedure);
  IF position(oldm IN d) = 0 THEN RAISE EXCEPTION '0411: role_permission_default (branch_manager) text not found'; END IF;
  IF position(oldw IN d) = 0 THEN RAISE EXCEPTION '0411: role_permission_default (warehouse) text not found'; END IF;
  EXECUTE replace(replace(d, oldm, newm), oldw, neww);
END $mig$;

REVOKE ALL ON FUNCTION public.count_confirm_candidates(uuid), public.count_confirm_request(uuid, uuid[], text),
  public.count_confirm_pending(uuid), public.count_confirm_submit(uuid, numeric), public.count_confirm_results(uuid),
  public.count_confirm_decide(uuid, numeric, boolean, text), public.set_stock_count_settings(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_confirm_candidates(uuid), public.count_confirm_request(uuid, uuid[], text),
  public.count_confirm_pending(uuid), public.count_confirm_submit(uuid, numeric), public.count_confirm_results(uuid),
  public.count_confirm_decide(uuid, numeric, boolean, text), public.set_stock_count_settings(boolean) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('count_confirm_candidates', '0411', 'تأكيد بعد الحركة: الأصناف اللي اتحركت بعد عدّها'),
  ('count_confirm_request', '0411', 'تأكيد بعد الحركة: طلب تأكيد أصناف'),
  ('count_confirm_pending', '0411', 'تأكيد بعد الحركة: قائمة العدّاد من غير أرقام'),
  ('count_confirm_submit', '0411', 'تأكيد بعد الحركة: العدّاد يسجّل اللي لقاه'),
  ('count_confirm_results', '0411', 'تأكيد بعد الحركة: المتوقع والنتيجة'),
  ('count_confirm_decide', '0411', 'تأكيد بعد الحركة: قرار المالك'),
  ('set_stock_count_settings', '0411', 'إعدادات الجرد: العدّاد الأول يعدّ التأكيد')
ON CONFLICT (function_name) DO NOTHING;
