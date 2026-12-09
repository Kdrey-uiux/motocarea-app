import { useSyncExternalStore } from 'react';
import { readSharedSetting, reloadSharedSetting, saveSharedSetting, SHARED_SETTINGS } from '../lib/sharedSettings';
import { getSharedServiceCatalog, isQuickService } from './serviceCatalog';

/**
 * Number of service bays on the workshop floor. The owner sets it on the Bays page;
 * it is stored in app_settings ('workshop_bays', migration 15) and reaches every device live.
 * Jobs that need a lift use workstation time, so more bays let more of them be booked a day
 * (utils/workshopCapacity.ts).
 * Bays 01–03 are the shop's fixed bays and can't be removed; only added bays (04+) can.
 */
export const MIN_BAYS = 3;
export const MAX_BAYS = 12;
export const DEFAULT_BAYS = 3;

const clamp = (n: number) => Math.min(MAX_BAYS, Math.max(MIN_BAYS, Math.round(n)));

/** Current bay count (cached copy of the shared setting; 3 until it loads) */
export function getBayCount(): number {
  const saved = readSharedSetting<{ count?: unknown } | null>(SHARED_SETTINGS.workshopBays, null);
  const count = Number(saved?.count);
  return Number.isFinite(count) && count > 0 ? clamp(count) : DEFAULT_BAYS;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(SHARED_SETTINGS.workshopBays.event, onChange);
  return () => window.removeEventListener(SHARED_SETTINGS.workshopBays.event, onChange);
}

/** Bay count that updates live when the owner adds or removes a bay */
export function useBayCount(): number {
  return useSyncExternalStore(subscribe, getBayCount, () => DEFAULT_BAYS);
}

/** "Bay 01", "Bay 02", ... (the label stored on tickets) */
export function bayLabel(num: number): string {
  return `Bay ${String(num).padStart(2, '0')}`;
}

/**
 * Stored in assigned_bay for a quick job: worked on off the workstations, so it never takes one.
 * bayDisplay shows it as is ("Quick job").
 */
export const QUICK_JOB_BAY = 'Quick job';

/** Is this ticket a quick job (3 steps: Check-in, Repair, Ready)? */
export function isQuickJobTicket(t: { assigned_bay?: string | null }): boolean {
  return (t.assigned_bay || '').trim() === QUICK_JOB_BAY;
}

/** What a bay is called on screen. Tickets still store "Bay 01" (bayLabel), so old data keeps working. */
export const BAY_WORD = 'Workstation';

/** "Workstation 01": the on-screen name of bay number num */
export function bayName(num: number): string {
  return `${BAY_WORD} ${String(num).padStart(2, '0')}`;
}

/** On-screen name of a ticket's stored bay ("Bay 01" → "Workstation 01"); null when none is set yet */
export function bayDisplay(stored?: string | null): string | null {
  const value = (stored || '').trim();
  if (!value || value === 'Bay Assignment Pending') return null;
  const match = value.match(/(\d+)/);
  return match ? bayName(parseInt(match[1], 10)) : value;
}

/**
 * The rider's "Workstation" line: the workstation once it is on one, "Not needed" for a quick job
 * (it never gets one, even before check-in), otherwise "Not yet".
 */
export function riderWorkstationText(t: { assigned_bay?: string | null; service_type?: string | null }): string {
  if (!isQuickJobTicket(t)) {
    const bay = bayDisplay(t.assigned_bay);
    if (bay) return bay;
  }
  return isQuickJobTicket(t) || isQuickService(t.service_type, getSharedServiceCatalog()) ? 'Not needed' : 'Not yet';
}

/** The workshop's bays, numbered 1..count (id = stored label, name = on-screen name) */
export function bayList(count: number): { id: string; num: number; name: string }[] {
  return Array.from({ length: count }, (_, i) => ({ id: bayLabel(i + 1), num: i + 1, name: bayName(i + 1) }));
}

/**
 * Saves a new bay count (owner only; the database refuses anyone else).
 * On failure the stored value is loaded again so screens don't show the refused count.
 */
export async function saveBayCount(count: number, actorName?: string): Promise<{ success: boolean; error?: string }> {
  const next = clamp(count);
  const result = await saveSharedSetting(SHARED_SETTINGS.workshopBays, { count: next }, actorName);
  if (!result.success) await reloadSharedSetting(SHARED_SETTINGS.workshopBays);
  return result;
}
