-- 0371 (owner «نفذ» 2026-12-11, «مع اقتراحك تمام بالإعداد»): every recording window shows «راجع قبل التنفيذ» before it
-- saves. The company owner may let ONE employee skip that page (per branch or every branch) with the key
-- `review_skip.create` (card «المراجعة قبل التنفيذ» in the permissions screen). It is owner-granted like 0330 / 0333:
-- only the employee's own rule counts and only the owner writes / copies it. Nothing here moves money, documents
-- or books — the page itself is drawn by the screens; the key only decides whether it shows.
DO $$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.perm_resolve(uuid, text, uuid)'::regprocedure);
  IF position('review_skip' IN d) = 0 THEN
    n := replace(d, $s$|contact_transfer\.(create|update))$' THEN$s$, $s$|contact_transfer\.(create|update)|review_skip\.create)$' THEN$s$);
    IF n = d THEN RAISE EXCEPTION '0371: perm_resolve not the expected version'; END IF;
    EXECUTE n;
  END IF;
  FOREACH d IN ARRAY ARRAY[pg_get_functiondef('public.save_user_permissions(uuid, jsonb)'::regprocedure),
                          pg_get_functiondef('public.copy_user_permissions(uuid, uuid, boolean, boolean)'::regprocedure)] LOOP
    IF position('review_skip' IN d) > 0 THEN CONTINUE; END IF;
    n := replace(d, $s$|contact_transfer\.)'$s$, $s$|contact_transfer\.|review_skip\.)'$s$);
    IF n = d THEN RAISE EXCEPTION '0371: save / copy_user_permissions not the expected version'; END IF;
    EXECUTE n;
  END LOOP;
END $$;
