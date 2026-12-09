import { getSharedServiceCatalog, isQuickService, ticketWork } from '../../utils/serviceCatalog';
import { addOpenMinutes, OpenHours, roundUpToQuarter } from '../../utils/shopHours';
import { bayLabel, QUICK_JOB_BAY } from '../../utils/workshopBays';
import { normalizeBayNumber, occupiesBay } from './bays';

/**
 * Where a motorcycle goes when it is checked in, worked out by the system (one tap for staff):
 *   - quick job: off the workstations, straight to Repair (it skips Inspection and Testing)
 *   - other jobs: the first free workstation, starting with Inspection
 *   - no free workstation: it stays at Check-in, waiting in the Workshop
 * Each placement also sets the rider's "ready around" time, unless the shop already set one.
 */

/** What the rider sees until the shop sets a time */
export const NO_READY_TIME = ['To be assessed upon arrival', 'Evaluating unit...'];

/** "Dec 9, 2:30 PM": the same format as the Ready by choices */
export function readyText(ms: number): string {
  return new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** Now + the services' usual time, in open hours only, rounded up to the quarter hour */
export function readyAround(serviceType: string | null | undefined, nowMs: number, hours: OpenHours): string {
  const minutes = ticketWork(serviceType, getSharedServiceCatalog()).work;
  return readyText(roundUpToQuarter(addOpenMinutes(nowMs, minutes, hours)));
}

/** The ticket has no ready time from the shop yet */
export function needsReadyTime(estimatedPickup?: string | null): boolean {
  const value = (estimatedPickup || '').trim();
  return !value || NO_READY_TIME.includes(value);
}

export interface FloorPlacement {
  assigned_bay: string;
  stage: number;
  estimated_pickup?: string;
}

/**
 * The placement for a checked-in motorcycle, or null when every workstation is taken.
 * maintenance: workstations switched to maintenance ({ "bay-3": true }).
 */
export function placeOnFloor(
  ticket: { id: string; service_type?: string | null; estimated_pickup?: string | null },
  allTickets: { id: string; status: string; stage?: number | null; assigned_bay?: string | null }[],
  bayCount: number,
  maintenance: Record<string, boolean>,
  nowMs: number,
  hours: OpenHours
): FloorPlacement | null {
  const readyTime = needsReadyTime(ticket.estimated_pickup) ? { estimated_pickup: readyAround(ticket.service_type, nowMs, hours) } : {};

  if (isQuickService(ticket.service_type, getSharedServiceCatalog())) {
    return { assigned_bay: QUICK_JOB_BAY, stage: 3, ...readyTime };
  }

  const taken = new Set(
    allTickets.filter((t) => t.id !== ticket.id && occupiesBay(t)).map((t) => normalizeBayNumber(t.assigned_bay))
  );
  for (let num = 1; num <= bayCount; num++) {
    if (!taken.has(num) && !maintenance[`bay-${num}`]) {
      return { assigned_bay: bayLabel(num), stage: 2, ...readyTime };
    }
  }
  return null;
}
