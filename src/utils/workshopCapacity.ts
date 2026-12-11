/**
 * MotoCare daily booking capacity, counted in work time (not a fixed number of bookings).
 *
 * Business rules:
 * 1. Each service fills the day with its work time (serviceCatalog: DEFAULT_WORK_TIME,
 *    or the time the owner sets in Services). A change oil fills 20 minutes, an overhaul a whole day.
 * 2. A day takes online bookings until 80% of the mechanics' work time is booked
 *    (mechanics on a normal day × work hours). The other 20% is kept for walk-ins and delays.
 * 3. Services that need a workstation (lift) also need free workstation time:
 *    80% of (workstations × work hours).
 * 4. The first booking of a day always fits, even a long one.
 * 5. Open Monday to Saturday; Sunday is closed.
 * The database checks the same rules (migration 39: booking_day_limits, ticket_work_load).
 * A test keeps the numbers here and in the database the same.
 */
import { useSyncExternalStore } from 'react';
import { readSharedSetting, reloadSharedSetting, saveSharedSetting, SHARED_SETTINGS } from '../lib/sharedSettings';
import { getBayCount } from './workshopBays';
import { ticketWork } from './serviceCatalog';

/** Share of the work time online bookings can fill (the rest is for walk-ins and delays) */
export const ONLINE_SHARE_PERCENT = 80;

export const DEFAULT_MECHANICS = 4;
export const MIN_MECHANICS = 1;
export const MAX_MECHANICS = 30;
export const DEFAULT_WORK_HOURS = 8;
export const MIN_WORK_HOURS = 1;
export const MAX_WORK_HOURS = 16;

export interface BookingCapacity {
  /** Mechanics on duty on a normal day */
  mechanics: number;
  /** Work hours of a mechanic in a day */
  workHours: number;
  /** Online bookings are accepted right away (except the ones the shop checks first) */
  autoAccept: boolean;
}

/** Minutes of work in a day: all of it, and the part that needs a workstation */
export interface DayWork {
  work: number;
  workstation: number;
}

const wholeIn = (value: unknown, min: number, max: number, fallback: number) => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : NaN;
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** The owner's numbers (4 mechanics, 8 hours until they load or when not set) */
export function readBookingCapacity(saved: unknown): BookingCapacity {
  const value = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>;
  return {
    mechanics: wholeIn(value.mechanics, MIN_MECHANICS, MAX_MECHANICS, DEFAULT_MECHANICS),
    workHours: wholeIn(value.workHours, MIN_WORK_HOURS, MAX_WORK_HOURS, DEFAULT_WORK_HOURS),
    autoAccept: typeof value.autoAccept === 'boolean' ? value.autoAccept : true,
  };
}

let cachedRaw: string | null | undefined;
let cachedValue: BookingCapacity = { mechanics: DEFAULT_MECHANICS, workHours: DEFAULT_WORK_HOURS, autoAccept: true };

/** Current capacity setting (same object until it changes, for useSyncExternalStore) */
export function getBookingCapacity(): BookingCapacity {
  const saved = readSharedSetting<unknown>(SHARED_SETTINGS.bookingCapacity, null);
  const raw = JSON.stringify(saved);
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedValue = readBookingCapacity(saved);
  }
  return cachedValue;
}

const DEFAULT_CAPACITY: BookingCapacity = { mechanics: DEFAULT_MECHANICS, workHours: DEFAULT_WORK_HOURS, autoAccept: true };

function subscribe(onChange: () => void): () => void {
  window.addEventListener(SHARED_SETTINGS.bookingCapacity.event, onChange);
  return () => window.removeEventListener(SHARED_SETTINGS.bookingCapacity.event, onChange);
}

/** Capacity setting that updates live when the owner changes it */
export function useBookingCapacity(): BookingCapacity {
  return useSyncExternalStore(subscribe, getBookingCapacity, () => DEFAULT_CAPACITY);
}

/** Saves the owner's numbers (owner only; the database refuses anyone else) */
export async function saveBookingCapacity(next: BookingCapacity, actorName?: string): Promise<{ success: boolean; error?: string }> {
  const clean = readBookingCapacity(next);
  const result = await saveSharedSetting(SHARED_SETTINGS.bookingCapacity, clean, actorName);
  if (!result.success) await reloadSharedSetting(SHARED_SETTINGS.bookingCapacity);
  return result;
}

/** The work day starts at 8:00 AM (the first arrival window) */
const WORK_STARTS = 8 * 60;

/**
 * How much work online bookings can fill in an open day (whole minutes, same math as the database).
 * Half day: pass its closing time (minutes after midnight); only the hours before it count.
 */
export function dayLimits(
  capacity: Pick<BookingCapacity, 'mechanics' | 'workHours'>,
  workstations: number = getBayCount(),
  closesAt?: number
): DayWork {
  const minutes = capacity.workHours * 60;
  const open = closesAt === undefined ? minutes : Math.min(minutes, Math.max(0, closesAt - WORK_STARTS));
  const limit = (people: number) => Math.floor((Math.floor((people * minutes * ONLINE_SHARE_PERCENT) / 100) * open) / minutes);
  return { work: limit(capacity.mechanics), workstation: limit(workstations) };
}

/** Does a booking with this work still fit in a day that already has `used`? */
export function fitsInDay(used: DayWork, add: DayWork, limits: DayWork): boolean {
  const workFits = used.work === 0 || used.work + add.work <= limits.work;
  const workstationFits = add.workstation === 0 || used.workstation === 0 || used.workstation + add.workstation <= limits.workstation;
  return workFits && workstationFits;
}

/** Full (this booking doesn't fit), Limited (about a third or less left) or Available */
export function dayStatus(used: DayWork, add: DayWork, limits: DayWork): 'AVAILABLE' | 'LIMITED' | 'FULL' {
  if (!fitsInDay(used, add, limits)) return 'FULL';
  const workLeft = Math.max(0, limits.work - used.work);
  const workstationLeft = Math.max(0, limits.workstation - used.workstation);
  const busy = isAlmostFull(workLeft, limits.work) || (add.workstation > 0 && isAlmostFull(workstationLeft, limits.workstation));
  return busy ? 'LIMITED' : 'AVAILABLE';
}

/** Tickets that no longer take time on their day */
const NOT_COUNTED = ['CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW'];

/**
 * Work already booked on a day (online bookings and walk-ins), the way the database counts it.
 * exceptId leaves out the ticket being moved.
 */
export function bookedWorkOn(
  tickets: { id: string; dropoff_date?: string | null; status: string; service_type?: string | null }[],
  date: string,
  catalog: Parameters<typeof ticketWork>[1],
  exceptId?: string
): DayWork {
  return tickets
    .filter((t) => t.id !== exceptId && t.dropoff_date === date && !NOT_COUNTED.includes(t.status))
    .reduce(
      (sum, t) => {
        const one = ticketWork(t.service_type, catalog);
        return { work: sum.work + one.work, workstation: sum.workstation + one.workstation };
      },
      { work: 0, workstation: 0 }
    );
}

/**
 * Checks whether a given YYYY-MM-DD or ISO date string falls on a Sunday.
 */
export function isSundayDate(dateStr: string): boolean {
  if (!dateStr) return false;
  // Parse date safely handling both 'YYYY-MM-DD' and full ISO timestamps
  const parts = dateStr.split('T')[0].split('-');
  if (parts.length === 3) {
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10) - 1;
    const day = parseInt(parts[2], 10);
    const d = new Date(year, month, day);
    return d.getDay() === 0;
  }
  const d = new Date(dateStr);
  return !isNaN(d.getTime()) && d.getDay() === 0;
}

/**
 * "Almost full" when about a third (at least 1) is left: 2 left of 6, 1 left of 3,
 * or 500 of 1,536 minutes.
 */
export function isAlmostFull(remaining: number, total: number): boolean {
  return remaining > 0 && remaining <= Math.max(1, Math.round(total / 3));
}
