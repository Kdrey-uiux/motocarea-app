import { db } from './supabase';

/**
 * Missed booking policy (migration 35): 3 missed bookings within 90 days pauses online
 * booking for 30 days. Excused misses don't count; the owner can lift a pause early.
 */
export const MISSED_POLICY = {
  strikes: 3,
  windowDays: 90,
  pauseDays: 30,
};

export const MISSED_POLICY_TEXT = `Missing ${MISSED_POLICY.strikes} bookings within ${MISSED_POLICY.windowDays} days pauses online booking for ${MISSED_POLICY.pauseDays} days.`;

/** Shop-only notes tag that excuses a missed booking (it then doesn't count) */
export const MISSED_EXCUSED_TAG = '[MISSED_EXCUSED';

export interface MissedSummary {
  /** Missed bookings in the last 90 days, excused ones left out */
  missedCount: number;
  /** YYYY-MM-DD when online booking opens again, or null when not paused */
  pausedUntil: string | null;
}

/**
 * A rider's missed count and pause. Riders can read their own, the shop anyone's.
 * Returns null before migration 35 is run (or on any error), so screens just skip it.
 */
export async function fetchMissedSummary(userId: string): Promise<MissedSummary | null> {
  try {
    const { data, error } = await db().rpc('booking_pause_for', { p_user: userId });
    if (error) return null;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return null;
    return {
      missedCount: Number(row.missed_count) || 0,
      pausedUntil: typeof row.paused_until === 'string' ? row.paused_until : null,
    };
  } catch {
    return null;
  }
}

/** "2027-01-02" -> "Sat, Jan 2" */
export function formatPauseDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map((p) => parseInt(p, 10));
  if (!y || !m || !d) return dateKey;
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}
