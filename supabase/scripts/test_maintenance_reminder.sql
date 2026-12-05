-- =========================================================================
-- TEST / DEMO: magpadala ng sample na maintenance reminder email NGAYON
-- (hindi na hinihintay ang 6 na buwan). Hindi ito migration; puwedeng ulitin.
--
-- Kailangan: na-deploy na ang bagong notify-customer at na-run ang migration 37.
--
-- PAANO (Supabase > SQL Editor):
--   1. I-run ang STEP 1. Kopyahin ang "id" ng isang COMPLETED na ticket ng isang rider
--      na may account (dapat totoong email mo ang rider, para makita mo ang email).
--   2. Sa STEP 2, palitan ang PASTE-TICKET-ID-HERE ng id na iyon, tapos i-run.
--   3. Sa STEP 3, makikita ang sagot ng email function ("sent" o ang dahilan kung bakit hindi).
--      Tingnan din ang inbox (at Spam) ng rider.
-- =========================================================================

-- STEP 1: released tickets ng mga rider (pinakabago muna)
SELECT t.id, t.ticket_code, p.full_name, p.email, m.model,
       (COALESCE(t.paid_at, t.updated_at) AT TIME ZONE 'Asia/Manila')::date AS released_on
FROM public.service_tickets t
JOIN public.profiles p ON p.id = t.user_id
LEFT JOIN public.motorcycles m ON m.id = t.motorcycle_id
WHERE t.status = 'COMPLETED'
ORDER BY COALESCE(t.paid_at, t.updated_at) DESC
LIMIT 20;

-- STEP 2: ipadala ang sample email
SELECT net.http_post(
  url := 'https://cqkwlyqajtajkvctgdeu.supabase.co/functions/v1/notify-customer',
  headers := public.notify_customer_headers(),
  body := jsonb_build_object('kind', 'maintenance_test', 'ticket_id', 'PASTE-TICKET-ID-HERE')
) AS request_id;

-- STEP 3 (maghintay ng ilang segundo): ang sagot ng email function
SELECT id, status_code, content
FROM net._http_response
ORDER BY created DESC
LIMIT 3;
