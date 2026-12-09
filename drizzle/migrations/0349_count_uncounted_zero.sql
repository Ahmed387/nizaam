-- 0349 «الصنف اللي ما اتعدّش = صفر» (owner «طبق» 2026-12-09): the counter may send the count with items left empty; after two
-- confirmations on the screen (how many are empty → «متأكد من الكميات اللي دخلتها؟») they are sent as ZERO and marked
-- `not_counted`. The reviewer sees «ما اتعدّش — اتحسب صفر», a card / filter, and may put them back on the system quantity
-- («سيبهم على كمية النظام» → actual = system, difference 0, the approval changes nothing for them) or to zero again.
-- Sent back to the counter → the marked items are empty again. Nothing here moves stock; the approval does, as before.

ALTER TABLE public.inventory_session_items ADD COLUMN IF NOT EXISTS not_counted boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.trg_inventory_session_uncounted()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF OLD.status = 'counting' AND NEW.status = 'reviewing' THEN
    UPDATE public.inventory_session_items SET actual_quantity = 0, not_counted = true
     WHERE session_id = NEW.id AND actual_quantity IS NULL;
  ELSIF NEW.status = 'counting' AND OLD.status IN ('reviewing', 'pending_approval') THEN
    UPDATE public.inventory_session_items SET actual_quantity = NULL, not_counted = false
     WHERE session_id = NEW.id AND not_counted;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS inventory_session_uncounted ON public.inventory_sessions;
CREATE TRIGGER inventory_session_uncounted AFTER UPDATE OF status ON public.inventory_sessions
  FOR EACH ROW EXECUTE FUNCTION public.trg_inventory_session_uncounted();

-- the reviewer / the owner: the uncounted items stay on the system quantity ('keep') or count as zero ('zero')
CREATE OR REPLACE FUNCTION public.inventory_set_uncounted(p_session uuid, p_mode text, p_ids uuid[] DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE s public.inventory_sessions; n int;
BEGIN
  s := public.inv_count_session_for(p_session, 'stock_count.update');
  IF s.status NOT IN ('reviewing', 'pending_approval') THEN RAISE EXCEPTION 'الجرد ده مش في المراجعة'; END IF;
  IF p_mode NOT IN ('keep', 'zero') THEN RAISE EXCEPTION 'اختيار غير معروف'; END IF;
  UPDATE public.inventory_session_items
     SET actual_quantity = CASE WHEN p_mode = 'keep' THEN system_quantity ELSE 0 END, updated_at = now()
   WHERE session_id = p_session AND not_counted AND (p_ids IS NULL OR id = ANY (p_ids));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.trg_inventory_session_uncounted() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inventory_set_uncounted(uuid, text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_set_uncounted(uuid, text, uuid[]) TO authenticated;
INSERT INTO public.security_rpc_allowlist (function_name, added_in, note) VALUES
  ('inventory_set_uncounted', '0349', 'count review: items not counted stay on the system quantity or count as zero')
ON CONFLICT (function_name) DO NOTHING;
