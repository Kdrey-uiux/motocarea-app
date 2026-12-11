/**
 * Days the owner closed the shop in the Calendar (holiday, emergency, bad weather...), on top
 * of Sundays. Stored in app_settings ('shop_closures', migration 43); everyone can read it,
 * only the owner can change it. With nothing closed, the app works exactly as before.
 *
 * A booking that falls on a closed day is kept, never counts as missed, and needs a new date.
 */
import { useSyncExternalStore } from 'react';
import { db } from '../lib/supabase';
import { readSharedSetting, setSharedSettingCache, SHARED_SETTINGS } from '../lib/sharedSettings';
import { isSundayDate } from './workshopCapacity';

/** Closed date ("2026-12-24") -> the reason riders see ("Holiday") */
export type ShopClosures = ReadonlyMap<string, string>;

export const CLOSURE_REASONS = ['Holiday', 'Emergency', 'Bad weather', 'Staff shortage'] as const;
/** Longest reason the owner can type (same as close_shop_days in migration 43) */
export const CLOSURE_REASON_MAX = 60;
/** Most days closed at a time (same as close_shop_days in migration 43) */
export const CLOSURE_MAX_DAYS = 31;

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** The saved setting as a list; anything it can't read counts as not closed */
export function readShopClosures(saved: unknown): ShopClosures {
  const days = (saved as { days?: unknown } | null)?.days;
  const closed = new Map<string, string>();
  if (!Array.isArray(days)) return closed;
  for (const day of days as { date?: unknown; reason?: unknown }[]) {
    if (typeof day?.date !== 'string' || !DATE_KEY.test(day.date)) continue;
    closed.set(day.date, typeof day.reason === 'string' && day.reason.trim() ? day.reason.trim() : 'Closed');
  }
  return closed;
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

interface BookingLike {
  status: string;
  stage?: number | null;
  notes?: string | null;
  dropoff_date?: string | null;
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

/** A booking on a day the owner closed: the rider (or staff) must pick a new date */
export function needsNewDate(t: BookingLike, closures: ShopClosures = getShopClosures()): boolean {
  return Boolean(t.dropoff_date && closures.has(t.dropoff_date)) && isNotHereYet(t);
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

async function callClosure(fn: string, args: Record<string, string>): Promise<Result> {
  try {
    const { data, error } = await db().rpc(fn, args);
    if (error) {
      const notReady = error.code === 'PGRST202' || /could not find the function/i.test(error.message);
      return { success: false, error: notReady ? 'The Calendar needs a database update first (migration 43).' : error.message };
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

/** Opens a closed day again (owner only) */
export function reopenShopDay(date: string): Promise<Result> {
  return callClosure('reopen_shop_day', { p_date: date });
}
