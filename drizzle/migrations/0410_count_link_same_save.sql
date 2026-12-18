-- 0410 «الربط في نفس العملية» (spec stocktake-review §3.3 ب, owner «أبدأ» 2026-12-18): a document opened from «⋮ إجراءات» on
-- «مراجعة الفروقات» is linked to its count line INSIDE the transaction that saves it, so a document can no longer be saved
-- while its link fails (0353 linked it in a second call after the save; a failure only showed a warning).
--   1) the screen «arms» the link just before saving: `count_link_arm(item, kind)` — same checks as the link itself
--      (`stock_count.update` on the count's branch, the count under review); one arm per user and kind, good for 2 minutes (the save follows at once).
--   2) a deferred trigger on the new document (invoices / shipments / returns / purchase_returns / stock_transfers) finds the
--      user's arm of that kind at COMMIT (the lines exist by then) and, when the document holds the count's item, calls
--      `inventory_item_link_doc` — a failure rolls the whole save back with «لم يُحفظ المستند: تعذّر ربطه بسطر الجرد — …».
--      A document without the item leaves the arm alone (the user removed it from the screen: nothing to link).
--   3) the screen's old link call after the save stays as the fallback (offline sale, database without 0410) and reads
--      «مربوط بالسطر من قبل» as done.
-- No document RPC changes; nothing happens for a save with no arm.

CREATE TABLE IF NOT EXISTS public.count_link_arms (
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('sale', 'purchase', 'sale_return', 'purchase_return', 'transfer_out')),
  item_id uuid NOT NULL REFERENCES public.inventory_session_items(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind)
);
ALTER TABLE public.count_link_arms ENABLE ROW LEVEL SECURITY;   -- no policy: only server functions touch it
REVOKE ALL ON public.count_link_arms FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.count_link_arm(p_item uuid, p_kind text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE i record; s public.inventory_sessions;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF p_kind NOT IN ('sale', 'purchase', 'sale_return', 'purchase_return', 'transfer_out') THEN RAISE EXCEPTION 'نوع مستند غير معروف'; END IF;
  SELECT id, session_id INTO i FROM inventory_session_items WHERE id = p_item;
  IF i.id IS NULL THEN RAISE EXCEPTION 'سطر الجرد غير موجود'; END IF;
  s := public.inv_count_session_for(i.session_id, 'stock_count.update');
  IF s.status NOT IN ('reviewing', 'pending_approval') THEN RAISE EXCEPTION 'هذا الجرد ليس في المراجعة'; END IF;
  DELETE FROM count_link_arms WHERE created_at < now() - interval '1 day';
  INSERT INTO count_link_arms (user_id, kind, item_id) VALUES (auth.uid(), p_kind, p_item)
  ON CONFLICT (user_id, kind) DO UPDATE SET item_id = EXCLUDED.item_id, created_at = now();
  RETURN jsonb_build_object('item', p_item, 'kind', p_kind);
END $function$;
REVOKE ALL ON FUNCTION public.count_link_arm(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_link_arm(uuid, text) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('count_link_arm', '0410', 'مراجعة الفروقات: ربط المستند بسطر الجرد في نفس عملية حفظه')
ON CONFLICT (function_name) DO NOTHING;

-- the deferred link: TG_ARGV[0] = the kind of the table's documents
CREATE OR REPLACE FUNCTION public._count_link_armed_doc()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_uid uuid := auth.uid(); a record; v_kind text := TG_ARGV[0]; v_doc uuid; v_eff numeric;
BEGIN
  IF v_uid IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO a FROM count_link_arms WHERE user_id = v_uid AND kind = v_kind AND created_at > now() - interval '2 minutes';
  IF a.item_id IS NULL THEN RETURN NULL; END IF;
  v_doc := coalesce((to_jsonb(NEW)->>'group_id')::uuid, NEW.id);
  IF EXISTS (SELECT 1 FROM inventory_item_doc_links WHERE item_id = a.item_id AND kind = v_kind AND doc_id = v_doc) THEN RETURN NULL; END IF;
  SELECT x.effect INTO v_eff FROM public._inv_item_docs(a.item_id) x WHERE x.kind = v_kind AND x.doc_id = v_doc;
  IF coalesce(v_eff, 0) = 0 THEN RETURN NULL; END IF;   -- the document does not hold the count's item
  DELETE FROM count_link_arms WHERE user_id = v_uid AND kind = v_kind;
  BEGIN
    PERFORM public.inventory_item_link_doc(a.item_id, v_kind, v_doc);
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'لم يُحفظ المستند: تعذّر ربطه بسطر الجرد — %', SQLERRM;
  END;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public._count_link_armed_doc() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zz_count_link_armed ON public.invoices;
CREATE CONSTRAINT TRIGGER zz_count_link_armed AFTER INSERT ON public.invoices
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public._count_link_armed_doc('sale');
DROP TRIGGER IF EXISTS zz_count_link_armed ON public.shipments;
CREATE CONSTRAINT TRIGGER zz_count_link_armed AFTER INSERT ON public.shipments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public._count_link_armed_doc('purchase');
DROP TRIGGER IF EXISTS zz_count_link_armed ON public.returns;
CREATE CONSTRAINT TRIGGER zz_count_link_armed AFTER INSERT ON public.returns
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public._count_link_armed_doc('sale_return');
DROP TRIGGER IF EXISTS zz_count_link_armed ON public.purchase_returns;
CREATE CONSTRAINT TRIGGER zz_count_link_armed AFTER INSERT ON public.purchase_returns
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public._count_link_armed_doc('purchase_return');
DROP TRIGGER IF EXISTS zz_count_link_armed ON public.stock_transfers;
CREATE CONSTRAINT TRIGGER zz_count_link_armed AFTER INSERT ON public.stock_transfers
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public._count_link_armed_doc('transfer_out');
