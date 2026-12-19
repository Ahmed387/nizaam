-- 0425 (owner 2026-12-19, second full audit): «روابط حركات الخزنة» (`treasury_row_links`, used by the till pages to show the
-- account / document / voucher of each row) failed 59 times in one day with the 8-second limit: as a logged-in user (RLS on)
-- it took 7.6 s for 40 rows (branch manager) and 51.7 s for 60 rows (owner), against 0.02 s without RLS — the per-row LATERAL
-- read every candidate table once per row through its policies. Same columns, same rows, same order of preference
-- (sale → purchase → sale return → purchase return → plan payment); each table is now read ONCE for all the ids
-- (MATERIALIZED steps with = ANY(array)). Still SECURITY INVOKER: every table keeps its own RLS.
-- Tested on the live database inside a rolled-back transaction: 0.06 s for the same 60 rows (owner) and 0.10 s for 200 rows
-- (branch manager), with an identical md5 of the result to the old function in both cases.
-- APPLIED 2026-12-19 after the owner's «طبّق»: live 0.08 s for the same 60 rows (owner), same md5 as before.

CREATE OR REPLACE FUNCTION public.treasury_row_links(p_ids uuid[])
 RETURNS TABLE(id uuid, account_name text, contact_id uuid, src_type text, src_id uuid, src_number text, voucher_id uuid, voucher_number text, voucher_status text, voucher_source text, cancelled_voucher_id uuid, cancelled_voucher_number text)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  WITH t0 AS MATERIALIZED (SELECT t.id, t.category, t.reference_id FROM treasury t WHERE t.id = ANY (p_ids)),
  v AS MATERIALIZED (SELECT x.id, x.treasury_id, x.voucher_number, x.status, x.source, x.party_name, x.party_id FROM vouchers x
                      WHERE x.treasury_id = ANY (ARRAY(SELECT t0.id FROM t0))),
  cv AS MATERIALIZED (SELECT x.id, x.treasury_id, x.voucher_number, x.party_name, x.party_id FROM vouchers x
                       WHERE x.id = ANY (ARRAY(SELECT t0.reference_id FROM t0 WHERE t0.category = 'إلغاء سند'))),
  base AS MATERIALIZED (SELECT t0.id, COALESCE(cv.treasury_id, t0.id) AS kid, cv.id AS cv_id
                          FROM t0 LEFT JOIN cv ON t0.category = 'إلغاء سند' AND cv.id = t0.reference_id),
  kt AS MATERIALIZED (SELECT k.id, k.reference_id FROM treasury k WHERE k.id = ANY (ARRAY(SELECT base.kid FROM base))),
  pt AS MATERIALIZED (SELECT p.treasury_id, p.contact_id, p.payment_plan_id FROM payment_transactions p
                       WHERE p.treasury_id = ANY (ARRAY(SELECT kt.id FROM kt))),
  pp AS MATERIALIZED (SELECT x.id, x.reference_type, x.reference_id FROM payment_plans x WHERE x.id = ANY (ARRAY(SELECT pt.payment_plan_id FROM pt))),
  inv AS MATERIALIZED (SELECT i.id, i.invoice_number, i.contact_id FROM invoices i
                        WHERE i.id = ANY (ARRAY(SELECT kt.reference_id FROM kt UNION ALL SELECT pp.reference_id FROM pp WHERE pp.reference_type = 'invoice'))),
  shp AS MATERIALIZED (SELECT s.id, s.shipment_number, s.contact_id FROM shipments s
                        WHERE s.id = ANY (ARRAY(SELECT kt.reference_id FROM kt UNION ALL SELECT pp.reference_id FROM pp WHERE pp.reference_type = 'shipment'))),
  ret AS MATERIALIZED (SELECT r.id, r.return_number, r.invoice_id FROM returns r WHERE r.id = ANY (ARRAY(SELECT kt.reference_id FROM kt))),
  retinv AS MATERIALIZED (SELECT i.id, i.contact_id FROM invoices i WHERE i.id = ANY (ARRAY(SELECT ret.invoice_id FROM ret))),
  pret AS MATERIALIZED (SELECT r.id, r.return_number, r.contact_id FROM purchase_returns r WHERE r.id = ANY (ARRAY(SELECT kt.reference_id FROM kt))),
  cand AS MATERIALIZED (
    SELECT kt.id AS kid, 1 AS o, 'sale'::text AS src_type, inv.id AS src_id, inv.invoice_number AS src_number, inv.contact_id
      FROM kt JOIN inv ON inv.id = kt.reference_id
    UNION ALL
    SELECT kt.id, 2, 'purchase', shp.id, shp.shipment_number, shp.contact_id FROM kt JOIN shp ON shp.id = kt.reference_id
    UNION ALL
    SELECT kt.id, 3, 'sale_return', ret.id, ret.return_number, ri.contact_id FROM kt JOIN ret ON ret.id = kt.reference_id LEFT JOIN retinv ri ON ri.id = ret.invoice_id
    UNION ALL
    SELECT kt.id, 4, 'purchase_return', pret.id, pret.return_number, pret.contact_id FROM kt JOIN pret ON pret.id = kt.reference_id
    UNION ALL
    SELECT pt.treasury_id, 5, CASE pp.reference_type WHEN 'shipment' THEN 'purchase' WHEN 'invoice' THEN 'sale' END,
           pp.reference_id, COALESCE(s.shipment_number, i.invoice_number), COALESCE(pt.contact_id, s.contact_id, i.contact_id)
      FROM pt LEFT JOIN pp ON pp.id = pt.payment_plan_id
      LEFT JOIN shp s ON pp.reference_type = 'shipment' AND s.id = pp.reference_id
      LEFT JOIN inv i ON pp.reference_type = 'invoice' AND i.id = pp.reference_id),
  d AS MATERIALIZED (SELECT DISTINCT ON (cand.kid) cand.* FROM cand ORDER BY cand.kid, cand.o),
  cn AS MATERIALIZED (SELECT c.id, c.name FROM contacts c WHERE c.id = ANY (ARRAY(SELECT d.contact_id FROM d WHERE d.contact_id IS NOT NULL)))
  SELECT base.id,
         COALESCE(cn.name, NULLIF(v.party_name, ''), NULLIF(cv.party_name, '')),
         COALESCE(d.contact_id, v.party_id, cv.party_id),
         d.src_type, d.src_id, d.src_number,
         v.id, v.voucher_number, v.status, v.source,
         cv.id, cv.voucher_number
    FROM base
    LEFT JOIN v ON v.treasury_id = base.id
    LEFT JOIN cv ON cv.id = base.cv_id
    LEFT JOIN d ON d.kid = base.kid
    LEFT JOIN cn ON cn.id = d.contact_id
$function$;
