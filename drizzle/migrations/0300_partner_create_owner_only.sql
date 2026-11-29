-- 0300 — «إنشاء الشريك للمالك بس ويتسجل في سجل العمليات» (owner 2026-11-29): `save_partner` adds a NEW partner only
-- for the company owner (changing an existing partner's answers stays owner / admin), and every new partner writes one
-- audit row (action partner_create, entity equity_partners, the kind and the employee it is linked to).
-- Patched in place from pg_get_functiondef (raises if the text is not found).
DO $p$
DECLARE d text := pg_get_functiondef('public.save_partner(jsonb)'::regprocedure); n text;
  a text := $a$  IF NOT (public.is_owner(auth.uid()) OR public.is_admin(auth.uid())) THEN RAISE EXCEPTION 'للمالك أو المدير بس' USING ERRCODE = '42501'; END IF;$a$;
  b text := $b$    RETURNING id INTO v_id;$b$;
BEGIN
  IF position(a IN d) = 0 OR position(b IN d) = 0 THEN RAISE EXCEPTION '0300: save_partner text not found'; END IF;
  n := replace(d, a, a || $x$
  IF v_id IS NULL AND NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'إضافة شريك جديد للمالك بس' USING ERRCODE = '42501'; END IF;$x$);
  n := replace(n, b, b || $y$
    INSERT INTO public.audit_log (user_id, user_name, action, entity, entity_id, details, tenant_id, source)
    VALUES (auth.uid(), (SELECT name FROM public.profiles WHERE id = auth.uid()), 'partner_create', 'equity_partners', v_id::text,
            jsonb_build_object('name', v_name, 'role_kind', v_kind, 'employee_id', v_emp), v_t, 'server');$y$);
  EXECUTE n;
END $p$;
