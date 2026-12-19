-- 0420 كل أرقام المستندات تكمل بالترتيب من غير حد (owner 2026-12-19: «المفروض يكمل الترقيم … ل مالانهاية» /
--   «بالترتيب من 1 الى مالا نهاية»). Same bug as 0419 everywhere: lpad(n, 5) CUTS a longer number
--   (IN99999 → next 'IN10000', an old number → unique error, the sale stops). Now IN99999 → IN100000 → IN100001 …
--   doc_pad(n, w): at least w digits, never cut. Every numbering function's lpad(<seq or var>::text, w, '0') is rewritten
--   to doc_pad(<same>, w) — nextval is still called once, so no number is skipped. Old documents keep their numbers.

CREATE OR REPLACE FUNCTION public.doc_pad(p_n bigint, p_width int)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $function$
  SELECT lpad(p_n::text, greatest(p_width, length(p_n::text)), '0')
$function$;
GRANT EXECUTE ON FUNCTION public.doc_pad(bigint, int) TO authenticated, service_role;

DO $$
DECLARE r record; v_new text;
BEGIN
  FOR r IN
    SELECT p.oid, p.proname, pg_get_functiondef(p.oid) d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.prokind = 'f'
       AND p.proname IN ('_apply_vessel_split','_count_apply_bearers','_count_rebearer','_reverse_vessel_split','_shared_count_prepare',
         'assign_unassigned_to_number','create_branch_request','create_contact_transfer','create_contact_transfer_x',
         'create_journal_entry','edit_vessel_count','next_branch_code','next_invoice_number','next_journal_number',
         'next_pre_order_number','next_purchase_return_number','next_sale_return_number','next_shipment_number',
         'post_journal_lines','record_prior_year_return','request_below_cost_sale','save_vessel_allocation',
         'settle_contact_to_balance','settle_contact_without_money','submit_vessel_count','super_subscription_activate',
         'vessel_transfer_set_number','add_fixed_asset')
  LOOP
    v_new := regexp_replace(r.d, 'lpad\(\s*(nextval\(''[a-z_.]+''\)|[a-z_]+)::text\s*,\s*([0-9]+)\s*,\s*''0''\)',
                            'public.doc_pad(\1, \2)', 'gi');
    -- add_fixed_asset: FA- code from max(existing)+1
    v_new := regexp_replace(v_new, 'lpad\(\((COALESCE\(max\(NULLIF\(regexp_replace\(code, ''\\D'', '''', ''g''\), ''''\)::int\), 0\) \+ 1)\)::text, 4, ''0''\)',
                            'public.doc_pad(\1, 4)', 'i');
    IF v_new = r.d THEN RAISE EXCEPTION '0420: nothing rewritten in %', r.proname; END IF;
    IF v_new ~* 'lpad\(' THEN RAISE EXCEPTION '0420: a cutting lpad is left in %', r.proname; END IF;
    EXECUTE v_new;
  END LOOP;
  IF public.doc_pad(100000, 5) <> '100000' OR public.doc_pad(12, 5) <> '00012' OR public.doc_pad(99999, 5) <> '99999' THEN
    RAISE EXCEPTION '0420: doc_pad check failed';
  END IF;
END $$;

-- 0419's voucher numbers go through the same helper
CREATE OR REPLACE FUNCTION public.next_voucher_number(_tenant uuid, _type voucher_type)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE n INT; prefix TEXT;
BEGIN
  INSERT INTO voucher_sequences (tenant_id, type, last_number)
  VALUES (_tenant, _type, 1)
  ON CONFLICT (tenant_id, type) DO UPDATE SET last_number = voucher_sequences.last_number + 1
  RETURNING last_number INTO n;
  prefix := CASE WHEN _type = 'receipt' THEN 'RV' ELSE 'PV' END;
  RETURN prefix || '-' || public.doc_pad(n, 4);
END;
$function$;
