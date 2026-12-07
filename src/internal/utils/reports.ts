import { InternalTicket } from '../types/internal';
import { getTicketDisplayDate } from '../../utils/ticketDates';
import { PMS_INTERVAL_MONTHS } from '../../utils/serviceSchedule';
import { SERVICE_JOIN } from '../../utils/serviceCatalog';

/**
 * Owner's Reports tab: counts only (no money; payments stay at the counter).
 * Pure functions so they can be tested without the database.
 */

export type ReportPeriod = 'this_month' | 'last_month' | 'last_3_months' | 'this_year';

export const REPORT_PERIODS: { id: ReportPeriod; label: string }[] = [
  { id: 'this_month', label: 'This month' },
  { id: 'last_month', label: 'Last month' },
  { id: 'last_3_months', label: 'Last 3 months' },
  { id: 'this_year', label: 'This year' },
];

/** [start, end) of the period, in local time */
export function periodRange(period: ReportPeriod, now: Date = new Date()): { start: Date; end: Date } {
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (period) {
    case 'last_month':
      return { start: new Date(y, m - 1, 1), end: new Date(y, m, 1) };
    case 'last_3_months':
      return { start: new Date(y, m - 2, 1), end: new Date(y, m + 1, 1) };
    case 'this_year':
      return { start: new Date(y, 0, 1), end: new Date(y + 1, 0, 1) };
    default:
      return { start: new Date(y, m, 1), end: new Date(y, m + 1, 1) };
  }
}

const inRange = (d: Date, r: { start: Date; end: Date }) => d >= r.start && d < r.end;

export const isWalkInTicket = (t: InternalTicket) => Boolean(t.is_walk_in) || t.ticket_code?.startsWith('MC-W-');
const isMissed = (t: InternalTicket) => t.status === 'MISSED' || t.status === 'NO_SHOW';
const isCancelled = (t: InternalTicket) => t.status === 'CANCELLED' || t.status === 'CANCELLED_BY_ADMIN';

/** "2026-12-07" read as a local day */
function localDay(key?: string): Date | null {
  const p = (key || '').split('-').map((x) => parseInt(x, 10));
  return p.length === 3 && p.every((n) => !isNaN(n)) ? new Date(p[0], p[1] - 1, p[2]) : null;
}

export interface ReportSummary {
  onlineBookings: number;
  walkIns: number;
  released: number;
  missed: number;
  cancelled: number;
  /** Bookings and walk-ins per week (Monday start) inside the period */
  perWeek: { label: string; count: number }[];
  /** Services in tickets created in the period, most booked first (top 5) */
  topServices: { name: string; count: number }[];
}

export function summarizeTickets(tickets: InternalTicket[], period: ReportPeriod, now: Date = new Date()): ReportSummary {
  const range = periodRange(period, now);
  const created = tickets.filter((t) => inRange(new Date(t.created_at), range));

  const released = tickets.filter((t) => t.status === 'COMPLETED' && inRange(getTicketDisplayDate(t), range)).length;
  const missed = tickets.filter((t) => isMissed(t) && inRange(localDay(t.dropoff_date) ?? new Date(t.created_at), range)).length;

  // Weeks start on Monday
  const weekStart = (d: Date) => {
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
    return day;
  };
  const weeks = new Map<number, number>();
  for (let w = weekStart(range.start); w < range.end && w <= now; w = new Date(w.getFullYear(), w.getMonth(), w.getDate() + 7)) {
    weeks.set(w.getTime(), 0);
  }
  created.forEach((t) => {
    const key = weekStart(new Date(t.created_at)).getTime();
    if (weeks.has(key)) weeks.set(key, (weeks.get(key) || 0) + 1);
  });
  const perWeek = Array.from(weeks.entries()).map(([time, count]) => ({
    label: new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    count,
  }));

  const serviceCounts = new Map<string, number>();
  created
    .filter((t) => !isCancelled(t))
    .forEach((t) =>
      (t.service_type || '')
        .split(SERVICE_JOIN)
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((name) => serviceCounts.set(name, (serviceCounts.get(name) || 0) + 1))
    );
  const topServices = Array.from(serviceCounts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 5);

  return {
    onlineBookings: created.filter((t) => !isWalkInTicket(t)).length,
    walkIns: created.filter(isWalkInTicket).length,
    released,
    missed,
    cancelled: created.filter(isCancelled).length,
    perWeek,
    topServices,
  };
}

export interface MaintenanceDue {
  plate: string;
  model: string;
  owner: string;
  phone?: string;
  lastService: Date;
  dueDate: Date;
  daysLeft: number;
}

/**
 * Motorcycles whose preventive maintenance is overdue or due within `withinDays`
 * (6 months after the last released service), soonest first. Motorcycles in the shop are left out.
 */
export function maintenanceDueList(tickets: InternalTicket[], withinDays = 14, now: Date = new Date()): MaintenanceDue[] {
  const keyOf = (t: InternalTicket) => t.motorcycles?.id || (t.motorcycles?.plate_number || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const open = new Set(
    tickets
      .filter((t) => !['COMPLETED', 'CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW'].includes(t.status))
      .map(keyOf)
      .filter(Boolean)
  );
  const latest = new Map<string, InternalTicket>();
  tickets
    .filter((t) => t.status === 'COMPLETED')
    .forEach((t) => {
      const key = keyOf(t);
      if (!key) return;
      const prev = latest.get(key);
      if (!prev || getTicketDisplayDate(t) > getTicketDisplayDate(prev)) latest.set(key, t);
    });

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const list: MaintenanceDue[] = [];
  latest.forEach((t, key) => {
    if (open.has(key)) return;
    const last = getTicketDisplayDate(t);
    const dueDate = new Date(last.getFullYear(), last.getMonth() + PMS_INTERVAL_MONTHS, last.getDate());
    const daysLeft = Math.round((dueDate.getTime() - today.getTime()) / 86400000);
    if (daysLeft > withinDays) return;
    list.push({
      plate: t.motorcycles?.plate_number || '—',
      model: t.motorcycles?.model || 'Motorcycle',
      owner: t.customer_name || t.profiles?.full_name || 'Customer',
      phone: t.customer_phone || t.profiles?.phone_number,
      lastService: last,
      dueDate,
      daysLeft,
    });
  });
  return list.sort((a, b) => a.daysLeft - b.daysLeft);
}
