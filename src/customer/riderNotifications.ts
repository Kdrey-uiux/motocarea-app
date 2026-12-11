import { ServiceTicket, TabType } from '../types/dashboard';
import { HardcopyRequest } from '../lib/hardcopyService';
import { bikeStateOf } from '../utils/riderBookingState';
import { riderStageName, riderStepOf } from '../utils/serviceStages';
import { isQuickJobTicket } from '../utils/workshopBays';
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
        title: 'Booking sent',
        desc: `${bikeOf(t)} · waiting for the shop to accept.`,
        targetTab: 'overview',
      });
    } else if (state === 'booked') {
      const day = t.dropoff_date ? formatShortDate(t.dropoff_date) : '';
      list.push({
        ...base,
        kind: 'booked',
        title: 'Booking accepted',
        desc: day ? `${bikeOf(t)} · bring it in on ${day}.` : `${bikeOf(t)} · bring it in on your drop-off day.`,
        targetTab: 'overview',
      });
    } else if (state === 'ready') {
      list.push({
        ...base,
        kind: 'ready',
        title: 'Ready for pickup',
        desc: `${bikeOf(t)}${plateOf(t)} · pay cash at the counter.`,
        targetTab: 'overview',
      });
    } else {
      const step = riderStepOf(t.stage || 1, isQuickJobTicket(t));
      list.push({
        ...base,
        kind: 'in_shop',
        title: `In the shop: ${riderStageName(t.stage)}`,
        desc: `${bikeOf(t)}${plateOf(t)} · step ${step.step} of ${step.total}.`,
        targetTab: 'overview',
      });
    }
  }

  for (const hr of hardcopyRequests) {
    if (hr.status === 'READY_FOR_PICKUP') {
      list.push({
        id: `hardcopy-${hr.id}-${hr.status}`,
        kind: 'hardcopy_ready',
        title: 'Maintenance record ready',
        desc: `${hr.bikeModel} · bring the motorcycle and OR/CR to the shop.`,
        meta: `Request ${hr.id}`,
        targetTab: 'history',
      });
    } else if (hr.status === 'PENDING') {
      list.push({
        id: `hardcopy-${hr.id}-${hr.status}`,
        kind: 'hardcopy',
        title: 'Maintenance record requested',
        desc: `${hr.bikeModel} · we'll tell you when it's ready.`,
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
      title: 'Service done',
      desc: `${bikeOf(lastDone)} · ${lastDone.service_type || 'Service'}`,
      meta: formatShortDate(lastDone.updated_at || lastDone.created_at),
      targetTab: 'history',
    });
  }

  return list;
}
