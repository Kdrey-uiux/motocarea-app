-- =========================================================================
-- ONE-TIME DATA CHANGE (not a migration) — 2026-12-01
-- Gamitin ang totoong listahan ng services ng Garahe Motoworks.
--
-- Ang bagong listahan ay nasa code na (src/utils/serviceCatalog.ts). Pero habang
-- may naka-save na lumang listahan sa app_settings, iyon pa rin ang lalabas sa app.
-- Binubura nito ang lumang listahan para ang bago (galing sa code) ang gamitin.
--
-- HINDI maaapektuhan ang mga lumang booking: naka-save sa bawat ticket ang
-- pangalan ng service.
--
-- Pagkatapos nito, puwede pa ring mag-edit ang owner sa Services tab. Ang unang
-- save doon ang gagawa ulit ng naka-save na listahan.
--
-- PAANO: Supabase > SQL Editor > i-paste ito > Run.
-- =========================================================================

DELETE FROM public.app_settings WHERE key = 'service_catalog';
