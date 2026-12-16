-- 0391 (owner 2026-12-16 «ليه اشعارات شركة A&N بتوصل لاكونت صاحب المنصة ولو ضغط عليها تدخله علي الشركة علطول — مش عاوز ده يحصل»).
-- Why it happened: the platform owner's (super admin's) profile and user_roles row carry tenant_id = A & N (see 0110), and many
-- company senders pick «every admin / owner / super_admin of this company» — `notify_tenant_admins` (default roles include
-- super_admin: anomalies, system-health), `_audit_write` (price cuts), the `backup-folder` edge function (new backup), … — so the
-- platform owner got A & N's daily operational notifications, and their /admin/... links opened A & N.
-- Fix: ONE rule at the table. A notification to a user whose only role is super_admin is kept only when it is a PLATFORM
-- notification, i.e. its link opens the platform pages (/super/...): branch-limit requests, device-replace requests,
-- subscription reminders. Anything else is silently dropped (BEFORE INSERT returns NULL; the senders' other rows still go in).
-- A super admin who is also a real member of a company (has any other role) keeps getting that company's notifications.
-- The trigger is named a0_ so it runs before the other BEFORE INSERT triggers (alphabetical order).
-- Also removes the company notifications already sitting in the platform owner's bell (197 rows on 2026-12-16).

CREATE OR REPLACE FUNCTION public.a0_skip_platform_owner_company_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  IF coalesce(NEW.link, '') LIKE '/super%' THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = NEW.user_id AND ur.role::text = 'super_admin')
     AND NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = NEW.user_id AND ur.role::text <> 'super_admin') THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END
$fn$;

REVOKE ALL ON FUNCTION public.a0_skip_platform_owner_company_notification() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS a0_skip_platform_owner_company_notification ON public.notifications;
CREATE TRIGGER a0_skip_platform_owner_company_notification
  BEFORE INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.a0_skip_platform_owner_company_notification();

DELETE FROM public.notifications n
 WHERE coalesce(n.link, '') NOT LIKE '/super%'
   AND EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = n.user_id AND ur.role::text = 'super_admin')
   AND NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = n.user_id AND ur.role::text <> 'super_admin');
