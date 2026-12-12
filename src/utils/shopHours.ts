/**
 * Shop open hours, for timers that should only count while the shop is open.
 * Times are Philippine time (UTC+8, no daylight saving). Closed on Sundays and on the days
 * the owner closed in the Calendar.
 */

export interface OpenHours {
  /** Minutes after midnight when the shop opens (8:00 AM = 480) */
  openMinute: number;
  /** Minutes after midnight when the shop closes (8:00 PM = 1200) */
  closeMinute: number;
  /** Days the owner closed ("2026-12-24"), see shopClosures.ts */
  closedDays?: {
    has(dateKey: string): boolean;
    /** Half days: the shop closes early */
    early?: ReadonlyMap<string, { closesAt: number }>;
  };
}

export const DEFAULT_OPEN_HOURS: OpenHours = { openMinute: 8 * 60, closeMinute: 20 * 60 };

const PH_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SUNDAY = 0;

/**
 * Reads the owner's hours text from Website content, e.g. "8:00 AM – 8:00 PM".
 * Anything it cannot read falls back to 8:00 AM – 8:00 PM.
 */
export function parseOpenHours(text: string | null | undefined, closedDays?: OpenHours['closedDays']): OpenHours {
  const hours = readHours(text);
  return closedDays ? { ...hours, closedDays } : hours;
}

function readHours(text: string | null | undefined): OpenHours {
  const times = [...String(text ?? '').matchAll(/(\d{1,2})(?::(\d{2}))?\s*([AaPp])\.?\s*[Mm]\.?/g)].map((m) => {
    const hour = Number(m[1]) % 12;
    const minute = Number(m[2] ?? 0);
    const isPm = m[3].toLowerCase() === 'p';
    return (hour + (isPm ? 12 : 0)) * 60 + minute;
  });
  if (times.length < 2) return DEFAULT_OPEN_HOURS;
  const [openMinute, closeMinute] = times;
  if (!(closeMinute > openMinute) || minuteOutOfDay(openMinute) || minuteOutOfDay(closeMinute)) return DEFAULT_OPEN_HOURS;
  return { openMinute, closeMinute };
}

function minuteOutOfDay(minute: number): boolean {
  return !Number.isFinite(minute) || minute < 0 || minute > 24 * 60;
}

/** Start of the Philippine day (as a UTC timestamp) that contains this moment */
function phDayStart(ms: number): number {
  return Math.floor((ms + PH_OFFSET_MS) / DAY_MS) * DAY_MS - PH_OFFSET_MS;
}

function phWeekday(dayStartMs: number): number {
  return new Date(dayStartMs + PH_OFFSET_MS).getUTCDay();
}

const phDateKey = (dayStartMs: number) => new Date(dayStartMs + PH_OFFSET_MS).toISOString().slice(0, 10);

/** Sunday, or a day the owner closed */
function isClosedDay(dayStartMs: number, hours: OpenHours): boolean {
  if (phWeekday(dayStartMs) === SUNDAY) return true;
  return hours.closedDays?.has(phDateKey(dayStartMs)) ?? false;
}

/** Closing time that day (earlier on a half day, never before opening) */
function closeMinuteOn(dayStartMs: number, hours: OpenHours): number {
  const early = hours.closedDays?.early?.get(phDateKey(dayStartMs))?.closesAt ?? hours.closeMinute;
  return Math.max(hours.openMinute, Math.min(hours.closeMinute, early));
}

/** Is the shop open at this moment? */
export function isShopOpenAt(ms: number, hours: OpenHours = DEFAULT_OPEN_HOURS): boolean {
  const day = phDayStart(ms);
  if (isClosedDay(day, hours)) return false;
  const minute = (ms - day) / 60000;
  return minute >= hours.openMinute && minute < closeMinuteOn(day, hours);
}

/** Minutes between two moments that fall inside open hours (nights, Sundays and closed days are skipped) */
export function openMinutesBetween(startMs: number, endMs: number, hours: OpenHours = DEFAULT_OPEN_HOURS): number {
  if (!(endMs > startMs)) return 0;
  let total = 0;
  for (let day = phDayStart(startMs); day < endMs; day += DAY_MS) {
    if (isClosedDay(day, hours)) continue;
    const open = day + hours.openMinute * 60000;
    const close = day + closeMinuteOn(day, hours) * 60000;
    const from = Math.max(open, startMs);
    const to = Math.min(close, endMs);
    if (to > from) total += to - from;
  }
  return Math.floor(total / 60000);
}

/**
 * The moment `minutes` of open-hours work after `startMs` is done (nights, Sundays and closed days skipped).
 * Starting before opening or after closing counts from the next opening.
 */
export function addOpenMinutes(startMs: number, minutes: number, hours: OpenHours = DEFAULT_OPEN_HOURS): number {
  let left = Math.max(0, minutes) * 60000;
  let cursor = startMs;
  // A year of days is far more than any job; stops a bad input from looping forever
  for (let guard = 0; guard < 400; guard++) {
    const day = phDayStart(cursor);
    const open = day + hours.openMinute * 60000;
    const close = day + closeMinuteOn(day, hours) * 60000;
    if (isClosedDay(day, hours) || cursor >= close) {
      cursor = day + DAY_MS + hours.openMinute * 60000;
      continue;
    }
    if (cursor < open) cursor = open;
    const room = close - cursor;
    if (left <= room) return cursor + left;
    left -= room;
    cursor = day + DAY_MS + hours.openMinute * 60000;
  }
  return cursor;
}

/** Open right now, or the next moment the shop opens (for "Closed now · Opens Mon 8:00 AM") */
export function shopOpenStatus(ms: number, hours: OpenHours = DEFAULT_OPEN_HOURS): { open: boolean; opensAt: number | null } {
  if (isShopOpenAt(ms, hours)) return { open: true, opensAt: null };
  return { open: false, opensAt: addOpenMinutes(ms, 0, hours) };
}

/** Rounds a moment up to the next quarter hour (2:07 PM → 2:15 PM) */
export function roundUpToQuarter(ms: number): number {
  const quarter = 15 * 60000;
  return Math.ceil(ms / quarter) * quarter;
}
