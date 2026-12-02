-- =========================================================================
-- 33: BLOCK RIDER CANCELS THEIR BOOKINGS — at hindi na makakapag-reschedule
-- MotoCare Workshop Management System
--
-- Dati (migration 29): ang blocked rider ay hindi na makakagawa ng BAGONG booking o
-- chat, pero naiiwan ang mga booking niyang bukas pa, at puwede pa niyang i-reschedule.
--
-- Ngayon:
--   1. Pag-block ng owner, kusang nakakansela ang mga booking ng rider na HINDI PA
--      naihahatid sa shop (naghihintay ng accept, o hindi pa naka-check in). Ang mga
--      motor na nasa shop na ay hindi ginagalaw (tatapusin pa rin ng shop ang trabaho).
--   2. Ang blocked rider ay hindi na makakapag-reschedule o makakapagbago ng booking.
--      Puwede pa rin niyang i-cancel ang sarili niyang booking.
--   3. Isang beses: kinakansela rin ang mga ganoong booking ng mga rider na naka-block na.
-- Ang pag-unblock ay hindi nagbabalik ng mga nakanselang booking; mag-book ulit ang rider.
--
-- Safe to re-run. Run in the Supabase SQL Editor after migration 32.
-- =========================================================================

-- A booking the shop has not received yet (same rule as the app's "not at the shop yet")
CREATE OR REPLACE FUNCTION public.ticket_not_at_shop(t public.service_tickets)
RETURNS BOOLEAN AS $$
  SELECT t.status NOT IN ('COMPLETED', 'CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW', 'READY_FOR_PICKUP')
    AND COALESCE(t.stage, 1) = 1
    AND COALESCE(t.is_walk_in, false) = false
    AND (t.assigned_bay IS NULL OR t.assigned_bay = '' OR t.assigned_bay = 'Bay Assignment Pending')
    AND COALESCE(t.notes, '') NOT LIKE '%[CHECKED_IN%'
    AND COALESCE(t.notes, '') NOT LIKE '%[LATE_CHECKIN_OVERRIDE%';
$$ LANGUAGE sql STABLE SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.ticket_not_at_shop(public.service_tickets) FROM PUBLIC, anon, authenticated;

-- -------------------------------------------------------------------------
-- 1. Blocking a rider cancels their bookings that are not at the shop yet
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_bookings_of_blocked_rider()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.role = 'customer' AND NEW.is_active = false AND OLD.is_active IS DISTINCT FROM false THEN
    UPDATE public.service_tickets t
    SET status = 'CANCELLED_BY_ADMIN',
        cancellation_reason = 'Account blocked by the shop',
        cancelled_by = 'Shop (account blocked)',
        cancelled_at = now()
    WHERE t.user_id = NEW.id
      AND public.ticket_not_at_shop(t);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.cancel_bookings_of_blocked_rider() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trigger_cancel_bookings_of_blocked_rider ON public.profiles;
CREATE TRIGGER trigger_cancel_bookings_of_blocked_rider
AFTER UPDATE OF is_active ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.cancel_bookings_of_blocked_rider();

-- -------------------------------------------------------------------------
-- 2. A blocked rider can only cancel (or let lapse) their own booking, nothing else
--    (runs before trigger_guard_customer_ticket_changes: BEFORE triggers go by name)
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_blocked_rider_ticket_update()
RETURNS TRIGGER AS $$
BEGIN
  IF NOT public.is_app_request() OR auth.uid() IS NULL OR public.is_workshop_user() THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_active = false) THEN
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NEW.status IN ('CANCELLED', 'MISSED', 'NO_SHOW')
     AND NEW.dropoff_date IS NOT DISTINCT FROM OLD.dropoff_date THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Your account is blocked. Please visit or call the shop.';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.guard_blocked_rider_ticket_update() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trigger_a_guard_blocked_rider_update ON public.service_tickets;
CREATE TRIGGER trigger_a_guard_blocked_rider_update
BEFORE UPDATE ON public.service_tickets
FOR EACH ROW EXECUTE FUNCTION public.guard_blocked_rider_ticket_update();

-- -------------------------------------------------------------------------
-- 3. One time: riders who are already blocked
-- -------------------------------------------------------------------------
UPDATE public.service_tickets t
SET status = 'CANCELLED_BY_ADMIN',
    cancellation_reason = 'Account blocked by the shop',
    cancelled_by = 'Shop (account blocked)',
    cancelled_at = now()
FROM public.profiles p
WHERE p.id = t.user_id
  AND p.role = 'customer'
  AND p.is_active = false
  AND public.ticket_not_at_shop(t);

NOTIFY pgrst, 'reload schema';
