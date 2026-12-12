// @vitest-environment node
// notify-customer (email notifications) with a pretend database. No email is sent:
// the call to Resend is caught and kept in `sent`.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { authUsers, db, loadFunction, manila, monthsBack, resetDb } from './helpers';

const SECRET = 'test-secret';
let handler: (req: Request) => Promise<Response>;
let sent: { to: string; subject: string; html: string }[] = [];

beforeAll(async () => {
  handler = await loadFunction(path.resolve(__dirname, '../../supabase/functions/notify-customer/index.ts'), {
    NOTIFY_SECRET: SECRET,
    RESEND_API_KEY: 'test',
    NOTIFY_FROM_EMAIL: 'MotoCare <notifications@motocare.live>',
    SITE_URL: 'https://www.motocare.live',
    SUPABASE_URL: 'http://local',
    SUPABASE_SERVICE_ROLE_KEY: 'local',
  });
});

beforeEach(() => {
  resetDb();
  sent = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (!String(url).includes('api.resend.com')) throw new Error(`Unexpected network call: ${url}`);
    const { to, subject, html } = JSON.parse(String(init.body));
    sent.push({ to, subject, html });
    return new Response('{"id":"test"}', { status: 200 });
  }) as typeof fetch;
});

async function call(body: unknown, secret = SECRET) {
  const res = await handler(
    new Request('http://local/notify-customer', {
      method: 'POST',
      headers: { 'x-motocare-secret': secret, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  );
  return { status: res.status, body: await res.json() };
}

function rider(id: string, email: string, active = true) {
  db.profiles.push({ id, full_name: `Rider ${id}`, email, is_active: active });
  authUsers[id] = email;
}
function bike(id: string, model = 'Honda Click 125i') {
  db.motorcycles.push({ id, model, plate_number: `PL ${id}` });
}
let n = 0;
function ticket(fields: Record<string, unknown>) {
  const t = {
    id: `t${++n}`, ticket_code: `MC-T${n}`, user_id: 'u1', motorcycle_id: 'b1', status: 'IN_PROGRESS', stage: 1,
    notes: '', dropoff_date: null, service_type: 'Change Oil', paid_at: null, updated_at: new Date().toISOString(), ...fields,
  };
  db.service_tickets.push(t);
  return t;
}
const releasedOn = (key: string) => `${key}T03:00:00Z`;

describe('Security', () => {
  it('refuses a call without the secret', async () => {
    const res = await call({ kind: 'reminders' }, 'wrong');
    expect(res.status).toBe(401);
    expect(sent).toHaveLength(0);
  });

  it('refuses an unknown kind', async () => {
    expect((await call({ kind: 'nope' })).status).toBe(400);
  });
});

describe('Booking emails', () => {
  beforeEach(() => {
    rider('u1', 'juan@example.test');
    bike('b1');
  });

  it('sends "booking accepted" once, without shop tags in the text', async () => {
    const t = ticket({ notes: '[BOOKING:PENDING_DROPOFF] | Arrival Window: 08:00 AM - 10:00 AM', dropoff_date: manila(2) });
    expect((await call({ kind: 'confirmed', ticket_id: t.id })).body.result).toBe('sent');
    expect(sent[0].subject).toBe(`Booking accepted: ${t.ticket_code}`);
    expect(sent[0].html).toContain('8:00 AM – 10:00 AM');
    expect(sent[0].html).not.toContain('[BOOKING');
    expect((await call({ kind: 'confirmed', ticket_id: t.id })).body.result).toBe('skipped: already sent');
    expect(sent).toHaveLength(1);
  });

  it('does not send "accepted" for a booking still waiting for the shop', async () => {
    const t = ticket({ status: 'PENDING_CONFIRMATION' });
    expect((await call({ kind: 'confirmed', ticket_id: t.id })).body.result).toMatch(/no longer in that state/);
  });

  it('sends "ready for pickup" only when it is ready', async () => {
    const ready = ticket({ status: 'READY_FOR_PICKUP', stage: 5 });
    const notReady = ticket({ status: 'IN_PROGRESS', stage: 3 });
    expect((await call({ kind: 'ready', ticket_id: ready.id })).body.result).toBe('sent');
    expect((await call({ kind: 'ready', ticket_id: notReady.id })).body.result).toMatch(/no longer in that state/);
  });

  it('reminds tomorrow’s and today’s drop-offs that are not checked in', async () => {
    ticket({ dropoff_date: manila(1), notes: '[BOOKING:PENDING_DROPOFF] | Arrival Window: 01:00 PM - 03:00 PM' });
    ticket({ dropoff_date: manila(1), notes: '[CHECKED_IN: early] | Arrival Window: 01:00 PM - 03:00 PM' });
    const evening = await call({ kind: 'reminders' });
    expect(Object.values(evening.body.results)).toEqual(['sent', 'skipped: ticket is no longer in that state']);
    expect(sent[0].subject).toMatch(/drop-off tomorrow/);

    ticket({ dropoff_date: manila(0), notes: 'Arrival Window: 03:00 PM - 05:00 PM' });
    const morning = await call({ kind: 'reminders_today' });
    expect(Object.values(morning.body.results)).toEqual(['sent']);
    expect(sent[1].subject).toMatch(/^Today: drop-off at 3:00 PM – 5:00 PM/);
  });

  it('sends no drop-off reminder for a day the owner closed (Calendar)', async () => {
    db.app_settings.push({ key: 'shop_closures', value: { days: [{ date: manila(1), reason: 'Holiday' }] } });
    ticket({ dropoff_date: manila(1), notes: '[BOOKING:PENDING_DROPOFF] | Arrival Window: 01:00 PM - 03:00 PM' });
    expect((await call({ kind: 'reminders' })).body.skipped).toBe('shop is closed');
    expect(sent).toHaveLength(0);
  });

  it('half day: no reminder for a booking that arrives after closing', async () => {
    db.app_settings.push({ key: 'shop_closures', value: { days: [], early: [{ date: manila(1), closesAt: '12:00', reason: 'Holiday' }] } });
    ticket({ dropoff_date: manila(1), notes: '[BOOKING:PENDING_DROPOFF] | Arrival Window: 10:00 AM - 12:00 PM' });
    ticket({ dropoff_date: manila(1), notes: '[BOOKING:PENDING_DROPOFF] | Arrival Window: 01:00 PM - 03:00 PM' });
    expect(Object.values((await call({ kind: 'reminders' })).body.results)).toEqual(['sent', 'skipped: shop closes early']);
  });

  it('sends the missed email, but not for an excused miss', async () => {
    const missed = ticket({ status: 'MISSED', dropoff_date: manila(-1) });
    const excused = ticket({ status: 'MISSED', dropoff_date: manila(-1), notes: '[MISSED_EXCUSED: rider called]' });
    expect((await call({ kind: 'missed', ticket_id: missed.id })).body.result).toBe('sent');
    expect((await call({ kind: 'missed', ticket_id: excused.id })).body.result).toMatch(/no longer in that state/);
  });

  it('skips walk-ins (no account)', async () => {
    const t = ticket({ user_id: null, status: 'READY_FOR_PICKUP', stage: 5 });
    expect((await call({ kind: 'ready', ticket_id: t.id })).body.result).toBe('skipped: walk-in (no account)');
  });
});

describe('Preventive maintenance reminders', () => {
  const dueIn7 = () => monthsBack(manila(7), 6);
  const dueToday = () => monthsBack(manila(0), 6);

  beforeEach(() => {
    ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'].forEach((u, i) => {
      rider(u, `${u}@example.test`, u !== 'u5');
      bike(`b${i + 1}`);
    });
  });

  it('emails a week before and on the due date, and skips the rest', async () => {
    ticket({ ticket_code: 'DUE7', user_id: 'u1', motorcycle_id: 'b1', status: 'COMPLETED', stage: 5, paid_at: releasedOn(dueIn7()) });
    ticket({ ticket_code: 'DUE0', user_id: 'u2', motorcycle_id: 'b2', status: 'COMPLETED', stage: 5, paid_at: releasedOn(dueToday()) });
    ticket({ ticket_code: 'OLD', user_id: 'u3', motorcycle_id: 'b3', status: 'COMPLETED', stage: 5, paid_at: releasedOn(dueIn7()) });
    ticket({ ticket_code: 'NEWER', user_id: 'u3', motorcycle_id: 'b3', status: 'COMPLETED', stage: 5, paid_at: releasedOn(manila(-10)) });
    ticket({ ticket_code: 'BOOKED', user_id: 'u4', motorcycle_id: 'b4', status: 'COMPLETED', stage: 5, paid_at: releasedOn(dueToday()) });
    ticket({ ticket_code: 'NEXT', user_id: 'u4', motorcycle_id: 'b4', status: 'IN_PROGRESS', dropoff_date: manila(3) });
    ticket({ ticket_code: 'BLOCKED', user_id: 'u5', motorcycle_id: 'b5', status: 'COMPLETED', stage: 5, paid_at: releasedOn(dueToday()) });
    ticket({ ticket_code: 'EARLY', user_id: 'u6', motorcycle_id: 'b6', status: 'COMPLETED', stage: 5, paid_at: releasedOn(monthsBack(manila(0), 5)) });
    ticket({ ticket_code: 'WALKIN', user_id: null, motorcycle_id: 'b6', status: 'COMPLETED', stage: 5, paid_at: releasedOn(dueToday()) });

    const { body } = await call({ kind: 'maintenance_reminders' });
    expect(body.results).toEqual({
      DUE7: 'sent',
      DUE0: 'sent',
      OLD: 'skipped: serviced again or already booked',
      BOOKED: 'skipped: serviced again or already booked',
      BLOCKED: 'skipped: rider is blocked',
      EARLY: 'sent', // 5 months after: the monthly care tip
    });
    expect(sent.map((s) => s.subject)).toEqual([
      'Your Honda Click 125i is due for maintenance next week',
      'Maintenance due today: Honda Click 125i',
      'Care tip for your Honda Click 125i: look at the chain or belt',
    ]);
    expect(sent[0].html).toContain('https://www.motocare.live/dashboard/book');

    const again = await call({ kind: 'maintenance_reminders' });
    expect(again.body.results).toMatchObject({ DUE7: 'skipped: already sent', DUE0: 'skipped: already sent' });
  });

  it('sends a monthly care tip, skips month 6 and stops after month 12', async () => {
    ticket({ ticket_code: 'M1', user_id: 'u1', motorcycle_id: 'b1', status: 'COMPLETED', stage: 5, paid_at: releasedOn(monthsBack(manila(0), 1)) });
    ticket({ ticket_code: 'M3', user_id: 'u2', motorcycle_id: 'b2', status: 'COMPLETED', stage: 5, paid_at: releasedOn(monthsBack(manila(0), 3)) });
    ticket({ ticket_code: 'M8', user_id: 'u3', motorcycle_id: 'b3', status: 'COMPLETED', stage: 5, paid_at: releasedOn(monthsBack(manila(0), 8)) });
    ticket({ ticket_code: 'M13', user_id: 'u4', motorcycle_id: 'b4', status: 'COMPLETED', stage: 5, paid_at: releasedOn(monthsBack(manila(0), 13)) });
    ticket({ ticket_code: 'M2B', user_id: 'u5', motorcycle_id: 'b5', status: 'COMPLETED', stage: 5, paid_at: releasedOn(monthsBack(manila(0), 2)) });
    ticket({ ticket_code: 'MID', user_id: 'u6', motorcycle_id: 'b6', status: 'COMPLETED', stage: 5, paid_at: releasedOn(manila(-40)) });

    const { body } = await call({ kind: 'maintenance_reminders' });
    expect(body.results).toEqual({ M1: 'sent', M3: 'sent', M8: 'sent', M2B: 'skipped: rider is blocked' });
    expect(sent.map((s) => s.subject)).toEqual([
      'Care tip for your Honda Click 125i: check your tire pressure',
      'Care tip for your Honda Click 125i: test your brakes',
      'Care tip for your Honda Click 125i: test your brakes',
    ]);
    expect(sent[0].html).toContain('there is no need to come in');
    expect(sent[0].html).toContain('https://www.motocare.live/dashboard/settings#emails');
    expect(sent[2].html).toContain('past its 6-month maintenance');

    const again = await call({ kind: 'maintenance_reminders' });
    expect(again.body.results).toMatchObject({ M1: 'skipped: already sent' });
  });

  it('respects a rider who turned care tips off, and skips a motorcycle that is booked', async () => {
    db.profiles.find((p: { id: string }) => p.id === 'u1').care_tips_off = true;
    ticket({ ticket_code: 'OFF', user_id: 'u1', motorcycle_id: 'b1', status: 'COMPLETED', stage: 5, paid_at: releasedOn(monthsBack(manila(0), 2)) });
    ticket({ ticket_code: 'BUSY', user_id: 'u2', motorcycle_id: 'b2', status: 'COMPLETED', stage: 5, paid_at: releasedOn(monthsBack(manila(0), 2)) });
    ticket({ ticket_code: 'NEXT', user_id: 'u2', motorcycle_id: 'b2', status: 'IN_PROGRESS', dropoff_date: manila(2) });

    const { body } = await call({ kind: 'maintenance_reminders' });
    expect(body.results).toEqual({
      OFF: 'skipped: rider turned off care tips',
      BUSY: 'skipped: serviced again or already booked',
    });
    expect(sent).toHaveLength(0);
  });

  it('sends a test care tip for any month', async () => {
    const t = ticket({ user_id: 'u1', motorcycle_id: 'b1', status: 'COMPLETED', stage: 5, paid_at: releasedOn(manila(-2)) });
    expect((await call({ kind: 'care_tip_test', ticket_id: t.id, month: 4 })).body.result).toBe('sent');
    expect(sent[0].subject).toBe('Care tip for your Honda Click 125i: check your lights and horn');
  });

  it('sends a test reminder for one ticket, as many times as needed', async () => {
    const t = ticket({ user_id: 'u1', motorcycle_id: 'b1', status: 'COMPLETED', stage: 5, paid_at: releasedOn(manila(-2)) });
    expect((await call({ kind: 'maintenance_test', ticket_id: t.id })).body.result).toBe('sent');
    expect((await call({ kind: 'maintenance_test', ticket_id: t.id })).body.result).toBe('sent');
    expect(sent).toHaveLength(2);
  });
});

describe('Maintenance record ready', () => {
  let m = 0;
  function chat(fields: Record<string, unknown>, tag: string, data: Record<string, unknown>) {
    const row = {
      id: `m${++m}`, user_id: 'u1', sender_role: 'admin', created_at: new Date(Date.now() + m * 1000).toISOString(),
      ...fields, message: `${tag} ${JSON.stringify(data)}`,
    };
    db.messages.push(row);
    return row;
  }
  const request = () => chat({ sender_role: 'customer' }, '[HARDCOPY_REQUEST]', { id: 'r1', bikeModel: 'Yamaha NMAX', plateNumber: 'ABC 123' });
  const ready = (fields: Record<string, unknown> = {}) =>
    chat(fields, '[HARDCOPY_STATUS_UPDATE]', { requestId: 'r1', bikeModel: 'Yamaha NMAX', status: 'READY_FOR_PICKUP' });

  beforeEach(() => rider('u1', 'rider1@example.com'));

  it('emails the rider once when the shop marks the record ready', async () => {
    request();
    const first = ready();
    expect((await call({ kind: 'record_ready', message_id: first.id })).body.result).toBe('sent');
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('rider1@example.com');
    expect(sent[0].subject).toBe('Your maintenance record is ready: Yamaha NMAX');
    expect(sent[0].html).toContain('Yamaha NMAX (ABC 123)');
    expect(sent[0].html).toContain('/dashboard/service-records');

    const second = ready();
    expect((await call({ kind: 'record_ready', message_id: second.id })).body.result).toBe('skipped: already sent');
    expect(sent).toHaveLength(1);
  });

  it('skips a blocked rider, a rider message and other statuses', async () => {
    request();
    const fake = ready({ sender_role: 'customer' });
    expect((await call({ kind: 'record_ready', message_id: fake.id })).body.result).toBe('skipped: not a shop update');
    const claimed = chat({}, '[HARDCOPY_STATUS_UPDATE]', { requestId: 'r1', status: 'CLAIMED' });
    expect((await call({ kind: 'record_ready', message_id: claimed.id })).body.result).toBe('skipped: not ready');

    db.profiles.find((p: { id: string }) => p.id === 'u1').is_active = false;
    const blocked = ready();
    expect((await call({ kind: 'record_ready', message_id: blocked.id })).body.result).toBe('skipped: rider is blocked');
    expect((await call({ kind: 'record_ready' })).status).toBe(400);
    expect(sent).toHaveLength(0);
  });
});
