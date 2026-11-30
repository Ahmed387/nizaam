-- 0307 (owner 2026-11-30): the opening balance of ONE account, from the account form.
--  1) «تعديل الرصيد الافتتاحي (المالك بيفتحها)» = permission key contact_opening.update — like sell_below_cost (0303):
--     the company owner always has it and he alone opens it for an employee; no role / template / admin default gives it.
--  2) set_contact_opening_balance(contact, amount, 'debit' | 'credit'):
--       debit  = «مدين (لنا عنده)», credit = «دائن (علينا له)»; fixed date 2026-01-01 (the company's opening date).
--     Only the DIFFERENCE from the account's current opening balance is posted, in the same accounts the
--     «الأرصدة الافتتاحية» page uses (1200 customers / 2100 suppliers ↔ 3950), on that branch's contacts section — the other
--     accounts are never touched. Same amount again → nothing posted. Refused when January 2026 is closed, and (existing
--     guard) for an account that already carries imported historical invoices (the debt would count twice).
--     Example: «وجيه» 9,500 → 10,000 لنا عنده  ⇒  1200 مدين 500 / 3950 دائن 500.
--  3) Fix of the «الأرصدة الافتتاحية» page (found 2026-11-30, was there before): re-saving its customers / suppliers section
--     reversed the old opening entries but left the one-time reclass of the old advance accounts (1460 / 2150 →
--     2100 / 1200, source «opening_ca_reclass») in place, so 1460 / 2150 ended at −481,969 / +109,308 and 2100 / 1200 moved
--     twice. The page now reverses that reclass together with the entries it belongs to: saving the same numbers again
--     changes no account (tested on live data: 3 saves in a row → 0 change; one real change → only its difference).

-- 1) owner-granted key
DO $mig$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.perm_resolve(uuid,text,uuid)'::regprocedure);
  n := replace(d, $s$IF _key ~ '^(doc_edit_[a-z]+\.update|sell_below_cost\.create)$' THEN$s$,
                  $s$IF _key ~ '^(doc_edit_[a-z]+\.update|sell_below_cost\.create|contact_opening\.update)$' THEN$s$);
  IF n = d THEN RAISE EXCEPTION '0307: perm_resolve text not found'; END IF;
  EXECUTE n;

  d := pg_get_functiondef('public.save_user_permissions(uuid,jsonb)'::regprocedure);
  n := replace(replace(d, $s$permission_key !~ '^(doc_edit_|sell_below_cost\.)'$s$, $s$permission_key !~ '^(doc_edit_|sell_below_cost\.|contact_opening\.)'$s$),
               $s$(r->>'key') !~ '^(doc_edit_|sell_below_cost\.)'$s$, $s$(r->>'key') !~ '^(doc_edit_|sell_below_cost\.|contact_opening\.)'$s$);
  IF n = d THEN RAISE EXCEPTION '0307: save_user_permissions text not found'; END IF;
  EXECUTE n;

  d := pg_get_functiondef('public.copy_user_permissions(uuid,uuid,boolean,boolean)'::regprocedure);
  n := replace(d, $s$permission_key !~ '^(doc_edit_|sell_below_cost\.)'$s$, $s$permission_key !~ '^(doc_edit_|sell_below_cost\.|contact_opening\.)'$s$);
  IF n = d THEN RAISE EXCEPTION '0307: copy_user_permissions text not found'; END IF;
  EXECUTE n;
END
$mig$;

-- 2) one account's opening balance
CREATE OR REPLACE FUNCTION public.set_contact_opening_balance(p_contact uuid, p_amount numeric, p_side text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE
  v_uid uuid := auth.uid(); v_tenant uuid; c record; v_new numeric; v_old numeric; v_br uuid;
  d1200 numeric; d2100 numeric; v_lines jsonb := '[]'::jsonb; v_entry uuid;
  v_date date := DATE '2026-01-01';
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'لازم تسجل دخول'; END IF;
  v_tenant := public.current_tenant_id();
  IF v_tenant IS NULL OR NOT public.perm_resolve(v_uid, 'contact_opening.update', NULL) THEN
    RAISE EXCEPTION 'الرصيد الافتتاحي بيحطه صاحب الشركة أو اللي هو فتحله الصلاحية بس';
  END IF;
  IF p_side IS NULL OR p_side NOT IN ('debit', 'credit') THEN RAISE EXCEPTION 'اختار مدين (لنا عنده) أو دائن (علينا له)'; END IF;
  IF p_amount IS NULL OR p_amount < 0 THEN RAISE EXCEPTION 'المبلغ لازم يكون صفر أو أكبر'; END IF;

  SELECT * INTO c FROM public.contacts WHERE id = p_contact AND tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'جهة التعامل مش تبع الشركة'; END IF;

  -- + = he owes us (debit), − = we owe him (credit) — the sign the «الأرصدة الافتتاحية» page keeps
  v_new := round(p_amount, 2) * CASE WHEN p_side = 'debit' THEN 1 ELSE -1 END;
  v_old := round(coalesce(c.opening_balance, 0), 2);
  IF v_new = v_old THEN RETURN jsonb_build_object('changed', false, 'balance', v_old); END IF;

  IF public.ledger_period_closed(v_tenant, v_date) THEN
    RAISE EXCEPTION 'فترة يناير 2026 مقفولة — مينفعش تغيّر رصيد افتتاحي';
  END IF;

  UPDATE public.contacts SET opening_balance = v_new WHERE id = p_contact;   -- the legacy-invoices guard fires here
  v_br := public.ledger_opening_branch(v_tenant, p_contact);

  -- customer → 1200, supplier → 2100, both → by sign (exactly like post_contacts_opening_entries)
  d1200 := (CASE WHEN c.type = 'customer' OR (c.type NOT IN ('customer', 'supplier') AND v_new > 0) THEN v_new ELSE 0 END)
         - (CASE WHEN c.type = 'customer' OR (c.type NOT IN ('customer', 'supplier') AND v_old > 0) THEN v_old ELSE 0 END);
  d2100 := (CASE WHEN c.type = 'supplier' OR (c.type NOT IN ('customer', 'supplier') AND v_new < 0) THEN v_new ELSE 0 END)
         - (CASE WHEN c.type = 'supplier' OR (c.type NOT IN ('customer', 'supplier') AND v_old < 0) THEN v_old ELSE 0 END);
  IF d1200 <> 0 THEN v_lines := v_lines || jsonb_build_object('account_code', '1200', 'debit', greatest(d1200, 0), 'credit', greatest(-d1200, 0), 'description', 'رصيد افتتاحي - ' || c.name); END IF;
  IF d2100 <> 0 THEN v_lines := v_lines || jsonb_build_object('account_code', '2100', 'debit', greatest(d2100, 0), 'credit', greatest(-d2100, 0), 'description', 'رصيد افتتاحي - ' || c.name); END IF;
  IF d1200 + d2100 <> 0 THEN v_lines := v_lines || jsonb_build_object('account_code', '3950', 'debit', greatest(-(d1200 + d2100), 0), 'credit', greatest(d1200 + d2100, 0), 'description', 'رصيد افتتاحي'); END IF;

  v_entry := public.post_journal(v_tenant, v_date, 'رصيد افتتاحي — أرصدة العملاء والموردين — ' || c.name, 'opening_balance',
                                 public.opening_section_key(v_tenant, 'contacts', v_br), v_lines);
  IF v_entry IS NULL AND jsonb_array_length(v_lines) >= 2 THEN RAISE EXCEPTION 'القيد ماتسجلش'; END IF;
  UPDATE public.journal_entries SET branch_id = v_br, created_by = v_uid WHERE id = v_entry;

  RETURN jsonb_build_object('changed', true, 'old', v_old, 'new', v_new, 'diff', v_new - v_old, 'entry', v_entry);
END
$f$;
REVOKE ALL ON FUNCTION public.set_contact_opening_balance(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_contact_opening_balance(uuid, numeric, text) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note)
VALUES ('set_contact_opening_balance', '0307', 'رصيد افتتاحي لحساب واحد — صلاحية contact_opening.update (المالك بيفتحها)')
ON CONFLICT DO NOTHING;

-- 3) the page re-save also reverses the one-time advance reclass of the entries it reverses
DO $mig$
DECLARE d text; old_s text; new_s text;
BEGIN
  d := pg_get_functiondef('public.post_opening_balances(date,jsonb,jsonb,jsonb)'::regprocedure);
  old_s := E'    UPDATE contacts SET opening_balance = 0 WHERE tenant_id = v_tenant AND opening_balance <> 0;';
  IF position(old_s in d) = 0 THEN RAISE EXCEPTION '0307: post_opening_balances text not found'; END IF;
  new_s := E'    -- 0307: the one-time reclass of the old advance accounts (1460 / 2150) belongs to the entries just reversed\n'
        || E'    FOR r IN SELECT e.id FROM journal_entries e\n'
        || E'              WHERE e.tenant_id = v_tenant AND e.source_type = ''opening_ca_reclass'' AND e.status = ''posted'' AND e.reversed_by IS NULL LOOP\n'
        || E'      IF public.reverse_opening_entry(r.id, ''عكس نقل المقدمات الافتتاحية'') IS NOT NULL THEN v_reversed := v_reversed + 1; END IF;\n'
        || E'    END LOOP;\n' || old_s;
  EXECUTE replace(d, old_s, new_s);
END
$mig$;
