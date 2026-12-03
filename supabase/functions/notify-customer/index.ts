// =========================================================================
// notify-customer — MotoCare email notifications (Supabase Edge Function, Deno)
//
// Called by the database (see migrations/14_email_notifications.sql), never by the app:
//   { "kind": "confirmed", "ticket_id": "..." }  online booking accepted by the shop
//   { "kind": "ready",     "ticket_id": "..." }  motorcycle is ready for pickup
//   { "kind": "missed",    "ticket_id": "..." }  booking marked missed (strike 1, 2 or paused; migration 35)
//   { "kind": "reminders" }                       daily 6:00 PM: reminder for tomorrow's drop-offs
//   { "kind": "reminders_today" }                 daily 6:30 AM: reminder for today's drop-offs (migration 32)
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

type Kind = 'confirmed' | 'ready' | 'reminder' | 'reminder_today' | 'missed';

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
  'id, ticket_code, user_id, status, stage, notes, dropoff_date, service_type, motorcycles(model, plate_number)';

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

/** The rider's sign-in email (verified by Supabase Auth); the profile copy is only a fallback */
async function riderEmail(userId: string, profileEmail: string | null | undefined): Promise<string | null> {
  const { data } = await supabase.auth.admin.getUserById(userId);
  return data?.user?.email || profileEmail || null;
}

function buildEmail(
  kind: Kind,
  t: TicketRow,
  name: string,
  shop: ShopInfo,
  missed: MissedSummary | null = null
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

  const copy: Record<Kind, { subject: string; heading: string; lines: string[]; showReschedule: boolean }> = {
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

  const button = (href: string, label: string, primary: boolean) =>
    `<a href="${href}" style="display:inline-block;margin:8px 8px 0 0;${
      primary ? 'background:#f97316;color:#ffffff;' : 'background:#ffffff;color:#0f172a;border:1px solid #e2e8f0;'
    }text-decoration:none;font-weight:700;padding:12px 20px;border-radius:999px">${label}</a>`;

  const html = `<!doctype html>
<html><body style="margin:0;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
  <div style="max-width:520px;margin:0 auto;padding:24px 16px">
    <div style="font-size:20px;font-weight:800;margin-bottom:16px">Moto<span style="color:#f97316">Care</span></div>
    <div style="background:#ffffff;border-radius:16px;padding:24px">
      <p style="margin:0 0 4px;color:#64748b;font-size:13px">Ticket ${escapeHtml(t.ticket_code)}</p>
      <h1 style="margin:0 0 16px;font-size:22px">${c.heading}</h1>
      <p style="margin:0 0 12px;font-size:15px">Hi ${escapeHtml(name)},</p>
      ${c.lines.map((line) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5">${line}</p>`).join('')}
      ${trackUrl && kind !== 'missed' ? button(trackUrl, c.showReschedule ? 'View your booking' : 'Track your repair', true) : ''}
      ${c.showReschedule && dashboardUrl ? button(dashboardUrl, kind === 'missed' ? 'Pick a new date' : "Can't make it? Pick a new date", false) : ''}
    </div>
    <p style="margin:16px 0 0;font-size:12px;color:#64748b;line-height:1.6">
      MotoCare Motorcycle Workshop<br>${escapeHtml(shop.address)}<br>${escapeHtml(shop.phone)} · ${escapeHtml(shop.hours)}
    </p>
  </div>
</body></html>`;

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
async function notify(kind: Kind, t: TicketRow, shop: ShopInfo): Promise<string> {
  if (!t.user_id) return 'skipped: walk-in (no account)';
  if (!isStillValid(kind, t)) return 'skipped: ticket is no longer in that state';

  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name, email')
    .eq('id', t.user_id)
    .maybeSingle();
  const email = await riderEmail(t.user_id, profile?.email);
  if (!email) return 'skipped: no email on file';

  // Claim the send first; the unique key stops a second email for the same event
  const ref = kind === 'reminder' || kind === 'reminder_today' ? t.dropoff_date || '' : '';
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
    const { subject, html } = buildEmail(kind, t, profile?.full_name || 'Rider', shop, missed);
    await sendEmail(email, subject, html);
    return 'sent';
  } catch (err) {
    // Let a later call try again
    await supabase.from('notification_log').delete().eq('id', claimed[0].id);
    throw err;
  }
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

  let body: { kind?: string; ticket_id?: string };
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
      const shop = await loadShopInfo();
      for (const t of (tickets || []) as unknown as TicketRow[]) {
        try {
          results[t.ticket_code] = await notify(today ? 'reminder_today' : 'reminder', t, shop);
        } catch (err) {
          results[t.ticket_code] = `failed: ${err instanceof Error ? err.message : String(err)}`;
        }
      }
      return json({ date: dateKey, results });
    }

    return json({ error: 'Unknown kind' }, 400);
  } catch (err) {
    console.error('notify-customer error:', err);
    return json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});
