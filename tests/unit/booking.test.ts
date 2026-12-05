// Booking rules: open days, bays, arrival windows and when a booking counts as missed
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDailyCapacityLimit, isAlmostFull, isSundayDate } from '../../src/utils/workshopCapacity';
import { getBayCount, MAX_BAYS, MIN_BAYS } from '../../src/utils/workshopBays';
import {
  TIME_SLOTS,
  formatSlotTime,
  isArrivalWindowOver,
  isBookingExpiredOrMissed,
  parseTimeSlotFromNotes,
} from '../../src/utils/bookingLifecycle';

const setBays = (count: number) => localStorage.setItem('motocare_workshop_bays', JSON.stringify({ count }));

afterEach(() => {
  vi.useRealTimers();
});

describe('Open days and daily capacity', () => {
  it('knows Sundays', () => {
    expect(isSundayDate('2026-12-06')).toBe(true); // Sunday
    expect(isSundayDate('2026-12-07')).toBe(false); // Monday
    expect(isSundayDate('2026-12-12T10:00:00')).toBe(false); // Saturday
  });

  it('takes no online booking on Sunday', () => {
    expect(getDailyCapacityLimit('2026-12-06')).toBe(0);
  });

  it('takes one online booking per bay on open days (3 bays by default)', () => {
    expect(getBayCount()).toBe(3);
    expect(getDailyCapacityLimit('2026-12-07')).toBe(3);
  });

  it('follows the bay count the owner sets, from 3 up to 12', () => {
    setBays(5);
    expect(getDailyCapacityLimit('2026-12-07')).toBe(5);
    setBays(20);
    expect(getBayCount()).toBe(MAX_BAYS);
    setBays(1);
    expect(getBayCount()).toBe(MIN_BAYS);
  });

  it('marks a day almost full when about a third of the slots are left', () => {
    expect(isAlmostFull(1, 3)).toBe(true);
    expect(isAlmostFull(2, 3)).toBe(false);
    expect(isAlmostFull(0, 3)).toBe(false);
    expect(isAlmostFull(2, 6)).toBe(true);
  });
});

describe('Arrival windows', () => {
  it('has the five windows of an 8 AM – 6:30 PM drop-off day', () => {
    expect(TIME_SLOTS.map((s) => s.label)).toEqual(['Morning', 'Late morning', 'Early afternoon', 'Late afternoon', 'Evening']);
    expect(TIME_SLOTS.every((s) => s.graceMinutes === 30)).toBe(true);
  });

  it('shows windows in short form', () => {
    expect(formatSlotTime('08:00 AM - 10:00 AM')).toBe('8:00 – 10:00 AM');
    expect(formatSlotTime('10:00 AM - 12:00 PM')).toBe('10:00 AM – 12:00 PM');
    expect(formatSlotTime('05:00 PM - 06:30 PM')).toBe('5:00 – 6:30 PM');
  });

  it('reads the window from ticket notes, including older windows', () => {
    expect(parseTimeSlotFromNotes('Reported Symptoms: noise | Arrival Window: 03:00 PM - 05:00 PM')?.label).toBe('Late afternoon');
    expect(parseTimeSlotFromNotes('Arrival Window: 01:00 PM - 04:00 PM')?.endHour).toBe(16);
    expect(parseTimeSlotFromNotes('no window here')).toBeNull();
  });

  it('closes a window once it has ended today', () => {
    const now = new Date(2026, 11, 7, 10, 30); // Dec 7, 10:30 AM
    expect(isArrivalWindowOver('2026-12-07', '08:00 AM - 10:00 AM', now)).toBe(true);
    expect(isArrivalWindowOver('2026-12-07', '10:00 AM - 12:00 PM', now)).toBe(false);
    expect(isArrivalWindowOver('2026-12-08', '08:00 AM - 10:00 AM', now)).toBe(false);
  });
});

describe('Missed bookings (window end + 30 minutes)', () => {
  const booking = (extra: Partial<{ notes: string; stage: number; status: string; assigned_bay: string | null }> = {}) => ({
    dropoff_date: '2026-12-07',
    notes: '[BOOKING:PENDING_DROPOFF] | Arrival Window: 08:00 AM - 10:00 AM',
    stage: 1,
    status: 'IN_PROGRESS',
    ...extra,
  });
  const at = (h: number, m: number) => vi.useFakeTimers().setSystemTime(new Date(2026, 11, 7, h, m));

  it('is not missed within the 30-minute grace', () => {
    at(10, 29);
    expect(isBookingExpiredOrMissed(booking())).toBe(false);
  });

  it('is missed after the window end plus 30 minutes', () => {
    at(10, 31);
    expect(isBookingExpiredOrMissed(booking())).toBe(true);
  });

  it('is never missed once checked in, on a bay, or past stage 1', () => {
    at(15, 0);
    expect(isBookingExpiredOrMissed(booking({ notes: '[CHECKED_IN: 9:40 AM] | Arrival Window: 08:00 AM - 10:00 AM' }))).toBe(false);
    expect(isBookingExpiredOrMissed(booking({ assigned_bay: 'Bay 02' }))).toBe(false);
    expect(isBookingExpiredOrMissed(booking({ stage: 2 }))).toBe(false);
    expect(isBookingExpiredOrMissed(booking({ status: 'COMPLETED' }))).toBe(false);
  });

  it('counts extra grace hours the shop gave', () => {
    at(11, 30);
    expect(isBookingExpiredOrMissed(booking({ notes: 'Arrival Window: 08:00 AM - 10:00 AM | [GRACE_EXTENDED: +2h by Owner]' }))).toBe(false);
  });
});
