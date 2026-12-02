-- =========================================================================
-- 32: MORNING DROP-OFF REMINDER — email sa umaga ng mismong araw ng drop-off
-- MotoCare Workshop Management System
--
-- Para mabawasan ang missed bookings. Dati: isang email lang, 6:00 PM bago ang araw.
-- Ngayon, dagdag pa ang isa sa 6:30 AM ng mismong araw, para sa mga hindi pa naka-check in.
--
-- BAGO i-run ito: i-deploy muna ang bagong notify-customer (may "reminders_today" na ito):
--   supabase functions deploy notify-customer --no-verify-jwt --project-ref cqkwlyqajtajkvctgdeu
-- o sa Dashboard > Edge Functions > notify-customer: i-paste ang bagong file, Deploy
-- (naka-OFF pa rin ang "Verify JWT"). Walang bagong secret na kailangan.
--
-- Safe to re-run. Run in the Supabase SQL Editor after migration 31.
-- =========================================================================

-- The sent-email log now also accepts the morning reminder
ALTER TABLE public.notification_log DROP CONSTRAINT IF EXISTS notification_log_kind_check;
ALTER TABLE public.notification_log
  ADD CONSTRAINT notification_log_kind_check
  CHECK (kind IN ('confirmed', 'ready', 'reminder', 'reminder_today'));

-- Daily at 22:30 UTC = 6:30 AM in the Philippines: reminders for today's drop-offs
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'motocare-booking-reminders-today';
SELECT cron.schedule(
  'motocare-booking-reminders-today',
  '30 22 * * *',
  $$
  SELECT net.http_post(
    url := 'https://cqkwlyqajtajkvctgdeu.supabase.co/functions/v1/notify-customer',
    headers := public.notify_customer_headers(),
    body := '{"kind": "reminders_today"}'::jsonb
  );
  $$
);

NOTIFY pgrst, 'reload schema';
