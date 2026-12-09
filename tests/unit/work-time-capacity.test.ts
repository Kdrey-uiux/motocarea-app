// Online bookings counted by work time (migration 39): service times, day limits, and the database match
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  BASE_MOTORCYCLE_SERVICES,
  DEFAULT_WORK_TIME,
  UNKNOWN_WORK_MINS,
  WORK_MINS_MAX,
  WORK_MINS_MIN,
  formatWorkMins,
  otherServiceText,
  serviceWork,
  ticketWork,
} from '../../src/utils/serviceCatalog';
import {
  DEFAULT_MECHANICS,
  DEFAULT_WORK_HOURS,
  MAX_MECHANICS,
  MAX_WORK_HOURS,
  MIN_MECHANICS,
  MIN_WORK_HOURS,
  ONLINE_SHARE_PERCENT,
  bookedWorkOn,
  dayLimits,
  dayStatus,
  fitsInDay,
  readBookingCapacity,
} from '../../src/utils/workshopCapacity';

const sql = readFileSync(path.resolve(__dirname, '../../supabase/migrations/39_booking_by_work_time.sql'), 'utf8');
const shop = { mechanics: 4, workHours: 8 };
const limits = dayLimits(shop, 3);
const none = { work: 0, workstation: 0 };

describe('How long each service takes', () => {
  it('has a time for every service on the price board', () => {
    for (const s of BASE_MOTORCYCLE_SERVICES) {
      const time = DEFAULT_WORK_TIME[s.name];
      expect(time, s.name).toBeDefined();
      expect(s.durationMins).toBe(time.mins);
      expect(s.needsWorkstation).toBe(time.workstation);
      expect(s.estimatedTime).toBe(time.text);
    }
  });

  it('counts a quick job as little time and an overhaul as a whole day', () => {
    expect(serviceWork('Change Oil', BASE_MOTORCYCLE_SERVICES)).toEqual({ mins: 20, workstation: false });
    expect(serviceWork('Engine Overhaul', BASE_MOTORCYCLE_SERVICES)).toEqual({ mins: 480, workstation: true });
  });

  it("uses the owner's time when set, and one hour for an unknown service or the rider's own request", () => {
    const catalog = [{ id: 'Change Oil', name: 'Change Oil', title: 'Change Oil', durationMins: 15, needsWorkstation: true }];
    expect(serviceWork('Change Oil', catalog)).toEqual({ mins: 15, workstation: true });
    expect(serviceWork('Air filter only', catalog)).toEqual({ mins: UNKNOWN_WORK_MINS, workstation: false });
    expect(ticketWork(otherServiceText('Air filter cleaning'), catalog)).toEqual({ work: 60, workstation: 0 });
  });

  it('keeps a saved time between 5 minutes and 12 hours', () => {
    expect(serviceWork('X', [{ name: 'X', durationMins: 0 }]).mins).toBe(WORK_MINS_MIN);
    expect(serviceWork('X', [{ name: 'X', durationMins: 5000 }]).mins).toBe(WORK_MINS_MAX);
    // Not a whole number: the usual time is used (the database does the same)
    expect(serviceWork('Change Oil', [{ name: 'Change Oil', durationMins: 12.5 }]).mins).toBe(20);
  });

  it('adds up the services of one ticket', () => {
    expect(ticketWork('Change Oil, CVT Cleaning', BASE_MOTORCYCLE_SERVICES)).toEqual({ work: 110, workstation: 0 });
    expect(ticketWork('Front Shock Repack, Change Oil', BASE_MOTORCYCLE_SERVICES)).toEqual({ work: 140, workstation: 120 });
    expect(ticketWork('', BASE_MOTORCYCLE_SERVICES)).toEqual(none);
  });

  it('writes minutes in plain words', () => {
    expect(formatWorkMins(20)).toBe('20 mins');
    expect(formatWorkMins(60)).toBe('1 hr');
    expect(formatWorkMins(90)).toBe('1 hr 30 mins');
    expect(formatWorkMins(1536)).toBe('25 hrs 36 mins');
  });
});

describe('How much a day can take online', () => {
  it('is 80% of mechanics × hours, and 80% of workstations × hours', () => {
    expect(limits).toEqual({ work: 1536, workstation: 1152 });
  });

  it("reads the owner's numbers within range (4 mechanics, 8 hours by default)", () => {
    expect(readBookingCapacity(null)).toEqual({ mechanics: DEFAULT_MECHANICS, workHours: DEFAULT_WORK_HOURS, autoAccept: true });
    expect(readBookingCapacity({ mechanics: 99, workHours: 0 })).toEqual({
      mechanics: MAX_MECHANICS,
      workHours: MIN_WORK_HOURS,
      autoAccept: true,
    });
    expect(readBookingCapacity({ mechanics: '5', workHours: 9, autoAccept: false })).toEqual({ mechanics: 5, workHours: 9, autoAccept: false });
  });

  it('always fits the first booking of a day, even a long one', () => {
    expect(fitsInDay(none, { work: 480, workstation: 480 }, dayLimits({ mechanics: 1, workHours: 4 }, 3))).toBe(true);
  });

  it('still takes quick jobs on a day too busy for an overhaul', () => {
    const busy = { work: 1200, workstation: 900 };
    expect(fitsInDay(busy, { work: 480, workstation: 480 }, limits)).toBe(false);
    expect(fitsInDay(busy, { work: 20, workstation: 0 }, limits)).toBe(true);
    expect(dayStatus(busy, { work: 480, workstation: 480 }, limits)).toBe('FULL');
    expect(dayStatus(busy, { work: 20, workstation: 0 }, limits)).toBe('LIMITED');
    expect(dayStatus({ work: 100, workstation: 0 }, { work: 20, workstation: 0 }, limits)).toBe('AVAILABLE');
  });

  it('stops jobs that need a lift when the workstations are booked, even with mechanics free', () => {
    const liftsBusy = { work: 1100, workstation: 1100 };
    expect(fitsInDay(liftsBusy, { work: 120, workstation: 120 }, limits)).toBe(false);
    expect(fitsInDay(liftsBusy, { work: 120, workstation: 0 }, limits)).toBe(true);
  });

  it('counts bookings and walk-ins of the day, not cancelled or missed ones, nor the one being moved', () => {
    const tickets = [
      { id: 'a', dropoff_date: '2026-12-10', status: 'IN_PROGRESS', service_type: 'Change Oil' },
      { id: 'b', dropoff_date: '2026-12-10', status: 'COMPLETED', service_type: 'CVT Cleaning' },
      { id: 'c', dropoff_date: '2026-12-10', status: 'CANCELLED', service_type: 'Engine Overhaul' },
      { id: 'd', dropoff_date: '2026-12-10', status: 'MISSED', service_type: 'Engine Overhaul' },
      { id: 'e', dropoff_date: '2026-12-11', status: 'IN_PROGRESS', service_type: 'Engine Overhaul' },
      { id: 'f', dropoff_date: '2026-12-10', status: 'IN_PROGRESS', service_type: 'Front Shock Repack' },
    ];
    expect(bookedWorkOn(tickets, '2026-12-10', BASE_MOTORCYCLE_SERVICES)).toEqual({ work: 230, workstation: 120 });
    expect(bookedWorkOn(tickets, '2026-12-10', BASE_MOTORCYCLE_SERVICES, 'f')).toEqual({ work: 110, workstation: 0 });
  });
});

describe('The database counts the same way (migration 39)', () => {
  it('has the same usual time for every service', () => {
    const rows = [...sql.matchAll(/\('([^']+)',\s*(\d+),\s*(true|false)\)/g)].map((m) => [m[1], Number(m[2]), m[3] === 'true']);
    const app = Object.entries(DEFAULT_WORK_TIME).map(([name, t]) => [name, t.mins, t.workstation]);
    expect(rows).toEqual(app);
  });

  it('has the same share, defaults and ranges', () => {
    expect(sql).toContain(`* 60 * ${ONLINE_SHARE_PERCENT}) / 100`);
    expect(sql).toMatch(new RegExp(`LEAST\\(${MAX_MECHANICS}, GREATEST\\(${MIN_MECHANICS}, COALESCE\\([\\s\\S]*?'mechanics'[\\s\\S]*?, ${DEFAULT_MECHANICS}\\)\\)\\)`));
    expect(sql).toMatch(new RegExp(`LEAST\\(${MAX_WORK_HOURS}, GREATEST\\(${MIN_WORK_HOURS}, COALESCE\\([\\s\\S]*?'workHours'[\\s\\S]*?, ${DEFAULT_WORK_HOURS}\\)\\)\\)`));
    expect(sql).toContain(`LEAST(${WORK_MINS_MAX}, GREATEST(${WORK_MINS_MIN}, COALESCE(`);
    expect(sql).toMatch(new RegExp(`\\.minutes,\\s*${UNKNOWN_WORK_MINS}\\s*\\)`));
    expect(sql).toContain(`'{"mechanics": ${DEFAULT_MECHANICS}, "workHours": ${DEFAULT_WORK_HOURS}}'`);
    expect(sql).toContain(`BETWEEN ${MIN_MECHANICS} AND ${MAX_MECHANICS}`);
    expect(sql).toContain(`BETWEEN ${MIN_WORK_HOURS} AND ${MAX_WORK_HOURS}`);
  });

  it('uses the same day rule as fitsInDay', () => {
    expect(sql).toContain('(used_work > 0 AND used_work + v_new.work > v_limits.work_limit)');
    expect(sql).toContain('OR (v_new.workstation > 0 AND used_workstation > 0');
    expect(sql).toContain('AND used_workstation + v_new.workstation > v_limits.workstation_limit)');
  });

  it('sends riders minutes only, never names or ticket codes', () => {
    const fn = sql.slice(sql.indexOf('FUNCTION public.get_booking_load()'), sql.indexOf('REVOKE EXECUTE ON FUNCTION public.get_booking_load()'));
    expect(fn).not.toMatch(/ticket_code|full_name|plate|notes|user_id/);
  });
});
