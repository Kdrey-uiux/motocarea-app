// =========================================================================
// notify-customer — MotoCare email notifications (Supabase Edge Function, Deno)
//
// Called by the database (see migrations/14_email_notifications.sql), never by the app:
//   { "kind": "confirmed", "ticket_id": "..." }  online booking accepted by the shop
//   { "kind": "ready",     "ticket_id": "..." }  motorcycle is ready for pickup
//   { "kind": "missed",    "ticket_id": "..." }  booking marked missed (strike 1, 2 or paused; migration 35)
//   { "kind": "reminders" }                       daily 6:00 PM: reminder for tomorrow's drop-offs
//   { "kind": "reminders_today" }                 daily 6:30 AM: reminder for today's drop-offs (migration 32)
//   { "kind": "maintenance_reminders" }           daily 9:00 AM: preventive maintenance due in 7 days or today (migration 37)
//   { "kind": "maintenance_test", "ticket_id": "..." }  sample maintenance reminder now, for testing (can repeat)
//   The 9:00 AM run also sends the monthly care tip (migration 46): 1 to 12 months after the last
//   released service, except month 6 (the maintenance reminder). Riders can turn tips off in Settings.
//   { "kind": "care_tip_test", "ticket_id": "...", "month": 1 }  sample care tip now, for testing (can repeat)
//   { "kind": "record_ready", "message_id": "..." }  maintenance record ready for pickup (migration 47; once per request)
//
// Each email is sent at most once (public.notification_log), and only when the ticket
// really is in that state, so calling this endpoint by hand cannot spam a customer.
//
// Secrets (Supabase Dashboard > Edge Functions > Secrets):
//   RESEND_API_KEY      API key from resend.com
//   NOTIFY_FROM_EMAIL   e.g. "MotoCare <notifications@your-domain.com>"
//   SITE_URL            e.g. "https://motocare.vercel.app" (links in the email)
//   NOTIFY_SECRET       long random text; the same value is kept in the database Vault as
//                       'notify_customer_secret' (migration 21). Calls without it are refused.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
//
// Deploy with JWT verification OFF (the database calls it without a user token):
//   supabase functions deploy notify-customer --no-verify-jwt --project-ref cqkwlyqajtajkvctgdeu
// or in the Dashboard editor: create "notify-customer", paste this file, turn off "Verify JWT".
// =========================================================================

import { createClient } from 'npm:@supabase/supabase-js@2';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): void;
};

type Kind = 'confirmed' | 'ready' | 'reminder' | 'reminder_today' | 'missed' | 'maintenance' | 'care_tip';

/** Preventive maintenance (PMS): every 6 months after the last released service, same as the dashboard */
const PMS_INTERVAL_MONTHS = 6;
/** Days before the due date that riders get a reminder: a week before, and on the day */
const PMS_REMINDER_DAYS = [7, 0];

/**
 * Monthly care tip (migration 46): a gentle "look after your motorcycle" email, 1 to 12 months after
 * the last released service. Month 6 is skipped (the maintenance reminder goes out then), and after
 * month 12 the tips stop. Same numbers as CARE_TIP_LAST_MONTH in src/utils/serviceSchedule.ts.
 */
const CARE_TIP_LAST_MONTH = 12;

/** One quick check per month, in turn; nothing here asks the rider to come in */
const CARE_TIPS: { title: string; text: string }[] = [
  {
    title: 'Check your tire pressure',
    text: 'Soft tires wear out faster and make braking and cornering less safe. Check them when the tires are cold, at the pressure on the sticker or in your manual.',
  },
  {
    title: 'Look at your engine oil',
    text: 'With the motorcycle upright on level ground, check the oil level window or dipstick. Dark or low oil means it is time for a change.',
  },
  {
    title: 'Test your brakes',
    text: 'Squeeze both brakes before a ride. They should feel firm, not spongy, and stop the motorcycle without squealing or pulling to one side.',
  },
  {
    title: 'Check your lights and horn',
    text: 'Turn on the headlight, brake light and signal lights, and press the horn. A weak horn or dim lights can mean the battery needs a check.',
  },
  {
    title: 'Look at the chain or belt',
    text: 'A chain should be clean, lightly oiled and not too loose. On a scooter, a new noise or a slow start from a stop can mean the CVT needs cleaning.',
  },
];

interface CareTipInfo {
  /** Months since the last service (1 to 12, never 6) */
  month: number;
  /** When the last service was released (YYYY-MM-DD) */
  last: string;
}

interface MaintenanceInfo {
  /** Due date (YYYY-MM-DD, Philippine time) */
  due: string;
  /** When the last service was released (YYYY-MM-DD) */
  last: string;
  /** 7 = a week before, 0 = due today */
  daysBefore: number;
}

/** The rider's missed bookings in the policy window (migration 35) */
interface MissedSummary {
  missed_count: number;
  paused_until: string | null;
}

interface TicketRow {
  id: string;
  ticket_code: string;
  user_id: string | null;
  status: string;
  stage: number;
  notes: string | null;
  dropoff_date: string | null;
  service_type: string;
  motorcycle_id?: string | null;
  paid_at?: string | null;
  updated_at?: string | null;
  motorcycles: { model: string | null; plate_number: string | null } | null;
}

// Used until the owner saves Website content (app_settings 'site_content', migration 22)
const DEFAULT_SHOP = {
  address: 'Cay Ban Ban St, Parada, Santa Maria, 3022 Bulacan',
  phone: '+63 985 245 5897',
  hours: 'Monday – Saturday, 8:00 AM – 8:00 PM',
};
type ShopInfo = typeof DEFAULT_SHOP;
const CLOSED_STATUSES = ['COMPLETED', 'CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW'];
const TICKET_COLUMNS =
  'id, ticket_code, user_id, status, stage, notes, dropoff_date, service_type, motorcycle_id, paid_at, updated_at, motorcycles(model, plate_number)';

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
const siteUrl = (Deno.env.get('SITE_URL') || '').replace(/\/$/, '');

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Calendar date in the Philippines, `daysAhead` days from now (YYYY-MM-DD) */
function manilaDate(daysAhead = 0): string {
  return new Date(Date.now() + daysAhead * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
}

/** Philippine calendar date (YYYY-MM-DD) of a timestamp */
function manilaKey(ts: string): string {
  return new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
}

/** YYYY-MM-DD plus whole months, rolling over like the dashboard does (Aug 31 + 6 months = Mar 3) */
/** Some months later, kept inside the month: Aug 31 + 6 = Feb 28. Same as addMonthsKey in src/utils/serviceSchedule.ts */
function addMonthsKey(key: string, months: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

/** When a released ticket was released: paid_at is set at release, else the last update */
function releasedKey(t: { paid_at?: string | null; updated_at?: string | null }): string | null {
  const done = t.paid_at || t.updated_at;
  return done ? manilaKey(done) : null;
}

function formatDate(dateKey: string | null): string {
  if (!dateKey) return '';
  return new Date(`${dateKey}T00:00:00+08:00`).toLocaleDateString('en-US', {
    timeZone: 'Asia/Manila',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

function arrivalWindow(notes: string | null): string | null {
  // Stops before a shop tag such as [BOOKING:PENDING_DROPOFF], which riders must never see
  const raw = notes?.match(/Arrival Window:\s*([^,\n|[]+)/i)?.[1]?.trim();
  if (!raw) return null;
  return raw.replace(/\b0(\d:)/g, '$1').replace(/\s*-\s*/, ' – ');
}

/** Booked for a day, not at the shop yet */
function awaitingDropoff(t: TicketRow, dateKey: string): boolean {
  const notes = t.notes || '';
  return (
    t.status === 'IN_PROGRESS' &&
    t.stage === 1 &&
    t.dropoff_date === dateKey &&
    !notes.includes('[BOOKING:PENDING_CONFIRMATION]') &&
    !notes.includes('[CHECKED_IN') &&
    !notes.includes('[LATE_CHECKIN_OVERRIDE')
  );
}

/** The state each email is about must still be true when we send it */
function isStillValid(kind: Kind, t: TicketRow): boolean {
  const notes = t.notes || '';
  switch (kind) {
    case 'ready':
      return t.status === 'READY_FOR_PICKUP';
    case 'confirmed':
      return (
        !CLOSED_STATUSES.includes(t.status) &&
        t.status !== 'PENDING_CONFIRMATION' &&
        !notes.includes('[BOOKING:PENDING_CONFIRMATION]')
      );
    case 'reminder':
      return awaitingDropoff(t, manilaDate(1));
    case 'reminder_today':
      return awaitingDropoff(t, manilaDate(0));
    case 'missed':
      return (t.status === 'MISSED' || t.status === 'NO_SHOW') && !notes.includes('[MISSED_EXCUSED');
    case 'maintenance':
    case 'care_tip':
      return t.status === 'COMPLETED';
  }
}

/** Shop details the owner set in Website content, so the email matches the website */
async function loadShopInfo(): Promise<ShopInfo> {
  const { data } = await supabase.from('app_settings').select('value').eq('key', 'site_content').maybeSingle();
  const site = (data?.value ?? {}) as Record<string, unknown>;
  const text = (key: string) => (typeof site[key] === 'string' ? (site[key] as string).trim() : '');
  const days = text('openDays');
  const hours = text('openHours');
  return {
    address: text('address') || DEFAULT_SHOP.address,
    phone: text('phone') || DEFAULT_SHOP.phone,
    hours: days || hours ? [days, hours].filter(Boolean).join(', ') : DEFAULT_SHOP.hours,
  };
}

/**
 * Did the owner close this day in the Calendar? (app_settings 'shop_closures', migration 43)
 * A half day (migration 44) gives its closing time, like "12:00".
 */
async function shopClosureOn(dateKey: string): Promise<{ closed: boolean; closesAt: string | null }> {
  const { data } = await supabase.from('app_settings').select('value').eq('key', 'shop_closures').maybeSingle();
  const value = data?.value as { days?: unknown; early?: unknown } | null | undefined;
  const find = (list: unknown) =>
    Array.isArray(list)
      ? (list as ({ date?: unknown; closesAt?: unknown } | null)[]).find((d) => d?.date === dateKey)
      : undefined;
  const closesAt = find(value?.early)?.closesAt;
  return { closed: Boolean(find(value?.days)), closesAt: typeof closesAt === 'string' ? closesAt : null };
}

/** End of the arrival window as "14:00", or null when there is none */
function windowEnd(notes: string | null): string | null {
  const m = arrivalWindow(notes)?.match(/(\d{1,2}):(\d{2}) ([AP])M$/);
  return m ? `${String((Number(m[1]) % 12) + (m[3] === 'P' ? 12 : 0)).padStart(2, '0')}:${m[2]}` : null;
}

/** The rider's sign-in email (verified by Supabase Auth); the profile copy is only a fallback */
async function riderEmail(userId: string, profileEmail: string | null | undefined): Promise<string | null> {
  const { data } = await supabase.auth.admin.getUserById(userId);
  return data?.user?.email || profileEmail || null;
}

function button(href: string, label: string, primary: boolean): string {
  return `<a href="${href}" style="display:inline-block;margin:8px 8px 0 0;${
    primary ? 'background:#f97316;color:#ffffff;' : 'background:#ffffff;color:#0f172a;border:1px solid #e2e8f0;'
  }text-decoration:none;font-weight:700;padding:12px 20px;border-radius:999px">${label}</a>`;
}

/** The look every email shares: logo, white card, greeting, lines, buttons, shop details */
function emailLayout(e: {
  label: string;
  heading: string;
  name: string;
  lines: string[];
  buttons: string[];
  shop: ShopInfo;
  footerNote?: string;
}): string {
  return `<!doctype html>
<html><body style="margin:0;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
  <div style="max-width:520px;margin:0 auto;padding:24px 16px">
    <div style="font-size:20px;font-weight:800;margin-bottom:16px">Moto<span style="color:#f97316">Care</span></div>
    <div style="background:#ffffff;border-radius:16px;padding:24px">
      <p style="margin:0 0 4px;color:#64748b;font-size:13px">${e.label}</p>
      <h1 style="margin:0 0 16px;font-size:22px">${e.heading}</h1>
      <p style="margin:0 0 12px;font-size:15px">Hi ${escapeHtml(e.name)},</p>
      ${e.lines.map((line) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5">${line}</p>`).join('')}
      ${e.buttons.filter(Boolean).join('\n      ')}
    </div>
    <p style="margin:16px 0 0;font-size:12px;color:#64748b;line-height:1.6">
      MotoCare Motorcycle Workshop<br>${escapeHtml(e.shop.address)}<br>${escapeHtml(e.shop.phone)} · ${escapeHtml(e.shop.hours)}
    </p>${e.footerNote ? `
    <p style="margin:8px 0 0;font-size:12px;color:#64748b">${e.footerNote}</p>` : ''}
  </div>
</body></html>`;
}

function buildEmail(
  kind: Kind,
  t: TicketRow,
  name: string,
  shop: ShopInfo,
  missed: MissedSummary | null = null,
  maint: MaintenanceInfo | null = null,
  care: CareTipInfo | null = null
): { subject: string; html: string } {
  const bike = [t.motorcycles?.model, t.motorcycles?.plate_number && `(${t.motorcycles.plate_number})`]
    .filter(Boolean)
    .join(' ') || 'your motorcycle';
  const window = arrivalWindow(t.notes);
  const trackUrl = siteUrl ? `${siteUrl}/track/${t.ticket_code}` : '';
  const dashboardUrl = siteUrl ? `${siteUrl}/dashboard/overview` : '';
  const when = `<strong>${escapeHtml(formatDate(t.dropoff_date))}</strong>${window ? `, ${escapeHtml(window)}` : ''}`;
  const graceLine =
    'Please come within your time. If you are not here 30 minutes after it ends, the booking is marked as missed.';
  // Accepted late in the day: the confirmation itself says the drop-off is soon
  const soon =
    t.dropoff_date === manilaDate(0) ? ' That is <strong>today</strong>.' : t.dropoff_date === manilaDate(1) ? ' That is <strong>tomorrow</strong>.' : '';

  // Missed email: what this miss means for the rider (1st reminder, 2nd warning, 3rd pause)
  const strikes = missed?.missed_count ?? 1;
  const pausedUntil = missed?.paused_until ? formatDate(missed.paused_until) : '';
  const policyLine = 'Missing 3 bookings within 90 days pauses online booking for 30 days.';
  const missedLines = pausedUntil
    ? [
        `This is your ${strikes}${strikes === 3 ? 'rd' : 'th'} missed booking within 90 days, so <strong>online booking is paused until ${escapeHtml(pausedUntil)}</strong>.`,
        'You can still walk in during shop hours. If you had a reason, please call or message the shop.',
      ]
    : strikes >= 2
    ? [
        `<strong>This is your ${strikes === 2 ? '2nd' : `${strikes}th`} missed booking within 90 days.</strong> One more and online booking is paused for 30 days.`,
        'If you had a reason, please call or message the shop.',
      ]
    : ['You can pick a new date anytime from your dashboard.', policyLine];

  const model = t.motorcycles?.model || 'your motorcycle';
  const dueText = maint ? formatDate(maint.due) : '';
  const lastText = maint ? formatDate(maint.last) : '';

  const tip = CARE_TIPS[((care?.month ?? 1) - 1) % CARE_TIPS.length];
  const months = care?.month ?? 1;
  const sinceText = `${months} month${months === 1 ? '' : 's'}`;
  const pastDue = months > PMS_INTERVAL_MONTHS;

  const copy: Record<Kind, { subject: string; heading: string; lines: string[]; showReschedule: boolean }> = {
    care_tip: {
      subject: `Care tip for your ${model}: ${tip.title.toLowerCase()}`,
      heading: tip.title,
      lines: [
        `It has been ${sinceText} since the last service of ${escapeHtml(bike)}${lastText ? ` on ${escapeHtml(lastText)}` : ''}. Here is a quick check you can do at home:`,
        escapeHtml(tip.text),
        pastDue
          ? `It is also past its ${PMS_INTERVAL_MONTHS}-month maintenance. When you have time, a check-up keeps it safe.`
          : 'This is just a friendly reminder. If everything feels fine, there is no need to come in.',
      ],
      showReschedule: false,
    },
    maintenance: {
      subject:
        maint?.daysBefore === 0
          ? `Maintenance due today: ${model}`
          : `Your ${model} is due for maintenance next week`,
      heading: maint?.daysBefore === 0 ? 'Your maintenance is due today' : 'Your maintenance is due next week',
      lines: [
        `It has been ${PMS_INTERVAL_MONTHS} months since the last service of ${escapeHtml(bike)}${lastText ? ` on ${escapeHtml(lastText)}` : ''}.`,
        `Preventive maintenance is due on <strong>${escapeHtml(dueText)}</strong>. Regular check-ups keep your motorcycle safe and avoid bigger repairs.`,
        'Book a day that suits you. If you are not sure what it needs, pick Check-up / Diagnose.',
      ],
      showReschedule: false,
    },
    confirmed: {
      subject: `Booking accepted: ${t.ticket_code}`,
      heading: 'Your booking is accepted',
      lines: [
        `We accepted your ${escapeHtml(t.service_type)} booking for ${escapeHtml(bike)}.`,
        `Drop-off: ${when}.${soon}`,
        graceLine,
      ],
      showReschedule: true,
    },
    ready: {
      subject: `Ready for pickup: ${t.ticket_code}`,
      heading: 'Your motorcycle is ready',
      lines: [
        `${escapeHtml(bike)} is ready for pickup.`,
        'You pay in cash at the counter when you pick it up.',
      ],
      showReschedule: false,
    },
    reminder: {
      subject: `Reminder: drop-off tomorrow (${t.ticket_code})`,
      heading: 'See you tomorrow',
      lines: [
        `Please bring ${escapeHtml(bike)} for ${escapeHtml(t.service_type)}.`,
        `Drop-off: ${when}.`,
        graceLine,
      ],
      showReschedule: true,
    },
    missed: {
      subject: pausedUntil
        ? `Online booking paused until ${formatDate(missed?.paused_until ?? null)}`
        : `Missed drop-off: ${t.ticket_code}`,
      heading: pausedUntil ? 'Online booking is paused' : 'You missed your drop-off',
      lines: [
        `${escapeHtml(bike)} was not brought in on <strong>${escapeHtml(formatDate(t.dropoff_date))}</strong>${window ? `, ${escapeHtml(window)}` : ''}.`,
        ...missedLines,
      ],
      showReschedule: !pausedUntil,
    },
    reminder_today: {
      subject: `Today: drop-off at ${window || 'your booked time'} (${t.ticket_code})`,
      heading: 'Your drop-off is today',
      lines: [
        `Please bring ${escapeHtml(bike)} for ${escapeHtml(t.service_type)}.`,
        `Drop-off: ${when}.`,
        graceLine,
      ],
      showReschedule: true,
    },
  };
  const c = copy[kind];

  const buttons = [
    kind === 'maintenance' && siteUrl ? button(`${siteUrl}/dashboard/book`, 'Book a service', true) : '',
    kind === 'care_tip' && siteUrl ? button(`${siteUrl}/dashboard/book`, 'Book a check-up', false) : '',
    trackUrl && kind !== 'missed' && kind !== 'maintenance' && kind !== 'care_tip'
      ? button(trackUrl, c.showReschedule ? 'View your booking' : 'Track your repair', true)
      : '',
    c.showReschedule && dashboardUrl ? button(dashboardUrl, kind === 'missed' ? 'Pick a new date' : "Can't make it? Pick a new date", false) : '',
  ];
  const html = emailLayout({
    label: kind === 'maintenance' ? 'Preventive maintenance' : kind === 'care_tip' ? 'Monthly care tip' : `Ticket ${escapeHtml(t.ticket_code)}`,
    heading: c.heading,
    name,
    lines: c.lines,
    buttons,
    shop,
    footerNote:
      kind === 'care_tip' && siteUrl
        ? `Don't want these tips? <a href="${siteUrl}/dashboard/settings#emails" style="color:#ea580c">Turn them off in Settings</a>.`
        : '',
  });

  return { subject: c.subject, html };
}

async function sendEmail(to: string, subject: string, html: string): Promise<void> {
  const apiKey = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('NOTIFY_FROM_EMAIL');
  if (!apiKey || !from) throw new Error('RESEND_API_KEY or NOTIFY_FROM_EMAIL is not set');

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to, subject, html }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}

/** Sends one email for one ticket. Returns what happened, for the response/logs. */
async function notify(
  kind: Kind,
  t: TicketRow,
  shop: ShopInfo,
  maint: MaintenanceInfo | null = null,
  refOverride: string | null = null,
  care: CareTipInfo | null = null
): Promise<string> {
  if (!t.user_id) return 'skipped: walk-in (no account)';
  if (!isStillValid(kind, t)) return 'skipped: ticket is no longer in that state';

  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name, email, is_active')
    .eq('id', t.user_id)
    .maybeSingle();
  if ((kind === 'maintenance' || kind === 'care_tip') && profile?.is_active === false) return 'skipped: rider is blocked';
  if (kind === 'care_tip') {
    // Asked separately, so the other emails still work before migration 46 adds the column
    const { data: pref, error: prefError } = await supabase
      .from('profiles')
      .select('care_tips_off')
      .eq('id', t.user_id)
      .maybeSingle();
    if (prefError) return 'skipped: run migration 46 first';
    if (pref?.care_tips_off) return 'skipped: rider turned off care tips';
  }
  const email = await riderEmail(t.user_id, profile?.email);
  if (!email) return 'skipped: no email on file';

  // Claim the send first; the unique key stops a second email for the same event
  const ref =
    refOverride ??
    (kind === 'reminder' || kind === 'reminder_today'
      ? t.dropoff_date || ''
      : kind === 'maintenance' && maint
      ? `${maint.due}:${maint.daysBefore}`
      : kind === 'care_tip' && care
      ? `${care.last}:${care.month}`
      : '');
  const { data: claimed, error: claimError } = await supabase
    .from('notification_log')
    .upsert({ ticket_id: t.id, kind, ref }, { onConflict: 'ticket_id,kind,ref', ignoreDuplicates: true })
    .select('id');
  if (claimError) throw claimError;
  if (!claimed || claimed.length === 0) return 'skipped: already sent';

  try {
    let missed: MissedSummary | null = null;
    if (kind === 'missed') {
      const { data } = await supabase.rpc('rider_missed_summary', { p_user: t.user_id });
      const row = Array.isArray(data) ? data[0] : data;
      if (row) missed = { missed_count: Number(row.missed_count) || 1, paused_until: row.paused_until ?? null };
    }
    const { subject, html } = buildEmail(kind, t, profile?.full_name || 'Rider', shop, missed, maint, care);
    await sendEmail(email, subject, html);
    return 'sent';
  } catch (err) {
    // Let a later call try again
    await supabase.from('notification_log').delete().eq('id', claimed[0].id);
    throw err;
  }
}

interface MessageRow {
  id: string;
  user_id: string;
  sender_role: string;
  message: string | null;
  created_at: string;
}

const STATUS_TAG = '[HARDCOPY_STATUS_UPDATE]';
const REQUEST_TAG = '[HARDCOPY_REQUEST]';

/** The JSON after a tag like [HARDCOPY_STATUS_UPDATE], or null */
function tagJson(text: string | null, tag: string): Record<string, unknown> | null {
  if (!text?.startsWith(tag)) return null;
  try {
    const value = JSON.parse(text.slice(tag.length).trim());
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Maintenance record ready (migration 47): the shop marked a rider's request "Ready for pickup".
 * The request lives in the rider's chat (src/lib/hardcopyService.ts), so the chat is the source.
 * Sent once per request: an earlier "ready" message for the same request means it was already sent.
 */
async function notifyRecordReady(messageId: string): Promise<string> {
  const { data: msg, error } = await supabase
    .from('messages')
    .select('id, user_id, sender_role, message, created_at')
    .eq('id', messageId)
    .maybeSingle();
  if (error) throw error;
  if (!msg) return 'skipped: message not found';
  const m = msg as MessageRow;
  const update = tagJson(m.message, STATUS_TAG);
  if (!update || (m.sender_role !== 'admin' && m.sender_role !== 'staff')) return 'skipped: not a shop update';
  if (update.status !== 'READY_FOR_PICKUP') return 'skipped: not ready';
  const requestId = typeof update.requestId === 'string' ? update.requestId : '';
  if (!requestId) return 'skipped: no request id';

  const { data: chat, error: chatError } = await supabase
    .from('messages')
    .select('id, user_id, sender_role, message, created_at')
    .eq('user_id', m.user_id);
  if (chatError) throw chatError;
  const rows = (chat || []) as MessageRow[];
  const sameRequest = (row: MessageRow, tag: string) => {
    const value = tagJson(row.message, tag);
    return value && (tag === REQUEST_TAG ? value.id : value.requestId) === requestId ? value : null;
  };
  const earlierReady = rows.some(
    (row) =>
      row.id !== m.id &&
      (row.sender_role === 'admin' || row.sender_role === 'staff') &&
      (row.created_at < m.created_at || (row.created_at === m.created_at && row.id < m.id)) &&
      sameRequest(row, STATUS_TAG)?.status === 'READY_FOR_PICKUP'
  );
  if (earlierReady) return 'skipped: already sent';
  const request = rows.map((row) => (row.sender_role === 'customer' ? sameRequest(row, REQUEST_TAG) : null)).find(Boolean);

  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name, email, is_active')
    .eq('id', m.user_id)
    .maybeSingle();
  if (profile?.is_active === false) return 'skipped: rider is blocked';
  const email = await riderEmail(m.user_id, profile?.email);
  if (!email) return 'skipped: no email on file';

  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const model = text(request?.bikeModel) || text(update.bikeModel) || 'your motorcycle';
  const plate = text(request?.plateNumber);
  const bike = plate ? `${model} (${plate})` : model;
  const shop = await loadShopInfo();
  const html = emailLayout({
    label: 'Maintenance record',
    heading: 'Your maintenance record is ready',
    name: profile?.full_name || 'Rider',
    lines: [
      `Your verified maintenance record for ${escapeHtml(bike)} is ready.`,
      'It is printed, signed and stamped. Just pick it up at the shop, no need to bring your motorcycle.',
      `Shop hours: ${escapeHtml(shop.hours)}.`,
    ],
    buttons: siteUrl ? [button(`${siteUrl}/dashboard/service-records`, 'View in Service history', true)] : [],
    shop,
  });
  await sendEmail(email, `Your maintenance record is ready: ${model}`, html);
  return 'sent';
}

/** The motorcycle was serviced again after this ticket, or is booked or in the shop now */
async function hasNewerVisit(t: TicketRow, last: string): Promise<boolean> {
  if (!t.motorcycle_id) return false;
  const { data: others } = await supabase
    .from('service_tickets')
    .select('id, status, paid_at, updated_at')
    .eq('motorcycle_id', t.motorcycle_id)
    .neq('id', t.id);
  return (others || []).some((o: { status: string; paid_at: string | null; updated_at: string | null }) => {
    if (o.status === 'COMPLETED') return (releasedKey(o) || '') > last;
    return !CLOSED_STATUSES.includes(o.status);
  });
}

/** Readable text for any error (Supabase errors are plain objects, not Error) */
function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message);
  return String(err);
}

/** Same length and characters, compared without stopping early (no timing hints) */
function sameSecret(given: string, expected: string): boolean {
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  // Only the database (trigger and daily job) knows this secret; anyone else is turned away
  const expectedSecret = Deno.env.get('NOTIFY_SECRET') || '';
  if (!expectedSecret) return json({ error: 'Not configured' }, 503);
  if (!sameSecret(req.headers.get('x-motocare-secret') || '', expectedSecret)) {
    return json({ error: 'Unauthorized' }, 401);
  }

  let body: { kind?: string; ticket_id?: string; month?: number; message_id?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  try {
    if (body.kind === 'confirmed' || body.kind === 'ready' || body.kind === 'missed') {
      if (!body.ticket_id) return json({ error: 'ticket_id is required' }, 400);
      const { data: ticket, error } = await supabase
        .from('service_tickets')
        .select(TICKET_COLUMNS)
        .eq('id', body.ticket_id)
        .maybeSingle();
      if (error) throw error;
      if (!ticket) return json({ result: 'skipped: ticket not found' });
      return json({ result: await notify(body.kind, ticket as unknown as TicketRow, await loadShopInfo()) });
    }

    if (body.kind === 'reminders' || body.kind === 'reminders_today') {
      // 6:00 PM run: tomorrow's drop-offs. 6:30 AM run: today's drop-offs.
      const today = body.kind === 'reminders_today';
      const dateKey = manilaDate(today ? 0 : 1);
      const { data: tickets, error } = await supabase
        .from('service_tickets')
        .select(TICKET_COLUMNS)
        .eq('dropoff_date', dateKey)
        .eq('status', 'IN_PROGRESS')
        .eq('stage', 1)
        .not('user_id', 'is', null);
      if (error) throw error;

      const results: Record<string, string> = {};
      // Closed that day (Calendar, migration 43): nobody should come in
      const { closed, closesAt } = await shopClosureOn(dateKey);
      if (closed) return json({ date: dateKey, results, skipped: 'shop is closed' });
      const shop = await loadShopInfo();
      for (const t of (tickets || []) as unknown as TicketRow[]) {
        // Half day, and this booking arrives after closing: the rider was asked to pick a new date
        if (closesAt && (windowEnd(t.notes) ?? '') > closesAt) {
          results[t.ticket_code] = 'skipped: shop closes early';
          continue;
        }
        try {
          results[t.ticket_code] = await notify(today ? 'reminder_today' : 'reminder', t, shop);
        } catch (err) {
          results[t.ticket_code] = `failed: ${errorText(err)}`;
        }
      }
      return json({ date: dateKey, results });
    }

    if (body.kind === 'maintenance_reminders') {
      // Daily run: maintenance due in 7 days or today, and the monthly care tip (1 to 12 months after)
      const targets = new Map(PMS_REMINDER_DAYS.map((d) => [manilaDate(d), d]));
      const todayKey = manilaDate(0);
      const since = new Date(Date.now() - 400 * 86_400_000).toISOString();
      const { data: tickets, error } = await supabase
        .from('service_tickets')
        .select(TICKET_COLUMNS)
        .eq('status', 'COMPLETED')
        .not('user_id', 'is', null)
        .or(`paid_at.gte.${since},updated_at.gte.${since}`);
      if (error) throw error;

      const results: Record<string, string> = {};
      const shop = await loadShopInfo();
      for (const t of (tickets || []) as unknown as TicketRow[]) {
        const last = releasedKey(t);
        if (!last) continue;
        const daysBefore = targets.get(addMonthsKey(last, PMS_INTERVAL_MONTHS));
        let month = 0;
        for (let m = 1; m <= CARE_TIP_LAST_MONTH; m++) {
          if (m !== PMS_INTERVAL_MONTHS && addMonthsKey(last, m) === todayKey) month = m;
        }
        if (daysBefore === undefined && !month) continue;
        try {
          if (await hasNewerVisit(t, last)) {
            results[t.ticket_code] = 'skipped: serviced again or already booked';
            continue;
          }
          if (daysBefore !== undefined) {
            const due = addMonthsKey(last, PMS_INTERVAL_MONTHS);
            results[t.ticket_code] = await notify('maintenance', t, shop, { due, last, daysBefore });
          } else {
            results[t.ticket_code] = await notify('care_tip', t, shop, null, null, { month, last });
          }
        } catch (err) {
          results[t.ticket_code] = `failed: ${errorText(err)}`;
        }
      }
      return json({ dates: Object.fromEntries(targets), today: todayKey, results });
    }

    if (body.kind === 'record_ready') {
      if (!body.message_id) return json({ error: 'message_id is required' }, 400);
      return json({ result: await notifyRecordReady(body.message_id) });
    }

    if (body.kind === 'care_tip_test') {
      // Sends a sample care tip now for one released ticket (for testing or a demo); can repeat
      if (!body.ticket_id) return json({ error: 'ticket_id is required' }, 400);
      const { data: ticket, error } = await supabase
        .from('service_tickets')
        .select(TICKET_COLUMNS)
        .eq('id', body.ticket_id)
        .maybeSingle();
      if (error) throw error;
      if (!ticket) return json({ result: 'skipped: ticket not found' });
      const t = ticket as unknown as TicketRow;
      const month = Math.min(CARE_TIP_LAST_MONTH, Math.max(1, Math.round(Number(body.month) || 1)));
      const care = { month, last: releasedKey(t) || manilaDate(0) };
      return json({ result: await notify('care_tip', t, await loadShopInfo(), null, `test:${Date.now()}`, care) });
    }

    if (body.kind === 'maintenance_test') {
      // Sends a sample reminder now for one released ticket (for testing or a demo); can repeat
      if (!body.ticket_id) return json({ error: 'ticket_id is required' }, 400);
      const { data: ticket, error } = await supabase
        .from('service_tickets')
        .select(TICKET_COLUMNS)
        .eq('id', body.ticket_id)
        .maybeSingle();
      if (error) throw error;
      if (!ticket) return json({ result: 'skipped: ticket not found' });
      const t = ticket as unknown as TicketRow;
      const last = releasedKey(t) || manilaDate(0);
      const maint = { due: addMonthsKey(last, PMS_INTERVAL_MONTHS), last, daysBefore: 7 };
      return json({ result: await notify('maintenance', t, await loadShopInfo(), maint, `test:${Date.now()}`) });
    }

    return json({ error: 'Unknown kind' }, 400);
  } catch (err) {
    console.error('notify-customer error:', err);
    return json({ error: errorText(err) }, 500);
  }
});
