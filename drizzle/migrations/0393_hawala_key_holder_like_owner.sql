-- 0393 (owner 2026-12-16 «اللي اعطيه الصلاحية … تظهرله كل حاجة زى المالك»، then «طبّق من غير التنفيذ الفوري» / «في الفرع
-- بتاعوا يعمل الحوالة وكدا كدا بتروح للفرع التانى وينتظر موافقته»): whoever holds `contact_transfer.create` SEES the
-- account's balance in every branch where that key is open for him (a per-branch «مقفول» row closes that branch), like the
-- owner — contact_side_balances refused a branch he is not a member of. Nothing else changes: the hawala is still made from
-- his own branch, and a request between two branches always waits for the other branch's approval (only the owner's runs
-- at once). `create_contact_transfer_x` is NOT touched.

CREATE OR REPLACE FUNCTION public.contact_transfer_branch_balances(p_contact uuid)
RETURNS TABLE(branch_id uuid, customer_balance numeric, supplier_balance numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
#variable_conflict use_column
DECLARE v_uid uuid := auth.uid(); v_t uuid := public.current_tenant_id(); v_all boolean; v_c boolean; v_s boolean;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.contacts c WHERE c.id = p_contact AND c.tenant_id = v_t) THEN RETURN; END IF;
  IF public.hidden_ref(p_contact) AND NOT public.hidden_none_for_me() THEN RETURN; END IF;
  v_all := public.is_owner(v_uid) OR public.is_admin(v_uid) OR public.is_super_admin(v_uid);
  v_c := public.ledger_can_see_side('customer');
  v_s := public.ledger_can_see_side('supplier');
  RETURN QUERY
  SELECT b.id,
         CASE WHEN v_c THEN coalesce((SELECT sb.balance FROM public.ledger_side_balances(v_t, b.id, p_contact) sb WHERE sb.side = 'customer'), 0) END,
         CASE WHEN v_s THEN coalesce((SELECT sb.balance FROM public.ledger_side_balances(v_t, b.id, p_contact) sb WHERE sb.side = 'supplier'), 0) END
    FROM public.branches b
   WHERE b.tenant_id = v_t AND NOT coalesce(b.is_system, false)
     AND (v_all OR public.user_reads_branch(v_uid, b.id) OR public.perm_resolve(v_uid, 'contact_transfer.create', b.id));
END $f$;
REVOKE ALL ON FUNCTION public.contact_transfer_branch_balances(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contact_transfer_branch_balances(uuid) TO authenticated;
