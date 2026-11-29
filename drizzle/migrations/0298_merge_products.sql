-- 0298 — «دمج صنف تاني»: two codes of the same item become one code (owner 2026-11-28, PDF v3 decisions:
--  cost (أ) «أعيد حساب التكلفة على التاريخ», min level (أ) «قيمة واحدة لكل الفروع», old code (ب) «أحط الكود القديم في
--  الخانة الموجودة لو فاضية» + «اقتراحك تمام»: when the field is full the old code stays in the merge log).
--
-- merge_products(p_from_sku, p_into_sku, p_apply, p_name, p_min_level, p_low_alert) — owner only:
--   * every branch with BOTH codes: every row pointing to the old code's row (sale / purchase / return lines, batches,
--     stock movements, transfers, counts, reservations, quotes, discount requests, prior-year returns …) points to the
--     kept row — history, amounts and the line names as typed never change; the kept quantity = both; the old row →
--     quantity 0 and archived (never deleted). The tables are found by their `product_id` column, so a table added later
--     is covered too. Their user triggers are off only for the repoint (stock_movements is immutable, an invoice_items
--     update would move stock — same way as the one-off merge 0178) and back on in the same transaction;
--   * a branch with ONLY the old code: that row simply takes the kept code (its documents stay on it);
--   * every kept row (all branches): the chosen name, one min level / low alert for all branches (rule 0119), the old
--     code in `legacy_code` when it is empty (else the old code is kept in the merge log), the latest selling price of
--     the two rows in that branch (written to the price history with the reason «دمج الصنف …»);
--   * then every 2026 sale of the kept code is re-costed on its own date (`recost_product_sales`, closed periods are
--     left alone by it) and cost_price = the new average;
--   * refused when: a reservation / open stock count / pending transfer holds either code, the kept code is archived
--     in a branch that has the old one, the name belongs to another code, a re-costed sale falls in a period whose
--     profit was already distributed, or a branch's quantity / stock log after ≠ the two before;
--   * p_apply false = PREVIEW: the same merge runs and is rolled back (like merge_contacts), so the preview shows exactly
--     what «تأكيد الدمج» does: per branch quantity / average / value before and after, the documents moved, and the
--     profit change of every month.
-- merge_product_candidates(p_sku, p_query): the codes the owner can merge into this one (system search rules).

CREATE TABLE IF NOT EXISTS public.product_merges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  from_sku text NOT NULL,
  into_sku text NOT NULL,
  from_name text,
  into_name text,
  final_name text NOT NULL,
  old_code_in_legacy boolean NOT NULL DEFAULT false,
  summary jsonb NOT NULL,
  moved jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS product_merges_tenant_idx ON public.product_merges (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS product_merges_from_sku_idx ON public.product_merges (tenant_id, from_sku);
ALTER TABLE public.product_merges ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS product_merges_owner_read ON public.product_merges;
CREATE POLICY product_merges_owner_read ON public.product_merges FOR SELECT TO authenticated
  USING (tenant_id = public.current_tenant_id() AND public.is_owner(auth.uid()));
REVOKE ALL ON public.product_merges FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.product_merges TO authenticated;
GRANT ALL ON public.product_merges TO service_role;

CREATE OR REPLACE FUNCTION public.merge_products(p_from_sku text, p_into_sku text, p_apply boolean DEFAULT false,
                                                p_name text DEFAULT NULL, p_min_level numeric DEFAULT NULL,
                                                p_low_alert numeric DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_t uuid := public.current_tenant_id();
  v_uid uuid := auth.uid();
  v_from text := btrim(coalesce(p_from_sku, ''));
  v_into text := btrim(coalesce(p_into_sku, ''));
  fi public.products%ROWTYPE; ff public.products%ROWTYPE;
  v_from_ids uuid[]; v_into_ids uuid[]; v_all uuid[]; v_keep uuid[] := '{}';
  v_name text; v_min numeric; v_low numeric;
  v_tables text[] := '{}'; x text; v_cnt bigint; v_moved jsonb := '{}'::jsonb;
  v_before jsonb := '{}'::jsonb; v_branches jsonb := '[]'::jsonb; v_months jsonb := '[]'::jsonb;
  v_snap jsonb; v_recost jsonb; v_res jsonb; v_problems jsonb := '[]'::jsonb; v_ok boolean;
  v_legacy_rows int := 0; v_legacy_full int := 0;
  br record; r record; b jsonb; v_sell numeric; v_q numeric; v_led numeric; v_avg numeric;
BEGIN
  IF NOT public.is_owner(v_uid) THEN RAISE EXCEPTION 'دمج الأصناف للمالك بس' USING ERRCODE = '42501'; END IF;
  IF v_from = '' OR v_into = '' OR v_from = v_into THEN RAISE EXCEPTION 'اختار صنفين مختلفين'; END IF;

  PERFORM 1 FROM public.products WHERE tenant_id = v_t AND sku IN (v_from, v_into) FOR UPDATE;
  SELECT array_agg(id ORDER BY id) INTO v_from_ids FROM public.products WHERE tenant_id = v_t AND sku = v_from AND archived_at IS NULL;
  SELECT array_agg(id ORDER BY id) INTO v_into_ids FROM public.products WHERE tenant_id = v_t AND sku = v_into AND archived_at IS NULL;
  IF v_from_ids IS NULL THEN RAISE EXCEPTION 'الصنف % مش موجود أو متأرشف', v_from; END IF;
  IF v_into_ids IS NULL THEN RAISE EXCEPTION 'الصنف % مش موجود أو متأرشف', v_into; END IF;
  v_all := v_from_ids || v_into_ids;
  SELECT * INTO fi FROM public.products WHERE id = ANY (v_into_ids) ORDER BY created_at, id LIMIT 1;
  SELECT * INTO ff FROM public.products WHERE id = ANY (v_from_ids) ORDER BY created_at, id LIMIT 1;

  -- the kept code archived in a branch that has the old one (the old row can't take the code there)
  SELECT b2.name INTO x FROM public.products f
    JOIN public.products a ON a.tenant_id = f.tenant_id AND a.branch_id = f.branch_id AND a.sku = v_into AND a.archived_at IS NOT NULL
    JOIN public.branches b2 ON b2.id = f.branch_id
   WHERE f.id = ANY (v_from_ids)
     AND NOT EXISTS (SELECT 1 FROM public.products k WHERE k.branch_id = f.branch_id AND k.sku = v_into AND k.archived_at IS NULL)
   LIMIT 1;
  IF x IS NOT NULL THEN
    RAISE EXCEPTION 'الصنف % متأرشف في فرع «%» — استرجعه الأول من «المؤرشفة» وبعدين ادمج', v_into, x;
  END IF;

  v_name := coalesce(nullif(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), ''), fi.name);
  IF length(v_name) > 300 THEN RAISE EXCEPTION 'الاسم طويل قوي'; END IF;
  SELECT sku INTO x FROM public.products
   WHERE tenant_id = v_t AND archived_at IS NULL AND sku NOT IN (v_from, v_into)
     AND lower(btrim(name)) = lower(v_name) LIMIT 1;   -- same rule as products_variant_uniq
  IF x IS NOT NULL THEN RAISE EXCEPTION 'الاسم «%» لصنف تاني (كود %) — اختار اسم تاني', v_name, x; END IF;
  v_min := coalesce(p_min_level, fi.min_stock_level, 0);
  v_low := coalesce(p_low_alert, fi.low_stock_alert, 0);
  IF v_min < 0 OR v_low < 0 THEN RAISE EXCEPTION 'الحد الأدنى مينفعش يبقى بالسالب'; END IF;

  -- nothing may be holding either code
  IF EXISTS (SELECT 1 FROM public.inventory_reservations WHERE product_id = ANY (v_all) AND status = 'active' AND expires_at > now()) THEN
    RAISE EXCEPTION 'في حجز شغال على واحد من الصنفين (فاتورة بتتعمل دلوقتي) — استنى لما يخلص وجرب تاني';
  END IF;
  IF EXISTS (SELECT 1 FROM public.inventory_session_items si JOIN public.inventory_sessions s ON s.id = si.session_id
              WHERE si.product_id = ANY (v_all) AND s.status IN ('counting', 'reviewing', 'pending_approval')) THEN
    RAISE EXCEPTION 'في جرد شغال فيه واحد من الصنفين — خلّص الجرد الأول';
  END IF;
  IF EXISTS (SELECT 1 FROM public.stock_transfers WHERE product_id = ANY (v_all) AND status = 'pending') THEN
    RAISE EXCEPTION 'في تحويل لسه مستني استلام لواحد من الصنفين — استلمه أو الغيه الأول';
  END IF;

  -- BEFORE: every branch's two rows (quantity, stock log, average, value)
  FOR br IN
    SELECT bb.id AS branch_id, bb.name AS branch_name,
           f.id AS fid, coalesce(f.quantity, 0) AS fq, i.id AS iid, coalesce(i.quantity, 0) AS iq
      FROM public.branches bb
      LEFT JOIN public.products f ON f.branch_id = bb.id AND f.id = ANY (v_from_ids)
      LEFT JOIN public.products i ON i.branch_id = bb.id AND i.id = ANY (v_into_ids)
     WHERE bb.tenant_id = v_t AND (f.id IS NOT NULL OR i.id IS NOT NULL)
     ORDER BY bb.name
  LOOP
    v_before := v_before || jsonb_build_object(br.branch_id::text, jsonb_build_object(
      'branch_name', br.branch_name, 'fid', br.fid, 'iid', br.iid, 'fq', br.fq, 'iq', br.iq,
      'f_led', CASE WHEN br.fid IS NULL THEN 0 ELSE (SELECT coalesce(sum(l.qty), 0) FROM public.product_cost_ledger(br.fid) l) END,
      'i_led', CASE WHEN br.iid IS NULL THEN 0 ELSE (SELECT coalesce(sum(l.qty), 0) FROM public.product_cost_ledger(br.iid) l) END,
      'f_avg', CASE WHEN br.fid IS NULL THEN 0 ELSE public.product_avg_cost(br.fid, 'infinity') END,
      'i_avg', CASE WHEN br.iid IS NULL THEN 0 ELSE public.product_avg_cost(br.iid, 'infinity') END));
  END LOOP;
  -- every sale line's cost now (the month profit change is measured against it)
  SELECT coalesce(jsonb_object_agg(ii.id::text, coalesce(nullif(ii.unit_cost_at_sale, 0), ii.cost_price, 0)), '{}'::jsonb) INTO v_snap
    FROM public.invoice_items ii WHERE ii.product_id = ANY (v_all);

  BEGIN
    -- the tables that point to an old row (found by their product_id column)
    FOR r IN SELECT c.table_name::text AS tn FROM information_schema.columns c
               JOIN information_schema.tables tt ON tt.table_schema = c.table_schema AND tt.table_name = c.table_name
              WHERE c.table_schema = 'public' AND c.column_name = 'product_id' AND c.data_type = 'uuid'
                AND tt.table_type = 'BASE TABLE' AND c.table_name <> 'products'
              ORDER BY 1 LOOP
      EXECUTE format('SELECT count(*) FROM public.%I WHERE product_id = ANY ($1)', r.tn) INTO v_cnt USING v_from_ids;
      IF v_cnt > 0 THEN v_tables := v_tables || r.tn; END IF;
    END LOOP;

    FOREACH x IN ARRAY v_tables || ARRAY['products'] LOOP
      EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', x);
    END LOOP;

    FOR br IN SELECT f.id AS fid, f.quantity AS fq, i.id AS iid
                FROM public.products f
                LEFT JOIN public.products i ON i.branch_id = f.branch_id AND i.id = ANY (v_into_ids)
               WHERE f.id = ANY (v_from_ids) LOOP
      IF br.iid IS NULL THEN
        -- this branch had the old code only: the row itself takes the kept code (its documents stay on it)
        UPDATE public.products SET sku = v_into WHERE id = br.fid;
        v_keep := v_keep || br.fid;
        v_moved := jsonb_set(v_moved, '{renamed_rows}', to_jsonb(coalesce((v_moved->>'renamed_rows')::int, 0) + 1));
      ELSE
        FOREACH x IN ARRAY v_tables LOOP
          EXECUTE format('UPDATE public.%I SET product_id = $1 WHERE product_id = $2', x) USING br.iid, br.fid;
          GET DIAGNOSTICS v_cnt = ROW_COUNT;
          IF v_cnt > 0 THEN
            v_moved := jsonb_set(v_moved, ARRAY[x], to_jsonb(coalesce((v_moved->>x)::bigint, 0) + v_cnt));
          END IF;
        END LOOP;
        UPDATE public.prior_year_returns
           SET items = (SELECT jsonb_agg(CASE WHEN e->>'product_id' = br.fid::text
                                              THEN e || jsonb_build_object('product_id', br.iid) ELSE e END)
                          FROM jsonb_array_elements(items) e)
         WHERE items::text LIKE '%' || br.fid::text || '%';
        GET DIAGNOSTICS v_cnt = ROW_COUNT;
        IF v_cnt > 0 THEN
          v_moved := jsonb_set(v_moved, '{prior_year_returns}', to_jsonb(coalesce((v_moved->>'prior_year_returns')::bigint, 0) + v_cnt));
        END IF;
        UPDATE public.products SET quantity = coalesce(quantity, 0) + coalesce(br.fq, 0) WHERE id = br.iid;
        UPDATE public.products SET quantity = 0, archived_at = now(), archived_by = v_uid WHERE id = br.fid;
      END IF;
    END LOOP;

    FOREACH x IN ARRAY v_tables || ARRAY['products'] LOOP
      EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', x);
    END LOOP;
    v_keep := v_into_ids || v_keep;

    -- the kept rows: name, one min level, old code, latest selling price of the two rows in the branch
    PERFORM set_config('app.price_change_reason', 'دمج الصنف ' || v_from || ' في ' || v_into, true);
    PERFORM set_config('app.price_change_source', 'manual', true);
    FOR r IN SELECT k.id, k.branch_id, k.legacy_code, k.selling_price FROM public.products k WHERE k.id = ANY (v_keep) LOOP
      SELECT p.selling_price INTO v_sell
        FROM public.products p
       WHERE p.branch_id = r.branch_id AND p.tenant_id = v_t AND (p.id = r.id OR p.id = ANY (v_from_ids))
       ORDER BY coalesce((SELECT max(a.created_at) FROM public.price_audit_log a
                           WHERE a.entity_id = p.id AND a.price_type = 'selling_price'), p.created_at) DESC, (p.id = r.id) DESC
       LIMIT 1;
      IF r.legacy_code IS NULL OR btrim(r.legacy_code) = '' THEN v_legacy_rows := v_legacy_rows + 1;
      ELSIF btrim(r.legacy_code) <> v_from THEN v_legacy_full := v_legacy_full + 1;
      END IF;
      UPDATE public.products
         SET name = v_name,
             min_stock_level = v_min,
             low_stock_alert = v_low,
             legacy_code = CASE WHEN legacy_code IS NULL OR btrim(legacy_code) = '' THEN v_from ELSE legacy_code END,
             selling_price = coalesce(v_sell, selling_price)
       WHERE id = r.id;
    END LOOP;

    -- every 2026 sale of the kept code on its own date, then cost = the new average
    v_recost := public.recost_product_sales(v_keep, '2026-01-01 00:00+02');
    UPDATE public.products SET cost_price = round(avg_cost, 2)
     WHERE id = ANY (v_keep) AND coalesce(avg_cost, 0) > 0 AND cost_price IS DISTINCT FROM round(avg_cost, 2);

    -- AFTER: each branch must hold exactly the two rows before
    FOR r IN SELECT key AS bid, value AS v FROM jsonb_each(v_before) LOOP
      b := r.v;
      SELECT k.id, coalesce(k.quantity, 0) AS q INTO br FROM public.products k
       WHERE k.id = ANY (v_keep) AND k.branch_id = r.bid::uuid LIMIT 1;
      v_led := (SELECT coalesce(sum(l.qty), 0) FROM public.product_cost_ledger(br.id) l);
      v_avg := public.product_avg_cost(br.id, 'infinity');
      IF br.q <> (b->>'fq')::numeric + (b->>'iq')::numeric THEN
        v_problems := v_problems || jsonb_build_object('branch', b->>'branch_name', 'kind', 'quantity',
          'text', format('الكمية في «%s» بعد الدمج %s ومفروض %s', b->>'branch_name', br.q, (b->>'fq')::numeric + (b->>'iq')::numeric));
      END IF;
      IF v_led <> (b->>'f_led')::numeric + (b->>'i_led')::numeric THEN
        v_problems := v_problems || jsonb_build_object('branch', b->>'branch_name', 'kind', 'stock_log',
          'text', format('سجل حركة المخزون في «%s» بعد الدمج %s ومفروض %s', b->>'branch_name', v_led,
                         (b->>'f_led')::numeric + (b->>'i_led')::numeric));
      END IF;
      v_branches := v_branches || jsonb_build_object(
        'branch_id', r.bid, 'branch_name', b->>'branch_name',
        'had_from', b->>'fid' IS NOT NULL, 'had_into', b->>'iid' IS NOT NULL,
        'from_qty', (b->>'fq')::numeric, 'into_qty', (b->>'iq')::numeric,
        'from_avg', (b->>'f_avg')::numeric, 'into_avg', (b->>'i_avg')::numeric,
        'value_before', round((b->>'fq')::numeric * (b->>'f_avg')::numeric + (b->>'iq')::numeric * (b->>'i_avg')::numeric, 2),
        'qty_after', br.q, 'avg_after', v_avg, 'value_after', round(br.q * v_avg, 2));
    END LOOP;

    -- the profit change of every month (a re-costed sale in a distributed period refuses the merge)
    SELECT coalesce(jsonb_agg(jsonb_build_object('month', z.m, 'lines', z.n, 'cogs_change', z.d, 'profit_change', -z.d,
                                                 'distributed', z.dist) ORDER BY z.m), '[]'::jsonb)
      INTO v_months
      FROM (SELECT to_char(i.invoice_date AT TIME ZONE 'Africa/Cairo', 'YYYY-MM') AS m, count(*) AS n,
                   round(sum((coalesce(nullif(ii.unit_cost_at_sale, 0), ii.cost_price, 0) - (v_snap->>ii.id::text)::numeric) * ii.quantity), 2) AS d,
                   bool_or(EXISTS (SELECT 1 FROM public.profit_distributions pd
                                     LEFT JOIN public.fiscal_periods fp ON fp.id = pd.fiscal_period_id
                                    WHERE pd.tenant_id = v_t AND pd.status = 'posted'
                                      AND (i.invoice_date AT TIME ZONE 'Africa/Cairo')::date
                                          BETWEEN coalesce(pd.period_from, fp.period_start) AND coalesce(pd.period_to, fp.period_end))) AS dist
              FROM public.invoice_items ii JOIN public.invoices i ON i.id = ii.invoice_id
             WHERE ii.product_id = ANY (v_keep) AND v_snap ? ii.id::text
               AND round(coalesce(nullif(ii.unit_cost_at_sale, 0), ii.cost_price, 0), 4)
                   IS DISTINCT FROM round((v_snap->>ii.id::text)::numeric, 4)
             GROUP BY 1) z;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_months) e WHERE (e->>'distributed')::boolean) THEN
      v_problems := v_problems || jsonb_build_object('kind', 'distributed',
        'text', 'الدمج هيغيّر تكلفة مبيعات في شهر أرباحه اتوزعت على الشركاء: '
                || (SELECT string_agg(e->>'month', '، ') FROM jsonb_array_elements(v_months) e WHERE (e->>'distributed')::boolean));
    END IF;
    v_ok := jsonb_array_length(v_problems) = 0;

    v_res := jsonb_build_object(
      'from', jsonb_build_object('sku', v_from, 'name', ff.name, 'rows', coalesce(array_length(v_from_ids, 1), 0)),
      'into', jsonb_build_object('sku', v_into, 'name', fi.name, 'rows', coalesce(array_length(v_into_ids, 1), 0)),
      'after', jsonb_build_object('sku', v_into, 'name', v_name, 'min_stock_level', v_min, 'low_stock_alert', v_low,
                                  'old_code_in_legacy', v_legacy_full = 0, 'legacy_rows', v_legacy_rows, 'legacy_full', v_legacy_full),
      'branches', v_branches,
      'months', v_months,
      'profit_change', coalesce((SELECT round(sum((e->>'profit_change')::numeric), 2) FROM jsonb_array_elements(v_months) e), 0),
      'recost', v_recost,
      'moved', v_moved,
      'ok', v_ok,
      'problems', v_problems);

    IF NOT p_apply THEN RAISE EXCEPTION USING ERRCODE = 'MRGPV', MESSAGE = v_res::text; END IF;
    IF NOT v_ok THEN
      RAISE EXCEPTION 'الدمج اترفض: % — مفيش حاجة اتغيرت.', v_problems->0->>'text';
    END IF;

    INSERT INTO public.product_merges (tenant_id, from_sku, into_sku, from_name, into_name, final_name,
                                       old_code_in_legacy, summary, moved, created_by)
    VALUES (v_t, v_from, v_into, ff.name, fi.name, v_name, v_legacy_full = 0, v_res, v_moved, v_uid);
  EXCEPTION WHEN SQLSTATE 'MRGPV' THEN
    RETURN SQLERRM::jsonb || jsonb_build_object('applied', false);
  END;
  RETURN v_res || jsonb_build_object('applied', true);
END
$function$;

REVOKE ALL ON FUNCTION public.merge_products(text, text, boolean, text, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merge_products(text, text, boolean, text, numeric, numeric) TO authenticated;

-- the codes that can be merged into this one: typed words (system search rules: ة = ه, ى = ي, أ = ا, any order),
-- or with nothing typed the codes whose name shares a word with this one
CREATE OR REPLACE FUNCTION public.merge_product_candidates(p_sku text, p_query text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_t uuid := public.current_tenant_id();
  v_me text; v_words text[]; v_mode text;
BEGIN
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'دمج الأصناف للمالك بس' USING ERRCODE = '42501'; END IF;
  SELECT name INTO v_me FROM public.products WHERE tenant_id = v_t AND sku = btrim(p_sku) AND archived_at IS NULL
   ORDER BY created_at LIMIT 1;
  IF v_me IS NULL THEN RAISE EXCEPTION 'الصنف مش موجود'; END IF;
  IF nullif(btrim(coalesce(p_query, '')), '') IS NOT NULL THEN
    v_mode := 'search';
    SELECT array_agg(w) INTO v_words FROM regexp_split_to_table(public.normalize_search_text(p_query), '\s+') w WHERE w <> '';
  ELSE
    v_mode := 'similar';
    SELECT array_agg(DISTINCT w) INTO v_words FROM regexp_split_to_table(public.normalize_search_text(v_me), '\s+') w
     WHERE length(w) >= 2 AND w !~ '^[0-9]+$';
  END IF;

  RETURN jsonb_build_object('mode', v_mode, 'words', coalesce(to_jsonb(v_words), '[]'::jsonb), 'results', coalesce((
    SELECT jsonb_agg(to_jsonb(z) ORDER BY z.shared_words DESC, z.name) FROM (
      SELECT p.sku, min(p.name) AS name, min(p.legacy_code) AS legacy_code,
             count(*) AS branches, string_agg(b.name, '، ' ORDER BY b.name) AS branch_names,
             sum(coalesce(p.quantity, 0)) AS quantity, max(p.selling_price) AS selling_price,
             (SELECT count(*) FROM public.invoice_items ii WHERE ii.product_id = ANY (array_agg(p.id)))
             + (SELECT count(*) FROM public.shipment_items si WHERE si.product_id = ANY (array_agg(p.id))) AS documents,
             (SELECT count(*) FROM unnest(v_words) w
               WHERE public.normalize_search_text(min(p.name) || ' ' || p.sku || ' ' || coalesce(min(p.legacy_code), '')) LIKE '%' || w || '%') AS shared_words
        FROM public.products p JOIN public.branches b ON b.id = p.branch_id
       WHERE p.tenant_id = v_t AND p.archived_at IS NULL AND p.sku <> btrim(p_sku)
       GROUP BY p.sku
      HAVING CASE WHEN v_mode = 'search'
                  THEN NOT EXISTS (SELECT 1 FROM unnest(v_words) w
                                    WHERE public.normalize_search_text(min(p.name) || ' ' || p.sku || ' ' || coalesce(min(p.legacy_code), ''))
                                          NOT LIKE '%' || w || '%')
                  ELSE EXISTS (SELECT 1 FROM unnest(v_words) w WHERE public.normalize_search_text(min(p.name)) LIKE '%' || w || '%')
             END
       ORDER BY 1 LIMIT 300) z
     LIMIT 30), '[]'::jsonb));
END
$function$;

REVOKE ALL ON FUNCTION public.merge_product_candidates(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merge_product_candidates(text, text) TO authenticated;

INSERT INTO public.security_rpc_allowlist (function_name, added_in, note)
SELECT x, '0298', 'merge two product codes into one (owner only, preview rolled back)'
  FROM unnest(ARRAY['merge_products', 'merge_product_candidates']) x
ON CONFLICT DO NOTHING;
