-- 0346 «الأسباب الشائعة» (owner «طبق» 2026-12-09 17:31; «بعدّلها انا فقط»): per company, three lists — reasons for an EDIT,
-- a CANCEL and a REJECT — shown as one-click chips under every reason box. No row = the app's built-in list.
-- Read by everyone in the company; written only by the company owner through set_common_reasons.
CREATE TABLE IF NOT EXISTS public.common_reasons (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('edit', 'cancel', 'reject')),
  reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kind)
);
ALTER TABLE public.common_reasons ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.common_reasons FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.common_reasons TO authenticated;
DROP POLICY IF EXISTS common_reasons_read ON public.common_reasons;
CREATE POLICY common_reasons_read ON public.common_reasons FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_tenant_id()));

CREATE OR REPLACE FUNCTION public.set_common_reasons(p_kind text, p_reasons jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_t uuid := public.current_tenant_id(); v_list jsonb;
BEGIN
  IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'الأسباب الشائعة يعدّلها صاحب الشركة فقط' USING ERRCODE = '42501'; END IF;
  IF p_kind NOT IN ('edit', 'cancel', 'reject') THEN RAISE EXCEPTION 'نوع القائمة غير معروف'; END IF;
  IF jsonb_typeof(COALESCE(p_reasons, '[]'::jsonb)) <> 'array' THEN RAISE EXCEPTION 'القائمة غير صحيحة'; END IF;
  SELECT COALESCE(jsonb_agg(r ORDER BY ord), '[]'::jsonb) INTO v_list
    FROM (SELECT DISTINCT ON (btrim(x.value)) btrim(x.value) AS r, x.ord
            FROM jsonb_array_elements_text(COALESCE(p_reasons, '[]'::jsonb)) WITH ORDINALITY AS x(value, ord)
           WHERE btrim(x.value) <> ''
           ORDER BY btrim(x.value), x.ord) z;
  IF jsonb_array_length(v_list) > 20 THEN RAISE EXCEPTION 'أقصى عدد 20 سبباً في القائمة'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_list) r WHERE length(r) > 60) THEN RAISE EXCEPTION 'السبب لا يزيد عن 60 حرفاً'; END IF;
  INSERT INTO public.common_reasons (tenant_id, kind, reasons, updated_by) VALUES (v_t, p_kind, v_list, auth.uid())
  ON CONFLICT (tenant_id, kind) DO UPDATE SET reasons = EXCLUDED.reasons, updated_by = EXCLUDED.updated_by, updated_at = now();
  RETURN v_list;
END $function$;
REVOKE ALL ON FUNCTION public.set_common_reasons(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_common_reasons(text, jsonb) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('set_common_reasons', '0346', 'owner: the company''s common edit / cancel / reject reasons')
ON CONFLICT (function_name) DO NOTHING;
