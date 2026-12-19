-- 0426 (owner 2026-12-19, answer to audit item 9: «على حسب ما احددها من الاعدادات»): the «الإصدار لمنظومة الضرائب» key
-- (`eta_issue.view` / `eta_issue.update`) works the way it is given in the settings — on the whole company, or on a branch.
-- Until now the server only took a company-wide grant (`_eta_can` = owner or has_permission(key) with no branch), so an
-- employee who holds the key on one branch (e.g. «كل الصلاحيات» on مكتب ومخزن شلبى) was refused 335 times in one day by the
-- inbox count. Now:
--   * company-wide grant (or the owner) → everything, as before;
--   * branch grant → the documents of the branches where he holds the key (counts, list, open a document, send / do not send);
--     product ETA codes and the buyer data of a customer are company data with no branch, so a branch grant reaches them too.
-- `_eta_can` itself is unchanged (company-wide check); the new `_eta_branches(key)` gives the branches of a branch grant.
-- Tested 2026-12-19 on the live database inside a rolled-back transaction (two fake documents, one per branch): the branch
-- manager with the key on شلبى sees 1 (his branch), can decide it, is refused on the other branch's document (decide and
-- open); a cashier is refused; the owner sees both and all 3 branches.
-- APPLIED 2026-12-19 after the owner's «طبّق»: the branch manager's inbox call now answers instead of being refused.

CREATE OR REPLACE FUNCTION public._eta_branches(p_key text)
 RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT CASE WHEN auth.uid() IS NULL THEN ARRAY[]::uuid[] ELSE coalesce((
    SELECT array_agg(b.id) FROM branches b
     WHERE b.tenant_id = public.current_tenant_id()
       AND (public.is_owner(auth.uid()) OR public.perm_resolve(auth.uid(), p_key, NULL) OR public.perm_resolve(auth.uid(), p_key, b.id))
  ), ARRAY[]::uuid[]) END
$f$;
REVOKE ALL ON FUNCTION public._eta_branches(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._eta_can_any(p_key text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT public._eta_can(p_key) OR cardinality(public._eta_branches(p_key)) > 0
$f$;
REVOKE ALL ON FUNCTION public._eta_can_any(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.eta_outbox_list(p_group text DEFAULT 'all'::text, p_branch uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 200, p_offset integer DEFAULT 0)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_t uuid := public.current_tenant_id(); v_st text[]; v_all boolean := public._eta_can('eta_issue.view'); v_br uuid[];
BEGIN
  IF NOT v_all THEN v_br := public._eta_branches('eta_issue.view'); END IF;
  IF NOT v_all AND cardinality(v_br) = 0 THEN RAISE EXCEPTION 'لا تملك صلاحية' USING ERRCODE = '42501'; END IF;
  v_st := CASE p_group WHEN 'ask' THEN ARRAY['waiting_owner'] WHEN 'review' THEN ARRAY['review']
            WHEN 'sending' THEN ARRAY['queued', 'sending', 'signing', 'signed', 'submitted'] WHEN 'done' THEN ARRAY['valid']
            WHEN 'problems' THEN ARRAY['invalid', 'rejected', 'error'] WHEN 'not_sent' THEN ARRAY['declined', 'skipped'] ELSE NULL END;
  RETURN jsonb_build_object(
    'counts', (SELECT jsonb_object_agg(st, n) FROM (SELECT status st, count(*) n FROM eta_outbox WHERE tenant_id = v_t
                 AND (p_branch IS NULL OR branch_id = p_branch) AND (v_all OR branch_id = ANY (v_br)) GROUP BY status) x),
    'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'source_table', o.source_table, 'source_id', o.source_id,
               'doc_number', o.doc_number, 'issued_at', o.issued_at, 'amount', o.amount, 'status', o.status, 'due_at', o.due_at,
               'reason', o.reason, 'uuid', o.uuid, 'long_id', o.long_id, 'errors', o.errors, 'branch_id', o.branch_id, 'branch', br.name,
               'contact', ct.name, 'pos', p.name, 'decided_by_name', o.decided_by_name, 'decided_at', o.decided_at,
               'changed_after_send', o.changed_after_send, 'sent_at', o.sent_at, 'attempts', o.attempts,
               'invoice_id', CASE WHEN o.source_table = 'returns' THEN (SELECT invoice_id FROM returns WHERE id = o.source_id) ELSE o.source_id END)
               ORDER BY o.issued_at DESC), '[]'::jsonb)
             FROM (SELECT * FROM eta_outbox WHERE tenant_id = v_t AND (v_st IS NULL OR status = ANY (v_st))
                     AND (p_branch IS NULL OR branch_id = p_branch) AND (v_all OR branch_id = ANY (v_br))
                   ORDER BY issued_at DESC LIMIT greatest(1, least(p_limit, 1000)) OFFSET greatest(0, p_offset)) o
             JOIN branches br ON br.id = o.branch_id LEFT JOIN contacts ct ON ct.id = o.contact_id LEFT JOIN eta_pos p ON p.id = o.pos_id));
END $function$;

CREATE OR REPLACE FUNCTION public.eta_decide(p_ids uuid[], p_action text, p_note text DEFAULT NULL::text)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_t uuid := public.current_tenant_id(); n int; v_name text; v_all boolean := public._eta_can('eta_issue.update'); v_br uuid[];
BEGIN
  IF NOT v_all THEN v_br := public._eta_branches('eta_issue.update'); END IF;
  IF NOT v_all AND cardinality(v_br) = 0 THEN RAISE EXCEPTION 'لا تملك صلاحية رفع المستندات للمنظومة' USING ERRCODE = '42501'; END IF;
  IF p_action NOT IN ('send', 'decline') THEN RAISE EXCEPTION 'اختيار غير معروف'; END IF;
  IF NOT v_all AND EXISTS (SELECT 1 FROM eta_outbox WHERE tenant_id = v_t AND id = ANY (p_ids) AND NOT (branch_id = ANY (v_br))) THEN
    RAISE EXCEPTION 'فيه مستند من فرع مش معاك صلاحية الرفع فيه' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(nullif(name, ''), username) INTO v_name FROM profiles WHERE id = auth.uid();
  IF p_action = 'send' THEN
    UPDATE eta_outbox SET status = 'queued', next_try_at = NULL, decided_by = auth.uid(), decided_by_name = v_name, decided_at = now(),
           reason = nullif(btrim(p_note), ''), updated_at = now(),
           old_uuid = CASE WHEN status = 'invalid' THEN uuid ELSE old_uuid END,
           uuid = CASE WHEN status IN ('invalid', 'rejected', 'error') THEN NULL ELSE uuid END
     WHERE tenant_id = v_t AND id = ANY (p_ids) AND status IN ('waiting_owner', 'review', 'declined', 'invalid', 'rejected', 'error');
  ELSE
    UPDATE eta_outbox SET status = 'declined', decided_by = auth.uid(), decided_by_name = v_name, decided_at = now(),
           reason = coalesce(nullif(btrim(p_note), ''), 'رُفض الرفع'), updated_at = now()
     WHERE tenant_id = v_t AND id = ANY (p_ids) AND status IN ('waiting_owner', 'review', 'invalid', 'rejected', 'error');
  END IF;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE notifications SET is_read = true WHERE tenant_id = v_t AND related_entity = 'eta_outbox' AND related_entity_id = ANY (p_ids);
  RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION public.eta_doc_source(p_outbox uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_b uuid;
BEGIN
  SELECT branch_id INTO v_b FROM eta_outbox WHERE id = p_outbox AND tenant_id = public.current_tenant_id();
  IF NOT FOUND OR NOT (public._eta_can('eta_issue.view') OR v_b = ANY (public._eta_branches('eta_issue.view'))) THEN
    RAISE EXCEPTION 'لا تملك صلاحية عرض هذا المستند' USING ERRCODE = '42501';
  END IF;
  RETURN public._eta_doc_source(p_outbox);
END $function$;

CREATE OR REPLACE FUNCTION public.eta_issue_settings_get()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_t uuid := public.current_tenant_id(); s eta_issue_settings; v_all boolean := public._eta_can('eta_issue.view'); v_br uuid[];
BEGIN
  IF NOT v_all THEN v_br := public._eta_branches('eta_issue.view'); END IF;
  IF NOT v_all AND cardinality(v_br) = 0 THEN RAISE EXCEPTION 'لا تملك صلاحية' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM eta_issue_settings WHERE tenant_id = v_t;
  RETURN jsonb_build_object(
    'is_owner', public.is_owner(auth.uid()), 'can_decide', public._eta_can_any('eta_issue.update'),
    'receipts_allowed', public.tenant_feature_allowed(v_t, 'svc.eta_receipts'),
    'invoices_allowed', public.tenant_feature_allowed(v_t, 'svc.eta_invoices'),
    'settings', CASE WHEN s.tenant_id IS NULL THEN NULL ELSE to_jsonb(s) - 'agent_token_hash' - 'hsm_secret_id'
                  || jsonb_build_object('has_agent', s.agent_token_hash IS NOT NULL, 'has_hsm_secret', s.hsm_secret_id IS NOT NULL) END,
    'branches', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', br.id, 'name', br.name, 'address', br.address)
                    || coalesce(to_jsonb(bs) - 'branch_id' - 'tenant_id', '{}'::jsonb) ORDER BY br.name), '[]'::jsonb)
                   FROM branches br LEFT JOIN eta_branch_settings bs ON bs.branch_id = br.id
                  WHERE br.tenant_id = v_t AND br.is_active AND NOT coalesce(br.is_system, false) AND (v_all OR br.id = ANY (v_br))),
    'pos', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'branch_id', p.branch_id, 'device_id', p.device_id,
                    'device_name', d.name, 'name', p.name, 'serial', p.serial, 'os_version', p.os_version,
                    'model_framework', p.model_framework, 'client_id', p.client_id, 'has_secret', p.secret_id IS NOT NULL,
                    'has_psk', p.psk_id IS NOT NULL, 'is_default', p.is_default, 'active', p.active,
                    'last_sent_at', p.last_sent_at, 'test_ok_at', p.test_ok_at, 'test_error', p.test_error) ORDER BY p.created_at), '[]'::jsonb)
              FROM eta_pos p LEFT JOIN tenant_devices d ON d.id = p.device_id WHERE p.tenant_id = v_t AND (v_all OR p.branch_id = ANY (v_br))),
    'devices', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'kind', d.kind) ORDER BY d.name), '[]'::jsonb)
                  FROM tenant_devices d WHERE d.tenant_id = v_t AND d.status = 'active'),
    'counts', (SELECT jsonb_object_agg(st, n) FROM (SELECT status st, count(*) n FROM eta_outbox WHERE tenant_id = v_t
                 AND (v_all OR branch_id = ANY (v_br)) GROUP BY status) x),
    'missing_codes', (SELECT count(DISTINCT p.sku) FROM products p
                       WHERE p.tenant_id = v_t AND p.archived_at IS NULL AND nullif(p.sku, '') IS NOT NULL
                         AND NOT EXISTS (SELECT 1 FROM eta_product_codes c WHERE c.tenant_id = v_t AND c.sku = p.sku)));
END $function$;

-- company data with no branch: a branch grant reaches it too (same bodies, only the gate changes)
CREATE OR REPLACE FUNCTION public.eta_buyer_get(p_contact uuid)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN public._eta_can_any('eta_issue.view') THEN
           (SELECT to_jsonb(eb) - 'tenant_id' FROM eta_buyers eb WHERE eb.contact_id = p_contact AND eb.tenant_id = public.current_tenant_id())
         END;
$function$;

CREATE OR REPLACE FUNCTION public.eta_buyer_save(p_contact uuid, p jsonb)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_t uuid := public.current_tenant_id(); v_type text := upper(coalesce(p->>'buyer_type', ''));
BEGIN
  IF NOT public._eta_can_any('eta_issue.update') THEN RAISE EXCEPTION 'لا تملك صلاحية' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM contacts WHERE id = p_contact AND tenant_id = v_t) THEN RAISE EXCEPTION 'الحساب غير موجود'; END IF;
  IF v_type = '' THEN DELETE FROM eta_buyers WHERE contact_id = p_contact; RETURN; END IF;
  IF v_type NOT IN ('B', 'P', 'F') THEN RAISE EXCEPTION 'نوع المشتري غير معروف'; END IF;
  IF v_type = 'B' AND nullif(btrim(p->>'buyer_id'), '') !~ '^[0-9]{9}$' THEN RAISE EXCEPTION 'رقم التسجيل الضريبي للشركة 9 أرقام'; END IF;
  IF v_type = 'P' AND nullif(btrim(p->>'buyer_id'), '') IS NOT NULL AND btrim(p->>'buyer_id') !~ '^[0-9]{14}$' THEN
    RAISE EXCEPTION 'الرقم القومي 14 رقماً';
  END IF;
  INSERT INTO eta_buyers (contact_id, tenant_id, buyer_type, buyer_id, buyer_name, governate, region_city, street, building_number, updated_at, updated_by)
  VALUES (p_contact, v_t, v_type, nullif(btrim(p->>'buyer_id'), ''), nullif(btrim(p->>'buyer_name'), ''), nullif(btrim(p->>'governate'), ''),
          nullif(btrim(p->>'region_city'), ''), nullif(btrim(p->>'street'), ''), nullif(btrim(p->>'building_number'), ''), now(), auth.uid())
  ON CONFLICT (contact_id) DO UPDATE SET buyer_type = EXCLUDED.buyer_type, buyer_id = EXCLUDED.buyer_id, buyer_name = EXCLUDED.buyer_name,
       governate = EXCLUDED.governate, region_city = EXCLUDED.region_city, street = EXCLUDED.street,
       building_number = EXCLUDED.building_number, updated_at = now(), updated_by = auth.uid();
END $function$;

CREATE OR REPLACE FUNCTION public.eta_codes_list(p_search text DEFAULT NULL::text, p_missing boolean DEFAULT false, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_t uuid := public.current_tenant_id(); v_q text := nullif(btrim(p_search), '');
BEGIN
  IF NOT public._eta_can_any('eta_issue.view') THEN RAISE EXCEPTION 'لا تملك صلاحية' USING ERRCODE = '42501'; END IF;
  RETURN (WITH prods AS (
            SELECT p.sku, min(p.name) AS name FROM products p
             WHERE p.tenant_id = v_t AND p.archived_at IS NULL AND nullif(p.sku, '') IS NOT NULL
               AND (v_q IS NULL OR p.sku ILIKE '%' || v_q || '%' OR p.name ILIKE '%' || v_q || '%')
             GROUP BY p.sku),
          rows AS (SELECT pr.sku, pr.name, c.item_type, c.item_code, c.unit_type FROM prods pr
                     LEFT JOIN eta_product_codes c ON c.tenant_id = v_t AND c.sku = pr.sku
                    WHERE NOT p_missing OR c.sku IS NULL)
          SELECT jsonb_build_object('total', (SELECT count(*) FROM rows),
                   'rows', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.name), '[]'::jsonb)
                              FROM (SELECT * FROM rows ORDER BY name LIMIT greatest(1, least(p_limit, 5000)) OFFSET greatest(0, p_offset)) x)));
END $function$;

CREATE OR REPLACE FUNCTION public.eta_codes_save(p_rows jsonb)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_t uuid := public.current_tenant_id(); r jsonb; n int := 0;
BEGIN
  IF NOT public._eta_can_any('eta_issue.update') THEN RAISE EXCEPTION 'لا تملك صلاحية' USING ERRCODE = '42501'; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) LOOP
    IF nullif(btrim(r->>'sku'), '') IS NULL THEN CONTINUE; END IF;
    IF nullif(btrim(r->>'item_code'), '') IS NULL THEN
      DELETE FROM eta_product_codes WHERE tenant_id = v_t AND sku = btrim(r->>'sku');
    ELSE
      INSERT INTO eta_product_codes (tenant_id, sku, item_type, item_code, unit_type, updated_at, updated_by)
      VALUES (v_t, btrim(r->>'sku'), CASE WHEN upper(r->>'item_type') = 'GS1' THEN 'GS1' ELSE 'EGS' END, btrim(r->>'item_code'),
              coalesce(nullif(btrim(r->>'unit_type'), ''), 'EA'), now(), auth.uid())
      ON CONFLICT (tenant_id, sku) DO UPDATE SET item_type = EXCLUDED.item_type, item_code = EXCLUDED.item_code,
             unit_type = EXCLUDED.unit_type, updated_at = now(), updated_by = auth.uid();
    END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;
