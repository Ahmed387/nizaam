-- 0326 (owner 2026-12-04 «نفذ كلها»): ISSUING to the Egyptian tax system — e-receipts (B2C, first) and e-invoices (B2B).
-- Owner decisions: both receipts and invoices, mostly consumer sales; the company owner chooses in the settings how a
-- document goes out — «أوتوماتيك» (auto), «بمراجعة المالك» (review list), «سؤال للمالك في صندوق الوارد» (ask: accept /
-- reject) — and who may decide (permission eta_issue.update); signing for invoices by a USB token (small agent program on
-- a Windows PC) or an online HSM — neither is available yet, so they are built now and tested later.
--  * Nothing here touches a document, a till row, the books or stock. Sending is done by the edge function eta-issue
--    (pg_cron «eta-issue-tick»), which reads the document through eta_doc_source and reports through eta_issue_report.
--  * Every sale / sale return of an enabled branch (from the start day) gets ONE row in eta_outbox (unique per source and
--    kind); the mode decides its first state. A receipt must reach the ETA within 24 hours of the sale (due_at).
--  * Secrets (POS client secrets, pre-shared keys, the HSM key) go to Supabase Vault and are read only by the service role.

-- 1) plans --------------------------------------------------------------------------------------------------------------
INSERT INTO public.platform_features (key, label, section, parent, sort, kind) VALUES
  ('eta_issue',        'الإيصالات والفواتير المرسلة للمنظومة', 'المالية', NULL, 35,  'page'),
  ('svc.eta_receipts', 'إصدار الإيصال الإلكتروني (للمستهلك)',  'خدمات',  NULL, 104, 'service'),
  ('svc.eta_invoices', 'إصدار الفاتورة الإلكترونية (للشركات)', 'خدمات',  NULL, 105, 'service')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.platform_plan_features (plan_id, feature_key)
SELECT p.id, k FROM public.platform_plans p, unnest(ARRAY['eta_issue', 'svc.eta_receipts', 'svc.eta_invoices']) k
 WHERE p.all_features OR p.name = 'احترافي'
ON CONFLICT DO NOTHING;
INSERT INTO public.platform_plan_features (plan_id, feature_key)
SELECT p.id, k FROM public.platform_plans p, unnest(ARRAY['eta_issue', 'svc.eta_receipts']) k
 WHERE p.name = 'أعمال' AND NOT p.all_features
ON CONFLICT DO NOTHING;

-- 2) settings -----------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.eta_issue_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  env text NOT NULL DEFAULT 'preprod' CHECK (env IN ('preprod', 'prod')),
  receipts_enabled boolean NOT NULL DEFAULT false,
  invoices_enabled boolean NOT NULL DEFAULT false,
  receipt_mode text NOT NULL DEFAULT 'review' CHECK (receipt_mode IN ('auto', 'review', 'ask')),
  invoice_mode text NOT NULL DEFAULT 'review' CHECK (invoice_mode IN ('auto', 'review', 'ask')),
  start_date date,                                   -- documents dated before it are never sent
  rin text, company_trade_name text, activity_code text,
  vat_mode text NOT NULL DEFAULT 'included' CHECK (vat_mode IN ('included', 'invoice', 'none')),
  vat_rate numeric NOT NULL DEFAULT 14 CHECK (vat_rate >= 0 AND vat_rate <= 100),
  vat_subtype text NOT NULL DEFAULT 'V009',
  buyer_id_threshold numeric NOT NULL DEFAULT 150000,
  payment_map jsonb NOT NULL DEFAULT '{}'::jsonb,    -- our vessel → ETA payment code (C / V / O …)
  signing_mode text NOT NULL DEFAULT 'usb' CHECK (signing_mode IN ('usb', 'hsm')),
  agent_token_hash text, agent_seen_at timestamptz, agent_info text,
  hsm_url text, hsm_secret_id uuid,
  last_tick_at timestamptz, last_error text,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid
);

CREATE TABLE IF NOT EXISTS public.eta_branch_settings (
  branch_id uuid PRIMARY KEY REFERENCES public.branches(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  branch_code text NOT NULL DEFAULT '0',
  governate text, region_city text, street text, building_number text,
  postal_code text, floor text, room text, landmark text, additional_info text,
  activity_code text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- product codes by the product's CODE (one product = one row per branch with the same SKU, 0119)
CREATE TABLE IF NOT EXISTS public.eta_product_codes (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  sku text NOT NULL,
  item_type text NOT NULL DEFAULT 'EGS' CHECK (item_type IN ('EGS', 'GS1')),
  item_code text NOT NULL,
  unit_type text NOT NULL DEFAULT 'EA',
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  PRIMARY KEY (tenant_id, sku)
);

-- the buyer as the ETA needs him (business tax id / national id), kept apart from the contact form
CREATE TABLE IF NOT EXISTS public.eta_buyers (
  contact_id uuid PRIMARY KEY REFERENCES public.contacts(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  buyer_type text NOT NULL CHECK (buyer_type IN ('B', 'P', 'F')),
  buyer_id text, buyer_name text,
  governate text, region_city text, street text, building_number text,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid
);

-- POS = a device registered on the e-receipt portal; may be tied to a company device (0325)
CREATE TABLE IF NOT EXISTS public.eta_pos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  device_id uuid REFERENCES public.tenant_devices(id) ON DELETE SET NULL,
  name text NOT NULL,
  serial text NOT NULL,
  os_version text NOT NULL DEFAULT 'os',
  model_framework text NOT NULL DEFAULT '1',
  client_id text,
  secret_id uuid, psk_id uuid,
  is_default boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  last_uuid text NOT NULL DEFAULT '',                -- head of this POS's receipt chain (previousUUID of the next one)
  last_sent_at timestamptz,
  test_ok_at timestamptz, test_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS eta_pos_serial ON public.eta_pos (tenant_id, serial);
CREATE UNIQUE INDEX IF NOT EXISTS eta_pos_one_default ON public.eta_pos (branch_id) WHERE is_default AND active;

CREATE TABLE IF NOT EXISTS public.eta_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('receipt', 'return_receipt', 'invoice', 'credit_note')),
  source_table text NOT NULL CHECK (source_table IN ('invoices', 'returns', 'invoice_cancel')),
  source_id uuid NOT NULL,
  doc_number text, issued_at timestamptz NOT NULL, amount numeric NOT NULL DEFAULT 0,
  contact_id uuid, pos_id uuid REFERENCES public.eta_pos(id) ON DELETE SET NULL,
  status text NOT NULL CHECK (status IN ('waiting_owner', 'review', 'queued', 'sending', 'signing', 'signed',
                                         'submitted', 'valid', 'invalid', 'rejected', 'error', 'declined', 'skipped')),
  due_at timestamptz,
  reason text,                                       -- why skipped / declined / the last error in words
  uuid text, previous_uuid text, old_uuid text, long_id text, submission_uuid text,
  payload jsonb, serialized text, signature text,
  errors jsonb, attempts int NOT NULL DEFAULT 0, next_try_at timestamptz,
  decided_by uuid, decided_by_name text, decided_at timestamptz,
  alerted_at timestamptz, changed_after_send boolean NOT NULL DEFAULT false,
  sent_at timestamptz, validated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_table, source_id, kind)
);
CREATE INDEX IF NOT EXISTS eta_outbox_status ON public.eta_outbox (tenant_id, status, issued_at);

ALTER TABLE public.eta_issue_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.eta_branch_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.eta_product_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.eta_buyers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.eta_pos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.eta_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.eta_issue_settings, public.eta_branch_settings, public.eta_product_codes, public.eta_buyers,
  public.eta_pos, public.eta_outbox FROM PUBLIC, anon, authenticated;

-- 3) helpers ------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._eta_can(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT auth.uid() IS NOT NULL AND (public.is_owner(auth.uid()) OR public.has_permission(auth.uid(), p_key));
$f$;

/** the mode of a kind for a company */
CREATE OR REPLACE FUNCTION public._eta_mode(s public.eta_issue_settings, p_kind text) RETURNS text
LANGUAGE sql IMMUTABLE AS $f$
  SELECT CASE WHEN p_kind IN ('invoice', 'credit_note') THEN s.invoice_mode ELSE s.receipt_mode END;
$f$;

/** notify everybody who decides (owner + eta_issue.update) */
CREATE OR REPLACE FUNCTION public._eta_notify_deciders(p_tenant uuid, p_title text, p_body text, p_type text, p_link text, p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  INSERT INTO notifications (tenant_id, user_id, title, body, type, link, related_entity, related_entity_id)
  SELECT DISTINCT p_tenant, ur.user_id, p_title, p_body, p_type, p_link, 'eta_outbox', p_id
    FROM user_roles ur
   WHERE ur.tenant_id = p_tenant
     AND (ur.role = 'owner' OR public.perm_resolve(ur.user_id, 'eta_issue.update', NULL));
END $f$;

/** put one document in the outbox (never raises — a sale is never blocked by the tax system) */
CREATE OR REPLACE FUNCTION public.eta_enqueue(p_source_table text, p_source_id uuid, p_kind text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE s eta_issue_settings; b eta_branch_settings; v_branch uuid; v_tenant uuid; v_date timestamptz; v_num text;
  v_amount numeric; v_contact uuid; v_mode text; v_status text; v_pos uuid; v_id uuid; v_sess text := auth.jwt()->>'session_id';
  v_svc text;
BEGIN
  IF p_source_table = 'returns' THEN
    SELECT r.branch_id, r.tenant_id, coalesce(r.invoice_date, r.created_at), r.return_number, r.total_refund, i.contact_id
      INTO v_branch, v_tenant, v_date, v_num, v_amount, v_contact
      FROM returns r LEFT JOIN invoices i ON i.id = r.invoice_id WHERE r.id = p_source_id;
  ELSE
    SELECT i.branch_id, i.tenant_id, coalesce(i.invoice_date, i.created_at), i.invoice_number, i.total, i.contact_id
      INTO v_branch, v_tenant, v_date, v_num, v_amount, v_contact
      FROM invoices i WHERE i.id = p_source_id;
    IF p_source_table = 'invoice_cancel' THEN v_date := now(); END IF;
  END IF;
  IF v_tenant IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO s FROM eta_issue_settings WHERE tenant_id = v_tenant;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_svc := CASE WHEN p_kind IN ('invoice', 'credit_note') THEN 'svc.eta_invoices' ELSE 'svc.eta_receipts' END;
  IF NOT (CASE WHEN p_kind IN ('invoice', 'credit_note') THEN s.invoices_enabled ELSE s.receipts_enabled END)
     OR NOT public.tenant_feature_allowed(v_tenant, v_svc) THEN RETURN NULL; END IF;
  SELECT * INTO b FROM eta_branch_settings WHERE branch_id = v_branch;
  IF NOT FOUND OR NOT b.enabled THEN RETURN NULL; END IF;
  IF s.start_date IS NOT NULL AND (v_date AT TIME ZONE 'Africa/Cairo')::date < s.start_date THEN RETURN NULL; END IF;

  -- the POS: the device this cashier works on (0325 sessions), else the branch's default POS
  IF p_kind IN ('receipt', 'return_receipt') THEN
    SELECT p.id INTO v_pos FROM device_sessions ds JOIN eta_pos p ON p.device_id = ds.device_id AND p.active
     WHERE ds.session_id = coalesce(v_sess, '-') AND p.branch_id = v_branch LIMIT 1;
    IF v_pos IS NULL THEN
      SELECT id INTO v_pos FROM eta_pos WHERE branch_id = v_branch AND active ORDER BY is_default DESC, created_at LIMIT 1;
    END IF;
  END IF;

  v_mode := public._eta_mode(s, p_kind);
  v_status := CASE v_mode WHEN 'auto' THEN 'queued' WHEN 'ask' THEN 'waiting_owner' ELSE 'review' END;
  INSERT INTO eta_outbox (tenant_id, branch_id, kind, source_table, source_id, doc_number, issued_at, amount, contact_id,
                          pos_id, status, due_at)
  VALUES (v_tenant, v_branch, p_kind, p_source_table, p_source_id, v_num, v_date, abs(coalesce(v_amount, 0)), v_contact,
          v_pos, v_status, CASE WHEN p_kind IN ('receipt', 'return_receipt') THEN v_date + interval '24 hours' END)
  ON CONFLICT (source_table, source_id, kind) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NOT NULL AND v_status = 'waiting_owner' THEN
    PERFORM public._eta_notify_deciders(v_tenant,
      CASE WHEN p_kind IN ('receipt', 'return_receipt') THEN 'إيصال ينتظر موافقتك للرفع' ELSE 'فاتورة تنتظر موافقتك للرفع' END,
      coalesce(v_num, '') || ' — ' || to_char(abs(coalesce(v_amount, 0)), 'FM999,999,990.00') || ' — هل يُرفع لمنظومة الضرائب؟',
      'eta_ask', '/admin/inbox?cat=eta', v_id);
  END IF;
  RETURN v_id;
EXCEPTION WHEN others THEN
  RAISE WARNING 'eta_enqueue %: %', p_source_id, SQLERRM;
  RETURN NULL;
END $f$;

/** which kind a sale is: a business buyer with a tax id goes as an invoice when invoices are on, else a receipt */
CREATE OR REPLACE FUNCTION public._eta_sale_kind(p_tenant uuid, p_contact uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM eta_buyers eb JOIN eta_issue_settings s ON s.tenant_id = eb.tenant_id
                             WHERE eb.contact_id = p_contact AND eb.buyer_type = 'B' AND nullif(btrim(eb.buyer_id), '') IS NOT NULL
                               AND s.invoices_enabled AND public.tenant_feature_allowed(p_tenant, 'svc.eta_invoices'))
              THEN 'invoice' ELSE 'receipt' END;
$f$;

-- 4) triggers on sales and returns (never block the business) ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.zz_eta_invoice_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE o record; v_kind text;
BEGIN
  IF public.sahl_import_mode() THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM eta_issue_settings WHERE tenant_id = NEW.tenant_id) THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status::text = 'active' THEN
      PERFORM public.eta_enqueue('invoices', NEW.id, public._eta_sale_kind(NEW.tenant_id, NEW.contact_id));
    END IF;
    RETURN NULL;
  END IF;
  SELECT * INTO o FROM eta_outbox WHERE source_table = 'invoices' AND source_id = NEW.id AND kind IN ('receipt', 'invoice') LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NEW.status::text = 'cancelled' AND OLD.status::text <> 'cancelled' THEN
    IF o.status IN ('submitted', 'valid') THEN
      -- already with the ETA: the cancellation goes as a full return receipt / credit note
      v_kind := CASE WHEN o.kind = 'invoice' THEN 'credit_note' ELSE 'return_receipt' END;
      PERFORM public.eta_enqueue('invoice_cancel', NEW.id, v_kind);
    ELSIF o.status IN ('waiting_owner', 'review', 'queued', 'error', 'invalid', 'rejected') THEN
      UPDATE eta_outbox SET status = 'skipped', reason = 'أُلغيت الفاتورة قبل رفعها', updated_at = now() WHERE id = o.id;
    END IF;
  ELSIF NEW.status::text = 'active' AND OLD.status::text = 'cancelled' AND o.status = 'skipped' THEN
    UPDATE eta_outbox SET status = CASE public._eta_mode(s, o.kind) WHEN 'auto' THEN 'queued' WHEN 'ask' THEN 'waiting_owner' ELSE 'review' END,
           reason = 'استُرجعت الفاتورة', updated_at = now()
      FROM eta_issue_settings s WHERE eta_outbox.id = o.id AND s.tenant_id = NEW.tenant_id;
  ELSIF (NEW.total IS DISTINCT FROM OLD.total OR NEW.contact_id IS DISTINCT FROM OLD.contact_id) AND o.status IN ('submitted', 'valid') THEN
    UPDATE eta_outbox SET changed_after_send = true, updated_at = now() WHERE id = o.id;
    PERFORM public._eta_notify_deciders(NEW.tenant_id, 'فاتورة عُدلت بعد رفعها للمنظومة',
      coalesce(NEW.invoice_number, '') || ' عُدلت بعد رفعها — يلزم مرتجع وإيصال جديد في المنظومة.', 'eta_changed', '/admin/eta-issue?tab=outbox&group=done', o.id);
  END IF;
  RETURN NULL;
EXCEPTION WHEN others THEN
  RAISE WARNING 'zz_eta_invoice_trg %: %', NEW.id, SQLERRM;
  RETURN NULL;
END $f$;
DROP TRIGGER IF EXISTS zz_eta_invoice_ins ON public.invoices;
CREATE TRIGGER zz_eta_invoice_ins AFTER INSERT ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.zz_eta_invoice_trg();
DROP TRIGGER IF EXISTS zz_eta_invoice_upd ON public.invoices;
CREATE TRIGGER zz_eta_invoice_upd AFTER UPDATE OF status, total, contact_id ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.zz_eta_invoice_trg();

CREATE OR REPLACE FUNCTION public.zz_eta_return_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE src record; o record;
BEGIN
  IF public.sahl_import_mode() THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM eta_issue_settings WHERE tenant_id = NEW.tenant_id) THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN
    IF coalesce(NEW.status, 'active') = 'active' THEN
      SELECT * INTO src FROM eta_outbox WHERE source_table = 'invoices' AND source_id = NEW.invoice_id LIMIT 1;
      PERFORM public.eta_enqueue('returns', NEW.id, CASE WHEN src.kind = 'invoice' THEN 'credit_note' ELSE 'return_receipt' END);
    END IF;
    RETURN NULL;
  END IF;
  IF NEW.status = 'cancelled' AND coalesce(OLD.status, 'active') <> 'cancelled' THEN
    SELECT * INTO o FROM eta_outbox WHERE source_table = 'returns' AND source_id = NEW.id LIMIT 1;
    IF FOUND AND o.status IN ('waiting_owner', 'review', 'queued', 'error', 'invalid', 'rejected') THEN
      UPDATE eta_outbox SET status = 'skipped', reason = 'أُلغي المرتجع قبل رفعه', updated_at = now() WHERE id = o.id;
    ELSIF FOUND AND o.status IN ('submitted', 'valid') THEN
      PERFORM public._eta_notify_deciders(NEW.tenant_id, 'مرتجع أُلغي بعد رفعه للمنظومة',
        coalesce(NEW.return_number, '') || ' أُلغي بعد رفعه — يلزم إيصال بيع جديد بالقيمة في المنظومة.', 'eta_changed', '/admin/eta-issue?tab=outbox&group=done', o.id);
    END IF;
  END IF;
  RETURN NULL;
EXCEPTION WHEN others THEN
  RAISE WARNING 'zz_eta_return_trg %: %', NEW.id, SQLERRM;
  RETURN NULL;
END $f$;
DROP TRIGGER IF EXISTS zz_eta_return_ins ON public.returns;
CREATE TRIGGER zz_eta_return_ins AFTER INSERT ON public.returns FOR EACH ROW EXECUTE FUNCTION public.zz_eta_return_trg();
DROP TRIGGER IF EXISTS zz_eta_return_upd ON public.returns;
CREATE TRIGGER zz_eta_return_upd AFTER UPDATE OF status ON public.returns FOR EACH ROW EXECUTE FUNCTION public.zz_eta_return_trg();

-- 5) the document as the sender needs it ----------------------------------------------------------------------------------
/** one outbox row → everything the builder needs (no secrets) */
CREATE OR REPLACE FUNCTION public._eta_doc_source(p_outbox uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE o eta_outbox; s eta_issue_settings; b eta_branch_settings; v_inv uuid; v_lines jsonb; v_discount numeric := 0;
  v_vat_rate numeric; v_ref text; v_pay text; v_buyer jsonb; v_pos jsonb; v_number text;
BEGIN
  SELECT * INTO o FROM eta_outbox WHERE id = p_outbox;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO s FROM eta_issue_settings WHERE tenant_id = o.tenant_id;
  SELECT * INTO b FROM eta_branch_settings WHERE branch_id = o.branch_id;

  IF o.source_table = 'returns' THEN
    SELECT r.invoice_id INTO v_inv FROM returns r WHERE r.id = o.source_id;
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'internal_code', coalesce(nullif(p.sku, ''), p.id::text), 'description', coalesce(p.name, 'صنف'),
             'item_type', c.item_type, 'item_code', c.item_code, 'unit_type', coalesce(c.unit_type, 'EA'),
             'quantity', ri.quantity, 'unit_price', round(ri.refund / nullif(ri.quantity, 0), 5), 'discount', 0)
             ORDER BY p.name), '[]'::jsonb)
      INTO v_lines
      FROM return_items ri JOIN products p ON p.id = ri.product_id
      LEFT JOIN eta_product_codes c ON c.tenant_id = o.tenant_id AND c.sku = p.sku
     WHERE ri.return_id = o.source_id AND ri.quantity > 0;
  ELSE
    v_inv := o.source_id;
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'internal_code', coalesce(nullif(p.sku, ''), p.id::text), 'description', coalesce(ii.product_name, p.name, 'صنف'),
             'item_type', c.item_type, 'item_code', c.item_code, 'unit_type', coalesce(c.unit_type, 'EA'),
             'quantity', CASE WHEN o.source_table = 'invoice_cancel' THEN ii.quantity - coalesce(ii.returned_quantity, 0) ELSE ii.quantity END,
             'unit_price', ii.selling_price,
             'discount', CASE WHEN o.source_table = 'invoice_cancel'
                              THEN round(coalesce(ii.line_discount, 0) * (ii.quantity - coalesce(ii.returned_quantity, 0)) / nullif(ii.quantity, 0), 5)
                              ELSE coalesce(ii.line_discount, 0) END)
             ORDER BY ii.id), '[]'::jsonb)
      INTO v_lines
      FROM invoice_items ii JOIN products p ON p.id = ii.product_id
      LEFT JOIN eta_product_codes c ON c.tenant_id = o.tenant_id AND c.sku = p.sku
     WHERE ii.invoice_id = o.source_id
       AND (o.source_table <> 'invoice_cancel' OR ii.quantity - coalesce(ii.returned_quantity, 0) > 0);
    SELECT coalesce(discount_amount, 0) INTO v_discount FROM invoices WHERE id = o.source_id;
  END IF;

  SELECT i.vat_rate, i.invoice_number INTO v_vat_rate, v_number FROM invoices i WHERE i.id = v_inv;
  -- the sale's own document at the ETA (a return / cancellation refers to it)
  IF o.kind IN ('return_receipt', 'credit_note') THEN
    SELECT uuid INTO v_ref FROM eta_outbox WHERE source_table = 'invoices' AND source_id = v_inv AND status IN ('submitted', 'valid')
      ORDER BY created_at LIMIT 1;
  END IF;
  -- the largest money method on the sale
  SELECT ip.payment_method INTO v_pay FROM invoice_payments ip
   WHERE ip.invoice_id = v_inv AND ip.voided_at IS NULL GROUP BY ip.payment_method ORDER BY sum(ip.amount) DESC LIMIT 1;
  SELECT jsonb_build_object('type', eb.buyer_type, 'id', eb.buyer_id, 'name', coalesce(nullif(eb.buyer_name, ''), ct.name),
                            'mobile', ct.phone, 'governate', eb.governate, 'region_city', eb.region_city,
                            'street', eb.street, 'building_number', eb.building_number)
    INTO v_buyer FROM contacts ct LEFT JOIN eta_buyers eb ON eb.contact_id = ct.id WHERE ct.id = o.contact_id;
  SELECT jsonb_build_object('id', p.id, 'serial', p.serial, 'name', p.name, 'last_uuid', p.last_uuid) INTO v_pos
    FROM eta_pos p WHERE p.id = o.pos_id;

  RETURN jsonb_build_object(
    'id', o.id, 'kind', o.kind, 'source_table', o.source_table, 'number', coalesce(o.doc_number, v_number),
    'issued_at', o.issued_at, 'env', s.env,
    'seller', jsonb_build_object('rin', s.rin, 'name', s.company_trade_name,
      'activity_code', coalesce(nullif(b.activity_code, ''), s.activity_code), 'branch_code', b.branch_code,
      'address', jsonb_build_object('governate', b.governate, 'region_city', b.region_city, 'street', b.street,
        'building_number', b.building_number, 'postal_code', b.postal_code, 'floor', b.floor, 'room', b.room,
        'landmark', b.landmark, 'additional_info', b.additional_info)),
    'buyer', coalesce(v_buyer, '{}'::jsonb), 'buyer_id_threshold', s.buyer_id_threshold,
    'vat', jsonb_build_object('mode', s.vat_mode, 'rate', CASE WHEN s.vat_mode = 'invoice' THEN coalesce(v_vat_rate, 0) ELSE s.vat_rate END,
                              'subtype', s.vat_subtype),
    'invoice_discount', CASE WHEN o.source_table = 'invoices' THEN v_discount ELSE 0 END,
    'lines', v_lines,
    'payment_method', coalesce(s.payment_map->>coalesce(v_pay, 'cash'),
                               CASE coalesce(v_pay, 'cash') WHEN 'cash' THEN 'C' WHEN 'bank' THEN 'V' WHEN 'card' THEN 'V' ELSE 'O' END),
    'reference_uuid', v_ref, 'old_uuid', o.old_uuid,
    'pos', v_pos);
END $f$;

/** the same for a person who may see the outbox (problems before sending) */
CREATE OR REPLACE FUNCTION public.eta_doc_source(p_outbox uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT public._eta_can('eta_issue.view') OR NOT EXISTS (SELECT 1 FROM eta_outbox WHERE id = p_outbox AND tenant_id = public.current_tenant_id()) THEN
    RAISE EXCEPTION 'لا تملك صلاحية عرض هذا المستند' USING ERRCODE = '42501';
  END IF;
  RETURN public._eta_doc_source(p_outbox);
END $f$;

-- 6) the owner's screens ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.eta_issue_settings_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_t uuid := public.current_tenant_id(); s eta_issue_settings;
BEGIN
  IF NOT public._eta_can('eta_issue.view') THEN RAISE EXCEPTION 'لا تملك صلاحية' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM eta_issue_settings WHERE tenant_id = v_t;
  RETURN jsonb_build_object(
    'is_owner', public.is_owner(auth.uid()), 'can_decide', public._eta_can('eta_issue.update'),
    'receipts_allowed', public.tenant_feature_allowed(v_t, 'svc.eta_receipts'),
    'invoices_allowed', public.tenant_feature_allowed(v_t, 'svc.eta_invoices'),
    'settings', CASE WHEN s.tenant_id IS NULL THEN NULL ELSE to_jsonb(s) - 'agent_token_hash' - 'hsm_secret_id'
                  || jsonb_build_object('has_agent', s.agent_token_hash IS NOT NULL, 'has_hsm_secret', s.hsm_secret_id IS NOT NULL) END,
    'branches', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', br.id, 'name', br.name, 'address', br.address)
                    || coalesce(to_jsonb(bs) - 'branch_id' - 'tenant_id', '{}'::jsonb) ORDER BY br.name), '[]'::jsonb)
                   FROM branches br LEFT JOIN eta_branch_settings bs ON bs.branch_id = br.id
                  WHERE br.tenant_id = v_t AND br.is_active AND NOT coalesce(br.is_system, false)),
    'pos', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'branch_id', p.branch_id, 'device_id', p.device_id,
                    'device_name', d.name, 'name', p.name, 'serial', p.serial, 'os_version', p.os_version,
                    'model_framework', p.model_framework, 'client_id', p.client_id, 'has_secret', p.secret_id IS NOT NULL,
                    'has_psk', p.psk_id IS NOT NULL, 'is_default', p.is_default, 'active', p.active,
                    'last_sent_at', p.last_sent_at, 'test_ok_at', p.test_ok_at, 'test_error', p.test_error) ORDER BY p.created_at), '[]'::jsonb)
              FROM eta_pos p LEFT JOIN tenant_devices d ON d.id = p.device_id WHERE p.tenant_id = v_t),
    'devices', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'kind', d.kind) ORDER BY d.name), '[]'::jsonb)
                  FROM tenant_devices d WHERE d.tenant_id = v_t AND d.status = 'active'),
    'counts', (SELECT jsonb_object_agg(st, n) FROM (SELECT status st, count(*) n FROM eta_outbox WHERE tenant_id = v_t GROUP BY status) x),
    'missing_codes', (SELECT count(DISTINCT p.sku) FROM products p
                       WHERE p.tenant_id = v_t AND p.archived_at IS NULL AND nullif(p.sku, '') IS NOT NULL
                         AND NOT EXISTS (SELECT 1 FROM eta_product_codes c WHERE c.tenant_id = v_t AND c.sku = p.sku)));
END $f$;

CREATE OR REPLACE FUNCTION public.eta_issue_save_settings(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_t uuid := public.current_tenant_id();
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  IF coalesce((p->>'receipts_enabled')::boolean, false) AND NOT public.tenant_feature_allowed(v_t, 'svc.eta_receipts') THEN
    RAISE EXCEPTION 'إصدار الإيصال الإلكتروني غير متاح في خطتك';
  END IF;
  IF coalesce((p->>'invoices_enabled')::boolean, false) AND NOT public.tenant_feature_allowed(v_t, 'svc.eta_invoices') THEN
    RAISE EXCEPTION 'إصدار الفاتورة الإلكترونية غير متاح في خطتك';
  END IF;
  IF (coalesce((p->>'receipts_enabled')::boolean, false) OR coalesce((p->>'invoices_enabled')::boolean, false))
     AND (nullif(btrim(p->>'rin'), '') IS NULL OR nullif(btrim(p->>'company_trade_name'), '') IS NULL OR nullif(btrim(p->>'activity_code'), '') IS NULL) THEN
    RAISE EXCEPTION 'أكمل رقم التسجيل الضريبي واسم الشركة وكود النشاط قبل التشغيل';
  END IF;
  INSERT INTO eta_issue_settings AS s (tenant_id, env, receipts_enabled, invoices_enabled, receipt_mode, invoice_mode, start_date,
       rin, company_trade_name, activity_code, vat_mode, vat_rate, vat_subtype, buyer_id_threshold, payment_map, signing_mode,
       updated_at, updated_by)
  VALUES (v_t, coalesce(p->>'env', 'preprod'), coalesce((p->>'receipts_enabled')::boolean, false),
       coalesce((p->>'invoices_enabled')::boolean, false), coalesce(p->>'receipt_mode', 'review'), coalesce(p->>'invoice_mode', 'review'),
       nullif(p->>'start_date', '')::date, nullif(btrim(p->>'rin'), ''), nullif(btrim(p->>'company_trade_name'), ''),
       nullif(btrim(p->>'activity_code'), ''), coalesce(p->>'vat_mode', 'included'), coalesce(nullif(p->>'vat_rate', '')::numeric, 14),
       coalesce(nullif(p->>'vat_subtype', ''), 'V009'), coalesce(nullif(p->>'buyer_id_threshold', '')::numeric, 150000),
       coalesce(p->'payment_map', '{}'::jsonb), coalesce(p->>'signing_mode', 'usb'), now(), auth.uid())
  ON CONFLICT (tenant_id) DO UPDATE SET env = EXCLUDED.env, receipts_enabled = EXCLUDED.receipts_enabled,
       invoices_enabled = EXCLUDED.invoices_enabled, receipt_mode = EXCLUDED.receipt_mode, invoice_mode = EXCLUDED.invoice_mode,
       start_date = EXCLUDED.start_date, rin = EXCLUDED.rin, company_trade_name = EXCLUDED.company_trade_name,
       activity_code = EXCLUDED.activity_code, vat_mode = EXCLUDED.vat_mode, vat_rate = EXCLUDED.vat_rate,
       vat_subtype = EXCLUDED.vat_subtype, buyer_id_threshold = EXCLUDED.buyer_id_threshold, payment_map = EXCLUDED.payment_map,
       signing_mode = EXCLUDED.signing_mode, updated_at = now(), updated_by = auth.uid();
END $f$;

CREATE OR REPLACE FUNCTION public.eta_branch_save(p_branch uuid, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_t uuid := public.current_tenant_id();
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM branches WHERE id = p_branch AND tenant_id = v_t) THEN RAISE EXCEPTION 'الفرع غير موجود'; END IF;
  IF coalesce((p->>'enabled')::boolean, false) AND (nullif(btrim(p->>'governate'), '') IS NULL OR nullif(btrim(p->>'region_city'), '') IS NULL
     OR nullif(btrim(p->>'street'), '') IS NULL OR nullif(btrim(p->>'building_number'), '') IS NULL) THEN
    RAISE EXCEPTION 'أكمل عنوان الفرع (المحافظة، المدينة، الشارع، رقم المبنى) قبل التشغيل';
  END IF;
  INSERT INTO eta_branch_settings AS b (branch_id, tenant_id, enabled, branch_code, governate, region_city, street, building_number,
       postal_code, floor, room, landmark, additional_info, activity_code, updated_at)
  VALUES (p_branch, v_t, coalesce((p->>'enabled')::boolean, false), coalesce(nullif(btrim(p->>'branch_code'), ''), '0'),
       nullif(btrim(p->>'governate'), ''), nullif(btrim(p->>'region_city'), ''), nullif(btrim(p->>'street'), ''),
       nullif(btrim(p->>'building_number'), ''), nullif(btrim(p->>'postal_code'), ''), nullif(btrim(p->>'floor'), ''),
       nullif(btrim(p->>'room'), ''), nullif(btrim(p->>'landmark'), ''), nullif(btrim(p->>'additional_info'), ''),
       nullif(btrim(p->>'activity_code'), ''), now())
  ON CONFLICT (branch_id) DO UPDATE SET enabled = EXCLUDED.enabled, branch_code = EXCLUDED.branch_code, governate = EXCLUDED.governate,
       region_city = EXCLUDED.region_city, street = EXCLUDED.street, building_number = EXCLUDED.building_number,
       postal_code = EXCLUDED.postal_code, floor = EXCLUDED.floor, room = EXCLUDED.room, landmark = EXCLUDED.landmark,
       additional_info = EXCLUDED.additional_info, activity_code = EXCLUDED.activity_code, updated_at = now();
END $f$;

/** add / change a POS; a secret or pre-shared key goes to Vault (an empty one keeps the saved value) */
CREATE OR REPLACE FUNCTION public.eta_pos_save(p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'vault' AS $f$
DECLARE v_t uuid := public.current_tenant_id(); v_id uuid := nullif(p->>'id', '')::uuid; r eta_pos;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM branches WHERE id = (p->>'branch_id')::uuid AND tenant_id = v_t) THEN RAISE EXCEPTION 'اختر الفرع'; END IF;
  IF nullif(btrim(p->>'serial'), '') IS NULL OR nullif(btrim(p->>'name'), '') IS NULL THEN RAISE EXCEPTION 'اكتب اسم نقطة البيع ورقمها التسلسلي'; END IF;
  IF nullif(p->>'device_id', '') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM tenant_devices WHERE id = (p->>'device_id')::uuid AND tenant_id = v_t) THEN
    RAISE EXCEPTION 'الجهاز غير موجود';
  END IF;
  IF coalesce((p->>'is_default')::boolean, false) THEN
    UPDATE eta_pos SET is_default = false WHERE branch_id = (p->>'branch_id')::uuid AND id IS DISTINCT FROM v_id;
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO eta_pos (tenant_id, branch_id, device_id, name, serial, os_version, model_framework, client_id, is_default, active)
    VALUES (v_t, (p->>'branch_id')::uuid, nullif(p->>'device_id', '')::uuid, btrim(p->>'name'), btrim(p->>'serial'),
            coalesce(nullif(btrim(p->>'os_version'), ''), 'os'), coalesce(nullif(btrim(p->>'model_framework'), ''), '1'),
            nullif(btrim(p->>'client_id'), ''), coalesce((p->>'is_default')::boolean, false), coalesce((p->>'active')::boolean, true))
    RETURNING id INTO v_id;
  ELSE
    UPDATE eta_pos SET branch_id = (p->>'branch_id')::uuid, device_id = nullif(p->>'device_id', '')::uuid, name = btrim(p->>'name'),
           serial = btrim(p->>'serial'), os_version = coalesce(nullif(btrim(p->>'os_version'), ''), 'os'),
           model_framework = coalesce(nullif(btrim(p->>'model_framework'), ''), '1'), client_id = nullif(btrim(p->>'client_id'), ''),
           is_default = coalesce((p->>'is_default')::boolean, false), active = coalesce((p->>'active')::boolean, true),
           test_ok_at = NULL, test_error = NULL
     WHERE id = v_id AND tenant_id = v_t;
    IF NOT FOUND THEN RAISE EXCEPTION 'نقطة البيع غير موجودة'; END IF;
  END IF;
  SELECT * INTO r FROM eta_pos WHERE id = v_id;
  IF nullif(btrim(p->>'client_secret'), '') IS NOT NULL THEN
    IF r.secret_id IS NULL THEN
      UPDATE eta_pos SET secret_id = vault.create_secret(btrim(p->>'client_secret'), 'eta_pos_secret_' || v_id::text, 'ETA POS client secret') WHERE id = v_id;
    ELSE PERFORM vault.update_secret(r.secret_id, btrim(p->>'client_secret')); END IF;
  END IF;
  IF nullif(btrim(p->>'preshared_key'), '') IS NOT NULL THEN
    IF r.psk_id IS NULL THEN
      UPDATE eta_pos SET psk_id = vault.create_secret(btrim(p->>'preshared_key'), 'eta_pos_psk_' || v_id::text, 'ETA POS pre-shared key') WHERE id = v_id;
    ELSE PERFORM vault.update_secret(r.psk_id, btrim(p->>'preshared_key')); END IF;
  END IF;
  RETURN v_id;
END $f$;

CREATE OR REPLACE FUNCTION public.eta_pos_credentials(p_pos uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'vault' AS $f$
  SELECT jsonb_build_object('id', p.id, 'tenant_id', p.tenant_id, 'serial', p.serial, 'os_version', p.os_version,
           'model_framework', p.model_framework, 'client_id', p.client_id, 'client_secret', s.decrypted_secret,
           'preshared_key', k.decrypted_secret, 'last_uuid', p.last_uuid)
    FROM eta_pos p LEFT JOIN vault.decrypted_secrets s ON s.id = p.secret_id LEFT JOIN vault.decrypted_secrets k ON k.id = p.psk_id
   WHERE p.id = p_pos;
$f$;

CREATE OR REPLACE FUNCTION public.eta_pos_test_result(p_pos uuid, p_ok boolean, p_error text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $f$
  UPDATE eta_pos SET test_ok_at = CASE WHEN p_ok THEN now() END, test_error = CASE WHEN p_ok THEN NULL ELSE left(p_error, 500) END WHERE id = p_pos;
$f$;

/** product codes: one row per product code (SKU) of the company, with its ETA code if set */
CREATE OR REPLACE FUNCTION public.eta_codes_list(p_search text DEFAULT NULL, p_missing boolean DEFAULT false, p_limit int DEFAULT 100, p_offset int DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_t uuid := public.current_tenant_id(); v_q text := nullif(btrim(p_search), '');
BEGIN
  IF NOT public._eta_can('eta_issue.view') THEN RAISE EXCEPTION 'لا تملك صلاحية' USING ERRCODE = '42501'; END IF;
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
END $f$;

CREATE OR REPLACE FUNCTION public.eta_codes_save(p_rows jsonb) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_t uuid := public.current_tenant_id(); r jsonb; n int := 0;
BEGIN
  IF NOT public._eta_can('eta_issue.update') THEN RAISE EXCEPTION 'لا تملك صلاحية' USING ERRCODE = '42501'; END IF;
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
END $f$;

CREATE OR REPLACE FUNCTION public.eta_buyer_get(p_contact uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT CASE WHEN public._eta_can('eta_issue.view') THEN
           (SELECT to_jsonb(eb) - 'tenant_id' FROM eta_buyers eb WHERE eb.contact_id = p_contact AND eb.tenant_id = public.current_tenant_id())
         END;
$f$;

CREATE OR REPLACE FUNCTION public.eta_buyer_save(p_contact uuid, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_t uuid := public.current_tenant_id(); v_type text := upper(coalesce(p->>'buyer_type', ''));
BEGIN
  IF NOT public._eta_can('eta_issue.update') THEN RAISE EXCEPTION 'لا تملك صلاحية' USING ERRCODE = '42501'; END IF;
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
END $f$;

/** the outbox list; p_group: ask | review | sending | done | problems | not_sent | all */
CREATE OR REPLACE FUNCTION public.eta_outbox_list(p_group text DEFAULT 'all', p_branch uuid DEFAULT NULL, p_limit int DEFAULT 200, p_offset int DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_t uuid := public.current_tenant_id(); v_st text[];
BEGIN
  IF NOT public._eta_can('eta_issue.view') THEN RAISE EXCEPTION 'لا تملك صلاحية' USING ERRCODE = '42501'; END IF;
  v_st := CASE p_group WHEN 'ask' THEN ARRAY['waiting_owner'] WHEN 'review' THEN ARRAY['review']
            WHEN 'sending' THEN ARRAY['queued', 'sending', 'signing', 'signed', 'submitted'] WHEN 'done' THEN ARRAY['valid']
            WHEN 'problems' THEN ARRAY['invalid', 'rejected', 'error'] WHEN 'not_sent' THEN ARRAY['declined', 'skipped'] ELSE NULL END;
  RETURN jsonb_build_object(
    'counts', (SELECT jsonb_object_agg(st, n) FROM (SELECT status st, count(*) n FROM eta_outbox WHERE tenant_id = v_t
                 AND (p_branch IS NULL OR branch_id = p_branch) GROUP BY status) x),
    'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'source_table', o.source_table, 'source_id', o.source_id,
               'doc_number', o.doc_number, 'issued_at', o.issued_at, 'amount', o.amount, 'status', o.status, 'due_at', o.due_at,
               'reason', o.reason, 'uuid', o.uuid, 'long_id', o.long_id, 'errors', o.errors, 'branch_id', o.branch_id, 'branch', br.name,
               'contact', ct.name, 'pos', p.name, 'decided_by_name', o.decided_by_name, 'decided_at', o.decided_at,
               'changed_after_send', o.changed_after_send, 'sent_at', o.sent_at, 'attempts', o.attempts,
               'invoice_id', CASE WHEN o.source_table = 'returns' THEN (SELECT invoice_id FROM returns WHERE id = o.source_id) ELSE o.source_id END)
               ORDER BY o.issued_at DESC), '[]'::jsonb)
             FROM (SELECT * FROM eta_outbox WHERE tenant_id = v_t AND (v_st IS NULL OR status = ANY (v_st))
                     AND (p_branch IS NULL OR branch_id = p_branch)
                   ORDER BY issued_at DESC LIMIT greatest(1, least(p_limit, 1000)) OFFSET greatest(0, p_offset)) o
             JOIN branches br ON br.id = o.branch_id LEFT JOIN contacts ct ON ct.id = o.contact_id LEFT JOIN eta_pos p ON p.id = o.pos_id));
END $f$;

/** «ارفع» / «لا ترفع» (also «أعد المحاولة» for a problem, and «ارفع» for one declined earlier) */
CREATE OR REPLACE FUNCTION public.eta_decide(p_ids uuid[], p_action text, p_note text DEFAULT NULL) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_t uuid := public.current_tenant_id(); n int; v_name text;
BEGIN
  IF NOT public._eta_can('eta_issue.update') THEN RAISE EXCEPTION 'لا تملك صلاحية رفع المستندات للمنظومة' USING ERRCODE = '42501'; END IF;
  IF p_action NOT IN ('send', 'decline') THEN RAISE EXCEPTION 'اختيار غير معروف'; END IF;
  SELECT coalesce(nullif(name, ''), username) INTO v_name FROM profiles WHERE id = auth.uid();
  IF p_action = 'send' THEN
    UPDATE eta_outbox SET status = 'queued', next_try_at = NULL, decided_by = auth.uid(), decided_by_name = v_name, decided_at = now(),
           reason = nullif(btrim(p_note), ''), updated_at = now(),
           -- a document the ETA refused goes again with a NEW uuid that names the old one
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
END $f$;

/** the ETA status of a document for its printout (QR) */
CREATE OR REPLACE FUNCTION public.eta_doc_status(p_source_table text, p_source_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT jsonb_build_object('status', o.status, 'kind', o.kind, 'uuid', o.uuid, 'issued_at', o.issued_at, 'amount', o.amount,
           'rin', s.rin, 'env', s.env, 'total', (o.payload->>'totalAmount'))
    FROM eta_outbox o JOIN eta_issue_settings s ON s.tenant_id = o.tenant_id
   WHERE o.source_table = p_source_table AND o.source_id = p_source_id AND o.tenant_id = public.current_tenant_id()
   ORDER BY o.created_at LIMIT 1;
$f$;

-- 7) signing (invoices): the USB agent's token and the HSM key -----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.eta_agent_token_new() RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_t uuid := public.current_tenant_id(); v_tok text := encode(extensions.gen_random_bytes(24), 'hex');
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  INSERT INTO eta_issue_settings (tenant_id) VALUES (v_t) ON CONFLICT DO NOTHING;
  UPDATE eta_issue_settings SET agent_token_hash = encode(extensions.digest(v_tok, 'sha256'), 'hex'), agent_seen_at = NULL
   WHERE tenant_id = v_t;
  RETURN v_t::text || '.' || v_tok;   -- shown once; the agent sends it as x-agent-token
END $f$;

CREATE OR REPLACE FUNCTION public.eta_agent_check(p_token text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT s.tenant_id FROM eta_issue_settings s
   WHERE s.tenant_id = nullif(split_part(p_token, '.', 1), '')::uuid
     AND s.agent_token_hash = encode(extensions.digest(split_part(p_token, '.', 2), 'sha256'), 'hex');
$f$;

CREATE OR REPLACE FUNCTION public.eta_hsm_save(p_url text, p_secret text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'vault' AS $f$
DECLARE v_t uuid := public.current_tenant_id(); s eta_issue_settings;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'لصاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  IF nullif(btrim(p_url), '') IS NOT NULL AND btrim(p_url) !~ '^https://' THEN RAISE EXCEPTION 'عنوان جهاز التوقيع يجب أن يبدأ بـ https://'; END IF;
  INSERT INTO eta_issue_settings (tenant_id) VALUES (v_t) ON CONFLICT DO NOTHING;
  SELECT * INTO s FROM eta_issue_settings WHERE tenant_id = v_t;
  UPDATE eta_issue_settings SET hsm_url = nullif(btrim(p_url), '') WHERE tenant_id = v_t;
  IF nullif(btrim(p_secret), '') IS NOT NULL THEN
    IF s.hsm_secret_id IS NULL THEN
      UPDATE eta_issue_settings SET hsm_secret_id = vault.create_secret(btrim(p_secret), 'eta_hsm_' || v_t::text, 'ETA HSM key') WHERE tenant_id = v_t;
    ELSE PERFORM vault.update_secret(s.hsm_secret_id, btrim(p_secret)); END IF;
  END IF;
END $f$;

CREATE OR REPLACE FUNCTION public.eta_hsm_credentials(p_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'vault' AS $f$
  SELECT jsonb_build_object('url', s.hsm_url, 'secret', d.decrypted_secret)
    FROM eta_issue_settings s LEFT JOIN vault.decrypted_secrets d ON d.id = s.hsm_secret_id WHERE s.tenant_id = p_tenant;
$f$;

-- 8) the sender (service role only) ----------------------------------------------------------------------------------------
/** take up to p_limit documents that are ready: queued (or signed invoices), oldest first; POS rows locked in order */
CREATE OR REPLACE FUNCTION public.eta_issue_claim(p_tenant uuid, p_limit int DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v jsonb;
BEGIN
  WITH c AS (SELECT id FROM eta_outbox WHERE tenant_id = p_tenant AND status IN ('queued', 'signed')
               AND (next_try_at IS NULL OR next_try_at <= now())
             ORDER BY issued_at, created_at LIMIT greatest(1, least(p_limit, 100)) FOR UPDATE SKIP LOCKED),
       u AS (UPDATE eta_outbox o SET status = CASE WHEN o.status = 'signed' THEN 'signed' ELSE 'sending' END,
                    attempts = o.attempts + 1, updated_at = now()
               FROM c WHERE o.id = c.id RETURNING o.id, o.status, o.payload, o.serialized, o.signature, o.issued_at)
  SELECT coalesce(jsonb_agg(jsonb_build_object('outbox', u.id, 'status', u.status, 'payload', u.payload,
            'serialized', u.serialized, 'signature', u.signature, 'source', public._eta_doc_source(u.id)) ORDER BY u.issued_at), '[]'::jsonb)
    INTO v FROM u;
  UPDATE eta_issue_settings SET last_tick_at = now() WHERE tenant_id = p_tenant;
  RETURN v;
END $f$;

/** results from the sender: [{id, status, uuid?, previous_uuid?, long_id?, submission_uuid?, payload?, serialized?, signature?,
 *  errors?, reason?, retry_in_s?, pos_id?, pos_last_uuid?}] */
CREATE OR REPLACE FUNCTION public.eta_issue_report(p_items jsonb) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE r jsonb; n int := 0; o eta_outbox;
BEGIN
  FOR r IN SELECT * FROM jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) LOOP
    UPDATE eta_outbox SET
      status = r->>'status',
      uuid = coalesce(r->>'uuid', uuid), previous_uuid = coalesce(r->>'previous_uuid', previous_uuid),
      long_id = coalesce(r->>'long_id', long_id), submission_uuid = coalesce(r->>'submission_uuid', submission_uuid),
      payload = coalesce(r->'payload', payload), serialized = coalesce(r->>'serialized', serialized),
      signature = coalesce(r->>'signature', signature),
      errors = CASE WHEN r ? 'errors' THEN r->'errors' ELSE errors END,
      reason = CASE WHEN r ? 'reason' THEN r->>'reason' ELSE reason END,
      next_try_at = CASE WHEN r ? 'retry_in_s' THEN now() + make_interval(secs => (r->>'retry_in_s')::int) ELSE NULL END,
      sent_at = CASE WHEN r->>'status' = 'submitted' AND sent_at IS NULL THEN now() ELSE sent_at END,
      validated_at = CASE WHEN r->>'status' IN ('valid', 'invalid') THEN now() ELSE validated_at END,
      updated_at = now()
     WHERE id = (r->>'id')::uuid RETURNING * INTO o;
    IF NOT FOUND THEN CONTINUE; END IF;
    n := n + 1;
    IF r ? 'pos_last_uuid' AND nullif(r->>'pos_id', '') IS NOT NULL THEN
      UPDATE eta_pos SET last_uuid = r->>'pos_last_uuid', last_sent_at = now() WHERE id = (r->>'pos_id')::uuid;
    END IF;
    IF o.status IN ('invalid', 'rejected') THEN
      PERFORM public._eta_notify_deciders(o.tenant_id, 'المنظومة رفضت مستنداً',
        coalesce(o.doc_number, '') || ' — ' || coalesce(o.reason, 'راجع السبب في صفحة المنظومة'), 'eta_problem', '/admin/eta-issue?tab=outbox&group=problems', o.id);
    END IF;
  END LOOP;
  RETURN n;
END $f$;

/** submitted documents to ask the ETA about */
CREATE OR REPLACE FUNCTION public.eta_issue_pending(p_tenant uuid, p_limit int DEFAULT 50) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'uuid', o.uuid, 'submission_uuid', o.submission_uuid,
           'pos_id', o.pos_id) ORDER BY o.sent_at), '[]'::jsonb)
    FROM (SELECT * FROM eta_outbox WHERE tenant_id = p_tenant AND status = 'submitted' AND sent_at < now() - interval '20 seconds'
           ORDER BY sent_at LIMIT p_limit) o;
$f$;

/** invoices waiting for the USB agent's signature */
CREATE OR REPLACE FUNCTION public.eta_sign_pull(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  UPDATE eta_issue_settings SET agent_seen_at = now() WHERE tenant_id = p_tenant;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'number', doc_number, 'serialized', serialized) ORDER BY issued_at), '[]'::jsonb)
            FROM (SELECT * FROM eta_outbox WHERE tenant_id = p_tenant AND status = 'signing' AND serialized IS NOT NULL ORDER BY issued_at LIMIT 20) x);
END $f$;

CREATE OR REPLACE FUNCTION public.eta_sign_push(p_tenant uuid, p_id uuid, p_signature text, p_error text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF nullif(p_error, '') IS NOT NULL THEN
    UPDATE eta_outbox SET status = 'error', reason = 'برنامج التوقيع: ' || left(p_error, 300), updated_at = now()
     WHERE id = p_id AND tenant_id = p_tenant AND status = 'signing';
    RETURN FOUND;
  END IF;
  IF coalesce(length(p_signature), 0) < 100 THEN RAISE EXCEPTION 'توقيع غير صالح'; END IF;
  UPDATE eta_outbox SET status = 'signed', signature = p_signature, updated_at = now()
   WHERE id = p_id AND tenant_id = p_tenant AND status = 'signing';
  RETURN FOUND;
END $f$;

/** every minute: wake the sender for companies with something to do */
CREATE OR REPLACE FUNCTION public.eta_issue_tick() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE t record; n int := 0;
BEGIN
  FOR t IN SELECT DISTINCT o.tenant_id FROM eta_outbox o
            WHERE (o.status IN ('queued', 'signed') AND (o.next_try_at IS NULL OR o.next_try_at <= now()))
               OR (o.status = 'submitted' AND o.sent_at < now() - interval '20 seconds')
               OR (o.status = 'sending' AND o.updated_at < now() - interval '10 minutes') LOOP
    -- a send that died half-way goes back to the queue
    UPDATE eta_outbox SET status = 'queued', updated_at = now()
     WHERE tenant_id = t.tenant_id AND status = 'sending' AND updated_at < now() - interval '10 minutes';
    PERFORM public.nizam_cron_call('eta-issue', jsonb_build_object('tenant_id', t.tenant_id));
    n := n + 1;
  END LOOP;
  RETURN n;
END $f$;

/** every 15 minutes: warn before a receipt's 24 hours end (once per document) */
CREATE OR REPLACE FUNCTION public.eta_issue_deadline_alerts() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE t record; n int := 0;
BEGIN
  FOR t IN SELECT tenant_id, count(*) c, min(due_at) first_due FROM eta_outbox
            WHERE status IN ('waiting_owner', 'review') AND due_at IS NOT NULL AND alerted_at IS NULL AND due_at < now() + interval '3 hours'
            GROUP BY tenant_id LOOP
    PERFORM public._eta_notify_deciders(t.tenant_id, 'إيصالات قاربت مهلة الرفع',
      t.c || ' إيصال لم يُرفع بعد، وتنتهي مهلة الـ 24 ساعة ' ||
      CASE WHEN t.first_due < now() THEN 'لبعضها بالفعل' ELSE 'الساعة ' || to_char(t.first_due AT TIME ZONE 'Africa/Cairo', 'HH12:MI') END || '.',
      'eta_deadline', '/admin/inbox?cat=eta', NULL);
    UPDATE eta_outbox SET alerted_at = now()
     WHERE tenant_id = t.tenant_id AND status IN ('waiting_owner', 'review') AND due_at IS NOT NULL AND alerted_at IS NULL
       AND due_at < now() + interval '3 hours';
    n := n + t.c;
  END LOOP;
  RETURN n;
END $f$;

-- 9) grants -----------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._eta_can(text), public._eta_mode(public.eta_issue_settings, text),
  public._eta_notify_deciders(uuid, text, text, text, text, uuid), public.eta_enqueue(text, uuid, text),
  public._eta_sale_kind(uuid, uuid), public.zz_eta_invoice_trg(), public.zz_eta_return_trg(), public._eta_doc_source(uuid),
  public.eta_pos_credentials(uuid), public.eta_pos_test_result(uuid, boolean, text), public.eta_agent_check(text),
  public.eta_hsm_credentials(uuid), public.eta_issue_claim(uuid, int), public.eta_issue_report(jsonb), public.eta_issue_pending(uuid, int),
  public.eta_sign_pull(uuid), public.eta_sign_push(uuid, uuid, text, text), public.eta_issue_tick(), public.eta_issue_deadline_alerts()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eta_pos_credentials(uuid), public.eta_pos_test_result(uuid, boolean, text), public.eta_agent_check(text),
  public.eta_hsm_credentials(uuid), public.eta_issue_claim(uuid, int), public.eta_issue_report(jsonb), public.eta_issue_pending(uuid, int),
  public.eta_sign_pull(uuid), public.eta_sign_push(uuid, uuid, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.eta_doc_source(uuid), public.eta_issue_settings_get(), public.eta_issue_save_settings(jsonb),
  public.eta_branch_save(uuid, jsonb), public.eta_pos_save(jsonb), public.eta_codes_list(text, boolean, int, int),
  public.eta_codes_save(jsonb), public.eta_buyer_get(uuid), public.eta_buyer_save(uuid, jsonb),
  public.eta_outbox_list(text, uuid, int, int), public.eta_decide(uuid[], text, text), public.eta_doc_status(text, uuid),
  public.eta_agent_token_new(), public.eta_hsm_save(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.eta_doc_source(uuid), public.eta_issue_settings_get(), public.eta_issue_save_settings(jsonb),
  public.eta_branch_save(uuid, jsonb), public.eta_pos_save(jsonb), public.eta_codes_list(text, boolean, int, int),
  public.eta_codes_save(jsonb), public.eta_buyer_get(uuid), public.eta_buyer_save(uuid, jsonb),
  public.eta_outbox_list(text, uuid, int, int), public.eta_decide(uuid[], text, text), public.eta_doc_status(text, uuid),
  public.eta_agent_token_new(), public.eta_hsm_save(text, text) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('eta_doc_source', '0326', 'eta_issue.view: one outbox document for the problem check'),
  ('eta_issue_settings_get', '0326', 'eta_issue.view: issuing settings without secrets'),
  ('eta_issue_save_settings', '0326', 'company owner'), ('eta_branch_save', '0326', 'company owner'),
  ('eta_pos_save', '0326', 'company owner: POS (secrets into Vault)'),
  ('eta_codes_list', '0326', 'eta_issue.view'), ('eta_codes_save', '0326', 'eta_issue.update'),
  ('eta_buyer_get', '0326', 'eta_issue.view'), ('eta_buyer_save', '0326', 'eta_issue.update'),
  ('eta_outbox_list', '0326', 'eta_issue.view'), ('eta_decide', '0326', 'eta_issue.update: send / decline'),
  ('eta_doc_status', '0326', 'own company: QR on the printout'),
  ('eta_agent_token_new', '0326', 'company owner: USB signing agent token (shown once)'),
  ('eta_hsm_save', '0326', 'company owner: HSM url + key (Vault)')
ON CONFLICT (function_name) DO NOTHING;

-- 10) jobs ------------------------------------------------------------------------------------------------------------------
INSERT INTO public.system_cron_tokens (name, token) VALUES ('eta-issue', encode(extensions.gen_random_bytes(32), 'hex'))
ON CONFLICT (name) DO NOTHING;
SELECT cron.schedule('eta-issue-tick', '* * * * *', $$SELECT public.eta_issue_tick()$$);
SELECT cron.schedule('eta-issue-deadlines', '*/15 * * * *', $$SELECT public.eta_issue_deadline_alerts()$$);
