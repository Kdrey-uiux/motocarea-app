import { InternalTicket } from '../types/internal';
import { bikeStateOf, riderChatState, RiderChatState } from '../../utils/riderBookingState';
import { parseTicketNotes } from '../../utils/ticketNotesParser';

export interface StaffQuickReply {
  key: string;
  text: string;
}

interface ShopHours {
  openDays: string;
  openHours: string;
  closedDays?: string;
}

const CLOSED = ['COMPLETED', 'CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW'];

/** The rider's questions (their quick buttons) and the staff reply that answers each one best */
const QUESTION_TOPIC: Record<string, string> = {
  'Hi, may I know the status of my motorcycle?': 'status',
  'Hi, what time can I pick up my motorcycle?': 'pickup',
  'Hi, may I get a cost estimate for my repair?': 'cost',
  'Hi, I may be late for my appointment. Can I still come in?': 'late',
  'Hi, I need help changing my booking.': 'change',
  'Hi, how do I book a service?': 'book',
  'Hi, what are your shop hours and location?': 'hours',
};

/** "Bajaj CT100 / CT125 / CT150 Boxer" -> "Bajaj CT100" (short enough for a chat line) */
function shortBike(model?: string | null): string {
  const first = (model || '').split('/')[0].trim();
  return first ? `your ${first}` : 'your motorcycle';
}

/** "2026-12-04" -> "Thu, Dec 4" */
function day(dateKey?: string | null): string {
  const [y, m, d] = (dateKey || '').split('-').map((p) => parseInt(p, 10));
  if (!y || !m || !d) return 'your drop-off day';
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

/** "08:00 AM - 10:00 AM" -> "8:00–10:00 AM" style, from the window column or the notes */
function arrival(t: InternalTicket): string {
  const raw = t.dropoff_window || parseTicketNotes(t.notes).arrivalWindow || '';
  return raw.replace(/\b0(\d:)/g, '$1').replace(/\s*-\s*/, ' – ').trim();
}

/** Which of the rider's tickets the replies are about: the most advanced open one */
function focusTicket(open: InternalTicket[]): InternalTicket | null {
  const rank = { ready: 4, in_shop: 3, booked: 2, waiting: 1, idle: 0 } as const;
  return [...open].sort((a, b) => rank[bikeStateOf(b)] - rank[bikeStateOf(a)])[0] ?? null;
}

/**
 * Quick replies for one rider, filled in with their booking (motorcycle, date, time),
 * so staff don't type the same answers. The reply that answers the rider's last quick
 * question comes first and is marked as suggested.
 */
export function staffQuickReplies(
  riderTickets: InternalTicket[],
  shop: ShopHours,
  lastRiderMessage: string | null
): { state: RiderChatState; replies: StaffQuickReply[]; suggestedKey: string | null } {
  const open = riderTickets.filter((t) => !CLOSED.includes(t.status));
  const state = riderChatState(open, riderTickets);
  const t = focusTicket(open);
  const bike = shortBike(t?.motorcycles?.model);
  const hours = `${shop.openDays}, ${shop.openHours}${shop.closedDays ? ` (closed ${shop.closedDays})` : ''}`;
  const missed = riderTickets
    .filter((x) => x.status === 'MISSED' || x.status === 'NO_SHOW')
    .sort((a, b) => (b.dropoff_date || '').localeCompare(a.dropoff_date || ''))[0];

  const r: StaffQuickReply[] = [];
  const add = (key: string, text: string) => r.push({ key, text });

  switch (state) {
    case 'none':
      add('book', 'You can book from Book Service on your dashboard. Pick a service, a day and a time.');
      add('hours', `We are open ${hours}.`);
      add('cost', 'Not sure what is wrong? Book a Check-up / Diagnose and we will tell you what it needs and the price.');
      break;
    case 'missed':
      add('change', `We noticed you missed your drop-off on ${day(missed?.dropoff_date)}. You can pick a new date from your dashboard.`);
      add('book', 'You can book from Book Service on your dashboard. Pick a service, a day and a time.');
      break;
    case 'waiting':
      add('status', `We got your booking for ${day(t?.dropoff_date)}. We will accept it shortly.`);
      add('change', 'That day is full. Can you pick another date from your dashboard?');
      break;
    case 'booked':
      add('status', `See you on ${day(t?.dropoff_date)}${t && arrival(t) ? `, ${arrival(t)}` : ''}. Please bring ${bike} on time.`);
      add('late', 'No problem, you can still come within 30 minutes after your time.');
      add('change', 'You can move your booking from your dashboard (Reschedule).');
      break;
    case 'in_shop': {
      const stage = t?.stage ?? 1;
      if (stage <= 2) {
        add('status', `We are checking ${bike} now. We will message you what it needs.`);
      } else if (stage === 3) {
        add('status', `We are working on ${bike} now. We will tell you when it is ready.`);
      } else {
        add('status', `We are testing ${bike} now to make sure everything works.`);
      }
      add('cost', 'We will send the price after checking it. If extra parts are needed, we ask you first.');
      add('parts', 'It needs extra parts. Please check the approval request on your dashboard.');
      add('pickup', 'We will message you as soon as it is ready for pickup.');
      break;
    }
    case 'ready':
      add('pickup', `${bike.charAt(0).toUpperCase()}${bike.slice(1)} is ready for pickup. You pay in cash at the counter. We are open ${shop.openHours}.`);
      add('hours', `We are open ${hours}.`);
      break;
    default:
      break;
  }
  add('thanks', 'Thanks! We will get back to you shortly.');

  // Put the answer to the rider's last quick question first
  const topic = lastRiderMessage ? QUESTION_TOPIC[lastRiderMessage.trim()] : undefined;
  const suggested = topic ? r.find((x) => x.key === topic) ?? null : null;
  const replies = suggested ? [suggested, ...r.filter((x) => x !== suggested)] : r;
  return { state, replies, suggestedKey: suggested?.key ?? null };
}
