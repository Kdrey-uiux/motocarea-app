// Shop Calendar: days the owner closed (migration 43)
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { daysToClose, isNotHereYet, isShopClosedOn, needsNewDate, readShopClosures, CLOSURE_MAX_DAYS, CLOSURE_REASON_MAX } from '../../src/utils/shopClosures';
import * as closuresModule from '../../src/utils/shopClosures';
import { addOpenMinutes, isShopOpenAt, openMinutesBetween, parseOpenHours } from '../../src/utils/shopHours';
import { cleanBookingDraft } from '../../src/utils/bookingDraft';
import { summarizeMessage } from '../../src/utils/systemMessages';

const ph = (s: string) => Date.parse(`${s.replace(' ', 'T')}:00+08:00`);
const closed = readShopClosures({ days: [{ date: '2026-12-16', reason: 'Holiday' }] }); // a Wednesday
const booking = { status: 'IN_PROGRESS', stage: 1, notes: '[BOOKING:PENDING_DROPOFF]', dropoff_date: '2026-12-16' };

afterEach(() => vi.useRealTimers());

describe('reading the closed days', () => {
  it('reads date and reason, and ignores anything broken', () => {
    expect([...closed]).toEqual([['2026-12-16', 'Holiday']]);
    expect(readShopClosures(null).size).toBe(0);
    expect(readShopClosures({ days: 'x' }).size).toBe(0);
    expect([...readShopClosures({ days: [null, { date: 'soon' }, { date: '2026-12-17' }] })]).toEqual([['2026-12-17', 'Closed']]);
  });

  it('a closed weekday is closed like a Sunday; the rest stay open', () => {
    expect(isShopClosedOn('2026-12-16', closed)).toBe(true);
    expect(isShopClosedOn('2026-12-13', closed)).toBe(true); // Sunday
    expect(isShopClosedOn('2026-12-17', closed)).toBe(false);
  });

  it('days in a row leave out Sundays', () => {
    expect(daysToClose('2026-12-24', '2026-12-28')).toEqual(['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-28']);
    expect(daysToClose('2026-12-13', '2026-12-13')).toEqual([]);
    expect(daysToClose('2026-12-26', '2026-12-24')).toEqual([]);
  });
});

describe('bookings on a closed day', () => {
  it('need a new date when the motorcycle is not here yet', () => {
    expect(needsNewDate(booking, closed)).toBe(true);
    expect(needsNewDate({ ...booking, dropoff_date: '2026-12-17' }, closed)).toBe(false);
    expect(needsNewDate({ ...booking, notes: '[BOOKING:PENDING_CONFIRMATION]' }, closed)).toBe(true);
  });

  it('motorcycles already at the shop and finished tickets are not touched', () => {
    expect(isNotHereYet({ ...booking, notes: '[CHECKED_IN: by Ana at 9:00]' })).toBe(false);
    expect(isNotHereYet({ ...booking, stage: 3 })).toBe(false);
    expect(isNotHereYet({ ...booking, assigned_bay: 'Bay 01' })).toBe(false);
    expect(isNotHereYet({ ...booking, is_walk_in: true })).toBe(false);
    for (const status of ['COMPLETED', 'CANCELLED', 'MISSED', 'READY_FOR_PICKUP']) expect(isNotHereYet({ ...booking, status })).toBe(false);
  });

  it('never count as missed; without the closed day they do', async () => {
    const { isBookingExpiredOrMissed } = await import('../../src/utils/bookingLifecycle');
    const past = { ...booking, dropoff_date: '2026-01-07' };
    expect(isBookingExpiredOrMissed(past)).toBe(true);
    const store = new Map([['motocare_shop_closures', JSON.stringify({ days: [{ date: '2026-01-07', reason: 'Emergency' }] })]]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null });
    expect(closuresModule.getShopClosures().get('2026-01-07')).toBe('Emergency');
    expect(isBookingExpiredOrMissed(past)).toBe(false);
    expect(isBookingExpiredOrMissed({ ...past, dropoff_date: '2026-01-08' })).toBe(true);
    vi.unstubAllGlobals();
  });

  it('a saved booking draft on a closed day drops its date', () => {
    const draft = { date: '2026-12-16', picked: ['a'], selectedBikeId: '', timeWindow: 'w', step: 3 };
    const { dateDropped } = cleanBookingDraft(draft as never, {
      todayKey: '2026-12-11',
      isClosedDay: (d) => isShopClosedOn(d, closed),
      serviceIds: [],
      bikeIds: [],
      windowIds: ['w'],
    });
    expect(dateDropped).toBe(true);
  });
});

describe('open hours skip closed days', () => {
  const hours = parseOpenHours('8:00 AM – 8:00 PM', closed);

  it('the timer stops and the shop is not open', () => {
    expect(isShopOpenAt(ph('2026-12-16 10:00'), hours)).toBe(false);
    expect(isShopOpenAt(ph('2026-12-17 10:00'), hours)).toBe(true);
    // Tue 7 PM to Thu 9 AM: an hour Tuesday, none Wednesday, an hour Thursday
    expect(openMinutesBetween(ph('2026-12-15 19:00'), ph('2026-12-17 09:00'), hours)).toBe(120);
  });

  it('"Ready around" lands on the next open day', () => {
    expect(addOpenMinutes(ph('2026-12-15 19:00'), 120, hours)).toBe(ph('2026-12-17 09:00'));
  });

  it('nothing closed: same as before', () => {
    const plain = parseOpenHours('8:00 AM – 8:00 PM', new Map());
    expect(addOpenMinutes(ph('2026-12-15 19:00'), 120, plain)).toBe(addOpenMinutes(ph('2026-12-15 19:00'), 120));
  });
});

describe('the database (migration 43) has the same rules', () => {
  const sql = readFileSync('supabase/migrations/43_shop_closures.sql', 'utf8');

  it('same limits', () => {
    expect(sql).toContain(`p_to - p_from > ${CLOSURE_MAX_DAYS - 1}`);
    expect(sql).toContain(`, ${CLOSURE_REASON_MAX});`);
  });

  it('only the owner can close or reopen', () => {
    expect(sql.match(/IF NOT public\.is_admin\(\) THEN/g)).toHaveLength(2);
    expect(sql).toContain("public.is_app_request() AND NOT public.is_admin()");
  });

  it('a chat notice reads as one line in the conversation list', () => {
    expect(summarizeMessage('[SHOP_CLOSED] {"message":"The shop is closed on Wed, Dec 16 (Holiday)."}')).toBe(
      'The shop is closed on Wed, Dec 16 (Holiday).'
    );
  });
});
