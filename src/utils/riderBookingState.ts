import { getTicketDisplayDate } from './ticketDates';

export type BikeState = 'idle' | 'waiting' | 'booked' | 'in_shop' | 'ready';

/** Today's date as YYYY-MM-DD (local calendar day) */
export function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The fields the state needs (rider tickets and the staff console's tickets both have them) */
export type TicketLike = { status: string; notes?: string | null; dropoff_date?: string | null };

/** Where one booking's motorcycle is right now (same rule the shop console uses for "not here yet") */
export function bikeStateOf(ticket: TicketLike | null): BikeState {
  if (!ticket) return 'idle';
  if (ticket.status === 'READY_FOR_PICKUP') return 'ready';
  const notes = ticket.notes || '';
  if (ticket.status === 'PENDING_CONFIRMATION' || notes.includes('[BOOKING:PENDING_CONFIRMATION]')) return 'waiting';
  const checkedIn = notes.includes('[CHECKED_IN') || notes.includes('[LATE_CHECKIN_OVERRIDE');
  if (!checkedIn && (notes.includes('[BOOKING:PENDING_DROPOFF]') || (ticket.dropoff_date && ticket.dropoff_date > todayKey()))) {
    return 'booked';
  }
  return 'in_shop';
}

export type RiderChatState = 'none' | 'missed' | BikeState;

/** A missed drop-off counts as recent for this many days */
const RECENT_MISSED_DAYS = 14;

/**
 * The rider's situation for the chat quick replies: the most advanced open booking wins
 * (ready > in the shop > booked > waiting), then a recent missed booking, else none.
 */
export function riderChatState(
  activeTickets: TicketLike[],
  serviceHistory: (TicketLike & { created_at: string; paid_at?: string | null; updated_at?: string | null })[]
): RiderChatState {
  const states = activeTickets.map((t) => bikeStateOf(t));
  for (const s of ['ready', 'in_shop', 'booked', 'waiting'] as const) {
    if (states.includes(s)) return s;
  }
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - RECENT_MISSED_DAYS);
  const recentMissed = serviceHistory.some(
    (t) => (t.status === 'MISSED' || t.status === 'NO_SHOW') && getTicketDisplayDate(t) >= cutoff
  );
  return recentMissed ? 'missed' : 'none';
}
