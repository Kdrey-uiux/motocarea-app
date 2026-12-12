-- =========================================================================
-- 50: SMARTER AUTO REPLY FOR TYPED MESSAGES (like a page inbox)
-- Same as the auto reply of migration 44, plus:
--   1. A typed message is matched to a question from common English and Tagalog words
--      ("magkano", "status", "anong oras", "saan kayo", "resched"...) and gets the same answer
--      as the quick question. It is saved as [AUTO_RECEIVED], so staff still see it as waiting.
--   2. While the shop is open, the first typed message of the day gets a welcome reply.
--      (While it is closed, the closed notice of migration 44 is unchanged.)
-- Safe to re-run. Run in the Supabase SQL Editor after migration 44.
-- =========================================================================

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
  -- Typed messages (migration 50)
  lowered TEXT;
  guessed BOOLEAN := false;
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

  -- A typed message (migration 50): guess the question from common English and Tagalog words,
  -- so the rider gets an answer right away. Staff still see it as waiting, since it is a guess.
  IF topic IS NULL THEN
    lowered := lower(question);
    topic := CASE
      WHEN lowered ~ '(resched|re-sched|\mcancel|change (my )?(booking|date|time|schedule)|ilipat|palitan|move my booking)' THEN 'change'
      WHEN lowered ~ '(\mlate\M|ma-?late|male-?late|traffic|delay)' THEN 'late'
      WHEN lowered ~ '(magkano|how much|\mprice|presyo|\mcost|estimate|bayad|\mrate\M)' THEN 'cost'
      WHEN lowered ~ '(pick ?up|kukunin|makukuha|makuha|kunin|anong oras.*(tapos|ready|kuha)|what time.*ready|when.*ready)' THEN 'pickup'
      WHEN lowered ~ '(status|update|kumusta|kamusta|ano na|tapos na|ready na|done na|asan na|progress)' THEN 'status'
      WHEN lowered ~ '(\mhours?\M|\mopen\M|sarado|\mclosed?\M|location|address|saan|where|direction|landmark|contact|\mnumber\M)' THEN 'hours'
      WHEN lowered ~ '(\mbook|appointment|reserve|pa-?schedule|pagawa|pa-?gawa|pa-?ayos)' THEN 'book'
    END;
    guessed := topic IS NOT NULL;
  END IF;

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
      -- Shop is open (migration 50): a welcome once a day, like a page inbox; then staff reply
      IF EXISTS (
        SELECT 1 FROM public.messages
        WHERE user_id = NEW.user_id
          AND sender_role = 'admin'
          AND message LIKE '[AUTO\_RECEIVED]%'
          AND public.auto_reply_topic(message) = 'welcome'
          AND created_at >= (today::TIMESTAMP AT TIME ZONE 'Asia/Manila')
      ) THEN
        RETURN NEW;
      END IF;

      INSERT INTO public.messages (user_id, sender_role, sender_name, message, created_at)
      VALUES (
        NEW.user_id,
        'admin',
        'MotoCare',
        '[AUTO_RECEIVED] ' || jsonb_build_object(
          'topic', 'welcome',
          'message', 'Hi! Thanks for messaging the shop. Our staff will reply here soon. '
            || 'For a quick answer, tap a question under the chat, like Repair status, Pickup time or Shop hours.'
        )::TEXT,
        GREATEST(clock_timestamp(), NEW.created_at + INTERVAL '1 millisecond')
      );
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

  -- A guessed answer still waits for staff, in case the guess is wrong (migration 50)
  IF guessed THEN
    tag := '[AUTO_RECEIVED]';
    reply := reply || E'\n' || 'Our staff will also read your message and reply during shop hours.';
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
