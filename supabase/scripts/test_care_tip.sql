-- =========================================================================
-- TEST / DEMO: magpadala ng sample na monthly care tip email NGAYON
-- (hindi na hinihintay ang isang buwan). Hindi ito migration; puwedeng ulitin.
--
-- Kailangan: na-run ang migration 46 at na-deploy ang bagong notify-customer.
--
-- PAANO (Supabase > SQL Editor):
--   1. I-run ang STEP 1. Kopyahin ang "id" ng isang COMPLETED na ticket ng rider
--      na totoong email mo (para makita mo ang email).
--   2. Sa STEP 2, palitan ang PASTE-TICKET-ID-HERE ng id na iyon. Ang "month" (1 hanggang 12)
--      ang pipili ng tip: 1 gulong, 2 langis, 3 preno, 4 ilaw, 5 chain/CVT, 7-12 may "past its
--      6-month maintenance". I-run.
--   3. Sa STEP 3, makikita ang sagot ("sent" o ang dahilan kung bakit hindi).
--      Tingnan din ang inbox (at Spam). Kung naka-off ang care tips ng rider sa Settings,
--      "skipped: rider turned off care tips" ang lalabas; tama iyon.
-- =========================================================================

-- STEP 1: released tickets ng mga rider (pinakabago muna), at kung naka-off ang tips nila
SELECT t.id, t.ticket_code, p.full_name, p.email, m.model, p.care_tips_off,
       (COALESCE(t.paid_at, t.updated_at) AT TIME ZONE 'Asia/Manila')::date AS released_on
FROM public.service_tickets t
JOIN public.profiles p ON p.id = t.user_id
LEFT JOIN public.motorcycles m ON m.id = t.motorcycle_id
WHERE t.status = 'COMPLETED'
ORDER BY COALESCE(t.paid_at, t.updated_at) DESC
LIMIT 20;

-- STEP 2: ipadala ang sample care tip
SELECT net.http_post(
  url := 'https://cqkwlyqajtajkvctgdeu.supabase.co/functions/v1/notify-customer',
  headers := public.notify_customer_headers(),
  body := jsonb_build_object('kind', 'care_tip_test', 'ticket_id', 'PASTE-TICKET-ID-HERE', 'month', 1)
) AS request_id;

-- STEP 3 (maghintay ng ilang segundo): ang sagot ng email function
SELECT id, status_code, content
FROM net._http_response
ORDER BY created DESC
LIMIT 3;
