// Service list rules and the preventive maintenance (PMS) schedule
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  BASE_MOTORCYCLE_SERVICES,
  MORNING_ONLY_SERVICES,
  SERVICE_RULES,
  serviceBlockReason,
  servicesIncludedBy,
} from '../../src/utils/serviceCatalog';
import { PMS_INTERVAL_MONTHS, describeDaysLeft, getNextService, suggestBikeToBook } from '../../src/utils/serviceSchedule';
import type { Motorcycle, ServiceTicket } from '../../src/types/dashboard';

describe('Service list', () => {
  const names = BASE_MOTORCYCLE_SERVICES.map((s) => s.name);

  it('has each service once', () => {
    expect(new Set(names).size).toBe(names.length);
  });

  it('has an estimate price for every service except the check-up (see prices.test.ts)', () => {
    const unpriced = BASE_MOTORCYCLE_SERVICES.filter((s) => s.priceMin == null).map((s) => s.name);
    expect(unpriced).toEqual(['Check-up / Diagnose']);
  });

  it('only refers to services that exist', () => {
    for (const [name, rule] of Object.entries(SERVICE_RULES)) {
      expect(names).toContain(name);
      for (const n of rule.includes ?? []) expect(names).toContain(n);
      for (const e of rule.excludes ?? []) for (const n of e.names) expect(names).toContain(n);
    }
    for (const n of MORNING_ONLY_SERVICES) expect(names).toContain(n);
  });

  it('Engine Overhaul already covers Top Overhaul, Tune Up and Change Oil', () => {
    expect(servicesIncludedBy('Engine Overhaul')).toEqual(['Top Overhaul / Refresh', 'Tune Up / Adjust Valve Clearance', 'Change Oil']);
    expect(serviceBlockReason('Change Oil', ['Engine Overhaul'])).toBe('Included in Engine Overhaul');
  });

  it('does not mix carburetor and fuel-injection cleaning', () => {
    expect(serviceBlockReason('Carb Cleaning / Tuning', ['Throttle Body Cleaning'])).toMatch(/fuel-injected or has a carburetor/);
    expect(serviceBlockReason('Throttle Body Cleaning', ['Carb Cleaning / Tuning'])).toMatch(/carburetor/);
  });

  it('does not mix CVT cleaning and wet-clutch lining', () => {
    expect(serviceBlockReason('Change Clutch Lining (Wet Clutch)', ['CVT Cleaning'])).toMatch(/CVT is for scooters/);
  });

  it('allows services that go together', () => {
    expect(serviceBlockReason('Change Oil', ['CVT Cleaning'])).toBeNull();
    expect(serviceBlockReason('Change Oil', [])).toBeNull();
  });

  it('starts overhauls in the morning only', () => {
    expect(MORNING_ONLY_SERVICES).toEqual(['Top Overhaul / Refresh', 'Engine Overhaul']);
  });
});

describe('Preventive maintenance schedule', () => {
  const bike = { id: 'b1', plate_number: 'ABC 1234' } as Motorcycle;
  const released = (paidAt: string, extra: Partial<ServiceTicket> = {}) =>
    ({ status: 'COMPLETED', motorcycle_id: 'b1', paid_at: paidAt, created_at: paidAt, ...extra }) as ServiceTicket;
  const now = new Date(2026, 11, 5); // Dec 5, 2026

  it('has no date before the first service', () => {
    expect(getNextService(bike, [], now).status).toBe('NO_RECORD');
  });

  it('is due 6 months after the last released service', () => {
    const info = getNextService(bike, [released('2026-12-03T03:00:00Z')], now);
    expect(info.dueDate?.getMonth()).toBe(5); // June
    expect(info.dueDate?.getDate()).toBe(3);
    expect(info.status).toBe('ON_SCHEDULE');
  });

  it('is due soon within 14 days, and overdue after the date', () => {
    expect(getNextService(bike, [released('2026-06-12T03:00:00Z')], now).status).toBe('DUE_SOON');
    expect(getNextService(bike, [released('2026-05-01T03:00:00Z')], now).status).toBe('OVERDUE');
  });

  it('counts only the latest released service of this motorcycle', () => {
    const history = [
      released('2026-05-01T03:00:00Z'),
      released('2026-11-20T03:00:00Z'),
      released('2026-11-30T03:00:00Z', { motorcycle_id: 'other-bike' }),
      released('2026-11-29T03:00:00Z', { status: 'CANCELLED' }),
    ];
    expect(getNextService(bike, history, now).lastServiceDate?.getDate()).toBe(20);
  });

  it('describes the days left', () => {
    expect(describeDaysLeft(0)).toBe('today');
    expect(describeDaysLeft(1)).toBe('in 1 day');
    expect(describeDaysLeft(-3)).toBe('3 days overdue');
  });

  it('uses the same interval as the reminder emails', () => {
    const fn = readFileSync(path.resolve(__dirname, '../../supabase/functions/notify-customer/index.ts'), 'utf8');
    expect(fn).toContain(`const PMS_INTERVAL_MONTHS = ${PMS_INTERVAL_MONTHS};`);
  });
});

describe('Suggested motorcycle after login', () => {
  const now = new Date(2026, 11, 5); // Dec 5, 2026
  const bike = (id: string) => ({ id, plate_number: id.toUpperCase() }) as Motorcycle;
  const released = (bikeId: string, paidAt: string) =>
    ({ status: 'COMPLETED', motorcycle_id: bikeId, paid_at: paidAt, created_at: paidAt }) as ServiceTicket;

  it('has nothing to suggest without a motorcycle', () => {
    expect(suggestBikeToBook([], [], new Set(), now)).toBeNull();
  });

  it('suggests the one due soonest, then one never serviced, then the rest', () => {
    const bikes = [bike('a'), bike('b'), bike('c')];
    const history = [released('a', '2026-11-20T03:00:00Z'), released('c', '2026-05-01T03:00:00Z')];
    expect(suggestBikeToBook(bikes, history, new Set(), now)?.id).toBe('c'); // overdue
    expect(suggestBikeToBook(bikes, history.slice(0, 1), new Set(), now)?.id).toBe('b'); // no record beats on schedule
  });

  it('skips a motorcycle that is already in the shop', () => {
    const bikes = [bike('a'), bike('b')];
    const history = [released('a', '2026-05-01T03:00:00Z'), released('b', '2026-11-20T03:00:00Z')];
    expect(suggestBikeToBook(bikes, history, new Set(['a']), now)?.id).toBe('b');
    expect(suggestBikeToBook(bikes, history, new Set(['a', 'b']), now)?.id).toBe('a');
  });
});
