-- 0373 «تحديث بالحالي» (owner «طبق» 2026-12-12): a count that is not approved yet takes the CURRENT stock of its branch into
-- the «النظام» column, for that branch only. The counted numbers never change; nothing moves in stock or money (approval
-- still does that). p_apply = false → the preview (each item: before → after); true → saved, with who / when on the count
-- and every old number kept in `inventory_count_refreshes`.
ALTER TABLE public.inventory_sessions ADD COLUMN IF NOT EXISTS system_refreshed_at timestamptz;
ALTER TABLE public.inventory_sessions ADD COLUMN IF NOT EXISTS system_refreshed_by uuid;

CREATE TABLE IF NOT EXISTS public.inventory_count_refreshes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  session_id uuid NOT NULL REFERENCES public.inventory_sessions(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  changes jsonb NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.inventory_count_refreshes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS icr_read ON public.inventory_count_refreshes;
CREATE POLICY icr_read ON public.inventory_count_refreshes FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.current_tenant_id()) AND branch_id = ANY ((SELECT public.my_branch_ids())::uuid[]));
REVOKE INSERT, UPDATE, DELETE ON public.inventory_count_refreshes FROM anon, authenticated;
GRANT SELECT ON public.inventory_count_refreshes TO authenticated;

CREATE OR REPLACE FUNCTION public.count_refresh_system(p_session uuid, p_apply boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s public.inventory_sessions; v_changes jsonb; n int;
BEGIN
  s := public.inv_count_session_for(p_session, 'stock_count.create');
  IF s.status IN ('approved', 'cancelled') THEN RAISE EXCEPTION 'هذا الجرد معتمد أو ملغي — لا يتغير'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'code', i.product_code, 'name', i.product_name,
           'before', i.system_quantity, 'after', p.quantity, 'actual', i.actual_quantity) ORDER BY i.product_name), '[]'::jsonb)
    INTO v_changes
    FROM public.inventory_session_items i JOIN public.products p ON p.id = i.product_id
   WHERE i.session_id = s.id AND i.system_quantity IS DISTINCT FROM p.quantity;
  IF NOT p_apply THEN
    RETURN jsonb_build_object('changes', v_changes, 'count', jsonb_array_length(v_changes),
      'refreshed_at', s.system_refreshed_at, 'refreshed_by', (SELECT name FROM public.profiles WHERE id = s.system_refreshed_by));
  END IF;
  UPDATE public.inventory_session_items i
     SET system_quantity = p.quantity, updated_at = now()
    FROM public.products p
   WHERE p.id = i.product_id AND i.session_id = s.id AND i.system_quantity IS DISTINCT FROM p.quantity;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE public.inventory_sessions SET system_refreshed_at = now(), system_refreshed_by = auth.uid() WHERE id = s.id;
  IF n > 0 THEN
    INSERT INTO public.inventory_count_refreshes (tenant_id, session_id, branch_id, changes, created_by)
    VALUES (s.tenant_id, s.id, s.branch_id, v_changes, auth.uid());
  END IF;
  RETURN jsonb_build_object('changes', v_changes, 'count', n, 'refreshed_at', now());
END $function$;
REVOKE ALL ON FUNCTION public.count_refresh_system(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_refresh_system(uuid, boolean) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('count_refresh_system', '0373', '«تحديث بالحالي»: a not-approved count takes the current stock as its system column')
ON CONFLICT (function_name) DO NOTHING;
