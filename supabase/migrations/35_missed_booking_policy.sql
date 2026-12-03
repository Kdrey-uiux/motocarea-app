-- =========================================================================
-- 35: MISSED BOOKING POLICY — 3 missed sa loob ng 90 araw = 30 araw na pause
-- MotoCare Workshop Management System
--
-- Para hindi masayang ang mga slot dahil sa paulit-ulit na hindi pagdala ng motor:
--   1st missed: paalala (email + dashboard)
--   2nd missed: warning
--   3rd missed: naka-pause ang ONLINE booking nang 30 araw mula sa huling missed.
--               Puwede pa ring mag-walk-in. Kusang bumabalik pagkatapos ng 30 araw.
-- Palugit:
--   - "Excuse" ng shop sa isang missed booking (tag [MISSED_EXCUSED: ...]) = hindi binibilang.
--     Ang rider ay hindi makakapaglagay o makakapagtanggal ng tag na ito.
--   - Puwedeng i-lift ng owner ang pause nang mas maaga (profiles.booking_pause_lifted_at).
-- Email: bagong "missed" email (notify-customer, i-deploy ulit BAGO i-run ito).
--
-- Ang mga numero ay nasa missed_policy_numbers() sa ibaba, iisang lugar.
-- Safe to re-run. Run in the Supabase SQL Editor after migration 34.
-- =========================================================================

-- -------------------------------------------------------------------------
-- 0. The numbers of the policy, in one place
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.missed_policy_numbers(
  OUT strikes INT, OUT window_days INT, OUT pause_days INT
) AS $$
  SELECT 3, 90, 30;
$$ LANGUAGE sql IMMUTABLE SET search_path = public;

-- -------------------------------------------------------------------------
-- 1. Owner can lift a pause early
-- -------------------------------------------------------------------------
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS booking_pause_lifted_at TIMESTAMPTZ;

-- Only the owner sets it from the app (riders and staff can't lift their own pause)
CREATE OR REPLACE FUNCTION public.protect_booking_pause_lift()
RETURNS TRIGGER AS $$
BEGIN
  IF public.is_app_request() AND NOT public.is_admin() THEN
    IF TG_OP = 'INSERT' THEN
      NEW.booking_pause_lifted_at := NULL;
    ELSE
      NEW.booking_pause_lifted_at := OLD.booking_pause_lifted_at;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.protect_booking_pause_lift() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trigger_protect_booking_pause_lift ON public.profiles;
CREATE TRIGGER trigger_protect_booking_pause_lift
BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.protect_booking_pause_lift();

-- -------------------------------------------------------------------------
-- 2. A rider's missed bookings and pause (no permission check: internal use)
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rider_missed_summary(p_user UUID)
RETURNS TABLE (missed_count INT, last_missed DATE, paused_until DATE) AS $$
DECLARE
  n RECORD;
  today DATE := (now() AT TIME ZONE 'Asia/Manila')::date;
  v_lifted TIMESTAMPTZ;
BEGIN
  SELECT * INTO n FROM public.missed_policy_numbers();

  SELECT count(*)::INT, max(st.dropoff_date)
    INTO missed_count, last_missed
  FROM public.service_tickets st
  WHERE st.user_id = p_user
    AND st.status IN ('MISSED', 'NO_SHOW')
    AND st.dropoff_date >= today - n.window_days
    AND COALESCE(st.notes, '') NOT LIKE '%[MISSED\_EXCUSED%';

  paused_until := NULL;
  IF missed_count >= n.strikes AND last_missed + n.pause_days > today THEN
    SELECT booking_pause_lifted_at INTO v_lifted FROM public.profiles WHERE id = p_user;
    -- Lifted by the owner after the latest missed booking = no pause
    IF v_lifted IS NULL OR (v_lifted AT TIME ZONE 'Asia/Manila')::date < last_missed THEN
      paused_until := last_missed + n.pause_days;
    END IF;
  END IF;
  RETURN NEXT;
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.rider_missed_summary(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rider_missed_summary(UUID) TO service_role;

-- For the app: a rider reads their own; the shop reads anyone's
CREATE OR REPLACE FUNCTION public.booking_pause_for(p_user UUID)
RETURNS TABLE (missed_count INT, last_missed DATE, paused_until DATE) AS $$
BEGIN
  IF auth.uid() IS NULL OR (p_user IS DISTINCT FROM auth.uid() AND NOT public.is_workshop_user()) THEN
    RETURN;
  END IF;
  RETURN QUERY SELECT * FROM public.rider_missed_summary(p_user);
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.booking_pause_for(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.booking_pause_for(UUID) TO authenticated;

-- -------------------------------------------------------------------------
-- 3. Guard: paused riders can't book online or bring back a missed booking,
--    and only the shop can excuse a missed booking
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_missed_policy()
RETURNS TRIGGER AS $$
DECLARE
  v_until DATE;
BEGIN
  IF NOT public.is_app_request() OR auth.uid() IS NULL OR public.is_workshop_user() THEN
    RETURN NEW;
  END IF;

  -- The excuse tag is the shop's
  IF TG_OP = 'INSERT' THEN
    IF cardinality(public.notes_tags(NEW.notes, 'MISSED_EXCUSED')) > 0 THEN
      RAISE EXCEPTION 'That note is reserved for the workshop.';
    END IF;
  ELSIF public.notes_tags(NEW.notes, 'MISSED_EXCUSED') IS DISTINCT FROM public.notes_tags(OLD.notes, 'MISSED_EXCUSED') THEN
    RAISE EXCEPTION 'That note is reserved for the workshop.';
  END IF;

  -- A new booking, or a missed booking coming back (reschedule)
  IF TG_OP = 'INSERT'
     OR (OLD.status IN ('MISSED', 'NO_SHOW') AND NEW.status NOT IN ('MISSED', 'NO_SHOW', 'CANCELLED')) THEN
    SELECT s.paused_until INTO v_until FROM public.rider_missed_summary(auth.uid()) s;
    IF v_until IS NOT NULL THEN
      RAISE EXCEPTION 'Online booking is paused until % because of 3 missed bookings. You can still walk in during shop hours.',
        to_char(v_until, 'Mon FMDD');
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.guard_missed_policy() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trigger_a_guard_missed_policy ON public.service_tickets;
CREATE TRIGGER trigger_a_guard_missed_policy
BEFORE INSERT OR UPDATE ON public.service_tickets
FOR EACH ROW EXECUTE FUNCTION public.guard_missed_policy();

-- -------------------------------------------------------------------------
-- 4. "Missed" email: the sent-email log accepts it, and the ticket email
--    trigger (migration 21) also fires when a booking becomes missed
-- -------------------------------------------------------------------------
ALTER TABLE public.notification_log DROP CONSTRAINT IF EXISTS notification_log_kind_check;
ALTER TABLE public.notification_log
  ADD CONSTRAINT notification_log_kind_check
  CHECK (kind IN ('confirmed', 'ready', 'reminder', 'reminder_today', 'missed'));

CREATE OR REPLACE FUNCTION public.queue_ticket_email()
RETURNS TRIGGER AS $$
DECLARE
  v_kind TEXT;
BEGIN
  IF NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'READY_FOR_PICKUP' AND OLD.status IS DISTINCT FROM 'READY_FOR_PICKUP' THEN
    v_kind := 'ready';
  ELSIF NEW.status IN ('MISSED', 'NO_SHOW') AND OLD.status NOT IN ('MISSED', 'NO_SHOW') THEN
    v_kind := 'missed';
  ELSIF (
      OLD.status = 'PENDING_CONFIRMATION'
      OR coalesce(OLD.notes, '') LIKE '%[BOOKING:PENDING_CONFIRMATION]%'
    )
    AND NEW.status NOT IN ('PENDING_CONFIRMATION', 'COMPLETED', 'CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW')
    AND coalesce(NEW.notes, '') NOT LIKE '%[BOOKING:PENDING_CONFIRMATION]%' THEN
    v_kind := 'confirmed';
  ELSE
    RETURN NEW;
  END IF;

  -- Async HTTP call: never blocks or fails the ticket update itself
  PERFORM net.http_post(
    url := 'https://cqkwlyqajtajkvctgdeu.supabase.co/functions/v1/notify-customer',
    headers := public.notify_customer_headers(),
    body := jsonb_build_object('kind', v_kind, 'ticket_id', NEW.id)
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;

REVOKE EXECUTE ON FUNCTION public.queue_ticket_email() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
