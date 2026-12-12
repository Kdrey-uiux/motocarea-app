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
  pickAllServices,
  serviceLevel,
  sortServicesByLevel,
  isQuickService,
  SERVICE_LEVEL_ORDER,
  SERVICE_CATEGORIES,
  OTHER_SERVICE_ID,
} from '../../src/utils/serviceCatalog';
import { CARE_TIP_LAST_MONTH, PMS_INTERVAL_MONTHS, addMonthsKey, describeDaysLeft, getNextService, phDateKey, suggestBikeToBook } from '../../src/utils/serviceSchedule';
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

describe('Quick, Standard and Major (easy to hard)', () => {
  const catalog = BASE_MOTORCYCLE_SERVICES;
  const level = (name: string) => serviceLevel(name, catalog);

  it('Quick: 1 hour or less, with no lift', () => {
    expect(level('Change Oil')).toBe('quick');
    expect(level('Check-up / Diagnose')).toBe('quick');
    expect(level('Throttle Body Cleaning')).toBe('quick'); // exactly 1 hour
  });

  it('Standard: more than 1 hour, or needs a lift, up to 4 hours', () => {
    expect(level('Change Mags Bearing')).toBe('standard'); // 1 hour, but on a lift
    expect(level('CVT Cleaning')).toBe('standard');
    expect(level('Magneto Clean / Paint')).toBe('standard'); // exactly 4 hours
  });

  it('Major: more than 4 hours (only the overhauls in the shop list)', () => {
    const major = catalog.filter((s) => level(s.name) === 'major').map((s) => s.name);
    expect(major).toEqual(['Top Overhaul / Refresh', 'Engine Overhaul']);
  });

  it('follows the time and workstation the owner sets in Services', () => {
    expect(serviceLevel('Change Oil', [{ name: 'Change Oil', durationMins: 90 }])).toBe('standard');
    expect(serviceLevel('Change Oil', [{ name: 'Change Oil', needsWorkstation: true }])).toBe('standard');
    expect(serviceLevel('CVT Cleaning', [{ name: 'CVT Cleaning', durationMins: 300 }])).toBe('major');
  });

  it('uses the same rule as a quick job on the floor', () => {
    for (const s of catalog) expect(level(s.name) === 'quick').toBe(isQuickService(s.name, catalog));
  });

  it('sorts the list from Quick to Major, shorter jobs first, Something else last', () => {
    const list = [{ name: OTHER_SERVICE_ID }, ...catalog.map((s) => ({ name: s.name, durationMins: s.durationMins, needsWorkstation: s.needsWorkstation }))];
    const sorted = sortServicesByLevel(list);
    expect(sorted[sorted.length - 1].name).toBe(OTHER_SERVICE_ID);
    const ranks = sorted.slice(0, -1).map((s) => [SERVICE_LEVEL_ORDER.indexOf(serviceLevel(s.name, list)), s.durationMins ?? 0]);
    for (let i = 1; i < ranks.length; i++) {
      const [lvA, minsA] = ranks[i - 1];
      const [lvB, minsB] = ranks[i];
      expect(lvA < lvB || (lvA === lvB && minsA <= minsB)).toBe(true);
    }
    expect(sorted[0].name).toBe('Change Oil');
  });

  it('calls the "quick" category Maintenance, so it is not mixed up with the Quick level', () => {
    expect(SERVICE_CATEGORIES.find((c) => c.id === 'quick')?.label).toBe('Maintenance');
  });
});

describe('Select all services', () => {
  it('adds every service shown that can go together, and keeps the ones already picked', () => {
    const r = pickAllServices(['CVT Cleaning', 'Change Oil'], ['Magneto Clean / Paint']);
    expect(r.picked).toEqual(['Magneto Clean / Paint', 'CVT Cleaning', 'Change Oil']);
    expect(r.leftOut).toEqual([]);
  });

  it('leaves out a service that cannot go with the others (carburetor vs fuel injection)', () => {
    const r = pickAllServices(['Throttle Body Cleaning', 'Carb Cleaning / Tuning'], []);
    expect(r.picked).toEqual(['Throttle Body Cleaning']);
    expect(r.leftOut).toEqual(['Carb Cleaning / Tuning']);
  });

  it('lets a bigger job replace the smaller ones it already covers, in any order', () => {
    const shown = ['Change Oil', 'Top Overhaul / Refresh', 'Engine Overhaul', 'Tune Up / Adjust Valve Clearance'];
    const r = pickAllServices(shown, []);
    expect(r.picked).toEqual(['Engine Overhaul']);
    expect(r.leftOut).toEqual(['Change Oil', 'Top Overhaul / Refresh', 'Tune Up / Adjust Valve Clearance']);
    expect(pickAllServices([...shown].reverse(), []).picked).toEqual(['Engine Overhaul']);
  });

  it('follows what is already picked (a picked carburetor job keeps fuel-injection jobs out)', () => {
    const r = pickAllServices(['Throttle Body Cleaning', 'Fuel Injector Cleaning'], ['Carb Cleaning / Tuning']);
    expect(r.picked).toEqual(['Carb Cleaning / Tuning']);
    expect(r.leftOut).toEqual(['Throttle Body Cleaning', 'Fuel Injector Cleaning']);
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
    expect(describeDaysLeft(20)).toBe('in 3 weeks');
    expect(describeDaysLeft(182)).toBe('in about 6 months');
    expect(describeDaysLeft(-45)).toBe('6 weeks overdue');
  });

  it('uses the same interval as the reminder emails', () => {
    const fn = readFileSync(path.resolve(__dirname, '../../supabase/functions/notify-customer/index.ts'), 'utf8');
    expect(fn).toContain(`const PMS_INTERVAL_MONTHS = ${PMS_INTERVAL_MONTHS};`);
    expect(fn).toContain(`const CARE_TIP_LAST_MONTH = ${CARE_TIP_LAST_MONTH};`);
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

describe('Maintenance due date (same in the app and the emails)', () => {
  it('stays inside the month: Aug 31 + 6 months is Feb 28, not Mar 3', () => {
    expect(addMonthsKey('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonthsKey('2027-08-31', 6)).toBe('2028-02-29');
    expect(addMonthsKey('2026-12-12', 6)).toBe('2027-06-12');
    expect(addMonthsKey('2026-03-31', 1)).toBe('2026-04-30');
  });

  it('uses the Philippine date of the release (a release at 11 PM PH is still that day)', () => {
    expect(phDateKey(Date.parse('2026-12-12T15:30:00Z'))).toBe('2026-12-12');
    expect(phDateKey(Date.parse('2026-12-12T16:30:00Z'))).toBe('2026-12-13');
  });

  it('the email function adds months the same way', () => {
    const edge = readFileSync(path.resolve(__dirname, '../../supabase/functions/notify-customer/index.ts'), 'utf8');
    expect(edge).toContain('const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();');
    expect(edge).toContain('return new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastDay))).toISOString().slice(0, 10);');
  });
});
