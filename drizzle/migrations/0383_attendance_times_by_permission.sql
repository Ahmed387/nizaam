-- 0383 (owner 2026-12-13 «من له الصلاحية»): «من … إلى …» on «حضور اليوم» is typed by the owner / general manager AND by
-- whoever has «الحضور ← يعدّل» (attendance.update) in that branch — not «يضيف», which every cashier has to clock himself in. guard_attendance_times let only the
-- owner / admin / supervisor change an arrival or leaving time already recorded; a branch manager allowed to edit
-- attendance got «الحضور اتسجل قبل كده — تعديل وقت الحضور للمدير أو المالك بس». The employee himself still cannot rewrite
-- a time once it is recorded (no attendance key = no change), and a leaving time before the arrival is still refused.
DO $$
DECLARE d text; d0 text;
BEGIN
  d := pg_get_functiondef('public.guard_attendance_times()'::regprocedure); d0 := d;
  d := replace(d, $a$               OR public.has_role(auth.uid(),'supervisor');$a$, $b$               OR public.has_role(auth.uid(),'supervisor')
               -- 0383: whoever may edit attendance in this branch
               OR COALESCE(public.perm_resolve(auth.uid(), 'attendance.update', NEW.branch_id), false);$b$);
  IF d = d0 THEN RAISE EXCEPTION '0383: guard_attendance_times text not found'; END IF;
  EXECUTE d;
END $$;
