import { ServiceTicket, TabType } from '../types/dashboard';
import { HardcopyRequest } from '../lib/hardcopyService';
import { bikeStateOf } from '../utils/riderBookingState';
import { riderStageName } from '../utils/serviceStages';
import { formatShortDate } from '../utils/dates';

export type RiderNotificationKind = 'waiting' | 'booked' | 'in_shop' | 'ready' | 'hardcopy' | 'hardcopy_ready' | 'done';

export interface RiderNotification {
  /** Changes when the update changes, so a new update shows as unread again */
  id: string;
  kind: RiderNotificationKind;
  title: string;
  desc: string;
  /** Short line under the text (a date or where it is) */
  meta: string;
  targetTab: TabType;
}

const bikeOf = (t: ServiceTicket) => t.motorcycles?.model || 'Your motorcycle';
const plateOf = (t: ServiceTicket) => (t.motorcycles?.plate_number ? ` (${t.motorcycles.plate_number})` : '');

/**
 * The bell's list: only real updates from the rider's own bookings and requests.
 * Newest first: open bookings, hardcopy requests, then the last finished service.
 */
export function buildRiderNotifications(
  activeTickets: ServiceTicket[],
  serviceHistory: ServiceTicket[],
  hardcopyRequests: HardcopyRequest[]
): RiderNotification[] {
  const list: RiderNotification[] = [];

  for (const t of activeTickets) {
    const state = bikeStateOf(t);
    const base = { id: `ticket-${t.id}-${t.status}-${t.stage}-${state}`, meta: `Ticket ${t.ticket_code}` };
    if (state === 'waiting') {
      list.push({
        ...base,
        kind: 'waiting',
        title: `Booking sent: ${bikeOf(t)}`,
        desc: 'Waiting for the shop to accept. You will see an update here.',
        targetTab: 'overview',
      });
    } else if (state === 'booked') {
      const day = t.dropoff_date ? formatShortDate(t.dropoff_date) : '';
      list.push({
        ...base,
        kind: 'booked',
        title: `Booking accepted: ${bikeOf(t)}`,
        desc: day ? `Bring it to the shop on ${day}, within your arrival time.` : 'Bring it to the shop within your arrival time.',
        targetTab: 'overview',
      });
    } else if (state === 'ready') {
      list.push({
        ...base,
        kind: 'ready',
        title: `Ready for pickup: ${bikeOf(t)}`,
        desc: `Your ${bikeOf(t)}${plateOf(t)} is ready. You pay in cash at the counter when you pick it up.`,
        targetTab: 'overview',
      });
    } else {
      list.push({
        ...base,
        kind: 'in_shop',
        title: `${bikeOf(t)}: ${riderStageName(t.stage)}`,
        desc: `Your ${bikeOf(t)}${plateOf(t)} is at the shop. Open your Dashboard to see the repair status.`,
        targetTab: 'overview',
      });
    }
  }

  for (const hr of hardcopyRequests) {
    if (hr.status === 'READY_FOR_PICKUP') {
      list.push({
        id: `hardcopy-${hr.id}-${hr.status}`,
        kind: 'hardcopy_ready',
        title: `Printed record ready: ${hr.bikeModel}`,
        desc: 'Pick up your printed service record at the shop counter.',
        meta: `Request ${hr.id}`,
        targetTab: 'history',
      });
    } else if (hr.status === 'PENDING') {
      list.push({
        id: `hardcopy-${hr.id}-${hr.status}`,
        kind: 'hardcopy',
        title: `Printed record requested: ${hr.bikeModel}`,
        desc: 'The shop is preparing it. We will tell you here when it is ready.',
        meta: `Request ${hr.id}`,
        targetTab: 'history',
      });
    }
  }

  const lastDone = serviceHistory.find((t) => t.status === 'COMPLETED');
  if (lastDone) {
    list.push({
      id: `done-${lastDone.id}`,
      kind: 'done',
      title: `Service done: ${bikeOf(lastDone)}`,
      desc: `${lastDone.service_type || 'Service'} (ticket ${lastDone.ticket_code}) is in your Service History.`,
      meta: formatShortDate(lastDone.updated_at || lastDone.created_at),
      targetTab: 'history',
    });
  }

  return list;
}
