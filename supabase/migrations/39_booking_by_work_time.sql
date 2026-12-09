-- =========================================================================
-- 39: ONLINE BOOKINGS COUNTED BY WORK TIME (not 1 booking per bay a day)
-- MotoCare Workshop Management System
--
-- Before: a day was full after 1 online booking per bay (3 a day).
-- Now: each service fills the day with its work time. A day takes online
-- bookings until 80% of the mechanics' work time is booked; the other 20% is
-- kept for walk-ins and delays. Services that need a workstation (lift) also
-- need free workstation time (80% of workstations × work hours).
-- The first booking of a day always fits, even a long one.
--
--   1. booking_capacity setting: { "mechanics": 4, "workHours": 8 } (owner only)
--   2. service_default_work(): the usual time of each service (same list as
--      DEFAULT_WORK_TIME in src/utils/serviceCatalog.ts; a test checks they match)
--   3. ticket_work_load(): the work a ticket's services fill
--   4. booking_day_limits(): how much work a day can take online
--   5. get_booking_load(): booking calendar for riders (minutes only, no rider details)
--   6. Rider booking guard: same rules as migration 26, with the new day check
--
-- The app (src/utils/workshopCapacity.ts) does the same math.
-- Safe to re-run. Run in the Supabase SQL Editor after 38.
-- =========================================================================

-- -------------------------------------------------------------------------
-- 1. Owner's numbers: mechanics on a normal day and work hours a day
-- -------------------------------------------------------------------------
INSERT INTO public.app_settings (key, value, updated_by)
VALUES ('booking_capacity', '{"mechanics": 4, "workHours": 8}'::jsonb, 'migration 39')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.protect_booking_capacity_setting()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.key <> 'booking_capacity' THEN
    RETURN NEW;
  END IF;

  IF public.is_app_request() AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only the shop owner can change the booking capacity.';
  END IF;

  IF jsonb_typeof(NEW.value) <> 'object'
     OR (NEW.value->>'mechanics') !~ '^[0-9]+$'
     OR (NEW.value->>'workHours') !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'Mechanics and work hours must be whole numbers.';
  END IF;
  IF (NEW.value->>'mechanics')::int NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'Mechanics on a normal day must be from 1 to 30.';
  END IF;
  IF (NEW.value->>'workHours')::int NOT BETWEEN 1 AND 16 THEN
    RAISE EXCEPTION 'Work hours a day must be from 1 to 16.';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trigger_protect_booking_capacity_setting ON public.app_settings;
CREATE TRIGGER trigger_protect_booking_capacity_setting
BEFORE INSERT OR UPDATE ON public.app_settings
FOR EACH ROW EXECUTE FUNCTION public.protect_booking_capacity_setting();

REVOKE EXECUTE ON FUNCTION public.protect_booking_capacity_setting() FROM PUBLIC, anon, authenticated;

-- -------------------------------------------------------------------------
-- 2. Usual time of each service (minutes, needs a workstation)
--    Keep the same as DEFAULT_WORK_TIME in src/utils/serviceCatalog.ts
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.service_default_work(p_name TEXT, OUT minutes INTEGER, OUT workstation BOOLEAN)
AS $$
  SELECT d.minutes, d.workstation
  FROM (VALUES
    ('Check-up / Diagnose', 30, false),
    ('CVT Cleaning', 90, false),
    ('Throttle Body Cleaning', 60, false),
    ('Fuel Injector Cleaning', 45, false),
    ('Carb Cleaning / Tuning', 60, false),
    ('Magneto Clean / Paint', 240, true),
    ('Top Overhaul / Refresh', 480, true),
    ('Engine Overhaul', 480, true),
    ('Change Oil', 20, false),
    ('Tune Up / Adjust Valve Clearance', 60, false),
    ('Change Chain Set / Adjust Chain', 45, false),
    ('Change Clutch Lining (Wet Clutch)', 90, true),
    ('Change Brake Pad & Shoe', 45, false),
    ('Change Mags Bearing', 60, true),
    ('Change Ball Race / Knuckle Bearing', 180, true),
    ('Front Shock Repack', 120, true),
    ('Wiring Repair', 240, false),
    ('MDL Installation', 120, false),
    ('Loud Horn Installation', 60, false)
  ) AS d(name, minutes, workstation)
  WHERE d.name = p_name;
$$ LANGUAGE sql IMMUTABLE SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.service_default_work(TEXT) FROM PUBLIC, anon, authenticated;

-- -------------------------------------------------------------------------
-- 3. Work a ticket fills: its services are separated by ", " (SERVICE_JOIN).
--    Each one: the catalog's durationMins / needsWorkstation, else the usual
--    time above, else 60 minutes without a workstation. Kept within 5–720 minutes.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ticket_work_load(
  p_service_type TEXT,
  p_catalog JSONB,
  OUT work INTEGER,
  OUT workstation INTEGER
)
AS $$
  WITH catalog AS (
    SELECT e, ord
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_catalog) = 'array' THEN p_catalog ELSE '[]'::jsonb END)
      WITH ORDINALITY AS c(e, ord)
  ),
  items AS (
    SELECT btrim(item) AS name
    FROM unnest(string_to_array(COALESCE(p_service_type, ''), ', ')) AS item
    WHERE btrim(item) <> ''
  ),
  timed AS (
    SELECT
      LEAST(720, GREATEST(5, COALESCE(
        CASE WHEN (m.e->>'durationMins') ~ '^[0-9]+$' THEN (m.e->>'durationMins')::int END,
        (public.service_default_work(i.name)).minutes,
        60
      ))) AS minutes,
      COALESCE(
        CASE WHEN jsonb_typeof(m.e->'needsWorkstation') = 'boolean' THEN (m.e->>'needsWorkstation')::boolean END,
        (public.service_default_work(i.name)).workstation,
        false
      ) AS needs_workstation
    FROM items i
    LEFT JOIN LATERAL (
      SELECT c.e FROM catalog c
      WHERE i.name IN (c.e->>'name', c.e->>'title', c.e->>'id')
      ORDER BY c.ord
      LIMIT 1
    ) m ON true
  )
  SELECT
    COALESCE(SUM(minutes), 0)::int,
    COALESCE(SUM(minutes) FILTER (WHERE needs_workstation), 0)::int
  FROM timed;
$$ LANGUAGE sql STABLE SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.ticket_work_load(TEXT, JSONB) FROM PUBLIC, anon, authenticated;

-- -------------------------------------------------------------------------
-- 4. Work a day can take online: 80% of mechanics × hours, and 80% of
--    workstations × hours (whole minutes). Defaults: 4 mechanics, 8 hours.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.booking_day_limits(OUT work_limit INTEGER, OUT workstation_limit INTEGER)
AS $$
  WITH setting AS (
    SELECT value FROM public.app_settings WHERE key = 'booking_capacity'
  ),
  numbers AS (
    SELECT
      LEAST(30, GREATEST(1, COALESCE(
        (SELECT CASE WHEN (value->>'mechanics') ~ '^[0-9]+$' THEN (value->>'mechanics')::int END FROM setting), 4))) AS mechanics,
      LEAST(16, GREATEST(1, COALESCE(
        (SELECT CASE WHEN (value->>'workHours') ~ '^[0-9]+$' THEN (value->>'workHours')::int END FROM setting), 8))) AS work_hours
  )
  SELECT
    (mechanics * work_hours * 60 * 80) / 100,
    (public.workshop_bay_count() * work_hours * 60 * 80) / 100
  FROM numbers;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.booking_day_limits() FROM PUBLIC, anon, authenticated;

-- -------------------------------------------------------------------------
-- 5. Booking calendar for riders: the day limits and the work booked on each
--    upcoming day. Minutes only: no names, plates or ticket codes.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_booking_load()
RETURNS JSON AS $$
  WITH limits AS (
    SELECT * FROM public.booking_day_limits()
  ),
  catalog AS (
    SELECT (SELECT value FROM public.app_settings WHERE key = 'service_catalog') AS value
  ),
  days AS (
    SELECT t.dropoff_date, SUM(l.work)::int AS work, SUM(l.workstation)::int AS workstation
    FROM public.service_tickets t
    CROSS JOIN catalog
    CROSS JOIN LATERAL public.ticket_work_load(t.service_type, catalog.value) l
    WHERE t.dropoff_date >= (now() AT TIME ZONE 'Asia/Manila')::date - 1
      AND t.status NOT IN ('CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW')
    GROUP BY t.dropoff_date
  )
  SELECT json_build_object(
    'work_limit', limits.work_limit,
    'workstation_limit', limits.workstation_limit,
    'days', COALESCE(
      (SELECT json_agg(json_build_object('date', d.dropoff_date, 'work', d.work, 'workstation', d.workstation)) FROM days d),
      '[]'::json
    )
  )
  FROM limits;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.get_booking_load() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_booking_load() TO anon, authenticated;

-- -------------------------------------------------------------------------
-- 6. Rider ticket guard (from migration 26). Only the day check changed:
--    work time instead of 1 booking per bay.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_customer_ticket_changes()
RETURNS TRIGGER AS $$
DECLARE
  rider_active INTEGER;
  max_active_per_rider CONSTANT INTEGER := 3;
  -- A missed booking that the rider is rescheduling (becomes a booking again)
  is_revived BOOLEAN := false;
  v_catalog JSONB;
  v_limits RECORD;
  v_new RECORD;
  used_work INTEGER;
  used_workstation INTEGER;
BEGIN
  IF NOT public.is_app_request() OR public.is_workshop_user() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.user_id := auth.uid();
    NEW.stage := 1;
    NEW.status := 'IN_PROGRESS';
    NEW.is_walk_in := false;
    NEW.assigned_bay := NULL;
    NEW.assigned_mechanic := NULL;
    NEW.payment_status := 'UNPAID';
    NEW.paid_at := NULL;
    NEW.released_by := NULL;
    NEW.cancelled_by := NULL;
    NEW.backjob_of_ticket_id := NULL;
    NEW.created_at := now();

    -- The shop must be able to reach the rider
    IF NOT public.rider_profile_complete(auth.uid()) THEN
      RAISE EXCEPTION 'Please complete your profile (mobile number) before booking.';
    END IF;

    -- Same random format the app makes (src/utils/ticketCode.ts): MC- + 6 of 23456789ABCDEFGHJKMNPQRSTUVXYZ
    IF NEW.ticket_code !~ '^MC-[23456789ABCDEFGHJKMNPQRSTUVXYZ]{6}$' THEN
      RAISE EXCEPTION 'Invalid ticket code.';
    END IF;

    IF NEW.motorcycle_id IS NULL THEN
      RAISE EXCEPTION 'Please pick the motorcycle for this booking.';
    END IF;
    IF NEW.dropoff_date IS NULL THEN
      RAISE EXCEPTION 'Please pick a drop-off date.';
    END IF;

    -- The motorcycle must be one of the rider's own
    IF NOT EXISTS (
      SELECT 1 FROM public.motorcycles WHERE id = NEW.motorcycle_id AND user_id = auth.uid()
    ) THEN
      RAISE EXCEPTION 'Please pick one of your own motorcycles.';
    END IF;

    -- A new online booking always waits for the shop to accept it
    IF public.notes_tags(NEW.notes, 'BOOKING:') IS DISTINCT FROM ARRAY['[BOOKING:PENDING_CONFIRMATION]']
       OR cardinality(public.notes_tags(NEW.notes, 'CHECKED_IN')) > 0
       OR cardinality(public.notes_tags(NEW.notes, 'LATE_CHECKIN_OVERRIDE')) > 0
       OR cardinality(public.notes_tags(NEW.notes, 'GRACE_EXTENDED')) > 0
       OR cardinality(public.notes_tags(NEW.notes, 'MISSED_EXPIRATION')) > 0 THEN
      RAISE EXCEPTION 'A new booking must wait for the shop to confirm it.';
    END IF;
  ELSE
    -- Workshop-owned fields never change from the customer side
    NEW.ticket_code := OLD.ticket_code;
    NEW.created_at := OLD.created_at;
    NEW.user_id := OLD.user_id;
    NEW.motorcycle_id := OLD.motorcycle_id;
    NEW.service_type := OLD.service_type;
    NEW.is_walk_in := OLD.is_walk_in;
    NEW.assigned_bay := OLD.assigned_bay;
    NEW.assigned_mechanic := OLD.assigned_mechanic;
    NEW.estimated_pickup := OLD.estimated_pickup;
    NEW.total_estimate := OLD.total_estimate;
    NEW.parts_cost := OLD.parts_cost;
    NEW.labor_cost := OLD.labor_cost;
    NEW.discount_amount := OLD.discount_amount;
    NEW.discount_type := OLD.discount_type;
    NEW.total_amount := OLD.total_amount;
    NEW.billing_breakdown := OLD.billing_breakdown;
    NEW.payment_method := OLD.payment_method;
    NEW.payment_status := OLD.payment_status;
    NEW.paid_at := OLD.paid_at;
    NEW.released_by := OLD.released_by;
    NEW.cancelled_by := OLD.cancelled_by;
    NEW.backjob_of_ticket_id := OLD.backjob_of_ticket_id;

    IF NEW.stage > OLD.stage THEN
      RAISE EXCEPTION 'Only the workshop can move a job to the next stage.';
    END IF;
    IF OLD.stage > 1 AND (NEW.stage IS DISTINCT FROM OLD.stage OR NEW.dropoff_date IS DISTINCT FROM OLD.dropoff_date) THEN
      RAISE EXCEPTION 'This motorcycle is already being serviced. Please message the shop to change the booking.';
    END IF;
    IF NEW.dropoff_date IS NULL AND OLD.dropoff_date IS NOT NULL THEN
      RAISE EXCEPTION 'Please pick a drop-off date.';
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status THEN
      IF OLD.status IN ('COMPLETED', 'READY_FOR_PICKUP', 'CANCELLED_BY_ADMIN') THEN
        RAISE EXCEPTION 'This ticket can no longer be changed online. Please message the shop.';
      END IF;
      IF NEW.status NOT IN ('CANCELLED', 'MISSED', 'IN_PROGRESS') THEN
        RAISE EXCEPTION 'That status change is reserved for the workshop.';
      END IF;
      IF NEW.status = 'CANCELLED' AND OLD.stage > 1 THEN
        RAISE EXCEPTION 'Work has already started on this motorcycle. Please message the shop to cancel.';
      END IF;
      -- Only a missed booking comes back (reschedule). A cancelled one needs a new booking.
      IF NEW.status = 'IN_PROGRESS' THEN
        IF OLD.status IS DISTINCT FROM 'MISSED' THEN
          RAISE EXCEPTION 'This booking can no longer be brought back. Please make a new booking.';
        END IF;
        is_revived := true;
      END IF;
    END IF;

    -- Shop-only tags in the notes (migration 17)
    IF NEW.notes IS DISTINCT FROM OLD.notes THEN
      IF public.notes_tags(NEW.notes, 'BOOKING:') IS DISTINCT FROM public.notes_tags(OLD.notes, 'BOOKING:') THEN
        RAISE EXCEPTION 'Only the workshop can confirm or change a booking.';
      END IF;
      IF public.notes_tags(NEW.notes, 'GRACE_EXTENDED') IS DISTINCT FROM public.notes_tags(OLD.notes, 'GRACE_EXTENDED') THEN
        RAISE EXCEPTION 'Only the workshop can extend the drop-off time.';
      END IF;
      IF NOT (public.notes_tags(NEW.notes, 'CHECKED_IN') <@ public.notes_tags(OLD.notes, 'CHECKED_IN'))
         OR NOT (public.notes_tags(NEW.notes, 'LATE_CHECKIN_OVERRIDE') <@ public.notes_tags(OLD.notes, 'LATE_CHECKIN_OVERRIDE')) THEN
        RAISE EXCEPTION 'Only the workshop can check in a motorcycle.';
      END IF;
      IF NEW.status IS DISTINCT FROM 'MISSED'
         AND NOT (public.notes_tags(NEW.notes, 'MISSED_EXPIRATION') <@ public.notes_tags(OLD.notes, 'MISSED_EXPIRATION')) THEN
        RAISE EXCEPTION 'That note is reserved for the workshop.';
      END IF;
    END IF;
  END IF;

  -- One active booking per motorcycle, and a limit per rider (new booking or a missed one coming back)
  IF TG_OP = 'INSERT' OR is_revived THEN
    -- Always take the rider lock before the date lock below, so two requests never wait on each other
    PERFORM pg_advisory_xact_lock(hashtext('motocare_rider_' || NEW.user_id::text));

    IF NEW.motorcycle_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.service_tickets
      WHERE motorcycle_id = NEW.motorcycle_id
        AND status NOT IN ('COMPLETED', 'CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW')
        AND id IS DISTINCT FROM NEW.id
    ) THEN
      RAISE EXCEPTION 'This motorcycle already has an active booking. You can reschedule that one instead.';
    END IF;

    SELECT COUNT(*) INTO rider_active
    FROM public.service_tickets
    WHERE user_id = NEW.user_id
      AND status NOT IN ('COMPLETED', 'CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW')
      AND id IS DISTINCT FROM NEW.id;
    IF rider_active >= max_active_per_rider THEN
      RAISE EXCEPTION 'You already have % active bookings. Please wait until one is finished or cancel one first.', rider_active;
    END IF;
  END IF;

  -- Booking rules on the server: no past dates, closed on Sundays, the day's work time
  IF NEW.dropoff_date IS NOT NULL
     AND (TG_OP = 'INSERT' OR is_revived OR NEW.dropoff_date IS DISTINCT FROM OLD.dropoff_date) THEN
    IF NEW.dropoff_date < (now() AT TIME ZONE 'Asia/Manila')::date THEN
      RAISE EXCEPTION 'Please pick today or a future date.';
    END IF;
    IF EXTRACT(DOW FROM NEW.dropoff_date) = 0 THEN
      RAISE EXCEPTION 'MotoCare is closed on Sundays. Please pick a date from Monday to Saturday.';
    END IF;

    -- One booking at a time per date so two riders can't take the last time together
    PERFORM pg_advisory_xact_lock(hashtext('motocare_booking_' || NEW.dropoff_date::text));

    SELECT value INTO v_catalog FROM public.app_settings WHERE key = 'service_catalog';
    SELECT * INTO v_limits FROM public.booking_day_limits();
    SELECT * INTO v_new FROM public.ticket_work_load(NEW.service_type, v_catalog);

    SELECT COALESCE(SUM(l.work), 0), COALESCE(SUM(l.workstation), 0)
    INTO used_work, used_workstation
    FROM public.service_tickets t
    CROSS JOIN LATERAL public.ticket_work_load(t.service_type, v_catalog) l
    WHERE t.dropoff_date = NEW.dropoff_date
      AND t.status NOT IN ('CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW')
      AND t.id IS DISTINCT FROM NEW.id;

    -- Same rule as fitsInDay in src/utils/workshopCapacity.ts
    IF (used_work > 0 AND used_work + v_new.work > v_limits.work_limit)
       OR (v_new.workstation > 0 AND used_workstation > 0
           AND used_workstation + v_new.workstation > v_limits.workstation_limit) THEN
      RAISE EXCEPTION 'That day is full. Please pick another day.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

NOTIFY pgrst, 'reload schema';
