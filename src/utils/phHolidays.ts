/**
 * Philippine holidays shown in the shop Calendar (regular holidays and special non-working
 * days; Proclamations 1006 for 2026 and 1427 for 2027). The shop does NOT close by itself on a
 * holiday: the owner picks Open, Half day or Closed. Eid dates are announced each year, so the
 * owner closes those days by hand.
 */
import { localDateString } from './dates';

/** Chinese New Year follows the moon, so it is listed per year */
const CHINESE_NEW_YEAR = ['2026-02-17', '2027-02-06', '2028-01-26', '2029-02-13', '2030-02-03'];

/** Easter Sunday (Gregorian calendar) */
function easter(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return new Date(year, Math.floor(n / 31) - 1, (n % 31) + 1);
}

const cache = new Map<number, ReadonlyMap<string, string>>();

/** Every holiday of a year: "2026-12-25" -> "Christmas Day" */
export function holidaysIn(year: number): ReadonlyMap<string, string> {
  const saved = cache.get(year);
  if (saved) return saved;
  const fixed: [string, string][] = [
    ['01-01', "New Year's Day"],
    ['04-09', 'Araw ng Kagitingan'],
    ['05-01', 'Labor Day'],
    ['06-12', 'Independence Day'],
    ['08-21', 'Ninoy Aquino Day'],
    ['11-01', "All Saints' Day"],
    ['11-02', "All Souls' Day"],
    ['11-30', 'Bonifacio Day'],
    ['12-08', 'Immaculate Conception'],
    ['12-24', 'Christmas Eve'],
    ['12-25', 'Christmas Day'],
    ['12-30', 'Rizal Day'],
    ['12-31', 'Last day of the year'],
  ];
  const days = new Map(fixed.map(([day, name]) => [`${year}-${day}`, name]));
  const sunday = easter(year);
  const beforeEaster = (n: number) => localDateString(new Date(year, sunday.getMonth(), sunday.getDate() - n));
  days.set(beforeEaster(3), 'Maundy Thursday');
  days.set(beforeEaster(2), 'Good Friday');
  days.set(beforeEaster(1), 'Black Saturday');
  // Last Monday of August
  const aug31 = new Date(year, 7, 31);
  days.set(localDateString(new Date(year, 7, 31 - ((aug31.getDay() + 6) % 7))), 'National Heroes Day');
  const lunar = CHINESE_NEW_YEAR.find((d) => d.startsWith(`${year}-`));
  if (lunar) days.set(lunar, 'Chinese New Year');
  const sorted = new Map([...days].sort(([x], [y]) => x.localeCompare(y)));
  cache.set(year, sorted);
  return sorted;
}

/** The holiday on a day, if any */
export function holidayOn(dateKey: string): string | undefined {
  return holidaysIn(Number(dateKey.slice(0, 4))).get(dateKey);
}

/** The next holidays from this day on (Sundays left out: the shop is closed then anyway) */
export function comingHolidays(fromKey: string, count: number): { date: string; name: string }[] {
  const year = Number(fromKey.slice(0, 4));
  return [...holidaysIn(year), ...holidaysIn(year + 1)]
    .filter(([date]) => date >= fromKey && new Date(`${date}T00:00:00Z`).getUTCDay() !== 0)
    .slice(0, count)
    .map(([date, name]) => ({ date, name }));
}
