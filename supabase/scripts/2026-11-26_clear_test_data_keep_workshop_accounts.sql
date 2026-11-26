-- =========================================================================
-- ONE-TIME DATA CLEANUP (not a migration) — 2026-11-26
-- Binubura ang LAHAT ng test data bago gamitin ang live site (www.motocare.live).
--
-- MABUBURA:
--   - Lahat ng rider (customer) accounts, pati ang login nila (auth.users)
--     at mga account na walang profile
--   - Lahat ng service tickets (online bookings at walk-ins)
--   - Lahat ng motorcycles, chats, reviews, email records, phone change requests
--   - Lahat ng Activity Logs (mag-iiwan ng isang "Test data cleared" na entry)
--
-- MATITIRA (hindi gagalawin):
--   - Mga account na admin (owner) at staff
--   - Settings: services at presyo, bays, homepage content, mechanics list at photos,
--     motorcycle models
--
-- HINDI NA MAIBABALIK. Pareho ang database ng local at live.
--
-- PAANO GAMITIN (Supabase > SQL Editor):
--   1. I-run muna ang STEP 1 (i-highlight ang dalawang SELECT, saka Run).
--      Tingnan kung tama: ang "KEEP" ay ang owner at staff lang.
--   2. Kapag tama, i-run ang STEP 2 (i-highlight ang buong DO block, saka Run).
--      Kung walang admin na matitira, walang mabubura at may error na lalabas.
--   3. I-run ulit ang STEP 1 para makitang 0 na ang mga bilang.
-- =========================================================================

-- STEP 1A: PREVIEW NG ACCOUNTS (walang binabago)
SELECT
  CASE WHEN p.role IN ('admin', 'staff') THEN 'KEEP' ELSE 'DELETE' END AS gagawin,
  COALESCE(p.role, '(walang profile)') AS role,
  u.email,
  (u.created_at AT TIME ZONE 'Asia/Manila')::date AS created_on
FROM auth.users u
LEFT JOIN public.profiles p ON p.id = u.id
ORDER BY gagawin DESC, role, u.email;

-- STEP 1B: BILANG NG DATA NA MABUBURA (walang binabago)
SELECT 'service_tickets' AS table_name, COUNT(*) AS rows FROM public.service_tickets
UNION ALL SELECT 'motorcycles', COUNT(*) FROM public.motorcycles
UNION ALL SELECT 'messages', COUNT(*) FROM public.messages
UNION ALL SELECT 'customer_reviews', COUNT(*) FROM public.customer_reviews
UNION ALL SELECT 'notification_log', COUNT(*) FROM public.notification_log
UNION ALL SELECT 'phone_change_requests', COUNT(*) FROM public.phone_change_requests
UNION ALL SELECT 'audit_logs', COUNT(*) FROM public.audit_logs
UNION ALL SELECT 'rider accounts', COUNT(*)
  FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id
  WHERE p.role IS NULL OR p.role NOT IN ('admin', 'staff');


-- STEP 2: DELETE (iisang transaction: kapag may error, walang mabubura)
DO $$
DECLARE
  admins_kept INTEGER;
  staff_kept INTEGER;
  riders INTEGER;
  tickets INTEGER;
BEGIN
  SELECT COUNT(*) FILTER (WHERE role = 'admin'), COUNT(*) FILTER (WHERE role = 'staff')
  INTO admins_kept, staff_kept
  FROM public.profiles;

  IF admins_kept < 1 THEN
    RAISE EXCEPTION 'No admin account found. Nothing was deleted.';
  END IF;

  SELECT COUNT(*) INTO tickets FROM public.service_tickets;
  SELECT COUNT(*) INTO riders
  FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id
  WHERE p.role IS NULL OR p.role NOT IN ('admin', 'staff');

  -- Tickets first: their chats, reviews and email records go with them (ON DELETE CASCADE)
  DELETE FROM public.service_tickets;
  DELETE FROM public.messages;
  DELETE FROM public.customer_reviews;
  DELETE FROM public.notification_log;
  DELETE FROM public.phone_change_requests;
  DELETE FROM public.motorcycles;
  DELETE FROM public.audit_logs;

  -- Rider logins (their profiles go with them); owner and staff stay
  DELETE FROM auth.users u
  WHERE NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = u.id AND p.role IN ('admin', 'staff')
  );

  INSERT INTO public.audit_logs (ticket_code, action, actor, details, previous_value, new_value)
  VALUES (
    'SYSTEM',
    'TEST_DATA_DELETED',
    'Shop owner (SQL Editor)',
    'Cleared all test data before going live: ' || tickets || ' tickets and ' || riders
      || ' rider accounts. Kept ' || admins_kept || ' owner and ' || staff_kept
      || ' staff accounts and all shop settings.',
    tickets || ' tickets, ' || riders || ' riders',
    'Deleted'
  );

  RAISE NOTICE 'Deleted % tickets and % rider accounts. Kept % owner and % staff accounts.',
    tickets, riders, admins_kept, staff_kept;
END $$;
