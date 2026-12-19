-- 0422 (owner 2026-12-19 «قائمة اسعار الشركات مش ظاهرة عند محمد طه مع ان انا فاتحله اظهر … اللى عطيتة صلاحية تشتغل عندة»):
-- whoever has «الفروع والمخزون ← قائمة الأسعار» (admin_catalog_pricelist.view — opened from settings or from
-- «افتح الصفحة وظبطها» on المخزون ← «قائمة اسعار الشركات») READS the company price lists. Until now the items were
-- readable only by owner / admin / accountant / viewer, so a branch manager given the permission saw an empty list.
-- Writing stays owner / admin (pli_write / pls_write unchanged). Additive only: nobody loses a row.
-- my_has_permission, never has_permission: authenticated has no EXECUTE on has_permission / perm_resolve, and a policy
-- calling it fails every read of the table for everyone (caught on the first try 2026-12-19, fixed within a minute).
-- APPLIED 2026-12-19. Checked as محمد طه (branch manager + the permission): 225 items / 5 lists; a cashier: 0, no error.

DROP POLICY IF EXISTS pli_read_by_permission ON public.price_list_items;
CREATE POLICY pli_read_by_permission ON public.price_list_items
  FOR SELECT TO authenticated
  USING (
    tenant_id = (SELECT public.current_tenant_id())
    AND (SELECT public.my_has_permission('admin_catalog_pricelist.view'))
  );
