-- One-off fix: the landing page location above the headline goes back to "Santa Maria, Bulacan".
-- (Same as the owner changing it in Website content.) Run in the Supabase SQL Editor.
UPDATE public.app_settings
SET value = jsonb_set(value, '{heroLocation}', '"Santa Maria, Bulacan"'),
    updated_at = now()
WHERE key = 'site_content';

-- Check: should show Santa Maria, Bulacan
SELECT value->>'heroLocation' AS hero_location FROM public.app_settings WHERE key = 'site_content';
