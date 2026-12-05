-- =========================================================================
-- 37: PREVENTIVE MAINTENANCE (PMS) EMAIL REMINDERS
-- MotoCare Workshop Management System
--
-- The rider dashboard already shows "next maintenance" = 6 months after the last
-- released service of each motorcycle. Now the rider also gets an email:
--   - 7 days before the due date, and
--   - on the due date,
-- with a "Book a service" button. No email when the motorcycle was serviced again,
-- already has an active booking, the rider is blocked, or it is a walk-in (no account).
-- Each reminder is sent once (notification_log, kind 'maintenance', ref '<due>:<days>').
--
-- BEFORE running this: deploy the new notify-customer (it has "maintenance_reminders"):
--   Dashboard > Edge Functions > notify-customer > Code: paste the new file, Deploy
--   (keep "Verify JWT" OFF). No new secret is needed.
--
-- Safe to re-run. Run in the Supabase SQL Editor after migration 36.
-- =========================================================================

-- The sent-email log also accepts the maintenance reminder
ALTER TABLE public.notification_log DROP CONSTRAINT IF EXISTS notification_log_kind_check;
ALTER TABLE public.notification_log
  ADD CONSTRAINT notification_log_kind_check
  CHECK (kind IN ('confirmed', 'ready', 'reminder', 'reminder_today', 'missed', 'maintenance'));

-- Daily at 01:00 UTC = 9:00 AM in the Philippines
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'motocare-maintenance-reminders';
SELECT cron.schedule(
  'motocare-maintenance-reminders',
  '0 1 * * *',
  $$
  SELECT net.http_post(
    url := 'https://cqkwlyqajtajkvctgdeu.supabase.co/functions/v1/notify-customer',
    headers := public.notify_customer_headers(),
    body := '{"kind": "maintenance_reminders"}'::jsonb
  );
  $$
);

NOTIFY pgrst, 'reload schema';
