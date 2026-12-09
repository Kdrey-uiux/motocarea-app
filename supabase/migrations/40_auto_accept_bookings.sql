-- =========================================================================
-- 40: ONLINE BOOKINGS ACCEPTED AUTOMATICALLY
-- MotoCare Workshop Management System
--
-- Before: every online booking waited for the shop to press Accept.
-- Now: a booking is accepted the moment it is made ([BOOKING:PENDING_DROPOFF]),
-- unless one of its services waits for the shop:
--   - Top Overhaul / Refresh and Engine Overhaul (long jobs, often job orders)
--   - "Something else" (the shop checks if they can do it)
--   - a service the shop doesn't know
--   - any service the owner marks "Accept online bookings automatically: off" (Services)
-- The owner can turn it all off in Settings > Online bookings (booking_capacity.autoAccept).
-- The rider still gets the "booking accepted" email.
--
--   1. booking_capacity.autoAccept: on/off switch (default on)
--   2. booking_needs_review(): same rule as needsShopReview in src/utils/serviceCatalog.ts
--   3. get_booking_load(): also tells the booking screen if auto-accept is on
--   4. Rider booking guard (from migration 39) accepts the booking when it can
--   5. "Booking accepted" email for a booking accepted on the spot
--
-- Safe to re-run. Run in the Supabase SQL Editor after 39.
-- =========================================================================

-- -------------------------------------------------------------------------
-- 1. On/off switch (owner only, same setting as migration 39)
-- -------------------------------------------------------------------------
UPDATE public.app_settings
SET value = value || '{"autoAccept": true}'::jsonb, updated_by = 'migration 40'
WHERE key = 'booking_capacity' AND NOT (value ? 'autoAccept');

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
  IF NEW.value ? 'autoAccept' AND jsonb_typeof(NEW.value->'autoAccept') <> 'boolean' THEN
    RAISE EXCEPTION 'Accept bookings automatically must be on or off.';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.protect_booking_capacity_setting() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.booking_auto_accept_on()
RETURNS BOOLEAN AS $$
  SELECT COALESCE(
    (SELECT CASE WHEN jsonb_typeof(value->'autoAccept') = 'boolean' THEN (value->>'autoAccept')::boolean END
       FROM public.app_settings WHERE key = 'booking_capacity'),
    true
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.booking_auto_accept_on() FROM PUBLIC, anon, authenticated;

-- -------------------------------------------------------------------------
-- 2. Does a booking wait for the shop? (services separated by ", ")
--    Each service: "Something else" waits; else the catalog's autoAccept;
--    else the shop-review list; else a known service is accepted; else it waits.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.booking_needs_review(p_service_type TEXT, p_catalog JSONB)
RETURNS BOOLEAN AS $$
  WITH catalog AS (
    SELECT e, ord
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_catalog) = 'array' THEN p_catalog ELSE '[]'::jsonb END)
      WITH ORDINALITY AS c(e, ord)
  ),
  items AS (
    SELECT btrim(item) AS name
    FROM unnest(string_to_array(COALESCE(p_service_type, ''), ', ')) AS item
    WHERE btrim(item) <> ''
  )
  SELECT NOT EXISTS (SELECT 1 FROM items)
    OR EXISTS (
      SELECT 1
      FROM items i
      LEFT JOIN LATERAL (
        SELECT c.e FROM catalog c
        WHERE i.name IN (c.e->>'name', c.e->>'title', c.e->>'id')
        ORDER BY c.ord
        LIMIT 1
      ) m ON true
      WHERE i.name = 'Something else'
         OR left(i.name, 16) = 'Something else: '
         OR COALESCE(
              CASE WHEN jsonb_typeof(m.e->'autoAccept') = 'boolean' THEN NOT (m.e->>'autoAccept')::boolean END,
              CASE WHEN i.name IN ('Top Overhaul / Refresh', 'Engine Overhaul') THEN true END,
              CASE WHEN m.e IS NOT NULL OR (public.service_default_work(i.name)).minutes IS NOT NULL THEN false END,
              true
            )
    );
$$ LANGUAGE sql STABLE SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.booking_needs_review(TEXT, JSONB) FROM PUBLIC, anon, authenticated;

-- -------------------------------------------------------------------------
-- 3. Booking calendar (from migration 39) + whether auto-accept is on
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
    'auto_accept', public.booking_auto_accept_on(),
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
-- 4. Rider ticket guard (from migration 39) + auto-accept at the end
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

  -- Auto-accept (migration 40): the database decides, so a rider can't accept their own overhaul.
  -- Same rule as needsShopReview in src/utils/serviceCatalog.ts.
  IF TG_OP = 'INSERT'
     AND public.booking_auto_accept_on()
     AND NOT public.booking_needs_review(NEW.service_type, (SELECT value FROM public.app_settings WHERE key = 'service_catalog')) THEN
    NEW.notes := replace(NEW.notes, '[BOOKING:PENDING_CONFIRMATION]', '[BOOKING:PENDING_DROPOFF]');
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;


-- -------------------------------------------------------------------------
-- 5. "Booking accepted" email for a booking accepted the moment it was made.
--    (Bookings the shop accepts later are emailed by queue_ticket_email.)
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.queue_auto_accept_email()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.user_id IS NULL OR NEW.is_walk_in
     OR coalesce(NEW.notes, '') NOT LIKE '%[BOOKING:PENDING_DROPOFF]%' THEN
    RETURN NEW;
  END IF;

  -- Async HTTP call: never blocks or fails the booking itself
  PERFORM net.http_post(
    url := 'https://cqkwlyqajtajkvctgdeu.supabase.co/functions/v1/notify-customer',
    headers := public.notify_customer_headers(),
    body := jsonb_build_object('kind', 'confirmed', 'ticket_id', NEW.id)
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;

REVOKE EXECUTE ON FUNCTION public.queue_auto_accept_email() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trigger_service_tickets_auto_accept_email ON public.service_tickets;
CREATE TRIGGER trigger_service_tickets_auto_accept_email
AFTER INSERT ON public.service_tickets
FOR EACH ROW EXECUTE FUNCTION public.queue_auto_accept_email();

NOTIFY pgrst, 'reload schema';
