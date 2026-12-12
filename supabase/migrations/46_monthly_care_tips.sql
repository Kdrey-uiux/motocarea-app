-- =========================================================================
-- 46: MONTHLY CARE TIPS (gentle "look after your motorcycle" emails)
-- MotoCare Workshop Management System
--
-- Besides the 6-month maintenance reminder (migration 37), riders now get a short care tip
-- by email once a month after their motorcycle's last released service:
--   - months 1 to 12 after release (month 6 is the maintenance reminder instead),
--   - one quick check per month (tires, oil, brakes, lights, chain or CVT), in turn,
--   - no tip when the motorcycle was serviced again, is booked or in the shop, the rider is
--     blocked, it is a walk-in, or the rider turned tips off.
-- The tip never asks the rider to come in; it can be ignored. It stops after 12 months.
--
-- No new daily job: the 9:00 AM run from migration 37 ("maintenance_reminders") sends the tips too.
-- Each tip is sent once (notification_log, kind 'care_tip', ref '<released date>:<month>').
--
-- The rider turns tips on or off in Settings > Emails & reminders (profiles.care_tips_off).
-- Riders can already update their own profile row, so no new policy is needed.
--
-- ORDER: run this first, then deploy the new notify-customer
--   (Dashboard > Edge Functions > notify-customer > Code: paste the new file, Deploy; keep "Verify JWT" OFF).
--
-- Safe to re-run. Run in the Supabase SQL Editor after migration 45.
-- =========================================================================

-- The rider's choice: true = no monthly care tips (the maintenance reminder still comes)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS care_tips_off boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.profiles.care_tips_off IS
  'Rider turned off the monthly care tip emails (Settings > Emails & reminders). Migration 46.';

-- The sent-email log also accepts the care tip
ALTER TABLE public.notification_log DROP CONSTRAINT IF EXISTS notification_log_kind_check;
ALTER TABLE public.notification_log
  ADD CONSTRAINT notification_log_kind_check
  CHECK (kind IN ('confirmed', 'ready', 'reminder', 'reminder_today', 'missed', 'maintenance', 'care_tip'));

NOTIFY pgrst, 'reload schema';
