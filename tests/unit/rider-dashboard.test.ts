// Rider dashboard helpers: the notification list (real updates only), dates, names and stages
import { describe, expect, it } from 'vitest';
import { buildRiderNotifications } from '../../src/customer/riderNotifications';
import { riderInitial, riderName, riderContactLine, RIDER_PAGES } from '../../src/customer/navigation';
import { formatShortDate, formatDayDate, formatArrivalWindow, toDate } from '../../src/utils/dates';
import { riderStageName, stageName, SERVICE_STAGES, RIDER_STAGES } from '../../src/utils/serviceStages';
import type { ServiceTicket, UserProfile } from '../../src/types/dashboard';
import type { HardcopyRequest } from '../../src/lib/hardcopyService';

const ticket = (over: Partial<ServiceTicket>): ServiceTicket =>
  ({
    id: 't1',
    ticket_code: 'MC-1234',
    service_type: 'CVT Cleaning',
    stage: 1,
    status: 'IN_PROGRESS',
    notes: '',
    created_at: '2026-12-01T02:00:00Z',
    motorcycles: { model: 'Honda Click 125', plate_number: 'ND 45821' },
    ...over,
  }) as ServiceTicket;

describe('rider notifications', () => {
  it('has no made-up policy notice: nothing to show without bookings', () => {
    expect(buildRiderNotifications([], [], [])).toEqual([]);
  });

  it('describes each booking state with the rider stage names', () => {
    const list = buildRiderNotifications(
      [
        ticket({ id: 'a', status: 'PENDING_CONFIRMATION', notes: '[BOOKING:PENDING_CONFIRMATION]' }),
        ticket({ id: 'b', notes: '[CHECKED_IN] x', stage: 3 }),
        ticket({ id: 'c', status: 'READY_FOR_PICKUP', stage: 5 }),
      ],
      [],
      []
    );
    expect(list.map((n) => n.kind)).toEqual(['waiting', 'in_shop', 'ready']);
    expect(list[1].title).toBe('In the shop: Repair');
    expect(list[1].desc).toContain('Honda Click 125');
    expect(list.some((n) => /warranty|deposit|Santa Maria/i.test(n.title + n.desc))).toBe(false);
  });

  it('a new stage is a new (unread) notification', () => {
    const a = buildRiderNotifications([ticket({ notes: '[CHECKED_IN]', stage: 2 })], [], [])[0].id;
    const b = buildRiderNotifications([ticket({ notes: '[CHECKED_IN]', stage: 3 })], [], [])[0].id;
    expect(a).not.toBe(b);
  });

  it('only a completed service counts as "Service done"; hardcopy requests are listed', () => {
    const cancelled = ticket({ id: 'x', status: 'CANCELLED' });
    const done = ticket({ id: 'y', status: 'COMPLETED', updated_at: '2026-12-05T03:00:00Z' });
    const hr = { id: 'HR-1', bikeModel: 'Honda Click 125', status: 'READY_FOR_PICKUP' } as HardcopyRequest;
    const list = buildRiderNotifications([], [cancelled, done], [hr]);
    expect(list.map((n) => n.kind)).toEqual(['hardcopy_ready', 'done']);
    expect(list[1].id).toBe('done-y');
  });
});

describe('dates', () => {
  it('reads YYYY-MM-DD as a local day', () => {
    expect(toDate('2026-12-08')?.getDate()).toBe(8);
    expect(formatShortDate('2026-12-08')).toBe('Dec 8, 2026');
    expect(formatDayDate('2026-12-08')).toBe('Tue, Dec 8');
    expect(formatShortDate('')).toBe('');
    expect(formatShortDate('not a date')).toBe('');
  });

  it('formats the arrival window', () => {
    expect(formatArrivalWindow('08:00 AM - 10:00 AM')).toBe('8:00 AM – 10:00 AM');
  });
});

describe('names and navigation', () => {
  it('uses one initial and one fallback everywhere', () => {
    expect(riderInitial({ full_name: 'juan dela cruz' } as UserProfile)).toBe('J');
    expect(riderInitial(null)).toBe('R');
    expect(riderName(null)).toBe('Rider');
    expect(riderContactLine({ phone_number: 'N/A', email: 'a@b.c' } as UserProfile)).toBe('a@b.c');
  });

  it('lists each page once', () => {
    const ids = RIDER_PAGES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('rider stage names', () => {
    expect([1, 2, 3, 4, 5].map(riderStageName)).toEqual(['Check-in', 'Inspection', 'Repair', 'Testing', 'Ready']);
  });

  it('staff and riders see the same stage names', () => {
    expect(SERVICE_STAGES.map((s) => s.name)).toEqual(RIDER_STAGES.map((s) => s.name));
    expect([1, 2, 3, 4, 5].map(stageName)).toEqual([1, 2, 3, 4, 5].map(riderStageName));
    expect(stageName(0)).toBe('Check-in');
    expect(stageName(9)).toBe('Ready');
  });
});
