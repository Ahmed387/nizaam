-- 0350: the messages of 0347 / 0349 that reach the screen, in standard Arabic (owner rule: what users see is fusha).
-- Text only — no logic changes. Each replacement must be found, or the migration stops.
DO $$
DECLARE d text; n text; f text; pairs text[][]; i int;
BEGIN
  FOR f, pairs IN VALUES
    ('public.vessel_count_numbers(uuid,text,date,time)', ARRAY[
       ARRAY['مش مسموحلك تعمل تسوية الوعاء في الفرع ده', 'ليس لديك صلاحية تسوية الوعاء في هذا الفرع']]),
    ('public.submit_vessel_count_split(uuid,text,numeric,jsonb,text,date,text,uuid,text,time)', ARRAY[
       ARRAY['الفرع مش موجود', 'الفرع غير موجود'],
       ARRAY['النقدية مالهاش أرقام — سجّل التسوية العادية', 'النقدية ليس لها أرقام — سجّل التسوية العادية'],
       ARRAY['الوعاء ده مالوش أرقام — سجّل التسوية العادية', 'هذا الوعاء ليس له أرقام — سجّل التسوية العادية'],
       ARRAY['اكتب الأموال الفعلية (صفر أو أكتر)', 'اكتب الأموال الفعلية (صفر أو أكثر)'],
       ARRAY['كل رقم مكتوب لازم يكون له رصيد (صفر أو أكتر)', 'كل رقم مكتوب يجب أن يكون له رصيد (صفر أو أكثر)'],
       ARRAY['فيه رقم مش تبع الوعاء ده', 'يوجد رقم لا يتبع هذا الوعاء'],
       ARRAY['رصيد الرقم % بالسالب — اكتب رصيده الحقيقي', 'رصيد الرقم % سالب — اكتب رصيده الفعلي'],
       ARRAY['''متبقي ''', '''يتبقى ''']]),
    ('public.inventory_set_uncounted(uuid,text,uuid[])', ARRAY[
       ARRAY['الجرد ده مش في المراجعة', 'هذا الجرد ليس في المراجعة']])
  LOOP
    d := pg_get_functiondef(f::regprocedure); n := d;
    FOR i IN 1 .. array_length(pairs, 1) LOOP
      IF position(pairs[i][1] IN n) = 0 THEN RAISE EXCEPTION '0350: «%» not found in %', pairs[i][1], f; END IF;
      n := replace(n, pairs[i][1], pairs[i][2]);
    END LOOP;
    EXECUTE n;
  END LOOP;
END $$;
