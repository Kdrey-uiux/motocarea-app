// Shop Calendar: half days (migration 44) and the holiday list
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  bookingEndMinute,
  clockText,
  closedDayText,
  HALF_DAY_HOURS,
  isShopClosedOn,
  isWindowOpenOn,
  needsNewDate,
  readShopClosures,
  windowEndMinute,
} from '../../src/utils/shopClosures';
import { addOpenMinutes, isShopOpenAt, openMinutesBetween, parseOpenHours } from '../../src/utils/shopHours';
import { dayLimits } from '../../src/utils/workshopCapacity';
import { TIME_SLOTS } from '../../src/utils/bookingLifecycle';
import { comingHolidays, holidayOn, holidaysIn } from '../../src/utils/phHolidays';

const ph = (s: string) => Date.parse(`${s.replace(' ', 'T')}:00+08:00`);
const DAY = '2026-12-16'; // a Wednesday
const half = readShopClosures({ days: [], early: [{ date: DAY, closesAt: '12:00', reason: 'Christmas party' }] });
const at = (window: string) => ({
  status: 'IN_PROGRESS',
  stage: 1,
  dropoff_date: DAY,
  notes: `[BOOKING:PENDING_DROPOFF] | Arrival Window: ${window}[X]`,
});

describe('half day', () => {
  it('is not a closed day, and broken or closed entries are ignored', () => {
    expect(isShopClosedOn(DAY, half)).toBe(false);
    expect(half.early?.get(DAY)).toEqual({ closesAt: 720, reason: 'Christmas party' });
    expect(readShopClosures({ early: [null, { date: DAY }, { date: DAY, closesAt: 'noon' }] }).early?.size).toBe(0);
    expect(readShopClosures({ days: [{ date: DAY, reason: 'x' }], early: [{ date: DAY, closesAt: '12:00' }] }).early?.size).toBe(0);
  });

  it('only windows that end by closing time can be booked', () => {
    expect(TIME_SLOTS.map((w) => isWindowOpenOn(DAY, w.id, half))).toEqual([true, true, false, false, false]);
    expect(TIME_SLOTS.every((w) => isWindowOpenOn('2026-12-17', w.id, half))).toBe(true);
    // The earliest closing time still leaves the first window
    const earliest = readShopClosures({ early: [{ date: DAY, closesAt: `${HALF_DAY_HOURS[0]}:00` }] });
    expect(isWindowOpenOn(DAY, TIME_SLOTS[0].id, earliest)).toBe(true);
  });

  it('a later booking needs a new date; an earlier one, or one without a time, stays', () => {
    expect(needsNewDate(at('01:00 PM - 03:00 PM'), half)).toBe(true);
    expect(needsNewDate(at('10:00 AM - 12:00 PM'), half)).toBe(false);
    expect(needsNewDate({ ...at(''), notes: '' }, half)).toBe(false);
    expect(needsNewDate({ ...at('01:00 PM - 03:00 PM'), stage: 3 }, half)).toBe(false);
  });

  it('reads times', () => {
    expect(windowEndMinute('05:00 PM - 06:30 PM')).toBe(18 * 60 + 30);
    expect(bookingEndMinute(at('08:00 AM - 10:00 AM'))).toBe(600);
    expect(windowEndMinute('soon')).toBeNull();
    expect([0, 600, 720, 810].map(clockText)).toEqual(['12:00 AM', '10:00 AM', '12:00 PM', '1:30 PM']);
    expect(closedDayText(DAY, half)).toBe('The shop closes at 12:00 PM on Wed, Dec 16 (Christmas party).');
    expect(closedDayText('2026-12-17', half)).toBe('');
  });

  it('takes less work that day', () => {
    const shop = { mechanics: 4, workHours: 8 };
    expect(dayLimits(shop, 3)).toEqual({ work: 1536, workstation: 1152 });
    expect(dayLimits(shop, 3, 720)).toEqual({ work: 768, workstation: 576 });
    expect(dayLimits(shop, 3, 18 * 60)).toEqual(dayLimits(shop, 3));
  });

  it('the timer stops at closing time and work continues the next day', () => {
    const hours = parseOpenHours('8:00 AM – 8:00 PM', half);
    expect(isShopOpenAt(ph(`${DAY} 11:59`), hours)).toBe(true);
    expect(isShopOpenAt(ph(`${DAY} 12:00`), hours)).toBe(false);
    expect(openMinutesBetween(ph(`${DAY} 11:00`), ph('2026-12-17 09:00'), hours)).toBe(120);
    expect(addOpenMinutes(ph(`${DAY} 11:30`), 60, hours)).toBe(ph('2026-12-17 08:30'));
    // Closing before the shop even opens: the whole day is skipped
    const late = parseOpenHours('1:00 PM – 8:00 PM', half);
    expect(addOpenMinutes(ph(`${DAY} 09:00`), 30, late)).toBe(ph('2026-12-17 13:30'));
  });

  it('the database (migration 44) has the same rules', () => {
    const sql = readFileSync('supabase/migrations/44_half_day.sql', 'utf8');
    expect(sql.match(/IF NOT public\.is_admin\(\) THEN/g)).toHaveLength(2);
    expect(sql).toContain("p_closes_at > '19:00'");
    expect(sql).toContain('GREATEST(0, v_early - 8 * 60)');
  });
});

describe('holidays', () => {
  it('match the official lists of 2026 and 2027', () => {
    const on = (year: number, name: string) => [...holidaysIn(year)].find(([, n]) => n === name)?.[0];
    expect(on(2026, 'Maundy Thursday')).toBe('2026-04-02');
    expect(on(2026, 'Good Friday')).toBe('2026-04-03');
    expect(on(2026, 'National Heroes Day')).toBe('2026-08-31');
    expect(on(2027, 'Maundy Thursday')).toBe('2027-03-25');
    expect(on(2027, 'Black Saturday')).toBe('2027-03-27');
    expect(on(2027, 'National Heroes Day')).toBe('2027-08-30');
    expect(on(2027, 'Chinese New Year')).toBe('2027-02-06');
    expect(holidayOn('2026-12-25')).toBe('Christmas Day');
    expect(holidayOn('2027-02-25')).toBeUndefined(); // EDSA: a working day
  });

  it('a holiday does not close the shop by itself', () => {
    expect(isShopClosedOn('2026-12-25', readShopClosures(null))).toBe(false);
  });

  it('lists the next ones, over the new year, without Sundays', () => {
    expect(comingHolidays('2026-12-25', 4).map((h) => h.date)).toEqual(['2026-12-25', '2026-12-30', '2026-12-31', '2027-01-01']);
    expect(comingHolidays('2026-10-01', 2).map((h) => h.name)).toEqual(["All Souls' Day", 'Bonifacio Day']); // Nov 1, 2026 is a Sunday
  });
});
