-- 0309 — The nightly backup goes to the company owner's Google Drive (owner 2026-11-30 «النسخة الاحتياطية تترفع على
-- Google drive الاونر … رفعت يوم 1.10 عاوز بعد اسبوع يتم مسح النسخة دي»، «الربط سهل على العميل من خطوة واحدة»،
-- «لاي شركة موجوده»، «نفذ»).
--
-- * ONE Google OAuth app for the platform (function secrets GOOGLE_OAUTH_CLIENT_ID / _SECRET, set once by the platform
--   owner). Each company's owner presses «اربط Google Drive» → Google's consent screen → edge function `drive-connect`
--   keeps the company's refresh token in `backup_drive_tokens` (service role only — never readable from a browser;
--   `backup_settings` is readable by the owner, so the token never sits there) and makes the folder
--   «Nizam — <company>» in HIS Drive. Scope drive.file: the app sees only what it created.
-- * After every successful backup (nightly or «تشغيل الآن») cron «nizam-drive-sync» (every 5 min, cheap when idle)
--   calls edge function `backup-to-drive` for each backup not on Drive yet: a sub-folder «nizam-backup-<stamp>» with
--   every file of the backup folder, then the Supabase copy is DELETED (no copy kept there — owner) and Drive folders
--   older than `drive_keep_days` (7) are deleted. A failed upload keeps the Supabase copy, writes `last_error`, and
--   `background_jobs_status` reports it → `notify_job_failures` alerts the owner / admins (0234).
-- * The old Lovable-gateway sync (stopped on 2026-09-11 when the nightly backup moved to folders, 0152) is retired:
--   companies that had it must press «اربط Google Drive» once.
-- No business table is written.

CREATE OR REPLACE FUNCTION pg_temp.rep(p_fn regprocedure, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $r$
DECLARE d text := pg_get_functiondef(p_fn);
BEGIN
  IF position(p_old IN d) = 0 THEN RAISE EXCEPTION 'anchor not found in %: %', p_fn, left(p_old, 80); END IF;
  EXECUTE replace(d, p_old, p_new);
END $r$;

-- ---------------------------------------------------------------- tables
CREATE TABLE IF NOT EXISTS public.backup_drive_tokens (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  refresh_token text NOT NULL,
  google_email text,
  connected_at timestamptz NOT NULL DEFAULT now(),
  connected_by uuid
);
ALTER TABLE public.backup_drive_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.backup_drive_tokens FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.drive_oauth_states (
  state text PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  return_url text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.drive_oauth_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.drive_oauth_states FROM anon, authenticated;

ALTER TABLE public.backup_settings ADD COLUMN IF NOT EXISTS drive_email text;
ALTER TABLE public.backup_settings ADD COLUMN IF NOT EXISTS drive_connected_at timestamptz;
ALTER TABLE public.backup_settings ADD COLUMN IF NOT EXISTS drive_keep_days int NOT NULL DEFAULT 7;
DO $c$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'backup_settings_keep_days_chk') THEN
    ALTER TABLE public.backup_settings ADD CONSTRAINT backup_settings_keep_days_chk CHECK (drive_keep_days BETWEEN 1 AND 60);
  END IF;
END $c$;

ALTER TABLE public.system_backups ADD COLUMN IF NOT EXISTS drive_folder_id text;
ALTER TABLE public.system_backups ADD COLUMN IF NOT EXISTS drive_uploaded_at timestamptz;
ALTER TABLE public.system_backups ADD COLUMN IF NOT EXISTS drive_tries int NOT NULL DEFAULT 0;
ALTER TABLE public.system_backups ADD COLUMN IF NOT EXISTS drive_sent_at timestamptz;
ALTER TABLE public.system_backups ADD COLUMN IF NOT EXISTS drive_error text;
ALTER TABLE public.system_backups ADD COLUMN IF NOT EXISTS storage_deleted_at timestamptz;

-- the old gateway link no longer works: switch it off, ask for the new one-step link, never keep a token here
UPDATE public.backup_settings
   SET drive_connected = false, refresh_token_encrypted = NULL, drive_file_id = NULL,
       last_error = 'طريقة الربط اتغيرت — دوس «اربط Google Drive» مرة واحدة'
 WHERE drive_connected OR refresh_token_encrypted IS NOT NULL;
UPDATE public.backup_settings SET refresh_token_encrypted = NULL WHERE refresh_token_encrypted IS NOT NULL;

INSERT INTO public.system_cron_tokens (name, token)
SELECT 'backup-to-drive', encode(extensions.gen_random_bytes(32), 'hex')
WHERE NOT EXISTS (SELECT 1 FROM public.system_cron_tokens WHERE name = 'backup-to-drive');

-- ---------------------------------------------------------------- the 5-minute driver
-- A backup waits for Drive while: success, still on Supabase, not uploaded, company linked, < 3 days old, < 6 tries.
-- One call at a time per backup (re-sent after 10 min: an upload that ran out of time continues where it stopped).
CREATE OR REPLACE FUNCTION public.nizam_drive_tick() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE b record; n int := 0;
BEGIN
  DELETE FROM public.drive_oauth_states WHERE created_at < now() - interval '1 hour';
  FOR b IN
    SELECT sb.id, sb.tenant_id FROM public.system_backups sb
      JOIN public.backup_settings s ON s.tenant_id = sb.tenant_id AND s.drive_connected
      JOIN public.backup_drive_tokens t ON t.tenant_id = sb.tenant_id
     WHERE sb.status = 'success' AND sb.drive_uploaded_at IS NULL AND sb.storage_deleted_at IS NULL
       AND sb.storage_path LIKE '%/' AND sb.created_at > now() - interval '3 days' AND sb.drive_tries < 6
       AND (sb.drive_sent_at IS NULL OR sb.drive_sent_at < now() - interval '10 minutes')
     ORDER BY sb.created_at
     LIMIT 2
  LOOP
    UPDATE public.system_backups
       SET drive_tries = drive_tries + 1, drive_sent_at = now()
     WHERE id = b.id;
    PERFORM public.nizam_cron_call('backup-to-drive', jsonb_build_object('backup_id', b.id, 'tenant_id', b.tenant_id));
    n := n + 1;
  END LOOP;
  RETURN n;
END $f$;
REVOKE ALL ON FUNCTION public.nizam_drive_tick() FROM PUBLIC, anon, authenticated;

SELECT cron.schedule('nizam-drive-sync', '*/5 * * * *', $$SELECT public.nizam_drive_tick()$$);

-- ---------------------------------------------------------------- «مهام أوتوماتيك وقفت» (0234) knows the new job
SELECT pg_temp.rep('public.background_jobs_status__all(uuid)'::regprocedure,
  $$('job-failure-alerts',         'تنبيهات المهام الأوتوماتيك',         'هتتعاد لوحدها بعد ربع ساعة')$$,
  $$('job-failure-alerts',         'تنبيهات المهام الأوتوماتيك',         'هتتعاد لوحدها بعد ربع ساعة'),
    ('nizam-drive-sync',           'رفع النسخة على Google Drive',         'هتتعاد لوحدها بعد 5 دقايق')$$);

SELECT pg_temp.rep('public.background_jobs_status__all(uuid)'::regprocedure,
  $$      FROM public.system_integrity_cache c WHERE c.tenant_id = p_tenant
  )$$,
  $$      FROM public.system_integrity_cache c WHERE c.tenant_id = p_tenant
  ),
  drive AS (
    SELECT 'drive' AS job_key, 'النسخة على Google Drive (النتيجة)' AS label,
           s.last_synced_at AS last_ok_at,
           CASE WHEN s.last_error IS NOT NULL THEN s.updated_at END AS last_fail_at,
           CASE WHEN s.last_error IS NOT NULL THEN s.last_error
                WHEN coalesce(s.last_synced_at, s.drive_connected_at) < now() - interval '30 hours'
                  THEN 'مفيش نسخة اترفعت على Drive من أكتر من يوم' END AS error,
           (s.last_error IS NOT NULL OR coalesce(s.last_synced_at, s.drive_connected_at) < now() - interval '30 hours') AS failing,
           'افتح «النسخ الاحتياطي» — لو مكتوب «اربط من جديد» دوس «اربط Google Drive»' AS advice
      FROM public.backup_settings s WHERE s.tenant_id = p_tenant AND s.drive_connected
  )$$);

SELECT pg_temp.rep('public.background_jobs_status__all(uuid)'::regprocedure,
  $$  UNION ALL SELECT job_key, label, last_ok_at, last_fail_at, error, coalesce(failing, false), advice FROM checks$$,
  $$  UNION ALL SELECT job_key, label, last_ok_at, last_fail_at, error, coalesce(failing, false), advice FROM checks
  UNION ALL SELECT job_key, label, last_ok_at, last_fail_at, error, coalesce(failing, false), advice FROM drive$$);
