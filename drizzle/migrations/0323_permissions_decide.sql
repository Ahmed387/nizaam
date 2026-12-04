-- 0323 (owner 2026-12-04 «طالما عطيته الصلاحيات من الصفحة يبقي يقدر يشوف اللي انا عاوزه … عاوز اتحكم في كل الصلاحيات لكل
-- الاشخاص»، «عاوز "تعديل بموافقة المالك" يديني في كل تعديل الاختيارات (غير مسموح ، يعدل +اشعار لك ، ينتظر موافقتك)»).
--  1) Reading employees / advances follows the person's own permission in that branch («الموظفين ← يرى», «السلف ← يرى»),
--     on top of the old role rules (which stay): ا/محمد طه (أمين مخزن, شلبى) saw only himself although the owner opened
--     «الموظفين ← يرى» for him.
--  2) Every owner-approved edit has THREE ways, like «البيع بأقل من سعر الشراء» (0315): غير مسموح · يعدل مباشرة + إشعار لك ·
--     ينتظر موافقتك. «ينتظر موافقتك» = <key>.update (as before), «يعدل مباشرة» = <key>.direct (new); both are granted by
--     the company owner only, one employee at a time. A direct edit runs at once through the same door
--     (request_document_edit → apply_document_edit) and the owner / admins get a notification that opens the document.
--  3) «تغيير تصنيف السند» (0191, owner only) joins them: voucher_category.update / .direct, through the same door.

-- 1) read by permission ---------------------------------------------------------------------------------------------
DROP POLICY IF EXISTS emp_perm_read ON public.employees;
CREATE POLICY emp_perm_read ON public.employees FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_tenant_id()) AND branch_id IS NOT NULL AND public.my_switch('employees.view', branch_id));

DROP POLICY IF EXISTS adv_perm_read ON public.advances;
CREATE POLICY adv_perm_read ON public.advances FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_tenant_id())
         AND EXISTS (SELECT 1 FROM public.employees e WHERE e.id = advances.employee_id AND e.branch_id IS NOT NULL
                       AND public.my_switch('advances.view', e.branch_id)));

-- 2) + 3) the owner-granted keys and the direct way -------------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp.rep(src text, a text, b text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  IF position(a IN src) = 0 THEN RAISE EXCEPTION '0323: text not found: %', left(a, 120); END IF;
  RETURN replace(src, a, b);
END $$;

DO $m$
DECLARE d text;
BEGIN
  -- owner-granted keys: doc_edit_*.update / .direct and voucher_category.update / .direct (only the employee's own rule);
  -- and while a DIRECT edit of this employee runs, the old edit keys the edit functions check are his (like 0257's approved)
  d := pg_get_functiondef('public.perm_resolve(uuid,text,uuid)'::regprocedure);
  d := pg_temp.rep(d, $a$IF _key ~ '^(doc_edit_[a-z]+\.update|sell_below_cost\.(create|request)|contact_opening\.update)$' THEN$a$,
                      $b$IF _key ~ '^(doc_edit_[a-z]+\.(update|direct)|voucher_category\.(update|direct)|sell_below_cost\.(create|request)|contact_opening\.update)$' THEN$b$);
  d := pg_temp.rep(d, $a$                    AND ar.requested_by = _uid AND ar.status = 'pending' AND ar.tenant_id = v_tenant) THEN$a$,
                      $b$                    AND ar.requested_by = _uid AND ar.status = 'pending' AND ar.tenant_id = v_tenant)
     OR _key IN ('sales.update', 'shipments.update', 'returns.update')
        AND coalesce(current_setting('app.direct_edit', true), '') = _uid::text THEN$b$);
  EXECUTE d;

  -- only the company owner writes / copies those keys
  d := pg_get_functiondef('public.save_user_permissions(uuid,jsonb)'::regprocedure);
  d := replace(d, $a$'^(doc_edit_|sell_below_cost\.|contact_opening\.)'$a$, $b$'^(doc_edit_|sell_below_cost\.|contact_opening\.|voucher_category\.)'$b$);
  IF position('voucher_category' IN d) = 0 THEN RAISE EXCEPTION '0323: save_user_permissions text not found'; END IF;
  EXECUTE d;
  d := pg_get_functiondef('public.copy_user_permissions(uuid,uuid,boolean,boolean)'::regprocedure);
  d := replace(d, $a$'^(doc_edit_|sell_below_cost\.|contact_opening\.)'$a$, $b$'^(doc_edit_|sell_below_cost\.|contact_opening\.|voucher_category\.)'$b$);
  IF position('voucher_category' IN d) = 0 THEN RAISE EXCEPTION '0323: copy_user_permissions text not found'; END IF;
  EXECUTE d;

  -- «تغيير التصنيف»: the owner, an approved request, or a direct edit (no longer the owner only)
  d := pg_get_functiondef('public.change_voucher_category(uuid,uuid,text)'::regprocedure);
  d := pg_temp.rep(d, $a$IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'تغيير تصنيف السند للمالك بس' USING ERRCODE = '42501'; END IF;$a$,
                      $b$IF NOT public.doc_edit_is_direct() THEN RAISE EXCEPTION 'تغيير تصنيف السند محتاج صلاحية من المالك — ابعت طلب' USING ERRCODE = '42501'; END IF;$b$);
  EXECUTE d;

  -- the door runs it
  d := pg_get_functiondef('public.apply_document_edit(jsonb)'::regprocedure);
  d := pg_temp.rep(d, $a$    WHEN 'restore_voucher' THEN$a$,
                      $b$    WHEN 'change_voucher_category' THEN
      -- 0323
      v_res := public.change_voucher_category((a->>'p_voucher')::uuid, (a->>'p_category')::uuid, a->>'p_reason');
    WHEN 'restore_voucher' THEN$b$);
  EXECUTE d;
END $m$;

-- a direct edit of THIS employee counts as the owner's own edit for the edit functions, only while the door runs it
CREATE OR REPLACE FUNCTION public.doc_edit_is_direct()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT auth.uid() IS NOT NULL AND (
       public.is_owner(auth.uid()) OR public.is_super_admin(auth.uid())
    -- 0256: an owner-approved request runs under the requester's name
    OR EXISTS (SELECT 1 FROM public.approval_requests ar
                WHERE ar.id::text = nullif(current_setting('app.approved_edit', true), '')
                  AND ar.requested_by = auth.uid() AND ar.status = 'pending'
                  AND ar.tenant_id = public.current_tenant_id())
    -- 0323: «يعدل مباشرة + إشعار لك» — set only by request_document_edit after checking <key>.direct
    OR coalesce(current_setting('app.direct_edit', true), '') = auth.uid()::text);
$function$;

-- the notification of a direct edit: the owner and the admins, never the one who did it
CREATE OR REPLACE FUNCTION public._notify_direct_edit(p_tenant uuid, p_title text, p_body text, p_link text, p_entity text, p_entity_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
BEGIN
  INSERT INTO public.notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  SELECT DISTINCT p_tenant, ur.user_id, p_title, p_body, 'doc_edit_direct', p_link, p_entity, p_entity_id
    FROM public.user_roles ur
   WHERE ur.tenant_id = p_tenant AND ur.role IN ('owner', 'admin') AND ur.user_id IS DISTINCT FROM auth.uid();
END $f$;
REVOKE ALL ON FUNCTION public._notify_direct_edit(uuid, text, text, text, text, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.request_document_edit(p_entity text, p_entity_id uuid, p_label text, p_payload jsonb, p_reason text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_branch uuid; v_tenant uuid; v_perm text; v_allowed text[]; v_rpc text := p_payload->>'rpc'; v_step jsonb;
  v_id uuid; v_name text; v_direct boolean; v_res jsonb; v_link text; v_label text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول' USING ERRCODE = '42501'; END IF;
  CASE p_entity
    WHEN 'invoice' THEN
      SELECT branch_id, tenant_id INTO v_branch, v_tenant FROM public.invoices WHERE id = p_entity_id;
      v_perm := 'doc_edit_sales.update'; v_allowed := ARRAY['edit_invoice', 'update_invoice_date_sovereign', 'restore_invoice'];
      v_link := '/branch/' || v_branch || '/sales/' || p_entity_id;
    WHEN 'shipment' THEN
      SELECT branch_id, tenant_id INTO v_branch, v_tenant FROM public.shipments WHERE id = p_entity_id;
      v_perm := 'doc_edit_purchases.update'; v_allowed := ARRAY['edit_shipment', 'update_shipment_date', 'restore_shipment'];
      v_link := '/branch/' || v_branch || '/shipments/' || p_entity_id;
    WHEN 'sale_return' THEN
      SELECT branch_id, tenant_id INTO v_branch, v_tenant FROM public.returns WHERE id = p_entity_id;
      v_perm := 'doc_edit_returns.update'; v_allowed := ARRAY['edit_sale_return', 'restore_sale_return'];
      v_link := '/branch/' || v_branch || '/sale-returns/' || p_entity_id;
    WHEN 'purchase_return' THEN
      SELECT branch_id, tenant_id INTO v_branch, v_tenant FROM public.purchase_returns WHERE id = p_entity_id;
      v_perm := 'doc_edit_returns.update'; v_allowed := ARRAY['edit_purchase_return', 'restore_purchase_return'];
      v_link := '/branch/' || v_branch || '/purchase-returns/' || p_entity_id;
    WHEN 'voucher' THEN
      SELECT branch_id, tenant_id INTO v_branch, v_tenant FROM public.vouchers WHERE id = p_entity_id;
      -- 0323: «تغيير التصنيف» is its own owner-granted key
      IF v_rpc = 'change_voucher_category' THEN
        v_perm := 'voucher_category.update'; v_allowed := ARRAY['change_voucher_category'];
      ELSE
        v_perm := 'doc_edit_vouchers.update'; v_allowed := ARRAY['edit_voucher', 'restore_voucher'];
      END IF;
      v_link := '/branch/' || v_branch || '/vouchers/' || p_entity_id;
    ELSE RAISE EXCEPTION 'نوع المستند غير معروف: %', coalesce(p_entity, '—');
  END CASE;
  IF v_branch IS NULL THEN RAISE EXCEPTION 'المستند غير موجود' USING ERRCODE = 'P0002'; END IF;

  -- 0323: «يعدل مباشرة + إشعار لك» = <key>.direct, «ينتظر موافقتك» = <key>.update
  v_direct := NOT public.doc_edit_is_direct() AND public.perm_resolve(auth.uid(), regexp_replace(v_perm, '\.update$', '.direct'), v_branch);
  PERFORM public.assert_access(v_branch, CASE WHEN v_direct THEN regexp_replace(v_perm, '\.update$', '.direct') ELSE v_perm END);

  -- every step must belong to this document type
  v_step := p_payload;
  WHILE v_step IS NOT NULL AND jsonb_typeof(v_step) = 'object' LOOP
    IF NOT ((v_step->>'rpc') = ANY (v_allowed)) THEN
      RAISE EXCEPTION 'التعديل ده مش لنوع المستند ده (%)', coalesce(v_step->>'rpc', '—');
    END IF;
    v_step := v_step->'then';
  END LOOP;

  IF public.doc_edit_is_direct() THEN
    RETURN jsonb_build_object('mode', 'applied', 'result', public.apply_document_edit(p_payload));
  END IF;

  IF EXISTS (SELECT 1 FROM public.approval_requests WHERE entity_id = p_entity_id AND status = 'pending' AND action = 'update') THEN
    RAISE EXCEPTION 'فيه طلب تعديل على المستند ده لسه مستني رد المالك';
  END IF;
  SELECT coalesce(nullif(name, ''), username, 'موظف') INTO v_name FROM public.profiles WHERE id = auth.uid();
  v_label := coalesce(nullif(p_label, ''), p_entity);

  IF v_direct THEN
    PERFORM set_config('app.direct_edit', auth.uid()::text, true);
    v_res := public.apply_document_edit(p_payload);
    PERFORM set_config('app.direct_edit', '', true);
    PERFORM public._notify_direct_edit(v_tenant, 'تعديل مباشر: ' || v_label,
      coalesce(v_name, 'موظف') || ' عدّل ' || v_label || ' مباشرة' || coalesce(' — السبب: ' || nullif(p_reason, ''), ''),
      v_link, p_entity, p_entity_id);
    RETURN jsonb_build_object('mode', 'applied', 'direct', true, 'result', v_res);
  END IF;

  INSERT INTO public.approval_requests (tenant_id, branch_id, entity_type, entity_id, entity_label, action, payload, reason,
                                        requested_by, requested_by_name)
  VALUES (v_tenant, v_branch, p_entity, p_entity_id, v_label, 'update', p_payload,
          nullif(p_reason, ''), auth.uid(), coalesce(v_name, 'موظف'))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('mode', 'requested', 'request_id', v_id);
END $function$;
