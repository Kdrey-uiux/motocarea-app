/**
 * Book Service draft: what the rider has filled in so far, kept in sessionStorage so a
 * page refresh doesn't lose it. sessionStorage clears itself when the tab or browser
 * closes, so a borrowed phone or shared computer doesn't keep the rider's notes or plate.
 * Cleared on purpose after a booking is sent, when a reschedule is dropped, and on sign out.
 */

export interface BookingDraft {
  v: 1;
  savedAt: number;
  /** The ticket being rescheduled, or null for a new booking */
  rescheduleId: string | null;
  step: 1 | 2 | 3;
  bikeMode: 'existing' | 'new';
  selectedBikeId: string;
  newBike: { model: string; plate: string; year: string };
  picked: string[];
  date: string;
  timeWindow: string;
  notes: string;
  /** What the rider wrote for "Something else" (older drafts don't have it) */
  otherRequest?: string;
}

/** A draft older than this is ignored (a stale half-booking is more confusing than helpful) */
export const DRAFT_MAX_AGE_MS = 12 * 60 * 60 * 1000;

const keyFor = (userId: string) => `motocare_booking_draft_${userId}`;

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null; // private mode or blocked storage: drafts just don't survive a refresh
  }
}

export function saveBookingDraft(userId: string | null, draft: Omit<BookingDraft, 'v' | 'savedAt'>): void {
  const store = storage();
  if (!store || !userId) return;
  try {
    store.setItem(keyFor(userId), JSON.stringify({ ...draft, v: 1, savedAt: Date.now() }));
  } catch {
    // storage full: ignore
  }
}

export function readBookingDraft(userId: string | null, now = Date.now()): BookingDraft | null {
  const store = storage();
  if (!store || !userId) return null;
  try {
    const raw = store.getItem(keyFor(userId));
    if (!raw) return null;
    const draft = JSON.parse(raw) as BookingDraft;
    if (draft?.v !== 1 || typeof draft.savedAt !== 'number' || now - draft.savedAt > DRAFT_MAX_AGE_MS) return null;
    return draft;
  } catch {
    return null;
  }
}

export function clearBookingDraft(userId: string | null): void {
  const store = storage();
  if (!store || !userId) return;
  try {
    store.removeItem(keyFor(userId));
  } catch {
    // ignore
  }
}

/** Clears every rider's draft on this device (sign out) */
export function clearAllBookingDrafts(): void {
  const store = storage();
  if (!store) return;
  try {
    for (let i = store.length - 1; i >= 0; i--) {
      const key = store.key(i);
      if (key?.startsWith('motocare_booking_draft_')) store.removeItem(key);
    }
  } catch {
    // ignore
  }
}

/**
 * Checks a saved draft against what is true now, before putting it back on screen:
 * a past or Sunday date is dropped, services and motorcycles that no longer exist are
 * left out, and the step goes back if what it needs is gone.
 */
export function cleanBookingDraft(
  draft: BookingDraft,
  now: {
    todayKey: string; // "YYYY-MM-DD", the rider's own calendar
    isClosedDay: (dateKey: string) => boolean;
    serviceIds: string[]; // empty = list not loaded, keep the picks
    bikeIds: string[]; // empty = list not loaded, keep the pick
    windowIds: string[];
  }
): { draft: BookingDraft; dateDropped: boolean } {
  const picked = now.serviceIds.length ? draft.picked.filter((id) => now.serviceIds.includes(id)) : [...draft.picked];
  const selectedBikeId =
    draft.selectedBikeId && now.bikeIds.length && !now.bikeIds.includes(draft.selectedBikeId) ? '' : draft.selectedBikeId;

  const dateDropped = Boolean(draft.date) && (draft.date < now.todayKey || now.isClosedDay(draft.date));
  const date = dateDropped ? '' : draft.date;
  const timeWindow = now.windowIds.includes(draft.timeWindow) ? draft.timeWindow : now.windowIds[0] ?? draft.timeWindow;

  // A new booking can't be past step 1 without a service; step 3 needs a date
  let step = draft.step;
  if (!draft.rescheduleId && picked.length === 0) step = 1;
  if (step === 3 && !date) step = 2;

  return { draft: { ...draft, picked, selectedBikeId, date, timeWindow, step }, dateDropped };
}
