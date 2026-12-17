-- 0400 (owner 2026-12-17 «رقم المرتجع نفسه يفضل زي ما هو في التعديل»): an edited sale / purchase return keeps its number.
-- The edit still re-issues the document (0399 keeps its money vouchers in place); now the re-issued return takes the OLD
-- number, and the cancelled copy that stays behind for history is renamed «<number>/1», «/2» … (shown only with cancelled
-- returns). No sequence number is used up by an edit.

CREATE OR REPLACE FUNCTION public.next_sale_return_number()
 RETURNS text LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE v text := coalesce(current_setting('app.return_keep_number', true), '');
BEGIN
  IF v <> '' THEN PERFORM set_config('app.return_keep_number', '', true); RETURN v; END IF;   -- 0400: an edit keeps its number
  RETURN 'SR' || LPAD(nextval('public.sale_return_seq')::TEXT, 5, '0');
END $function$;

CREATE OR REPLACE FUNCTION public.next_purchase_return_number()
 RETURNS text LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE v text := coalesce(current_setting('app.return_keep_number', true), '');
BEGIN
  IF v <> '' THEN PERFORM set_config('app.return_keep_number', '', true); RETURN v; END IF;   -- 0400: an edit keeps its number
  RETURN 'PR' || LPAD(nextval('public.purchase_return_seq')::TEXT, 5, '0');
END $function$;

-- the cancelled copy gives its number to the re-issued return
CREATE OR REPLACE FUNCTION public._return_hand_number(p_kind text, p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_num text; v_n int;
BEGIN
  IF p_kind = 'sale_return' THEN
    SELECT return_number INTO v_num FROM public.returns WHERE id = p_id;
    IF coalesce(v_num, '') = '' THEN RETURN; END IF;
    SELECT count(*) + 1 INTO v_n FROM public.returns WHERE return_number LIKE v_num || '/%';
    UPDATE public.returns SET return_number = v_num || '/' || v_n WHERE id = p_id;
  ELSE
    SELECT return_number INTO v_num FROM public.purchase_returns WHERE id = p_id;
    IF coalesce(v_num, '') = '' THEN RETURN; END IF;
    SELECT count(*) + 1 INTO v_n FROM public.purchase_returns WHERE return_number LIKE v_num || '/%';
    UPDATE public.purchase_returns SET return_number = v_num || '/' || v_n WHERE id = p_id;
  END IF;
  PERFORM set_config('app.return_keep_number', v_num, true);
END $f$;
REVOKE ALL ON FUNCTION public._return_hand_number(text, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION pg_temp.p0400(p_sig text, p_old text, p_new text)
 RETURNS void LANGUAGE plpgsql AS $p$
DECLARE d text; c int;
BEGIN
  d := pg_get_functiondef(p_sig::regprocedure);
  c := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
  IF c <> 1 THEN RAISE EXCEPTION '0400: % — النص موجود % مرة', p_sig, c; END IF;
  EXECUTE replace(d, p_old, p_new);
END $p$;

SELECT pg_temp.p0400('public.edit_sale_return(uuid,text,text,text,text,text,text,jsonb,text,numeric)',
  $a$  v_new := public.register_sale_return_full($a$,
  $b$  PERFORM public._return_hand_number('sale_return', _return_id);   -- 0400: same number
  v_new := public.register_sale_return_full($b$);
SELECT pg_temp.p0400('public.edit_purchase_return(uuid,text,jsonb,jsonb)',
  $a$  v_new := public.create_purchase_return(v_header, p_items);$a$,
  $b$  PERFORM public._return_hand_number('purchase_return', _return_id);   -- 0400: same number
  v_new := public.create_purchase_return(v_header, p_items);
  PERFORM set_config('app.return_keep_number', '', true);$b$);
SELECT pg_temp.p0400('public.edit_sale_return(uuid,text,text,text,text,text,text,jsonb,text,numeric)',
  $a$  v_new_id := (v_new->>'id')::uuid;$a$,
  $b$  v_new_id := (v_new->>'id')::uuid;
  PERFORM set_config('app.return_keep_number', '', true);$b$);
