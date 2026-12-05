-- =========================================================================
-- BACKUP NG LAHAT NG DATA (hindi migration; walang binabago, puwedeng ulitin)
--
-- Ang free plan ng Supabase ay walang automatic backup. Kinukuha nito ang LAHAT ng data
-- sa iisang JSON: accounts (walang password), tickets, motorcycles, chat, reviews,
-- activity logs, email/SMS logs, at settings (services, bays, mechanics, website text).
-- Ang istruktura ng database (tables, rules) ay nasa GitHub na (supabase/migrations).
--
-- PAANO (Supabase > SQL Editor):
--   1. I-paste ito sa bagong query at i-Run.
--   2. Isang row ang lalabas (column "motocare_backup").
--   3. I-click ang Export (sa itaas ng results) > Download JSON (o CSV).
--   4. Palitan ang pangalan ng file, hal. motocare-backup-2026-12-13.json, at itago sa
--      Google Drive o USB. May personal na data ito (pangalan, email, number), kaya
--      huwag i-share at huwag i-upload sa GitHub.
--
-- Hindi kasama: mga password (hawak ng Supabase Auth, hindi makukuha ninuman) at ang
-- mga larawan ng mechanic (Storage > mechanic-photos: i-download nang mano-mano).
-- =========================================================================

SELECT jsonb_build_object(
  'backup_taken_at', now(),
  'note', 'MotoCare data backup. Schema is in supabase/migrations (GitHub).',
  'auth_users', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', u.id, 'email', u.email, 'phone', u.phone, 'created_at', u.created_at,
      'email_confirmed_at', u.email_confirmed_at, 'phone_confirmed_at', u.phone_confirmed_at,
      'last_sign_in_at', u.last_sign_in_at, 'provider', u.raw_app_meta_data ->> 'provider'
    ) ORDER BY u.created_at), '[]'::jsonb)
    FROM auth.users u
  ),
  'profiles', (SELECT COALESCE(jsonb_agg(t ORDER BY t.created_at), '[]'::jsonb) FROM public.profiles t),
  'motorcycles', (SELECT COALESCE(jsonb_agg(t ORDER BY t.created_at), '[]'::jsonb) FROM public.motorcycles t),
  'service_tickets', (SELECT COALESCE(jsonb_agg(t ORDER BY t.created_at), '[]'::jsonb) FROM public.service_tickets t),
  'messages', (SELECT COALESCE(jsonb_agg(t ORDER BY t.created_at), '[]'::jsonb) FROM public.messages t),
  'customer_reviews', (SELECT COALESCE(jsonb_agg(t ORDER BY t.created_at), '[]'::jsonb) FROM public.customer_reviews t),
  'phone_change_requests', (SELECT COALESCE(jsonb_agg(t ORDER BY t.requested_at), '[]'::jsonb) FROM public.phone_change_requests t),
  'audit_logs', (SELECT COALESCE(jsonb_agg(t ORDER BY t."timestamp"), '[]'::jsonb) FROM public.audit_logs t),
  'notification_log', (SELECT COALESCE(jsonb_agg(t ORDER BY t.sent_at), '[]'::jsonb) FROM public.notification_log t),
  'sms_send_log', (SELECT COALESCE(jsonb_agg(t ORDER BY t.sent_at), '[]'::jsonb) FROM public.sms_send_log t),
  'app_settings', (SELECT COALESCE(jsonb_agg(t ORDER BY t.key), '[]'::jsonb) FROM public.app_settings t),
  'feature_flags', (SELECT COALESCE(jsonb_agg(t ORDER BY t.key), '[]'::jsonb) FROM public.feature_flags t),
  'motorcycle_models', (SELECT COALESCE(jsonb_agg(t ORDER BY t.brand, t.name), '[]'::jsonb) FROM public.motorcycle_models t),
  'row_counts', jsonb_build_object(
    'auth_users', (SELECT count(*) FROM auth.users),
    'profiles', (SELECT count(*) FROM public.profiles),
    'motorcycles', (SELECT count(*) FROM public.motorcycles),
    'service_tickets', (SELECT count(*) FROM public.service_tickets),
    'messages', (SELECT count(*) FROM public.messages),
    'customer_reviews', (SELECT count(*) FROM public.customer_reviews),
    'audit_logs', (SELECT count(*) FROM public.audit_logs),
    'motorcycle_models', (SELECT count(*) FROM public.motorcycle_models)
  )
) AS motocare_backup;
