-- 0348 (owner «طبق» 2026-12-09): «DELETE requires a WHERE clause» on «توزيع الأرقام». The API session runs with pg_safeupdate,
-- which refuses a DELETE with no WHERE — save_vessel_allocation (0311) and submit_vessel_count_split (0347) emptied their temp
-- table that way, so every save from the screen failed (a console dry-run does not load safeupdate, so it passed there).
-- Only these two functions had such a statement (checked 2026-12-09). Same work, with `WHERE true`.
DO $$
DECLARE d text; n text; f text; t text;
BEGIN
  FOR f, t IN VALUES ('public.save_vessel_allocation(uuid,text,jsonb,text,uuid,text,text)', '_va_in'),
                     ('public.submit_vessel_count_split(uuid,text,numeric,jsonb,text,date,text,uuid,text,time)', '_vcs_in') LOOP
    d := pg_get_functiondef(f::regprocedure);
    n := replace(d, 'DELETE FROM ' || t || ';', 'DELETE FROM ' || t || ' WHERE true;');
    IF n = d THEN RAISE EXCEPTION '0348: % not found in %', t, f; END IF;
    EXECUTE n;
  END LOOP;
END $$;
