-- =========================================================================
-- 44: HALF DAY — maagang pagsasara ng shop sa isang araw
-- MotoCare Workshop Management System
--
-- Dagdag sa Shop Calendar (migration 43). Ang owner ay puwedeng magsara nang maaga,
-- hal. hanggang 12:00 PM lang:
--   1. app_settings 'shop_closures' -> "early": [{ "date", "closesAt": "12:00", "reason" }]
--      (hiwalay sa "days", na buong araw na sarado)
--   2. close_shop_early(): owner lang. reopen_shop_day(): binubuksan ulit ang buong araw.
--   3. Hindi mabo-book ang arrival time na lampas sa pagsasara, at mas maliit ang
--      trabahong kayang tanggapin sa araw na iyon. Ang may booking na sa lampas na oras
--      ay hindi kina-cancel at hindi Missed: kailangan lang ng bagong date o oras.
--   4. Alam ito ng rider calendar (get_booking_load) at ng chat auto-reply.
--
-- Kung walang half day, walang nagbabago. Safe to re-run.
-- KAILANGANG NA-RUN NA ANG MIGRATION 43 bago ito.
-- =========================================================================

-- -------------------------------------------------------------------------
-- 1. Reading a half day
-- -------------------------------------------------------------------------
-- When the shop closes that day, in minutes after midnight ("12:00" = 720), or NULL when not a half day
CREATE OR REPLACE FUNCTION public.shop_closes_early_at(p_date DATE)
RETURNS INTEGER AS $$
  SELECT split_part(d->>'closesAt', ':', 1)::int * 60 + split_part(d->>'closesAt', ':', 2)::int
  FROM public.app_settings s
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(s.value->'early') = 'array' THEN s.value->'early' ELSE '[]'::jsonb END
  ) AS d
  WHERE s.key = 'shop_closures' AND d->>'date' = p_date::text AND d->>'closesAt' ~ '^[0-9]{2}:[0-9]{2}$'
  LIMIT 1;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.shop_closes_early_at(DATE) FROM PUBLIC, anon, authenticated;

-- 720 -> "12:00 PM"
CREATE OR REPLACE FUNCTION public.clock_text(p_minute INTEGER)
RETURNS TEXT AS $$
  SELECT to_char(TIME '00:00' + make_interval(mins => p_minute), 'FMHH12:MI AM');
$$ LANGUAGE sql IMMUTABLE SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.clock_text(INTEGER) FROM PUBLIC, anon, authenticated;

-- End of a ticket's arrival window in minutes ("... - 12:00 PM" = 720), or NULL without one
CREATE OR REPLACE FUNCTION public.arrival_window_end(p_window TEXT, p_notes TEXT)
RETURNS INTEGER AS $$
DECLARE
  m TEXT[];
BEGIN
  m := regexp_match(
    COALESCE(
      p_window,
      substring(p_notes FROM 'Arrival Window:\s*([0-9]{1,2}:[0-9]{2} [AP]M - [0-9]{1,2}:[0-9]{2} [AP]M)')
    ),
    '-\s*([0-9]{1,2}):([0-9]{2}) ([AP])M\s*$'
  );
  IF m IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN (m[1]::int % 12 + CASE WHEN m[3] = 'P' THEN 12 ELSE 0 END) * 60 + m[2]::int;
END;
$$ LANGUAGE plpgsql IMMUTABLE SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.arrival_window_end(TEXT, TEXT) FROM PUBLIC, anon, authenticated;

-- Why a ticket can't come in on its day ("The shop is closed on Dec 25 (Holiday)."), or NULL when it can
CREATE OR REPLACE FUNCTION public.booking_day_problem(t public.service_tickets)
RETURNS TEXT AS $$
DECLARE
  v_reason TEXT := public.shop_closed_reason(t.dropoff_date);
  v_early INTEGER := public.shop_closes_early_at(t.dropoff_date);
BEGIN
  IF v_reason IS NOT NULL THEN
    RETURN 'The shop is closed on ' || to_char(t.dropoff_date, 'Mon FMDD') || ' (' || v_reason || ').';
  END IF;
  IF v_early IS NOT NULL AND public.arrival_window_end(t.dropoff_window, t.notes) > v_early THEN
    RETURN 'The shop closes at ' || public.clock_text(v_early) || ' on ' || to_char(t.dropoff_date, 'Mon FMDD') || '.';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.booking_day_problem(public.service_tickets) FROM PUBLIC, anon, authenticated;

-- How much online work a day can take. Half day: the work hours from 8:00 AM to closing time.
-- Same math as dayLimits in src/utils/workshopCapacity.ts.
CREATE OR REPLACE FUNCTION public.booking_day_limits_on(p_date DATE, OUT work_limit INTEGER, OUT workstation_limit INTEGER)
AS $$
DECLARE
  v_early INTEGER := public.shop_closes_early_at(p_date);
  v_hours INTEGER;
  v_minutes INTEGER;
BEGIN
  SELECT l.work_limit, l.workstation_limit INTO work_limit, workstation_limit FROM public.booking_day_limits() l;
  IF v_early IS NULL THEN
    RETURN;
  END IF;
  SELECT LEAST(16, GREATEST(1, COALESCE(
    (SELECT CASE WHEN (value->>'workHours') ~ '^[0-9]+$' THEN (value->>'workHours')::int END
       FROM public.app_settings WHERE key = 'booking_capacity'), 8)))
  INTO v_hours;
  v_minutes := LEAST(v_hours * 60, GREATEST(0, v_early - 8 * 60));
  work_limit := work_limit * v_minutes / (v_hours * 60);
  workstation_limit := workstation_limit * v_minutes / (v_hours * 60);
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.booking_day_limits_on(DATE) FROM PUBLIC, anon, authenticated;

-- -------------------------------------------------------------------------
-- 2. Close early, and open the whole day again (owner only)
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.close_shop_early(p_date DATE, p_closes_at TEXT, p_reason TEXT)
RETURNS JSONB AS $$
DECLARE
  clean_reason TEXT := left(btrim(regexp_replace(COALESCE(p_reason, ''), '[\[\]|[:cntrl:]]+', ' ', 'g')), 60);
  v_value JSONB;
  v_minute INTEGER;
  v_was_closed TEXT;
  v_was_early INTEGER;
  t RECORD;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only the shop owner can close the shop early.';
  END IF;
  IF p_date IS NULL OR p_date < (now() AT TIME ZONE 'Asia/Manila')::date THEN
    RAISE EXCEPTION 'A past day can no longer be changed.';
  END IF;
  IF EXTRACT(DOW FROM p_date) = 0 THEN
    RAISE EXCEPTION 'The shop is already closed on Sundays.';
  END IF;
  -- At least the first arrival window (8:00 to 10:00 AM) stays open
  IF p_closes_at IS NULL OR p_closes_at !~ '^(1[0-9]):(00|30)$' OR p_closes_at > '19:00' THEN
    RAISE EXCEPTION 'Please pick a closing time from 10:00 AM to 7:00 PM.';
  END IF;
  IF clean_reason = '' THEN
    RAISE EXCEPTION 'Please pick a reason.';
  END IF;
  v_minute := split_part(p_closes_at, ':', 1)::int * 60 + split_part(p_closes_at, ':', 2)::int;

  -- Same lock a rider's booking takes
  PERFORM pg_advisory_xact_lock(hashtext('motocare_booking_' || p_date::text));
  INSERT INTO public.app_settings (key, value) VALUES ('shop_closures', '{"days": []}'::jsonb)
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO v_value FROM public.app_settings WHERE key = 'shop_closures' FOR UPDATE;
  v_was_closed := public.shop_closed_reason(p_date);
  v_was_early := public.shop_closes_early_at(p_date);

  -- The day leaves the "closed all day" list and gets one half day entry
  v_value := v_value || jsonb_build_object(
    'days', COALESCE(
      (SELECT jsonb_agg(d) FROM jsonb_array_elements(v_value->'days') d WHERE d->>'date' <> p_date::text), '[]'::jsonb),
    'early', COALESCE(
      (SELECT jsonb_agg(d) FROM jsonb_array_elements(COALESCE(v_value->'early', '[]'::jsonb)) d WHERE d->>'date' <> p_date::text),
      '[]'::jsonb
    ) || jsonb_build_object('date', p_date::text, 'closesAt', p_closes_at, 'reason', clean_reason)
  );
  UPDATE public.app_settings SET value = v_value, updated_by = 'owner' WHERE key = 'shop_closures';

  FOR t IN
    SELECT st.user_id, st.ticket_code, m.model, m.plate_number, public.arrival_window_end(st.dropoff_window, st.notes) AS ends
    FROM public.service_tickets st
    LEFT JOIN public.motorcycles m ON m.id = st.motorcycle_id
    WHERE st.dropoff_date = p_date AND st.user_id IS NOT NULL AND public.booking_not_here_yet(st)
  LOOP
    IF t.ends > v_minute THEN
      -- Already told when the day was closed, or closed even earlier
      CONTINUE WHEN v_was_closed IS NOT NULL OR t.ends > v_was_early;
      INSERT INTO public.messages (user_id, sender_role, sender_name, message)
      VALUES (t.user_id, 'admin', 'MotoCare', '[SHOP_CLOSED] ' || jsonb_build_object(
        'ticketCode', t.ticket_code,
        'bikeModel', t.model,
        'plateNumber', t.plate_number,
        'date', p_date::text,
        'closesAt', public.clock_text(v_minute),
        'reason', clean_reason,
        'message', 'The shop closes early on ' || to_char(p_date, 'FMDy, Mon FMDD') || ', at ' || public.clock_text(v_minute)
          || ' (' || clean_reason || '). Your booking is saved. Please pick a new date or time from your Dashboard.'
      )::text);
    ELSIF v_was_closed IS NOT NULL OR t.ends > v_was_early THEN
      INSERT INTO public.messages (user_id, sender_role, sender_name, message)
      VALUES (t.user_id, 'admin', 'MotoCare', '[SHOP_OPEN_AGAIN] ' || jsonb_build_object(
        'ticketCode', t.ticket_code,
        'date', p_date::text,
        'message', 'Good news: the shop will be open on ' || to_char(p_date, 'FMDy, Mon FMDD') || ' until '
          || public.clock_text(v_minute) || '. Your booking stays on that day.'
      )::text);
    END IF;
  END LOOP;

  RETURN v_value;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.close_shop_early(DATE, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_shop_early(DATE, TEXT, TEXT) TO authenticated;

-- From migration 43, and now also for a half day
CREATE OR REPLACE FUNCTION public.reopen_shop_day(p_date DATE)
RETURNS JSONB AS $$
DECLARE
  v_value JSONB;
  v_was_closed TEXT;
  v_was_early INTEGER;
  t RECORD;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only the shop owner can reopen the shop.';
  END IF;
  -- A past closed day stays closed: its bookings would turn into missed ones
  IF p_date IS NULL OR p_date < (now() AT TIME ZONE 'Asia/Manila')::date THEN
    RAISE EXCEPTION 'A past day can no longer be reopened.';
  END IF;

  SELECT value INTO v_value FROM public.app_settings WHERE key = 'shop_closures' FOR UPDATE;
  v_was_closed := public.shop_closed_reason(p_date);
  v_was_early := public.shop_closes_early_at(p_date);
  IF v_value IS NULL OR (v_was_closed IS NULL AND v_was_early IS NULL) THEN
    RETURN COALESCE(v_value, '{"days": []}'::jsonb);
  END IF;

  v_value := v_value || jsonb_build_object(
    'days', COALESCE(
      (SELECT jsonb_agg(d) FROM jsonb_array_elements(v_value->'days') d WHERE d->>'date' <> p_date::text), '[]'::jsonb),
    'early', COALESCE(
      (SELECT jsonb_agg(d) FROM jsonb_array_elements(COALESCE(v_value->'early', '[]'::jsonb)) d WHERE d->>'date' <> p_date::text),
      '[]'::jsonb)
  );
  UPDATE public.app_settings SET value = v_value, updated_by = 'owner' WHERE key = 'shop_closures';

  FOR t IN
    SELECT st.user_id, st.ticket_code
    FROM public.service_tickets st
    WHERE st.dropoff_date = p_date AND st.user_id IS NOT NULL AND public.booking_not_here_yet(st)
      AND (v_was_closed IS NOT NULL OR public.arrival_window_end(st.dropoff_window, st.notes) > v_was_early)
  LOOP
    INSERT INTO public.messages (user_id, sender_role, sender_name, message)
    VALUES (t.user_id, 'admin', 'MotoCare', '[SHOP_OPEN_AGAIN] ' || jsonb_build_object(
      'ticketCode', t.ticket_code,
      'date', p_date::text,
      'message', 'Good news: the shop will be open on ' || to_char(p_date, 'FMDy, Mon FMDD')
        || ' after all. Your booking stays on that day.'
    )::text);
  END LOOP;

  RETURN v_value;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.reopen_shop_day(DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reopen_shop_day(DATE) TO authenticated;

-- -------------------------------------------------------------------------
-- 3. Ticket guard (from migration 43) + half day. The trigger stays the same.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_shop_closed_day()
RETURNS TRIGGER AS $$
DECLARE
  v_problem TEXT;
  v_moved BOOLEAN := true;
  v_catalog JSONB;
  v_limits RECORD;
  v_new RECORD;
  used_work INTEGER;
  used_workstation INTEGER;
BEGIN
  IF NOT public.is_app_request() OR NEW.dropoff_date IS NULL OR COALESCE(NEW.is_walk_in, false) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Closed by the shop, not the rider's fault: not a missed booking
    IF NEW.status IN ('MISSED', 'NO_SHOW') AND OLD.status NOT IN ('MISSED', 'NO_SHOW') THEN
      IF public.booking_not_here_yet(OLD) AND public.booking_day_problem(OLD) IS NOT NULL THEN
        RAISE EXCEPTION 'The shop is closed at that time, so this booking is not missed.';
      END IF;
      RETURN NEW;
    END IF;
    v_moved := NEW.dropoff_date IS DISTINCT FROM OLD.dropoff_date
      OR (OLD.status IN ('MISSED', 'NO_SHOW') AND NEW.status NOT IN ('MISSED', 'NO_SHOW'));
    -- Nothing about the day or the arrival time changed, or the motorcycle is at the shop
    IF NOT public.booking_not_here_yet(NEW)
       OR (NOT v_moved AND public.arrival_window_end(NEW.dropoff_window, NEW.notes)
             IS NOT DISTINCT FROM public.arrival_window_end(OLD.dropoff_window, OLD.notes)) THEN
      RETURN NEW;
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('motocare_booking_' || NEW.dropoff_date::text));
  v_problem := public.booking_day_problem(NEW);
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION '% Please pick another day or an earlier time.', v_problem;
  END IF;

  -- Riders: a half day takes less work (guard_customer_ticket_changes checked the full-day limit)
  IF v_moved AND NOT public.is_workshop_user() AND public.shop_closes_early_at(NEW.dropoff_date) IS NOT NULL THEN
    SELECT value INTO v_catalog FROM public.app_settings WHERE key = 'service_catalog';
    SELECT * INTO v_limits FROM public.booking_day_limits_on(NEW.dropoff_date);
    SELECT * INTO v_new FROM public.ticket_work_load(NEW.service_type, v_catalog);
    SELECT COALESCE(SUM(l.work), 0), COALESCE(SUM(l.workstation), 0)
    INTO used_work, used_workstation
    FROM public.service_tickets t
    CROSS JOIN LATERAL public.ticket_work_load(t.service_type, v_catalog) l
    WHERE t.dropoff_date = NEW.dropoff_date
      AND t.status NOT IN ('CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW')
      AND t.id IS DISTINCT FROM NEW.id;
    IF (used_work > 0 AND used_work + v_new.work > v_limits.work_limit)
       OR (v_new.workstation > 0 AND used_workstation > 0
           AND used_workstation + v_new.workstation > v_limits.workstation_limit) THEN
      RAISE EXCEPTION 'That day is full. Please pick another day.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.guard_shop_closed_day() FROM PUBLIC, anon, authenticated;

-- -------------------------------------------------------------------------
-- 4. Booking calendar (from migration 40) + the smaller limits of half days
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
    'early', COALESCE(
      (SELECT json_agg(json_build_object('date', x.date, 'work_limit', l.work_limit, 'workstation_limit', l.workstation_limit))
       FROM (
         SELECT (e->>'date')::date AS date
         FROM public.app_settings s
         CROSS JOIN LATERAL jsonb_array_elements(
           CASE WHEN jsonb_typeof(s.value->'early') = 'array' THEN s.value->'early' ELSE '[]'::jsonb END
         ) e
         WHERE s.key = 'shop_closures' AND e->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       ) x
       CROSS JOIN LATERAL public.booking_day_limits_on(x.date) l
       WHERE x.date >= (now() AT TIME ZONE 'Asia/Manila')::date),
      '[]'::json
    ),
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
-- 5. Chat auto-reply (from migration 43) that knows the half days
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.auto_reply_to_rider()
RETURNS TRIGGER AS $$
DECLARE
  question TEXT := btrim(NEW.message);
  local_now TIMESTAMP := now() AT TIME ZONE 'Asia/Manila';
  today DATE := (now() AT TIME ZONE 'Asia/Manila')::date;
  topic TEXT;
  tag TEXT := '[AUTO_REPLY]';
  reply TEXT;
  site JSONB;
  open_text TEXT;
  closed_text TEXT;
  address_text TEXT;
  phone_text TEXT;
  hours TEXT[];
  open_minute INT := 8 * 60;
  close_minute INT := 18 * 60;
  now_minute INT;
  t RECORD;
  bike TEXT;
  arrival TEXT;
  is_pending BOOLEAN;
  is_checked_in BOOLEAN;
  line TEXT;
  lines TEXT[] := ARRAY[]::TEXT[];
  open_count INT;
  at_shop_count INT;
  recent_missed BOOLEAN;
  -- Closed days the owner set in the Calendar (migration 43)
  closed_today TEXT;
  closed_next TEXT;
  -- Half day (migration 44)
  early_today INT;
BEGIN
  -- App notices such as a hardcopy request are not chat questions
  IF question ~ '^\[[A-Z_]+\]' THEN
    RETURN NEW;
  END IF;

  topic := CASE question
    WHEN 'Hi, may I know the status of my motorcycle?' THEN 'status'
    WHEN 'Hi, what time can I pick up my motorcycle?' THEN 'pickup'
    WHEN 'Hi, may I get a cost estimate for my repair?' THEN 'cost'
    WHEN 'Hi, I may be late for my appointment. Can I still come in?' THEN 'late'
    WHEN 'Hi, I need help changing my booking.' THEN 'change'
    WHEN 'Hi, how do I book a service?' THEN 'book'
    WHEN 'Hi, what are your shop hours and location?' THEN 'hours'
  END;

  -- Shop details from Website content (Settings), with the same defaults as the website
  SELECT value INTO site FROM public.app_settings WHERE key = 'site_content';
  open_text := COALESCE(NULLIF(btrim(site ->> 'openHours'), ''), '8:00 AM – 6:00 PM');
  closed_text := COALESCE(btrim(site ->> 'closedDays'), 'Sunday');
  address_text := COALESCE(NULLIF(btrim(site ->> 'address'), ''), 'Cay Ban Ban St, Parada, Santa Maria, 3022 Bulacan');
  phone_text := COALESCE(NULLIF(btrim(site ->> 'phone'), ''), '+63 985 245 5897');

  closed_today := public.shop_closed_reason(today);
  early_today := CASE WHEN closed_today IS NULL THEN public.shop_closes_early_at(today) END;

  -- Typed message: only a once-a-day notice while the shop is closed
  IF topic IS NULL THEN
    hours := regexp_match(
      open_text,
      '(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\s*(?:–|—|-|to)\s*(\d{1,2})(?::(\d{2}))?\s*(AM|PM)',
      'i'
    );
    IF hours IS NOT NULL THEN
      open_minute := (hours[1]::INT % 12 + CASE WHEN upper(hours[3]) = 'PM' THEN 12 ELSE 0 END) * 60
        + COALESCE(hours[2]::INT, 0);
      close_minute := (hours[4]::INT % 12 + CASE WHEN upper(hours[6]) = 'PM' THEN 12 ELSE 0 END) * 60
        + COALESCE(hours[5]::INT, 0);
    END IF;

    close_minute := LEAST(close_minute, early_today);
    now_minute := EXTRACT(HOUR FROM local_now)::INT * 60 + EXTRACT(MINUTE FROM local_now)::INT;

    IF NOT (
      -- Short day name ("Sun") matches both "Sun" and "Sunday"
      closed_today IS NOT NULL
      OR closed_text ILIKE '%' || to_char(local_now, 'FMDy') || '%'
      OR now_minute < open_minute
      OR now_minute >= close_minute
    ) THEN
      RETURN NEW;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.messages
      WHERE user_id = NEW.user_id
        AND sender_role = 'admin'
        AND message LIKE '[AUTO\_RECEIVED]%'
        AND public.auto_reply_topic(message) = 'after_hours'
        AND created_at >= (today::TIMESTAMP AT TIME ZONE 'Asia/Manila')
    ) THEN
      RETURN NEW;
    END IF;

    topic := 'after_hours';
    tag := '[AUTO_RECEIVED]';
    reply := 'Thanks for your message. The shop is closed '
      || CASE WHEN closed_today IS NOT NULL THEN 'today (' || closed_today || ')'
              WHEN early_today IS NOT NULL AND now_minute >= early_today THEN 'early today (' || public.clock_text(early_today) || ')'
              ELSE 'right now' END
      || '. We are open ' || open_text
      || CASE WHEN closed_text <> '' THEN ', closed ' || closed_text ELSE '' END
      || '. Our staff will reply when we open.';

  ELSE
    -- The same button pressed again within a minute gets no second reply
    IF EXISTS (
      SELECT 1 FROM public.messages
      WHERE user_id = NEW.user_id
        AND sender_role = 'admin'
        AND (message LIKE '[AUTO\_REPLY]%' OR message LIKE '[AUTO\_RECEIVED]%')
        AND public.auto_reply_topic(message) = topic
        AND created_at > now() - INTERVAL '1 minute'
    ) THEN
      RETURN NEW;
    END IF;

    -- What the rider has right now
    SELECT count(*),
           count(*) FILTER (
             WHERE COALESCE(st.stage, 1) > 1
                OR st.status = 'READY_FOR_PICKUP'
                OR COALESCE(st.notes, '') LIKE '%[CHECKED\_IN%'
                OR COALESCE(st.notes, '') LIKE '%[LATE\_CHECKIN\_OVERRIDE%'
                OR (st.assigned_bay IS NOT NULL AND st.assigned_bay NOT IN ('', 'Bay Assignment Pending'))
           )
      INTO open_count, at_shop_count
    FROM public.service_tickets st
    WHERE st.user_id = NEW.user_id
      AND st.status NOT IN ('COMPLETED', 'CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW');

    recent_missed := EXISTS (
      SELECT 1 FROM public.service_tickets st
      WHERE st.user_id = NEW.user_id
        AND st.status IN ('MISSED', 'NO_SHOW')
        AND st.dropoff_date >= today - 14
    );

    IF topic = 'hours' THEN
      SELECT string_agg(
               to_char(g, 'FMDy, Mon FMDD') || ' (' || COALESCE(public.shop_closed_reason(g::date),
                 'from ' || public.clock_text(public.shop_closes_early_at(g::date))) || ')', ', ' ORDER BY g)
        INTO closed_next
      FROM generate_series(today::timestamp, (today + 14)::timestamp, INTERVAL '1 day') g
      WHERE public.shop_closed_reason(g::date) IS NOT NULL OR public.shop_closes_early_at(g::date) IS NOT NULL;
      reply := 'We are open ' || open_text
        || CASE WHEN closed_text <> '' THEN ', closed ' || closed_text ELSE '' END
        || COALESCE('. We are also closed on ' || closed_next, '')
        || '. Address: ' || address_text || '. Phone: ' || phone_text || '.';

    ELSIF topic = 'book' THEN
      reply := 'Tap Book Service on your Dashboard. Pick a service, your motorcycle, and a drop-off day and time. '
        || 'The shop accepts your booking before your drop-off day, and you get an email when it does.';

    ELSIF topic IN ('cost', 'late', 'change') AND open_count = 0 THEN
      IF topic = 'change' AND recent_missed THEN
        reply := 'Your missed booking can be moved to a new date. Open your Dashboard and tap Pick a new date.';
      ELSIF topic = 'cost' THEN
        reply := 'You have no booking right now. The shop gives the price after checking your motorcycle. '
          || 'You can book a Check-up / Diagnose from your Dashboard.';
      ELSE
        reply := 'You have no booking right now. You can book one from your Dashboard.';
      END IF;

    ELSIF topic = 'cost' THEN
      tag := '[AUTO_RECEIVED]';
      reply := 'The price is given after the mechanic checks your motorcycle, and we ask you first before adding any parts. '
        || 'Our staff will reply during shop hours if you have more questions.';

    ELSIF topic = 'late' THEN
      tag := '[AUTO_RECEIVED]';
      SELECT COALESCE(
               st.dropoff_window,
               substring(st.notes FROM 'Arrival Window:\s*([0-9]{1,2}:[0-9]{2} [AP]M - [0-9]{1,2}:[0-9]{2} [AP]M)')
             ) AS win
        INTO t
      FROM public.service_tickets st
      WHERE st.user_id = NEW.user_id
        AND st.dropoff_date = today
        AND st.status NOT IN ('COMPLETED', 'CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW')
        AND COALESCE(st.notes, '') NOT LIKE '%[CHECKED\_IN%'
        AND COALESCE(st.notes, '') NOT LIKE '%[LATE\_CHECKIN\_OVERRIDE%'
      ORDER BY st.created_at
      LIMIT 1;
      IF closed_today IS NOT NULL THEN
        reply := 'The shop is closed today (' || closed_today || '), so you are not late. '
          || 'Please pick a new date from your Dashboard if you have a booking today.';
      ELSIF FOUND AND t.win IS NOT NULL THEN
        arrival := regexp_replace(regexp_replace(t.win, '^0', ''), ' - 0?', ' – ');
        reply := 'Your drop-off today is ' || arrival || '. We wait up to 30 minutes after that; '
          || 'after that the booking is marked as missed. Our staff will reply during shop hours.';
      ELSE
        reply := 'Thanks for letting us know. Our staff will reply during shop hours.';
      END IF;

    ELSIF topic = 'change' THEN
      tag := '[AUTO_RECEIVED]';
      IF at_shop_count > 0 AND at_shop_count = open_count THEN
        reply := 'Your motorcycle is already at the shop, so the booking can''t be changed from the app. '
          || 'Our staff will reply during shop hours.';
      ELSE
        reply := 'You can reschedule or cancel from your Dashboard until your motorcycle is at the shop. '
          || 'If you need more help, our staff will reply during shop hours.';
      END IF;

    ELSE
      -- status / pickup: one line per open (or recently missed) booking
      FOR t IN
        SELECT st.status, st.stage, st.notes, st.dropoff_date, st.dropoff_window, st.is_walk_in,
               st.estimated_pickup, st.assigned_bay, 
               CASE WHEN public.booking_not_here_yet(st) THEN public.booking_day_problem(st) END AS day_problem, m.model, m.plate_number
        FROM public.service_tickets st
        LEFT JOIN public.motorcycles m ON m.id = st.motorcycle_id
        WHERE st.user_id = NEW.user_id
          AND st.status NOT IN ('COMPLETED', 'CANCELLED', 'CANCELLED_BY_ADMIN')
          AND (st.status NOT IN ('MISSED', 'NO_SHOW') OR st.dropoff_date >= today - 7)
        ORDER BY st.dropoff_date, st.created_at
        LIMIT 3
      LOOP
        bike := COALESCE(t.model, 'Your motorcycle')
          || CASE WHEN t.plate_number IS NOT NULL THEN ' (' || t.plate_number || ')' ELSE '' END;
        is_pending := t.status = 'PENDING_CONFIRMATION'
          OR strpos(COALESCE(t.notes, ''), '[BOOKING:PENDING_CONFIRMATION]') > 0;
        is_checked_in := strpos(COALESCE(t.notes, ''), '[CHECKED_IN') > 0
          OR strpos(COALESCE(t.notes, ''), '[LATE_CHECKIN_OVERRIDE') > 0;
        arrival := COALESCE(
          t.dropoff_window,
          substring(t.notes FROM 'Arrival Window:\s*([0-9]{1,2}:[0-9]{2} [AP]M - [0-9]{1,2}:[0-9]{2} [AP]M)')
        );
        arrival := regexp_replace(regexp_replace(arrival, '^0', ''), ' - 0?', ' – ');

        IF t.status IN ('MISSED', 'NO_SHOW') THEN
          line := bike || ': This booking was missed. You can pick a new date from your Dashboard.';

        ELSIF t.day_problem IS NOT NULL THEN
          line := bike || ': ' || t.day_problem || ' Your booking is saved. Please pick a new date or time from your Dashboard.';

        ELSIF is_pending THEN
          line := bike || ': Your booking for ' || to_char(t.dropoff_date, 'Mon FMDD')
            || ' is waiting for the shop to accept it.';

        ELSIF NOT COALESCE(t.is_walk_in, false) AND NOT is_checked_in AND (
          strpos(COALESCE(t.notes, ''), '[BOOKING:PENDING_DROPOFF]') > 0 OR t.dropoff_date >= today
        ) AND COALESCE(t.stage, 1) = 1
          AND (t.assigned_bay IS NULL OR t.assigned_bay IN ('', 'Bay Assignment Pending')) THEN
          line := bike || ': Booked for ' || to_char(t.dropoff_date, 'Mon FMDD')
            || COALESCE(', ' || arrival, '') || '.'
            || CASE WHEN topic = 'pickup' THEN ' It is not at the shop yet, so there is no pickup time.'
                    ELSE ' Please bring it to the shop.' END;

        ELSIF t.stage = 5 OR t.status = 'READY_FOR_PICKUP' THEN
          line := bike || ': Ready for pickup. You can pick it up during shop hours and pay in cash at the counter.';

        ELSIF topic = 'status' AND btrim(COALESCE(t.assigned_bay, '')) = 'Quick job' THEN
          -- Quick job (migration 41): 3 steps, Check-in, Repair, Ready (no Inspection or Testing)
          line := bike || ': At the shop. Step '
            || CASE WHEN COALESCE(t.stage, 1) >= 3 THEN 2 ELSE 1 END || ' of 3: '
            || CASE WHEN COALESCE(t.stage, 1) >= 3 THEN 'Repair' ELSE 'Check-in' END || '.';

        ELSIF topic = 'status' THEN
          line := bike || ': At the shop. Step ' || t.stage || ' of 5: '
            || (ARRAY['Check-in', 'Inspection', 'Repair', 'Testing', 'Ready'])[GREATEST(1, LEAST(5, t.stage))] || '.';

        ELSIF t.estimated_pickup ~ '[0-9]' THEN
          line := bike || ': Estimated ready by ' || t.estimated_pickup || '. This can still change.';

        ELSE
          line := bike || ': There is no estimated time yet. Our staff will update you.';
          tag := '[AUTO_RECEIVED]';
        END IF;

        lines := lines || line;
      END LOOP;

      reply := CASE WHEN cardinality(lines) > 0
        THEN array_to_string(lines, E'\n')
        ELSE 'You have no booking right now. You can book one from your Dashboard.'
      END;
    END IF;
  END IF;

  -- The reply must always sort after the question saved in this same transaction
  INSERT INTO public.messages (user_id, sender_role, sender_name, message, created_at)
  VALUES (
    NEW.user_id,
    'admin',
    'MotoCare',
    tag || ' ' || jsonb_build_object('topic', topic, 'message', reply)::TEXT,
    GREATEST(clock_timestamp(), NEW.created_at + INTERVAL '1 millisecond')
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE LOG 'auto_reply_to_rider failed: %', SQLERRM;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

NOTIFY pgrst, 'reload schema';
