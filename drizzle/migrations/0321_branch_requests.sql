-- 0321 (owner 2026-12-04, answers 1-4 + «نفذ»): «طلب من فرع» — an employee asks ANOTHER branch for goods or money.
--   * Who asks: new switch per person / branch — `transfers.request` (goods) and `money_transfers.request` (money),
--     «يطلب من فرع تاني». Default on for the branch manager (every branch key) and, for goods, the warehouse; the owner
--     opens it for anyone from settings → الموظفين.
--   * While asking he sees the other branch's items and their quantities (branch_request_source_products).
--   * The request moves NOTHING. It waits in «صندوق الوارد» of the asked branch for whoever may SEND from it
--     (transfers.create / money_transfers.create there). He either rejects it with a reason, or sends — the normal send
--     window opens filled with the request and he sends whatever he wants (all, part, other items); the send is the usual
--     transfer (same limits, owner approval above the limit, received the usual way) and is linked to the request
--     (fulfill_branch_request) which closes it as «اتنفذ» or «اتنفذ جزء».
--   * The asker may cancel it while it waits. Notifications: the asked branch's senders on a new request, the asker on
--     the answer.

-- 1) the table
CREATE SEQUENCE IF NOT EXISTS public.branch_request_seq;
CREATE TABLE IF NOT EXISTS public.branch_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  request_number text NOT NULL,                       -- BR00001
  kind text NOT NULL CHECK (kind IN ('goods', 'money')),
  from_branch_id uuid NOT NULL REFERENCES public.branches(id),   -- the branch ASKED (it sends)
  to_branch_id uuid NOT NULL REFERENCES public.branches(id),     -- the branch that asks (it receives)
  requested_by uuid NOT NULL,
  items jsonb,                                        -- goods: [{product_id, product_name, sku, quantity}] (products of from_branch)
  amount numeric,                                     -- money
  reason text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'fulfilled', 'partial', 'rejected', 'cancelled')),
  decided_by uuid, decided_at timestamptz, decision_note text,
  stock_group_id uuid,                                -- the send that answered it
  money_transfer_id uuid REFERENCES public.treasury_transfers(id),
  sent jsonb,                                         -- what was really sent: goods [{product_id, product_name, quantity}] / money {amount}
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_branch_id <> to_branch_id),
  CHECK ((kind = 'goods' AND items IS NOT NULL) OR (kind = 'money' AND coalesce(amount, 0) > 0))
);
CREATE INDEX IF NOT EXISTS branch_requests_from_idx ON public.branch_requests (from_branch_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS branch_requests_to_idx ON public.branch_requests (to_branch_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS branch_requests_by_idx ON public.branch_requests (requested_by, status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS branch_requests_group_uq ON public.branch_requests (stock_group_id) WHERE stock_group_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS branch_requests_money_uq ON public.branch_requests (money_transfer_id) WHERE money_transfer_id IS NOT NULL;

ALTER TABLE public.branch_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS br_read ON public.branch_requests;
CREATE POLICY br_read ON public.branch_requests FOR SELECT TO authenticated
  USING ((tenant_id = (SELECT public.current_tenant_id())
          AND (requested_by = (SELECT auth.uid())
               OR (SELECT public.is_admin((SELECT auth.uid())))
               OR from_branch_id = ANY ((SELECT public.my_branch_ids())::uuid[])
               OR to_branch_id = ANY ((SELECT public.my_branch_ids())::uuid[])))
         OR (SELECT public.is_super_admin((SELECT auth.uid()))));
DROP POLICY IF EXISTS suspended_block_write ON public.branch_requests;
CREATE POLICY suspended_block_write ON public.branch_requests AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.is_super_admin((SELECT auth.uid()))) OR NOT (SELECT public.current_tenant_is_suspended()));
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.branch_requests FROM authenticated, anon;
GRANT SELECT ON public.branch_requests TO authenticated;
DROP TRIGGER IF EXISTS zz_block_hard_delete ON public.branch_requests;
CREATE TRIGGER zz_block_hard_delete BEFORE DELETE ON public.branch_requests FOR EACH ROW EXECUTE FUNCTION public.block_hard_delete();

-- 2) the new switches' defaults (mirror DEFAULT_ROLE_PERMISSIONS in src/lib/roles.ts)
DO $$
DECLARE d text := pg_get_functiondef('public.role_permission_default(text,text)'::regprocedure);
BEGIN
  IF position('transfers.request' IN d) > 0 THEN RETURN; END IF;
  IF (SELECT count(*) FROM regexp_matches(d, '''treasury_balances\.view''', 'g')) <> 1
     OR (SELECT count(*) FROM regexp_matches(d, '''dashboard\.view'',''stock_count\.create'',', 'g')) <> 1 THEN
    RAISE EXCEPTION '0321: role_permission_default not the expected version';
  END IF;
  d := replace(d, '''treasury_balances.view''', '''treasury_balances.view'',''transfers.request'',''money_transfers.request''');
  d := replace(d, '''dashboard.view'',''stock_count.create'',', '''dashboard.view'',''stock_count.create'',''transfers.request'',');
  EXECUTE d;
END $$;

-- 3) who is told: the people of one branch holding a key there (the owner / admins hold every key), never the doer
CREATE OR REPLACE FUNCTION public.branch_request_notify(p_tenant uuid, p_branch uuid, p_key text, p_title text, p_body text,
  p_id uuid, p_link text, p_only uuid DEFAULT NULL)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE n int := 0;
BEGIN
  IF p_only IS NOT NULL THEN
    IF p_only IS DISTINCT FROM auth.uid() THEN
      INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
      VALUES (p_tenant, p_only, p_title, p_body, 'branch_request', p_link, 'branch_request', p_id);
      n := 1;
    END IF;
    RETURN n;
  END IF;
  INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  SELECT p_tenant, u.user_id, p_title, p_body, 'branch_request', p_link, 'branch_request', p_id
    FROM (SELECT bu.user_id FROM public.branch_users bu JOIN public.profiles p ON p.id = bu.user_id
           WHERE bu.branch_id = p_branch AND p.tenant_id = p_tenant AND coalesce(p.is_active, true)
          UNION
          SELECT ur.user_id FROM public.user_roles ur JOIN public.profiles p ON p.id = ur.user_id
           WHERE p.tenant_id = p_tenant AND ur.role::text IN ('owner', 'admin') AND coalesce(p.is_active, true)) u
   WHERE u.user_id IS DISTINCT FROM auth.uid() AND public.perm_resolve(u.user_id, p_key, p_branch);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $f$;
REVOKE ALL ON FUNCTION public.branch_request_notify(uuid, uuid, text, text, text, uuid, text, uuid) FROM PUBLIC, anon, authenticated;

-- 4) what the other branch has (answer 2: the asker sees its quantities). p_to = the asker's branch.
CREATE OR REPLACE FUNCTION public.branch_request_source_products(p_to uuid, p_from uuid, p_search text DEFAULT NULL)
RETURNS TABLE(id uuid, name text, sku text, quantity numeric) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_t uuid := public.current_tenant_id(); v_q text := nullif(btrim(coalesce(p_search, '')), '');
BEGIN
  PERFORM public.assert_access(p_to, NULL);
  PERFORM public.require_switch('transfers.request', p_to, 'تحويل البضاعة بين الفروع ← يطلب من فرع تاني');
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = p_from AND b.tenant_id = v_t AND coalesce(b.is_active, true)) OR p_from = p_to THEN
    RAISE EXCEPTION 'الفرع المطلوب منه غير موجود';
  END IF;
  RETURN QUERY
    SELECT pr.id, pr.name, pr.sku, pr.quantity::numeric FROM public.products pr
     WHERE pr.branch_id = p_from AND pr.tenant_id = v_t AND pr.archived_at IS NULL
       AND (v_q IS NULL OR pr.name ILIKE '%' || v_q || '%' OR pr.sku ILIKE '%' || v_q || '%')
     ORDER BY (pr.quantity > 0) DESC, pr.name
     LIMIT 50;
END $f$;

-- 5) ask
CREATE OR REPLACE FUNCTION public.create_branch_request(p_kind text, p_from uuid, p_to uuid, p_items jsonb DEFAULT NULL,
  p_amount numeric DEFAULT NULL, p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_uid uuid := auth.uid(); v_t uuid := public.current_tenant_id(); e jsonb; pr record; v_items jsonb := '[]'::jsonb;
  v_q numeric; v_id uuid; v_num text; v_body text; v_seen uuid[] := '{}';
BEGIN
  IF p_kind NOT IN ('goods', 'money') THEN RAISE EXCEPTION 'نوع الطلب غير معروف'; END IF;
  PERFORM public.assert_access(p_to, NULL);
  IF p_kind = 'goods' THEN
    PERFORM public.require_switch('transfers.request', p_to, 'تحويل البضاعة بين الفروع ← يطلب من فرع تاني');
  ELSE
    PERFORM public.require_switch('money_transfers.request', p_to, 'تحويل الأموال بين الفروع ← يطلب من فرع تاني');
  END IF;
  IF p_from = p_to THEN RAISE EXCEPTION 'اختر فرعًا آخر غير فرعك'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = p_from AND b.tenant_id = v_t AND coalesce(b.is_active, true) AND NOT coalesce(b.is_system, false)) THEN
    RAISE EXCEPTION 'الفرع المطلوب منه غير موجود';
  END IF;
  IF p_kind = 'goods' THEN
    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'أضف صنفًا واحدًا على الأقل'; END IF;
    FOR e IN SELECT * FROM jsonb_array_elements(p_items) LOOP
      v_q := coalesce((e->>'quantity')::numeric, 0);
      IF v_q <= 0 THEN CONTINUE; END IF;
      SELECT id, name, sku INTO pr FROM public.products WHERE id = (e->>'product_id')::uuid AND branch_id = p_from AND tenant_id = v_t;
      IF NOT FOUND THEN RAISE EXCEPTION 'صنف غير موجود في الفرع المطلوب منه'; END IF;
      IF pr.id = ANY (v_seen) THEN RAISE EXCEPTION 'الصنف «%» مكرر — اجمعه في سطر واحد', pr.name; END IF;
      v_seen := v_seen || pr.id;
      v_items := v_items || jsonb_build_array(jsonb_build_object('product_id', pr.id, 'product_name', pr.name, 'sku', pr.sku, 'quantity', v_q));
    END LOOP;
    IF jsonb_array_length(v_items) = 0 THEN RAISE EXCEPTION 'أضف صنفًا واحدًا على الأقل بكمية صحيحة'; END IF;
  ELSIF coalesce(p_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'المبلغ يجب أن يكون أكبر من صفر';
  END IF;

  v_num := 'BR' || lpad(nextval('public.branch_request_seq')::text, 5, '0');
  INSERT INTO public.branch_requests (tenant_id, request_number, kind, from_branch_id, to_branch_id, requested_by, items, amount, reason)
  VALUES (v_t, v_num, p_kind, p_from, p_to, v_uid, CASE WHEN p_kind = 'goods' THEN v_items END,
          CASE WHEN p_kind = 'money' THEN round(p_amount, 2) END, nullif(btrim(coalesce(p_reason, '')), ''))
  RETURNING id INTO v_id;

  v_body := public.tr_person(v_uid) || ' (' || public.tr_branch(p_to) || ') يطلب '
    || CASE WHEN p_kind = 'goods'
            THEN (SELECT string_agg('«' || (x->>'product_name') || '» × ' || (x->>'quantity'), '، ') FROM jsonb_array_elements(v_items) x)
            ELSE to_char(round(p_amount, 2), 'FM999,999,990.00') || ' ج.م' END
    || coalesce(' — ' || nullif(btrim(coalesce(p_reason, '')), ''), '');
  PERFORM public.branch_request_notify(v_t, p_from, CASE WHEN p_kind = 'goods' THEN 'transfers.create' ELSE 'money_transfers.create' END,
    'طلب ' || CASE WHEN p_kind = 'goods' THEN 'بضاعة' ELSE 'أموال' END || ' من فرع ' || public.tr_branch(p_to) || ' — ' || v_num,
    v_body, v_id, '/branch/' || p_from || '/inbox?cat=branch_requests');
  RETURN jsonb_build_object('id', v_id, 'number', v_num);
END $f$;

-- 6) the asked branch says no
CREATE OR REPLACE FUNCTION public.reject_branch_request(p_id uuid, p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE r public.branch_requests;
BEGIN
  SELECT * INTO r FROM public.branch_requests WHERE id = p_id AND tenant_id = public.current_tenant_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  PERFORM public.assert_access(r.from_branch_id, NULL);
  PERFORM public.require_switch(CASE WHEN r.kind = 'goods' THEN 'transfers.create' ELSE 'money_transfers.create' END, r.from_branch_id,
    CASE WHEN r.kind = 'goods' THEN 'تحويل البضاعة بين الفروع ← يبعت' ELSE 'تحويل الأموال بين الفروع ← يبعت' END);
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'تم الرد على هذا الطلب من قبل'; END IF;
  IF nullif(btrim(coalesce(p_note, '')), '') IS NULL THEN RAISE EXCEPTION 'اكتب سبب الرفض'; END IF;
  UPDATE public.branch_requests SET status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = btrim(p_note) WHERE id = p_id;
  PERFORM public.branch_request_notify(r.tenant_id, r.to_branch_id, NULL, 'رُفض طلبك من فرع ' || public.tr_branch(r.from_branch_id) || ' — ' || r.request_number,
    public.tr_person(auth.uid()) || ': ' || btrim(p_note), r.id, '/branch/' || r.to_branch_id || '/inbox?box=out', r.requested_by);
  RETURN jsonb_build_object('id', r.id, 'status', 'rejected');
END $f$;

-- 7) the asker takes it back while it waits
CREATE OR REPLACE FUNCTION public.cancel_branch_request(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE r public.branch_requests;
BEGIN
  SELECT * INTO r FROM public.branch_requests WHERE id = p_id AND tenant_id = public.current_tenant_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  IF r.requested_by IS DISTINCT FROM auth.uid() AND NOT public.is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'يلغي الطلب صاحبه فقط' USING ERRCODE = '42501';
  END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'تم الرد على هذا الطلب — لا يمكن إلغاؤه'; END IF;
  UPDATE public.branch_requests SET status = 'cancelled', decided_by = auth.uid(), decided_at = now() WHERE id = p_id;
  RETURN jsonb_build_object('id', r.id, 'status', 'cancelled');
END $f$;

-- 8) the send that answered it (answer 3: whatever he chose to send). Called right after the normal send.
CREATE OR REPLACE FUNCTION public.fulfill_branch_request(p_id uuid, p_stock_group uuid DEFAULT NULL, p_money_transfer uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE r public.branch_requests; v_sent jsonb; v_status text; v_amt numeric; tt record; v_lines text;
BEGIN
  SELECT * INTO r FROM public.branch_requests WHERE id = p_id AND tenant_id = public.current_tenant_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  PERFORM public.assert_access(r.from_branch_id, NULL);
  PERFORM public.require_switch(CASE WHEN r.kind = 'goods' THEN 'transfers.create' ELSE 'money_transfers.create' END, r.from_branch_id,
    CASE WHEN r.kind = 'goods' THEN 'تحويل البضاعة بين الفروع ← يبعت' ELSE 'تحويل الأموال بين الفروع ← يبعت' END);
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'تم الرد على هذا الطلب من قبل'; END IF;

  IF r.kind = 'goods' THEN
    IF p_stock_group IS NULL THEN RAISE EXCEPTION 'لا يوجد تحويل مرتبط'; END IF;
    SELECT jsonb_agg(jsonb_build_object('product_id', st.product_id, 'product_name', pr.name, 'quantity', st.quantity) ORDER BY pr.name)
      INTO v_sent
      FROM public.stock_transfers st LEFT JOIN public.products pr ON pr.id = st.product_id
     WHERE st.group_id = p_stock_group AND st.from_branch_id = r.from_branch_id AND st.to_branch_id = r.to_branch_id
       AND st.transferred_by = auth.uid() AND st.created_at > now() - interval '1 day';
    IF v_sent IS NULL THEN RAISE EXCEPTION 'التحويل ليس من هذا الفرع إلى الفرع الطالب'; END IF;
    -- every requested line sent in full → «اتنفذ», else «اتنفذ جزء»
    v_status := CASE WHEN NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(r.items) q
         WHERE coalesce((SELECT sum((s->>'quantity')::numeric) FROM jsonb_array_elements(v_sent) s
                          WHERE s->>'product_id' = q->>'product_id'), 0) < (q->>'quantity')::numeric)
      THEN 'fulfilled' ELSE 'partial' END;
    UPDATE public.branch_requests SET status = v_status, decided_by = auth.uid(), decided_at = now(), stock_group_id = p_stock_group, sent = v_sent
     WHERE id = p_id;
    SELECT string_agg('«' || (s->>'product_name') || '» × ' || (s->>'quantity'), '، ') INTO v_lines FROM jsonb_array_elements(v_sent) s;
  ELSE
    IF p_money_transfer IS NULL THEN RAISE EXCEPTION 'لا يوجد تحويل مرتبط'; END IF;
    SELECT * INTO tt FROM public.treasury_transfers
     WHERE id = p_money_transfer AND from_branch_id = r.from_branch_id AND to_branch_id = r.to_branch_id
       AND transferred_by = auth.uid() AND created_at > now() - interval '1 day' AND cancelled_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'التحويل ليس من هذا الفرع إلى الفرع الطالب'; END IF;
    v_amt := tt.amount;
    v_status := CASE WHEN v_amt >= r.amount THEN 'fulfilled' ELSE 'partial' END;
    UPDATE public.branch_requests SET status = v_status, decided_by = auth.uid(), decided_at = now(), money_transfer_id = p_money_transfer,
           sent = jsonb_build_object('amount', v_amt)
     WHERE id = p_id;
    v_lines := to_char(v_amt, 'FM999,999,990.00') || ' ج.م';
  END IF;
  PERFORM public.branch_request_notify(r.tenant_id, r.to_branch_id, NULL,
    CASE WHEN v_status = 'fulfilled' THEN 'تم تنفيذ طلبك' ELSE 'تم تنفيذ جزء من طلبك' END || ' من فرع ' || public.tr_branch(r.from_branch_id) || ' — ' || r.request_number,
    public.tr_person(auth.uid()) || ' أرسل ' || v_lines || ' — استلمه من صندوق الوارد', r.id,
    '/branch/' || r.to_branch_id || '/inbox?cat=' || CASE WHEN r.kind = 'goods' THEN 'stock_in' ELSE 'money_in' END, r.requested_by);
  RETURN jsonb_build_object('id', r.id, 'status', v_status);
END $f$;

REVOKE ALL ON FUNCTION public.branch_request_source_products(uuid, uuid, text), public.create_branch_request(text, uuid, uuid, jsonb, numeric, text),
  public.reject_branch_request(uuid, text), public.cancel_branch_request(uuid), public.fulfill_branch_request(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.branch_request_source_products(uuid, uuid, text), public.create_branch_request(text, uuid, uuid, jsonb, numeric, text),
  public.reject_branch_request(uuid, text), public.cancel_branch_request(uuid), public.fulfill_branch_request(uuid, uuid, uuid) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('branch_request_source_products', '0321', 'items + quantities of another branch for a «طلب من فرع» (transfers.request on the asking branch)'),
  ('create_branch_request', '0321', 'ask another branch for goods / money (transfers.request / money_transfers.request); moves nothing'),
  ('reject_branch_request', '0321', 'the asked branch (transfers.create / money_transfers.create there) rejects with a reason'),
  ('cancel_branch_request', '0321', 'the asker (or an admin) cancels a waiting request'),
  ('fulfill_branch_request', '0321', 'links the sender''s own fresh transfer (from the asked branch to the asking one) and closes the request')
ON CONFLICT DO NOTHING;

DO $rt$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime' AND NOT puballtables)
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'branch_requests') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.branch_requests;
  END IF;
END $rt$;
DO $chk$
BEGIN
  IF EXISTS (SELECT 1 FROM public.security_exposed_definer_functions()) THEN RAISE EXCEPTION '0321: exposed'; END IF;
END $chk$;
