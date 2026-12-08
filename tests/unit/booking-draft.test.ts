// Book Service draft: survives a page refresh, is checked against today, and is cleared on purpose
import { afterEach, describe, expect, it } from 'vitest';
import {
  BookingDraft,
  DRAFT_MAX_AGE_MS,
  cleanBookingDraft,
  clearAllBookingDrafts,
  clearBookingDraft,
  readBookingDraft,
  saveBookingDraft,
} from '../../src/utils/bookingDraft';
import { isSundayDate } from '../../src/utils/workshopCapacity';

const base: Omit<BookingDraft, 'v' | 'savedAt'> = {
  rescheduleId: null,
  step: 3,
  bikeMode: 'existing',
  selectedBikeId: 'bike-1',
  newBike: { model: '', plate: '', year: '' },
  picked: ['CVT Cleaning', 'Change Oil'],
  date: '2026-12-09', // Wednesday
  timeWindow: '08:00 AM - 10:00 AM',
  notes: 'noise when braking',
};

const today = {
  todayKey: '2026-12-08',
  isClosedDay: isSundayDate,
  serviceIds: ['CVT Cleaning', 'Change Oil', 'Check-up / Diagnose'],
  bikeIds: ['bike-1', 'bike-2'],
  windowIds: ['08:00 AM - 10:00 AM', '10:00 AM - 12:00 PM'],
};

afterEach(() => sessionStorage.clear());

describe('saving and reading', () => {
  it('comes back after a refresh, for the same rider only', () => {
    saveBookingDraft('rider-a', base);
    expect(readBookingDraft('rider-a')).toMatchObject({ step: 3, notes: 'noise when braking', picked: base.picked });
    expect(readBookingDraft('rider-b')).toBeNull();
  });

  it('is ignored when too old', () => {
    saveBookingDraft('rider-a', base);
    expect(readBookingDraft('rider-a', Date.now() + DRAFT_MAX_AGE_MS + 1000)).toBeNull();
  });

  it('is gone after a booking is sent or on sign out', () => {
    saveBookingDraft('rider-a', base);
    clearBookingDraft('rider-a');
    expect(readBookingDraft('rider-a')).toBeNull();

    saveBookingDraft('rider-a', base);
    saveBookingDraft('rider-b', base);
    sessionStorage.setItem('other_app_key', 'keep');
    clearAllBookingDrafts();
    expect(readBookingDraft('rider-a')).toBeNull();
    expect(readBookingDraft('rider-b')).toBeNull();
    expect(sessionStorage.getItem('other_app_key')).toBe('keep');
  });

  it('does nothing without a signed-in rider', () => {
    saveBookingDraft(null, base);
    expect(sessionStorage.length).toBe(0);
    expect(readBookingDraft(null)).toBeNull();
  });
});

describe('checking a draft against today', () => {
  const draft = (over: Partial<BookingDraft> = {}): BookingDraft => ({ ...base, v: 1, savedAt: Date.now(), ...over });

  it('keeps a draft that is still good, on the same step', () => {
    const { draft: d, dateDropped } = cleanBookingDraft(draft(), today);
    expect(dateDropped).toBe(false);
    expect(d.step).toBe(3);
    expect(d.date).toBe('2026-12-09');
  });

  it('drops a past date or a Sunday and goes back to Day & time', () => {
    const past = cleanBookingDraft(draft({ date: '2026-12-01' }), today);
    expect(past.dateDropped).toBe(true);
    expect(past.draft.date).toBe('');
    expect(past.draft.step).toBe(2);

    const sunday = cleanBookingDraft(draft({ date: '2026-12-13' }), today);
    expect(sunday.dateDropped).toBe(true);
    expect(sunday.draft.step).toBe(2);
  });

  it('leaves out services and motorcycles that no longer exist', () => {
    const { draft: d } = cleanBookingDraft(draft({ picked: ['CVT Cleaning', 'Removed Service'], selectedBikeId: 'sold-bike' }), today);
    expect(d.picked).toEqual(['CVT Cleaning']);
    expect(d.selectedBikeId).toBe('');
  });

  it('goes back to step 1 when no service is left on a new booking', () => {
    const { draft: d } = cleanBookingDraft(draft({ picked: ['Removed Service'] }), today);
    expect(d.step).toBe(1);
  });

  it('keeps picks while the lists have not loaded yet', () => {
    const { draft: d } = cleanBookingDraft(draft(), { ...today, serviceIds: [], bikeIds: [] });
    expect(d.picked).toEqual(base.picked);
    expect(d.selectedBikeId).toBe('bike-1');
  });

  it('falls back to the first arrival window if the saved one is gone', () => {
    const { draft: d } = cleanBookingDraft(draft({ timeWindow: 'old window' }), today);
    expect(d.timeWindow).toBe('08:00 AM - 10:00 AM');
  });
});
