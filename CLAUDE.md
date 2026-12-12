# MotoCare App

Workshop management system para sa isang motorcycle repair shop. May tatlong uri ng user:

- **Customer (rider)** — nagbo-book ng service online, nagre-reschedule, nagta-track ng repair status, nakikipag-chat sa shop, nagre-request ng hardcopy ng receipt.
- **Staff** — floor mechanics / service advisors; humahawak ng queue, bay assignment, stage updates.
- **Admin** — shop owner; may access din sa analytics, audit log, staff management, services catalog.

Tatlong role lang ang meron: `customer`, `staff`, `admin` (wala nang superadmin).

## Tech stack

- **Frontend:** React 19 + TypeScript + Vite + Tailwind CSS 3, React Router 7, `lucide-react` icons. Naka-deploy sa Vercel (SPA rewrite sa `vercel.json`).
- **Database / Auth / Realtime:** Supabase (PostgreSQL + Supabase Auth + Realtime channels). Ang frontend ay **direktang** kumakausap sa Supabase gamit ang `src/lib/supabase.ts`.
- **Walang hiwalay na backend.** Ang dating `server/` (Express) ay tinanggal noong 2026-11-04 dahil hindi ginagamit; ang database rules (RLS, triggers) at Edge Functions na ang server side.

## Folder structure

```
src/
  App.tsx                 Routes: / , /track/:code, /verify/:recordNo, /walk-in, /login, /reset-password, /dashboard/:page (customer), /internal/:page (staff/admin)
  pages/                  Public pages (Home, Login, TrackStatus, ResetPassword)
  components/             Shared UI (Navbar, home sections, auth/ProtectedRoute, tutorial, legal)
  customer/               Customer dashboard: tabs/ (Overview, BookService, ServiceHistory, Profile, Settings), modals/, components/
  internal/               Staff & Admin console: tabs/ (Queue, Bays, Billing, Analytics, Audit, Staff, Services, ...), modals/, utils/ (auth, permissions, audit logger)
  lib/                    supabase client, realtimeSync (broadcast), hardcopyService, phoneChangeService, captcha
  utils/                  Business logic: bookingLifecycle (missed/reschedule), workshopCapacity, serviceCatalog, motorcycleCatalog, ticketNotesParser, validators
  types/                  Shared TS types (dashboard.ts)
supabase/functions/       Edge Functions (notify-customer: email notifications)
supabase/migrations/      Clean schema, run in order 00 → 46 (00_reset is dev-only). Ito ang iisang basehan ng database.
supabase/migrations_old/  Lumang migrations (archive lang, huwag nang i-run)
```

## Mahahalagang konsepto

- **`profiles.role`** ay lowercase: `customer`, `staff`, `admin` (tingnan `supabase/migrations/01_profiles.sql`).
- **`service_tickets.status`** ay may CHECK constraint (tingnan `supabase/migrations/03_service_tickets.sql`). Allowed: `PENDING_CONFIRMATION`, `PENDING_DROPOFF`, `CONFIRMED_APPOINTMENT`, `IN_PROGRESS`, `READY_FOR_PICKUP`, `COMPLETED`, `CANCELLED`, `MISSED`, `NO_SHOW`, `CANCELLED_BY_ADMIN`. Huwag gumamit ng ibang value.
- **Stages 1–5:** 1 Check-in, 2 Inspection, 3 Repair, 4 Testing, 5 Ready. Pareho ang salita sa staff/admin at sa rider; iisang listahan lang (`STAGE_NAMES` sa `src/utils/serviceStages.ts`), at may test na nagbabantay. Gamitin din sa documentation.
- **Quick jobs:** services na ≤ 1 oras lahat-lahat at walang lifter (`isQuickService`, `QUICK_JOB_MAX_MINS`). Hindi inilalagay sa workstation (`assigned_bay = 'Quick job'`, `QUICK_JOB_BAY`; hindi binibilang ng `occupiesBay`) at 1 → 3 → 5 ang stages (walang Inspection at Testing, `QUICK_JOB_STAGES`); 3 hakbang lang ang nakikita ng rider (`riderStagesFor`/`riderStepOf`), pati sa chat auto-reply (migration 41); "Not needed" ang Workstation nila (`riderWorkstationText`). Nakalista sa Queue › In service bilang "Quick job" cards.
- **Service levels (Quick / Standard / Major):** ang easy-to-hard na label ng bawat service, galing sa work time at workstation (lifter) ng service (`serviceLevel` sa `src/utils/serviceCatalog.ts`). Quick = ≤ 1 oras at walang lifter (parehong rule ng quick job); Major = lampas 4 oras (`MAJOR_JOB_MIN_MINS`, kalahati ng 8-oras na araw), hal. overhaul; Standard = nasa gitna. Sumusunod ito sa oras at lifter na sine-set ng owner sa Services. Naka-sort ang rider service list mula Quick hanggang Major (`sortServicesByLevel`), "Something else" sa dulo. Ang category id `quick` ay "Maintenance" na ang label para hindi malito sa Quick level. May test.
- **Queue (iisang page, pinagsama na ang dating Workshop tab):** apat na tabs ayon sa daloy ng motor: **Needs action** (booking requests, darating ngayon → Check in, missed today; may filter), **In service** (naghihintay ng workstation, quick jobs, workstation cards; `InternalBaysTab` `view="floor"`), **Ready for pickup** (Release; `view="ready"`), **Upcoming** (may filter: Tomorrow / Next 7 days / Later). Nasa URL ang tab (`/internal/queue?view=inshop|ready|upcoming`); ang lumang `/internal/bays` ay napupunta sa `?view=inshop`. Pag nag-Check in o gumawa ng walk-in, kusang lilipat sa In service. Iisang "next step" button ang bawat motor (`nextFloorStep` sa `src/internal/utils/ticketActions.ts`); ang ibang tools ay nasa "⋯" menu (`useTicketTools`).
- **One-tap check-in:** pag Check in (Queue) o paggawa ng walk-in, ang system ang naglalagay: quick job → Quick job list sa Repair; iba → unang bakanteng workstation sa Inspection; puno lahat → naghihintay sa Check-in. Sine-set din ang "Ready around" kung wala pa (`placeOnFloor` sa `src/internal/utils/floorPlacement.ts`).
- Ang booking state ay bahagyang naka-encode sa `notes` bilang tags: `[BOOKING:PENDING_CONFIRMATION]`, `[BOOKING:PENDING_DROPOFF]`, `[MISSED_EXPIRATION...]`, `[LATE_CHECKIN_OVERRIDE...]`, at `Arrival Window: ...`. Gamitin ang `src/utils/ticketNotesParser.ts` sa pag-parse. Hindi kayang idagdag o baguhin ng rider ang mga shop tag (BOOKING, CHECKED_IN, LATE_CHECKIN_OVERRIDE, GRACE_EXTENDED, MISSED_EXPIRATION) — migration 17; kung may bagong rider flow na sumusulat ng tag, i-update ang guard.
- **Workshop capacity (migration 39): binibilang ayon sa oras ng trabaho, hindi fixed na bilang.** Bawat service ay may karaniwang tagal at kung kailangan ng workstation/lifter (`DEFAULT_WORK_TIME` sa `src/utils/serviceCatalog.ts`; nababago ng owner sa Services, naka-save sa `service_catalog` bilang `durationMins`/`needsWorkstation`). Ang isang araw ay tumatanggap ng online booking hanggang 80% ng oras ng mechanics (mechanics sa normal na araw × work hours, Settings › Online bookings, `app_settings` key `booking_capacity`, default 4 × 8), at ang lifter jobs hanggang 80% ng workstations × work hours. Laging pasok ang unang booking ng araw. Hindi nililimitahan ang walk-in. Sarado tuwing Linggo. Ang math ay nasa `src/utils/workshopCapacity.ts` (app) at `booking_day_limits`/`ticket_work_load`/`service_default_work` + booking guard (DB, migration 39); may test na nagbabantay na pareho sila. Ang rider calendar ay kumukuha ng minuto lang sa `get_booking_load()` (walang pangalan o ticket code).
- **Auto-accept (migration 40):** ang database ang nagpapasya pag-insert ng rider booking: ginagawang `[BOOKING:PENDING_DROPOFF]` agad, maliban kung may Top/Engine Overhaul, "Something else", service na hindi kilala, o service na naka-off ang "Accept online bookings automatically" (Services, `autoAccept`). On/off ng owner sa Settings › Online bookings (`booking_capacity.autoAccept`). Parehong rule: `needsShopReview` (app) at `booking_needs_review` (DB), may test. May "booking accepted" email pa rin (AFTER INSERT trigger). Pag-assign sa workstation (Dispatch popup), automatic na pinipili ang unang bakante at sine-set ang `estimated_pickup` = ngayon + tagal ng services sa open hours (`addOpenMinutes` sa `src/utils/shopHours.ts`).
- Sa screen, "Workstation" ang tawag sa bay (`bayName`/`bayDisplay` sa `src/utils/workshopBays.ts`); sa database, "Bay 01" pa rin ang naka-save at `bays` pa rin ang tab id/URL. Ang owner (admin) ang nagdadagdag/nagbabawas ng bays sa Queue › In service (3 fixed bays na hindi matatanggal, max 12), naka-save sa `app_settings` key `workshop_bays` (migration 15–16).
- **Mobile number ng rider:** isang beses lang nila mase-set (Complete your profile, para sa Google sign-up). Pagkatapos noon, humihiling sila sa Profile at ang owner ang nagve-verify at nagpapalit (`phone_change_requests`, migration 20; 30-day cooldown).
- **SMS code (OTP) sa number (migration 29):** kailangang ma-verify ng rider ang number gamit ang text code bago magamit ang dashboard, mag-book o mag-chat. Ang Supabase Auth ang gumagawa at nagche-check ng code (`updateUser({ phone })` + `verifyOtp` type `phone_change`); ang Edge Function `send-sms` (Send SMS hook) ang nagpapadala gamit ang Semaphore, PH numbers lang at may daily cap (`sms_send_log`). Ang `profiles.phone_verified_at` ay database lang ang nagse-set (trigger sa `auth.users`). Ang verified number ay puwede ring pang-login (number + password).
- **Missed booking policy (migration 35):** 3 missed bookings within 90 days = online booking paused 30 days from the last one (walk-in still OK). The numbers live in `missed_policy_numbers()` (DB) and `src/lib/missedPolicy.ts` (app); keep them the same. Shop tag `[MISSED_EXCUSED: ...]` (Queue › Excuse missed booking) makes a miss not count; riders can't write it. Owner lifts a pause in Messages (`profiles.booking_pause_lifted_at`). A "missed" email goes out via notify-customer.
- **Maintenance (PMS) reminders (migration 37):** next maintenance = 6 months after the last released service of each motorcycle (`src/utils/serviceSchedule.ts` sa app, `PMS_INTERVAL_MONTHS` sa notify-customer; keep them the same). Email 7 days before and on the due date, 9:00 AM PH (pg_cron `motocare-maintenance-reminders`). Test: `supabase/scripts/test_maintenance_reminder.sql`.
- **Monthly care tips (migration 46):** isang maikling "look after your motorcycle" email kada buwan, 1 hanggang 12 buwan pagkatapos ng huling released service (hindi sa ika-6 na buwan, kasi maintenance reminder iyon; tigil pagkatapos ng 12). Isang tip kada buwan (gulong, langis, preno, ilaw, chain/CVT); paalala lang, hindi pinipilit pumunta. Kasama sa parehong 9:00 AM run (`maintenance_reminders`), `notification_log` kind `care_tip`. Hindi pinapadalhan pag na-service ulit, may booking, blocked, walk-in, o naka-off sa Settings › Emails & reminders (`profiles.care_tips_off`). `CARE_TIP_LAST_MONTH` sa `src/utils/serviceSchedule.ts` at notify-customer; panatilihing pareho (may test). Test email: `{ "kind": "care_tip_test", "ticket_id": "...", "month": 1 }`.
- **Stage timer sa Bays (migration 38):** ang database (trigger) ang sumusulat sa `ticket_stage_events` tuwing nag-check-in o nagbago ang stage; walang write mula sa app. Open hours lang ang binibilang (Mon–Sat, oras sa Website content, PH time), kaya automatic na naka-pause pag sarado (`src/utils/shopHours.ts`, `src/internal/utils/stageTimer.ts`).
- **Block rider (migration 29):** owner lang, sa Messages tab. `profiles.is_active = false` + `blocked_reason`; hindi makakapag-book o makakapag-chat ang blocked rider.
- **Verified maintenance record (migration 42):** papel na maipapakita ng rider pag ibebenta ang motor, may "Verified by Garahe Motoworks" at QR (`/verify/:recordNo`, public). **Request lang ang rider** (Service history; kailangan ng kahit isang Released service); **staff/admin lang ang nagpi-print** (Records sa header → Check and print: i-check ang motor at OR/CR, ilagay ang odometer). Walang pangalan, number, email, mechanic, ticket code o presyo sa papel at sa public page. Ang database ang kumukuha ng services (`issue_maintenance_record`), kaya hindi ito nata-type. Pag may Released service na ang motor, shop na lang ang makakapagpalit ng model/plate/year.
- **Shop Calendar (migration 43):** Calendar page sa staff/admin; **owner lang** ang nagsasara o nagbubukas ng araw (kahit weekday), may dahilan na nakikita ng rider; staff ay view lang. Naka-save sa `app_settings` key `shop_closures` (`{ days: [{ date, reason }] }`); RPC `close_shop_days` / `reopen_shop_day` lang ang sumusulat. Logic sa `src/utils/shopClosures.ts` (`isShopClosedOn`, `needsNewDate`). Hindi mabo-book ang saradong araw (app at DB trigger `guard_shop_closed_day`). **Hindi kina-cancel** ang mga may booking: "Needs new date" sa Queue › Needs action, may chat notice `[SHOP_CLOSED]` ang rider, at **hindi kailanman Missed**. Nilalaktawan ng `shopHours` (timer, Ready around), reminders, at chat auto-reply ang saradong araw.
- **Half day at holidays (migration 44):** sa Calendar, ang owner ay pumipili ng **Open / Half day / Closed** sa bawat araw (staff: view lang). Half day = `early: [{ date, closesAt, reason }]` sa parehong `shop_closures` setting (RPC `close_shop_early`; ang `reopen_shop_day` ang nagbubukas ulit). Pwede lang i-book ang arrival window na tapos bago magsara, at mas maliit ang kapasidad ng araw (`dayLimits` na may `closesAt` = `booking_day_limits_on` sa DB; panatilihing pareho). Booking na lampas sa oras = "Needs new date" din. Ang PH holidays (`src/utils/phHolidays.ts`) ay **hindi kusang nagsasara** ng shop: bukas hangga't hindi binabago ng owner, kasi minsan bukas ang shop kahit holiday.
- **Two-step sign-in / MFA (migration 45):** staff at owner lang; authenticator app (TOTP ng Supabase Auth), hindi SMS. Pagkatapos ng password, 6-digit code sa `/internal/login`. **Database ang nagpapatupad:** `is_admin()` at `is_workshop_user()` ay false hangga't walang code (`staff_mfa_state()`: ok/code/setup/off). Kaya lahat ng bagong staff rule ay dapat dumaan sa dalawang function na iyon, huwag direktang mag-check ng `profiles.role`. Switch: `feature_flags.staff_mfa` (naka-off sa simula; ang naka-set up na ay laging hinihingan ng code). Logic sa `src/lib/mfa.ts`; set up at backup phone sa Settings; owner ang nagre-reset ng staff sa Team; nawala ang phone ng owner: `supabase/scripts/reset_owner_mfa.sql`.
- **Walang bayad na pumapasok sa system.** Sa labas (cash sa counter) ang lahat ng bayaran. Estimate lang ang mga presyo (services, parts approval); walang revenue tracking o sales analytics.
- Realtime updates: `broadcastTicketSync` sa `src/lib/realtimeSync.ts` + Supabase `postgres_changes`. **Walang RLS ang broadcast channels**, kaya signal lang ang ipinapadala (ticket id at action) — huwag maglagay ng pangalan, number, notes o ticket code sa broadcast payload.

## Commands

```bash
npm run dev            # Vite dev server (frontend)
npm run build          # tsc -b && vite build (frontend)
npm run lint           # ESLint
npm run preview        # preview ng production build
npm test               # automated tests (Vitest, tests/): business rules + Edge Functions; walang network, walang database
npm run test:maintenance  # local preview ng maintenance reminder emails (HTML files)
```

Env vars: tingnan ang `.env.example`.

## Rules para kay Claude

- **Palaging mag-explain sa simpleng Taglish.**
- **Magtanong muna bago gumawa ng malalaking changes** (hal. pag-refactor ng maraming file, pagbago ng database schema/migrations, pagbura ng files, o pagbago ng booking/status flow).
- **Huwag mag-`git push`.** Local commit lang. Naka-deploy sa Vercel ang `main`, kaya ang push ay diretsong mapupunta sa live app.
- **Testing ay sa localhost lang** (`npm run dev`).
- **Huwag patakbuhin ang SQL migrations.** Gawin lang ang file at sabihin kung ano ang ira-run sa Supabase SQL Editor.
- **Iisang Supabase project** (`cqkwlyqajtajkvctgdeu`) ang gamit ng local `.env.local`, ng hardcoded fallback sa code, at ng Vercel. Development pa lang (walang totoong customer), pero tandaan na pareho ang data ng local at live.
