import { db } from '../../lib/supabase';
import { broadcastTicketSync } from '../../lib/realtimeSync';
import { recordAuditLog } from './databaseAuditLogger';
import { adminLateCheckInOverride } from '../../utils/bookingLifecycle';
import { InternalTicket } from '../types/internal';
import { isQuickJobTicket } from '../../utils/workshopBays';
import { stageName } from '../../utils/serviceStages';

/**
 * Workshop ticket actions shared by the Queue and other console screens,
 * so both screens behave exactly the same.
 */

// Nothing was updated: the ticket changed in the meantime, or this account may not edit it
const RLS_WRITE_ERROR =
  "This ticket could not be saved. It may have just changed, or your account can't edit it. Refresh and try again.";

export function isPendingOnlineBooking(t: { status: string; notes?: string | null }): boolean {
  return t.status === 'PENDING_CONFIRMATION' || Boolean(t.notes && t.notes.includes('[BOOKING:PENDING_CONFIRMATION]'));
}

/**
 * True when an online booking's motorcycle is not at the shop yet (pending approval,
 * scheduled for a later date, or confirmed but not checked in). Such units must be
 * checked in before they can be put on a bay.
 */
export function isAwaitingArrival(t: {
  status: string;
  notes?: string | null;
  dropoff_date?: string | null;
  is_walk_in?: boolean;
}): boolean {
  if (t.is_walk_in) return false;
  if (isPendingOnlineBooking(t)) return true;
  if (t.notes && (t.notes.includes('[CHECKED_IN') || t.notes.includes('[LATE_CHECKIN_OVERRIDE'))) return false;
  if (t.notes?.includes('[BOOKING:PENDING_DROPOFF]')) return true;
  return Boolean(t.dropoff_date && t.dropoff_date > todayDateString());
}

function todayDateString(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Accepts an online booking. The motorcycle isn't at the shop yet, so every accepted booking
 * waits for its drop-off: Upcoming, or Arriving today when it is booked for today.
 * Staff then check it in when the rider arrives.
 */
export async function acceptOnlineBooking(
  ticket: InternalTicket,
  actor: string
): Promise<{ success: boolean; error?: string }> {
  let cleanedNotes = (ticket.notes || '').replace('[BOOKING:PENDING_CONFIRMATION]', '').trim();

  if (!cleanedNotes.includes('[BOOKING:PENDING_DROPOFF]')) {
    cleanedNotes = cleanedNotes ? `${cleanedNotes} [BOOKING:PENDING_DROPOFF]` : '[BOOKING:PENDING_DROPOFF]';
  }

  const updates = {
    status: 'IN_PROGRESS',
    stage: 1,
    notes: cleanedNotes,
  };

  const { data, error } = await db()
    .from('service_tickets')
    .update(updates)
    .eq('id', ticket.id)
    .select('id, ticket_code');

  if (error) return { success: false, error: error.message };
  if (!data || data.length === 0) return { success: false, error: RLS_WRITE_ERROR };

  await recordAuditLog({
    ticketCode: ticket.ticket_code,
    action: 'BOOKING_CONFIRMED',
    actor,
    details: ticket.dropoff_date
      ? `Online booking accepted for drop-off on ${ticket.dropoff_date}.`
      : 'Online booking accepted.',
    previousValue: ticket.status,
    newValue: 'IN_PROGRESS',
  });

  broadcastTicketSync({ id: ticket.id, ticket_code: ticket.ticket_code, ...updates });
  return { success: true };
}

/**
 * Moves a motorcycle on a bay to the next repair stage (2 → 3 → 4 → 5).
 * Stage 5 is "ready for pickup": the rider is told, and the release happens later at the counter.
 */
/** The one next step for a motorcycle in the shop, the same in the Workshop and in Queue search results */
export type FloorStep =
  | { kind: 'assign'; label: string }
  | { kind: 'advance'; label: string; stage: number }
  | { kind: 'release'; label: string };

export function nextFloorStep(ticket: { stage: number; assigned_bay?: string | null }): FloorStep {
  if (ticket.stage <= 1) return { kind: 'assign', label: 'Assign workstation' };
  // Quick job: Repair, then straight to Ready (no Testing)
  if (isQuickJobTicket(ticket) && ticket.stage < 5) return { kind: 'advance', label: 'Mark ready', stage: 5 };
  if (ticket.stage < 4) return { kind: 'advance', label: `Move to ${stageName(ticket.stage + 1)}`, stage: ticket.stage + 1 };
  if (ticket.stage === 4) return { kind: 'advance', label: 'Mark ready', stage: 5 };
  return { kind: 'release', label: 'Release' };
}

export async function advanceTicketStage(
  ticket: InternalTicket,
  nextStage: number,
  actor: string
): Promise<{ success: boolean; error?: string }> {
  const updates = {
    stage: nextStage,
    status: nextStage === 5 ? 'READY_FOR_PICKUP' : 'IN_PROGRESS',
  };

  const { data, error } = await db()
    .from('service_tickets')
    .update(updates)
    .eq('id', ticket.id)
    .select('id, ticket_code');

  if (error) return { success: false, error: error.message };
  if (!data || data.length === 0) return { success: false, error: RLS_WRITE_ERROR };

  await recordAuditLog({
    ticketCode: ticket.ticket_code,
    action: 'STAGE_ADVANCE',
    actor,
    details: `Stage advanced from Stage ${ticket.stage} to Stage ${nextStage}`,
    previousValue: `Stage ${ticket.stage}`,
    newValue: `Stage ${nextStage}`,
  });

  broadcastTicketSync({ id: ticket.id, ticket_code: ticket.ticket_code, ...updates });
  return { success: true };
}

/**
 * A rider who missed the booking arrived anyway: the motorcycle comes back to the shop.
 */
export async function lateCheckIn(
  ticket: InternalTicket,
  actor: string
): Promise<{ success: boolean; error?: string }> {
  const result = await adminLateCheckInOverride(ticket.id, actor);
  if (!result.success) return result;

  await recordAuditLog({
    ticketCode: ticket.ticket_code,
    action: 'LATE_CHECKIN_OVERRIDE',
    actor,
    details: 'Staff performed manual arrival override for late motorcycle.',
    previousValue: ticket.status,
    newValue: 'IN_PROGRESS',
  });
  return { success: true };
}

/**
 * Declines a pending online booking, or cancels/voids any other ticket, with a reason.
 */
export async function cancelOrDeclineTicket(
  ticket: InternalTicket,
  reason: string,
  actor: string
): Promise<{ success: boolean; error?: string }> {
  const cleanReason = reason.trim();
  if (!cleanReason) return { success: false, error: 'Please specify a cancellation reason.' };

  const isPending = isPendingOnlineBooking(ticket);
  const updates = {
    status: 'CANCELLED',
    cancellation_reason: cleanReason,
    cancelled_by: actor,
    cancelled_at: new Date().toISOString(),
    notes: (ticket.notes || '').replace('[BOOKING:PENDING_CONFIRMATION]', '').trim(),
  };

  const { data, error } = await db()
    .from('service_tickets')
    .update(updates)
    .eq('id', ticket.id)
    .select('id, ticket_code');

  if (error) return { success: false, error: error.message };
  if (!data || data.length === 0) return { success: false, error: RLS_WRITE_ERROR };

  await recordAuditLog({
    ticketCode: ticket.ticket_code,
    action: isPending ? 'BOOKING_DECLINED' : 'TICKET_CANCELLED',
    actor,
    details: isPending
      ? `Online booking declined. Reason: ${cleanReason}`
      : `Ticket cancelled and voided. Reason: ${cleanReason}`,
    previousValue: ticket.status,
    newValue: 'CANCELLED',
  });

  // Tell the rider in their chat why the booking was declined (best effort; the ticket is already saved)
  if (isPending && ticket.user_id) {
    try {
      await db().from('messages').insert({
        user_id: ticket.user_id,
        sender_role: 'staff',
        message: `Sorry, we could not accept your booking ${ticket.ticket_code}. Reason: ${cleanReason}. You can book another day anytime.`,
      });
    } catch {
      // ignore: the reason is also shown in the rider's Service History
    }
  }

  broadcastTicketSync({ id: ticket.id, ticket_code: ticket.ticket_code, ...updates });
  return { success: true };
}
