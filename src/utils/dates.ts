/**
 * Date text for rider and shop screens, written once. A "YYYY-MM-DD" date is read as a
 * local calendar day (not UTC midnight, which would show the day before in the Philippines).
 */

type DateInput = string | Date | null | undefined;

/** "2026-12-08" or an ISO timestamp or a Date -> Date (null when it can't be read) */
export function toDate(input: DateInput): Date | null {
  if (!input) return null;
  if (input instanceof Date) return isNaN(input.getTime()) ? null : input;
  const key = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.trim());
  const date = key ? new Date(Number(key[1]), Number(key[2]) - 1, Number(key[3])) : new Date(input);
  return isNaN(date.getTime()) ? null : date;
}

/** A local calendar day as "2026-12-08" */
export function localDateString(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "Dec 8, 2026" */
export function formatShortDate(input: DateInput): string {
  const date = toDate(input);
  return date ? date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
}

/** "Tue, Dec 8" (a day coming up, e.g. a drop-off) */
export function formatDayDate(input: DateInput): string {
  const date = toDate(input);
  return date ? date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : '';
}

/** "Tue, Dec 8, 2026" */
export function formatFullDayDate(input: DateInput): string {
  const date = toDate(input);
  return date ? date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : '';
}

/** Arrival window as saved ("08:00 AM - 10:00 AM") -> "8:00 AM – 10:00 AM" */
export function formatArrivalWindow(window: string | null | undefined): string {
  return (window || '').replace(/\b0(\d:)/g, '$1').replace(/\s*-\s*/, ' – ');
}
