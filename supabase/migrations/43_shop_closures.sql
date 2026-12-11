-- =========================================================================
-- 43: SHOP CALENDAR — mga araw na sarado ang shop (kahit weekday)
-- MotoCare Workshop Management System
--
-- Ang owner ang nagsasara o nagbubukas ng araw sa Calendar page (staff: view lang).
--   1. app_settings 'shop_closures': { "days": [{ "date": "2026-12-24", "reason": "Holiday" }] }
--      Nababasa ng lahat (kailangan ng rider calendar); owner lang ang nakakapagbago.
--   2. close_shop_days() / reopen_shop_day(): owner lang; may chat notice sa mga rider
--      na may booking sa araw na iyon. HINDI kina-cancel ang booking nila.
--   3. Guard sa service_tickets: walang booking o reschedule sa saradong araw, at hindi
--      nagiging Missed ang booking na natapat sa saradong araw.
--   4. Chat auto-reply (galing sa migration 41): alam na kung sarado ang shop.
--
-- Kung walang saradong araw, walang nagbabago sa dating takbo ng system.
-- Safe to re-run. Run in the Supabase SQL Editor after migration 42.
-- =========================================================================

-- -------------------------------------------------------------------------
-- 1. The list of closed days: everyone reads it, only the owner changes it
-- -------------------------------------------------------------------------
DROP POLICY IF EXISTS "Settings: public read" ON public.app_settings;
CREATE POLICY "Settings: public read" ON public.app_settings
  FOR SELECT TO anon, authenticated
  USING (key IN ('site_content', 'service_catalog', 'workshop_bays', 'shop_closures'));

CREATE OR REPLACE FUNCTION public.protect_shop_closures_setting()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.key <> 'shop_closures' AND (TG_OP = 'INSERT' OR OLD.key <> 'shop_closures') THEN
    RETURN NEW;
  END IF;

  IF public.is_app_request() AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only the shop owner can close or reopen the shop.';
  END IF;

  IF NEW.key = 'shop_closures' AND jsonb_typeof(NEW.value->'days') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'The list of closed days is not valid.';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.protect_shop_closures_setting() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trigger_protect_shop_closures_setting ON public.app_settings;
CREATE TRIGGER trigger_protect_shop_closures_setting
BEFORE INSERT OR UPDATE ON public.app_settings
FOR EACH ROW EXECUTE FUNCTION public.protect_shop_closures_setting();

INSERT INTO public.app_settings (key, value, updated_by)
VALUES ('shop_closures', '{"days": []}'::jsonb, 'migration 43')
ON CONFLICT (key) DO NOTHING;

-- Why the shop is closed that day, or NULL when it is open (Sundays are not in this list)
CREATE OR REPLACE FUNCTION public.shop_closed_reason(p_date DATE)
RETURNS TEXT AS $$
  SELECT COALESCE(NULLIF(d->>'reason', ''), 'Closed')
  FROM public.app_settings s
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(s.value->'days') = 'array' THEN s.value->'days' ELSE '[]'::jsonb END
  ) AS d
  WHERE s.key = 'shop_closures' AND d->>'date' = p_date::text
  LIMIT 1;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.shop_closed_reason(DATE) FROM PUBLIC, anon, authenticated;

-- An online booking whose motorcycle is not at the shop yet (same as isNotHereYet in src/utils/shopClosures.ts)
CREATE OR REPLACE FUNCTION public.booking_not_here_yet(t public.service_tickets)
RETURNS BOOLEAN AS $$
  SELECT NOT COALESCE(t.is_walk_in, false)
    AND COALESCE(t.stage, 1) <= 1
    AND t.status NOT IN ('COMPLETED', 'CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW', 'READY_FOR_PICKUP')
    AND COALESCE(t.assigned_bay, '') IN ('', 'Bay Assignment Pending')
    AND strpos(COALESCE(t.notes, ''), '[CHECKED_IN') = 0
    AND strpos(COALESCE(t.notes, ''), '[LATE_CHECKIN_OVERRIDE') = 0;
$$ LANGUAGE sql STABLE SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.booking_not_here_yet(public.service_tickets) FROM PUBLIC, anon, authenticated;

-- -------------------------------------------------------------------------
-- 2. Close and reopen days (owner only)
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.close_shop_days(p_from DATE, p_to DATE, p_reason TEXT)
RETURNS JSONB AS $$
DECLARE
  today DATE := (now() AT TIME ZONE 'Asia/Manila')::date;
  clean_reason TEXT := left(btrim(regexp_replace(COALESCE(p_reason, ''), '[\[\]|[:cntrl:]]+', ' ', 'g')), 60);
  v_day DATE;
  v_value JSONB;
  t RECORD;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only the shop owner can close the shop.';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RAISE EXCEPTION 'Please pick the first and last day to close.';
  END IF;
  IF p_from < today THEN
    RAISE EXCEPTION 'A past day can no longer be closed.';
  END IF;
  IF p_to - p_from > 30 THEN
    RAISE EXCEPTION 'You can close up to 31 days at a time.';
  END IF;
  IF clean_reason = '' THEN
    RAISE EXCEPTION 'Please pick a reason.';
  END IF;

  -- Same lock a rider's booking takes, so nobody books a day while it is being closed
  FOR v_day IN SELECT g::date FROM generate_series(p_from::timestamp, p_to::timestamp, INTERVAL '1 day') g ORDER BY 1 LOOP
    PERFORM pg_advisory_xact_lock(hashtext('motocare_booking_' || v_day::text));
  END LOOP;

  INSERT INTO public.app_settings (key, value) VALUES ('shop_closures', '{"days": []}'::jsonb)
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO v_value FROM public.app_settings WHERE key = 'shop_closures' FOR UPDATE;

  -- Sundays are always closed, so they are left out. Days already closed keep their reason.
  FOR v_day IN SELECT g::date FROM generate_series(p_from::timestamp, p_to::timestamp, INTERVAL '1 day') g ORDER BY 1 LOOP
    CONTINUE WHEN EXTRACT(DOW FROM v_day) = 0;
    CONTINUE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(v_value->'days') d WHERE d->>'date' = v_day::text);

    v_value := jsonb_set(v_value, '{days}', (v_value->'days') || jsonb_build_object('date', v_day::text, 'reason', clean_reason));

    -- Chat notice to riders booked that day (the booking stays; they pick a new date)
    FOR t IN
      SELECT st.user_id, st.ticket_code, m.model, m.plate_number
      FROM public.service_tickets st
      LEFT JOIN public.motorcycles m ON m.id = st.motorcycle_id
      WHERE st.dropoff_date = v_day AND st.user_id IS NOT NULL AND public.booking_not_here_yet(st)
    LOOP
      INSERT INTO public.messages (user_id, sender_role, sender_name, message)
      VALUES (t.user_id, 'admin', 'MotoCare', '[SHOP_CLOSED] ' || jsonb_build_object(
        'ticketCode', t.ticket_code,
        'bikeModel', t.model,
        'plateNumber', t.plate_number,
        'date', v_day::text,
        'reason', clean_reason,
        'message', 'The shop is closed on ' || to_char(v_day, 'FMDy, Mon FMDD') || ' (' || clean_reason
          || '). Your booking is saved. Please pick a new date from your Dashboard.'
      )::text);
    END LOOP;
  END LOOP;

  UPDATE public.app_settings SET value = v_value, updated_by = 'owner' WHERE key = 'shop_closures';
  RETURN v_value;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.close_shop_days(DATE, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_shop_days(DATE, DATE, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.reopen_shop_day(p_date DATE)
RETURNS JSONB AS $$
DECLARE
  v_value JSONB;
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
  IF v_value IS NULL OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_value->'days') d WHERE d->>'date' = p_date::text) THEN
    RETURN COALESCE(v_value, '{"days": []}'::jsonb);
  END IF;

  v_value := jsonb_set(v_value, '{days}', COALESCE(
    (SELECT jsonb_agg(d) FROM jsonb_array_elements(v_value->'days') d WHERE d->>'date' <> p_date::text),
    '[]'::jsonb
  ));
  UPDATE public.app_settings SET value = v_value, updated_by = 'owner' WHERE key = 'shop_closures';

  FOR t IN
    SELECT st.user_id, st.ticket_code
    FROM public.service_tickets st
    WHERE st.dropoff_date = p_date AND st.user_id IS NOT NULL AND public.booking_not_here_yet(st)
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
-- 3. Tickets: no booking on a closed day, and a closed day is never "missed"
--    Named to run after trigger_guard_customer_ticket_changes (BEFORE triggers go by
--    name), which already holds the rider lock: rider first, then the date.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_shop_closed_day()
RETURNS TRIGGER AS $$
DECLARE
  v_reason TEXT;
BEGIN
  IF NOT public.is_app_request() OR NEW.dropoff_date IS NULL OR COALESCE(NEW.is_walk_in, false) THEN
    RETURN NEW;
  END IF;

  -- Closed by the shop, not the rider's fault: not a missed booking
  IF TG_OP = 'UPDATE' THEN
    IF NEW.status IN ('MISSED', 'NO_SHOW') AND OLD.status NOT IN ('MISSED', 'NO_SHOW') THEN
      IF public.booking_not_here_yet(OLD) AND public.shop_closed_reason(OLD.dropoff_date) IS NOT NULL THEN
        RAISE EXCEPTION 'The shop is closed that day, so this booking is not missed.';
      END IF;
      RETURN NEW;
    END IF;
    IF NOT public.booking_not_here_yet(NEW)
       OR (NEW.dropoff_date IS NOT DISTINCT FROM OLD.dropoff_date
           AND NOT (OLD.status IN ('MISSED', 'NO_SHOW') AND NEW.status NOT IN ('MISSED', 'NO_SHOW'))) THEN
      RETURN NEW;
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('motocare_booking_' || NEW.dropoff_date::text));
  v_reason := public.shop_closed_reason(NEW.dropoff_date);
  IF v_reason IS NOT NULL THEN
    RAISE EXCEPTION 'The shop is closed on % (%). Please pick another day.', to_char(NEW.dropoff_date, 'Mon FMDD'), v_reason;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.guard_shop_closed_day() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trigger_guard_shop_closed_day ON public.service_tickets;
CREATE TRIGGER trigger_guard_shop_closed_day
BEFORE INSERT OR UPDATE ON public.service_tickets
FOR EACH ROW EXECUTE FUNCTION public.guard_shop_closed_day();

-- -------------------------------------------------------------------------
-- 4. Chat auto-reply (from migration 41) that knows the closed days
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
      || CASE WHEN closed_today IS NOT NULL THEN 'today (' || closed_today || ')' ELSE 'right now' END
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
      SELECT string_agg(to_char(g, 'FMDy, Mon FMDD') || ' (' || public.shop_closed_reason(g::date) || ')', ', ' ORDER BY g)
        INTO closed_next
      FROM generate_series(today::timestamp, (today + 14)::timestamp, INTERVAL '1 day') g
      WHERE public.shop_closed_reason(g::date) IS NOT NULL;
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
               st.estimated_pickup, st.assigned_bay, public.booking_not_here_yet(st) AS not_here, m.model, m.plate_number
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

        ELSIF t.not_here AND public.shop_closed_reason(t.dropoff_date) IS NOT NULL THEN
          line := bike || ': The shop is closed on ' || to_char(t.dropoff_date, 'Mon FMDD') || ' ('
            || public.shop_closed_reason(t.dropoff_date) || '). Your booking is saved. Please pick a new date from your Dashboard.';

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
