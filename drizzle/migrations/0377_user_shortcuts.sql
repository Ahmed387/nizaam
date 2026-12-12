-- 0377 «صفحاتي المفضلة» in the side tab (owner 2026-12-12 «في اللسان دة اضيف اختيارات تاني … اختيار + ادوس عليه واضيف اللي عاوزة»،
-- «نفذ و لكل المستخدمين (علي حسب رغبتهم)»): every user keeps his OWN list of pages (a page address with its tab), at most 8.
-- A shortcut is only an address: opening it goes through the page's own permission as any link does.

CREATE TABLE IF NOT EXISTS public.user_shortcuts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL DEFAULT public.current_tenant_id() REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL DEFAULT auth.uid(),
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 80),
  hint text CHECK (hint IS NULL OR char_length(hint) <= 80),
  path text NOT NULL CHECK (char_length(path) <= 300 AND path ~ '^/[^/\s][^\s]*$'),
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, path)
);
ALTER TABLE public.user_shortcuts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS own_shortcuts ON public.user_shortcuts;
CREATE POLICY own_shortcuts ON public.user_shortcuts FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()) AND tenant_id = (SELECT public.current_tenant_id()))
  WITH CHECK (user_id = (SELECT auth.uid()) AND tenant_id = (SELECT public.current_tenant_id()));
DROP POLICY IF EXISTS suspended_block_write ON public.user_shortcuts;
CREATE POLICY suspended_block_write ON public.user_shortcuts AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.is_super_admin((SELECT auth.uid()))) OR NOT (SELECT public.current_tenant_is_suspended()))
  WITH CHECK ((SELECT public.is_super_admin((SELECT auth.uid()))) OR NOT (SELECT public.current_tenant_is_suspended()));

REVOKE ALL ON public.user_shortcuts FROM PUBLIC, anon;
GRANT SELECT, INSERT, DELETE ON public.user_shortcuts TO authenticated;

-- the three doors run with the caller's own rights (RLS = his rows only)
CREATE OR REPLACE FUNCTION public.my_shortcuts()
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public' AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'label', s.label, 'hint', s.hint, 'path', s.path) ORDER BY s.sort, s.created_at), '[]'::jsonb)
    FROM user_shortcuts s WHERE s.user_id = auth.uid();
$function$;

CREATE OR REPLACE FUNCTION public.my_shortcut_add(p_label text, p_path text, p_hint text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE v_n int; v_sort int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF EXISTS (SELECT 1 FROM user_shortcuts WHERE user_id = auth.uid() AND path = p_path) THEN RETURN public.my_shortcuts(); END IF;
  SELECT count(*), coalesce(max(sort), 0) + 1 INTO v_n, v_sort FROM user_shortcuts WHERE user_id = auth.uid();
  IF v_n >= 8 THEN RAISE EXCEPTION 'الحد الأقصى 8 صفحات في المفضلة — احذف صفحة أولاً'; END IF;
  INSERT INTO user_shortcuts (label, hint, path, sort)
  VALUES (left(btrim(p_label), 80), nullif(left(btrim(coalesce(p_hint, '')), 80), ''), p_path, v_sort);
  RETURN public.my_shortcuts();
END $function$;

CREATE OR REPLACE FUNCTION public.my_shortcut_remove(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'public' AS $function$
BEGIN
  DELETE FROM user_shortcuts WHERE id = p_id AND user_id = auth.uid();
  RETURN public.my_shortcuts();
END $function$;

REVOKE ALL ON FUNCTION public.my_shortcuts(), public.my_shortcut_add(text, text, text), public.my_shortcut_remove(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_shortcuts(), public.my_shortcut_add(text, text, text), public.my_shortcut_remove(uuid) TO authenticated;
