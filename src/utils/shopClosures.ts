/**
 * Days the owner closed the shop in the Calendar (holiday, emergency, bad weather...), on top
 * of Sundays. Stored in app_settings ('shop_closures', migration 43); everyone can read it,
 * only the owner can change it. With nothing closed, the app works exactly as before.
 *
 * A booking that falls on a closed day is kept, never counts as missed, and needs a new date.
 *
 * Half day (migration 44): the shop closes early that day. Only the arrival windows that end by
 * closing time can be booked; a booking in a later window also needs a new date or time.
 */
import { useSyncExternalStore } from 'react';
import { db } from '../lib/supabase';
import { readSharedSetting, setSharedSettingCache, SHARED_SETTINGS } from '../lib/sharedSettings';
import { isSundayDate } from './workshopCapacity';
import { formatDayDate } from './dates';

/** A half day: when the shop closes (minutes after midnight, 12:00 PM = 720) and why */
export interface EarlyClose {
  closesAt: number;
  reason: string;
}

/** Closed all day: date ("2026-12-24") -> the reason riders see ("Holiday"), and the half days */
export interface ShopClosures extends ReadonlyMap<string, string> {
  readonly early?: ReadonlyMap<string, EarlyClose>;
}

/** Closing times the owner can pick for a half day (close_shop_early in migration 44 takes 10:00 to 19:00) */
export const HALF_DAY_HOURS = [10, 11, 12, 13, 14, 15, 16, 17, 18];

export const CLOSURE_REASONS = ['Holiday', 'Emergency', 'Bad weather', 'Staff shortage'] as const;
/** Longest reason the owner can type (same as close_shop_days in migration 43) */
export const CLOSURE_REASON_MAX = 60;
/** Most days closed at a time (same as close_shop_days in migration 43) */
export const CLOSURE_MAX_DAYS = 31;

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

const listOf = (value: unknown) => (Array.isArray(value) ? (value as { date?: unknown; reason?: unknown; closesAt?: unknown }[]) : []);
const reasonOf = (value: unknown, fallback: string) => (typeof value === 'string' && value.trim() ? value.trim() : fallback);

/** The saved setting as a list; anything it can't read counts as not closed */
export function readShopClosures(saved: unknown): ShopClosures {
  const value = saved as { days?: unknown; early?: unknown } | null;
  const closed = new Map<string, string>();
  for (const day of listOf(value?.days)) {
    if (typeof day?.date !== 'string' || !DATE_KEY.test(day.date)) continue;
    closed.set(day.date, reasonOf(day.reason, 'Closed'));
  }
  const early = new Map<string, EarlyClose>();
  for (const day of listOf(value?.early)) {
    const time = typeof day?.closesAt === 'string' ? /^(\d{2}):(\d{2})$/.exec(day.closesAt) : null;
    if (!time || typeof day.date !== 'string' || !DATE_KEY.test(day.date) || closed.has(day.date)) continue;
    early.set(day.date, { closesAt: Number(time[1]) * 60 + Number(time[2]), reason: reasonOf(day.reason, 'Half day') });
  }
  return Object.assign(closed, { early });
}

const NONE: ShopClosures = new Map();
let cachedRaw: string | undefined;
let cachedValue: ShopClosures = NONE;

/** Closed days right now (same object until they change, for useSyncExternalStore) */
export function getShopClosures(): ShopClosures {
  const saved = readSharedSetting<unknown>(SHARED_SETTINGS.shopClosures, null);
  const raw = JSON.stringify(saved);
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedValue = readShopClosures(saved);
  }
  return cachedValue;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(SHARED_SETTINGS.shopClosures.event, onChange);
  return () => window.removeEventListener(SHARED_SETTINGS.shopClosures.event, onChange);
}

/** Closed days that update live when the owner closes or reopens one */
export function useShopClosures(): ShopClosures {
  return useSyncExternalStore(subscribe, getShopClosures, () => NONE);
}

/** Sunday, or a day the owner closed */
export function isShopClosedOn(dateKey: string, closures: ShopClosures = getShopClosures()): boolean {
  return isSundayDate(dateKey) || closures.has(dateKey);
}

/** 720 -> "12:00 PM" */
export function clockText(minute: number): string {
  const hour = Math.floor(minute / 60);
  return `${hour % 12 || 12}:${String(minute % 60).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** End of an arrival window in minutes ("10:00 AM - 12:00 PM" -> 720), or null when there is none */
export function windowEndMinute(text: string | null | undefined): number | null {
  const m = /(\d{1,2}):(\d{2}) ([AP])M\s*$/.exec(text?.trim() ?? '');
  return m ? ((Number(m[1]) % 12) + (m[3] === 'P' ? 12 : 0)) * 60 + Number(m[2]) : null;
}

/** Can riders arrive in this window that day? (no on a half day when it ends after closing time) */
export function isWindowOpenOn(dateKey: string, windowId: string, closures: ShopClosures = getShopClosures()): boolean {
  const early = closures.early?.get(dateKey);
  const end = early ? windowEndMinute(windowId) : null;
  return !early || end === null || end <= early.closesAt;
}

/** "The shop is closed on Thu, Dec 24 (Holiday)." or "The shop closes at 12:00 PM on Thu, Dec 24 (Holiday)." */
export function closedDayText(dateKey: string | null | undefined, closures: ShopClosures = getShopClosures()): string {
  const key = dateKey || '';
  const reason = closures.get(key);
  if (reason) return `The shop is closed on ${formatDayDate(key)} (${reason}).`;
  const early = closures.early?.get(key);
  return early ? `The shop closes at ${clockText(early.closesAt)} on ${formatDayDate(key)} (${early.reason}).` : '';
}

interface BookingLike {
  status: string;
  stage?: number | null;
  notes?: string | null;
  dropoff_date?: string | null;
  dropoff_window?: string | null;
  assigned_bay?: string | null;
  is_walk_in?: boolean | null;
}

const DONE = ['COMPLETED', 'CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW', 'READY_FOR_PICKUP'];

/** An online booking whose motorcycle is not at the shop yet (same as booking_not_here_yet, migration 43) */
export function isNotHereYet(t: BookingLike): boolean {
  if (t.is_walk_in || (t.stage ?? 1) > 1 || DONE.includes(t.status)) return false;
  if (t.assigned_bay && t.assigned_bay !== 'Bay Assignment Pending') return false;
  const notes = t.notes || '';
  return !notes.includes('[CHECKED_IN') && !notes.includes('[LATE_CHECKIN_OVERRIDE');
}

/** When a booking's arrival window ends, in minutes (same as arrival_window_end, migration 44) */
export function bookingEndMinute(t: Pick<BookingLike, 'dropoff_window' | 'notes'>): number | null {
  return windowEndMinute(t.dropoff_window || /Arrival Window:\s*([^,\n|[]+)/i.exec(t.notes || '')?.[1]);
}

/** A booking on a day the owner closed, or after closing time on a half day: the rider (or staff) must pick a new date */
export function needsNewDate(t: BookingLike, closures: ShopClosures = getShopClosures()): boolean {
  if (!t.dropoff_date) return false;
  const early = closures.early?.get(t.dropoff_date);
  const shopClosed = closures.has(t.dropoff_date) || Boolean(early && (bookingEndMinute(t) ?? 0) > early.closesAt);
  return shopClosed && isNotHereYet(t);
}

/** Every day from the first to the last (Sundays left out: they are always closed) */
export function daysToClose(from: string, to: string): string[] {
  if (!DATE_KEY.test(from) || !DATE_KEY.test(to) || to < from) return [];
  const [y, m, d] = from.split('-').map(Number);
  const days: string[] = [];
  for (let i = 0; i <= CLOSURE_MAX_DAYS; i++) {
    const key = new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10);
    if (key > to) break;
    if (!isSundayDate(key)) days.push(key);
  }
  return days;
}

type Result = { success: boolean; error?: string };

async function callClosure(fn: string, args: Record<string, string>, migration = 43): Promise<Result> {
  try {
    const { data, error } = await db().rpc(fn, args);
    if (error) {
      const notReady = error.code === 'PGRST202' || /could not find the function/i.test(error.message);
      return { success: false, error: notReady ? `The Calendar needs a database update first (migration ${migration}).` : error.message };
    }
    setSharedSettingCache(SHARED_SETTINGS.shopClosures, data);
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Could not save. Check your internet and try again.' };
  }
}

/** Closes the shop from the first to the last day (owner only; the database refuses anyone else) */
export function closeShopDays(from: string, to: string, reason: string): Promise<Result> {
  return callClosure('close_shop_days', { p_from: from, p_to: to, p_reason: reason });
}

/** Half day: the shop closes at this hour (12 = 12:00 PM). Owner only. */
export function closeShopEarly(date: string, hour: number, reason: string): Promise<Result> {
  return callClosure('close_shop_early', { p_date: date, p_closes_at: `${hour}:00`, p_reason: reason }, 44);
}

/** Opens a closed day or a half day again, the whole day (owner only) */
export function reopenShopDay(date: string): Promise<Result> {
  return callClosure('reopen_shop_day', { p_date: date });
}
