-- 0351 «تنبيه الوردية المفتوحة» (owner «طبق» 2026-12-09): per branch the owner switches the «وردية مفتوحة من فترة طويلة» banner
-- on / off and sets how often it comes back after «تأجيل» (minutes). «يظهر بعد كام ساعة» stays `reminder_hours`.
-- The other alerts (close time near / passed, auto-close soon) are not touched.
ALTER TABLE public.branch_schedules
  ADD COLUMN IF NOT EXISTS long_alert_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS long_alert_repeat_minutes integer NOT NULL DEFAULT 15;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'branch_schedules_long_alert_repeat_chk') THEN
    ALTER TABLE public.branch_schedules ADD CONSTRAINT branch_schedules_long_alert_repeat_chk
      CHECK (long_alert_repeat_minutes BETWEEN 5 AND 1440);
  END IF;
END $$;
