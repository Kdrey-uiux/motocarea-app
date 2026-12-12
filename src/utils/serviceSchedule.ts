import { formatShortDate } from './dates';
import { Motorcycle, ServiceTicket } from '../types/dashboard';
import { getTicketDisplayDate } from './ticketDates';

/**
 * Automatic preventive maintenance (PMS) schedule.
 * Nothing is typed in by the customer or staff: the next visit is worked out from the
 * date the motorcycle's last service was completed (released at the counter).
 */
export const PMS_INTERVAL_MONTHS = 6;
/**
 * Monthly care tip emails (migration 46): 1 to this many months after the last service, except the
 * maintenance month. Same as CARE_TIP_LAST_MONTH in supabase/functions/notify-customer.
 */
export const CARE_TIP_LAST_MONTH = 12;
const DUE_SOON_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export type NextServiceStatus = 'NO_RECORD' | 'ON_SCHEDULE' | 'DUE_SOON' | 'OVERDUE';

export interface NextServiceInfo {
  status: NextServiceStatus;
  lastServiceDate: Date | null;
  dueDate: Date | null;
  /** Whole days until the due date; negative when overdue, null without a record */
  daysLeft: number | null;
}

const PH_OFFSET_MS = 8 * 60 * 60 * 1000;

/** Philippine calendar date (YYYY-MM-DD) of a moment, the same day the emails use */
export function phDateKey(ms: number): string {
  return new Date(ms + PH_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * A date some months later, kept inside the month: Aug 31 + 6 months = Feb 28 (not Mar 3).
 * Same as addMonthsKey in supabase/functions/notify-customer.
 */
export function addMonthsKey(key: string, months: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

const keyToDate = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const daysBetweenKeys = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

const cleanPlate = (plate?: string | null) => (plate || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();

/** Tickets for this motorcycle (by id, or by plate for older tickets without one) */
export function isForBike(ticket: ServiceTicket, bike: Motorcycle): boolean {
  if (ticket.motorcycle_id) return ticket.motorcycle_id === bike.id;
  const plate = cleanPlate(ticket.motorcycles?.plate_number);
  return Boolean(plate) && plate === cleanPlate(bike.plate_number);
}

export function getNextService(bike: Motorcycle, history: ServiceTicket[], now: Date = new Date()): NextServiceInfo {
  const lastServiceTime = history
    .filter((t) => t.status === 'COMPLETED' && isForBike(t, bike))
    .map((t) => getTicketDisplayDate(t).getTime())
    .filter((time) => !isNaN(time))
    .reduce<number | null>((latest, time) => (latest === null || time > latest ? time : latest), null);

  if (lastServiceTime === null) {
    return { status: 'NO_RECORD', lastServiceDate: null, dueDate: null, daysLeft: null };
  }

  // Philippine dates, so the screen and the reminder emails always agree
  const lastKey = phDateKey(lastServiceTime);
  const dueKey = addMonthsKey(lastKey, PMS_INTERVAL_MONTHS);
  const lastServiceDate = keyToDate(lastKey);
  const dueDate = keyToDate(dueKey);
  const daysLeft = daysBetweenKeys(phDateKey(now.getTime()), dueKey);

  const status: NextServiceStatus = daysLeft < 0 ? 'OVERDUE' : daysLeft <= DUE_SOON_DAYS ? 'DUE_SOON' : 'ON_SCHEDULE';
  return { status, lastServiceDate, dueDate, daysLeft };
}

/**
 * The motorcycle to suggest after login (dashboard card and Book Service):
 * one that is not in the shop, overdue or due soon first (earliest due date), then one with
 * no service record yet, then the rest by due date. Ties keep the list order (newest first).
 */
export function suggestBikeToBook(
  bikes: Motorcycle[],
  history: ServiceTicket[],
  busyBikeIds: Set<string> = new Set(),
  now: Date = new Date()
): Motorcycle | null {
  if (bikes.length === 0) return null;
  const free = bikes.filter((b) => !busyBikeIds.has(b.id));
  const pool = free.length > 0 ? free : bikes;
  const rank = (info: NextServiceInfo) =>
    info.status === 'OVERDUE' || info.status === 'DUE_SOON' ? 0 : info.status === 'NO_RECORD' ? 1 : 2;
  const scored = pool.map((bike, index) => ({ bike, index, info: getNextService(bike, history, now) }));
  scored.sort((a, b) => {
    const byRank = rank(a.info) - rank(b.info);
    if (byRank !== 0) return byRank;
    const due = (a.info.dueDate?.getTime() ?? 0) - (b.info.dueDate?.getTime() ?? 0);
    return due !== 0 ? due : a.index - b.index;
  });
  return scored[0].bike;
}

/** "Dec 8, 2026" (kept for older callers; same as formatShortDate) */
export function formatServiceDate(date: Date): string {
  return formatShortDate(date);
}

/** e.g. "in 45 days", "today", "12 days overdue" */
export function describeDaysLeft(daysLeft: number): string {
  if (daysLeft === 0) return 'today';
  const n = Math.abs(daysLeft);
  // Easy to read: days up to 2 weeks, then weeks, then months ("in about 6 months", not "in 182 days")
  const span =
    n < 14
      ? `${n} day${n === 1 ? '' : 's'}`
      : n < 60
      ? `${Math.round(n / 7)} weeks`
      : `about ${Math.round(n / 30.4)} months`;
  return daysLeft > 0 ? `in ${span}` : `${span} overdue`;
}

/** Short value for compact places such as the garage card */
export function nextServiceShort(info: NextServiceInfo): string {
  return info.dueDate ? formatServiceDate(info.dueDate) : 'After first service';
}

