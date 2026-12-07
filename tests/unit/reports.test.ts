// Owner's Reports tab: counts and the maintenance-due list (no money)
import { describe, expect, it } from 'vitest';
import { maintenanceDueList, periodRange, summarizeTickets } from '../../src/internal/utils/reports';
import { canAccessTab } from '../../src/internal/utils/permissions';
import type { InternalTicket } from '../../src/internal/types/internal';

const now = new Date(2026, 11, 7, 10); // Mon Dec 7, 2026
let n = 0;
const ticket = (extra: Partial<InternalTicket>) =>
  ({
    id: `t${++n}`,
    ticket_code: `MC-T${n}`,
    service_type: 'Change Oil',
    stage: 1,
    status: 'PENDING_CONFIRMATION',
    created_at: '2026-12-02T02:00:00Z',
    ...extra,
  }) as InternalTicket;

describe('Reports', () => {
  it('only the owner can open it', () => {
    expect(canAccessTab('admin', 'reports')).toBe(true);
    expect(canAccessTab('staff', 'reports')).toBe(false);
  });

  it('uses calendar months for the period', () => {
    const r = periodRange('last_month', now);
    expect(r.start).toEqual(new Date(2026, 10, 1));
    expect(r.end).toEqual(new Date(2026, 11, 1));
  });

  it('counts bookings, walk-ins, released, missed and cancelled in the period', () => {
    const tickets = [
      ticket({ service_type: 'Change Oil, Tune Up' }),
      ticket({ ticket_code: 'MC-W-ABC', is_walk_in: true, service_type: 'Change Oil' }),
      ticket({ status: 'COMPLETED', paid_at: '2026-12-03T05:00:00Z' }),
      ticket({ status: 'MISSED', dropoff_date: '2026-12-04' }),
      ticket({ status: 'CANCELLED', service_type: 'CVT Cleaning' }),
      ticket({ created_at: '2026-10-01T02:00:00Z', status: 'COMPLETED', paid_at: '2026-10-02T05:00:00Z' }), // outside
    ];
    const s = summarizeTickets(tickets, 'this_month', now);
    expect(s).toMatchObject({ onlineBookings: 4, walkIns: 1, released: 1, missed: 1, cancelled: 1 });
    expect(s.topServices[0]).toEqual({ name: 'Change Oil', count: 4 }); // cancelled ones not counted
    expect(s.perWeek.reduce((sum, w) => sum + w.count, 0)).toBe(5);
  });

  it('lists motorcycles due within 14 days or overdue, not those in the shop', () => {
    const bike = (id: string) => ({ id, model: 'Mio', plate_number: id.toUpperCase() });
    const tickets = [
      ticket({ status: 'COMPLETED', paid_at: '2026-06-10T05:00:00Z', motorcycles: bike('a'), customer_name: 'Ana' }), // due Dec 10
      ticket({ status: 'COMPLETED', paid_at: '2026-05-01T05:00:00Z', motorcycles: bike('b') }), // overdue
      ticket({ status: 'COMPLETED', paid_at: '2026-11-01T05:00:00Z', motorcycles: bike('c') }), // not yet
      ticket({ status: 'COMPLETED', paid_at: '2026-04-01T05:00:00Z', motorcycles: bike('d') }),
      ticket({ status: 'IN_PROGRESS', motorcycles: bike('d') }), // d is in the shop
    ];
    const list = maintenanceDueList(tickets, 14, now);
    expect(list.map((d) => d.plate)).toEqual(['B', 'A']);
    expect(list[1]).toMatchObject({ owner: 'Ana', daysLeft: 3 });
  });
});
