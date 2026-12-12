import { db, supabase } from './supabase';
import { SHOP_DISPLAY_NAME } from '../utils/shopInfo';

/**
 * Verified maintenance record (migration 42): the paper a rider can show when selling a motorcycle.
 * The rider requests it for one motorcycle; the shop prints it (migration 48: no odometer, no OR/CR check),
 * signs and stamps it, and the rider picks it up at the shop.
 * The QR code on the paper opens /verify/<record number>, so a buyer can check it is not edited.
 * It never holds the owner's name, number or email, the mechanic, ticket codes or prices.
 */

/** Printed as "Verified by …" (the shop agreed to the use of its name on Dec 2026) */
export const VERIFIED_SHOP_NAME = SHOP_DISPLAY_NAME;

export const RECORD_DISCLAIMER =
  'This covers only the services done at this shop. It does not certify the overall condition of the motorcycle.';

export interface MaintenanceRecord {
  /** e.g. "MR-7F3A9C21D0" */
  record_no: string;
  model: string;
  plate_number: string;
  year_model: string | null;
  /** Only on records printed before migration 48 */
  odometer_km: number | null;
  /** Released services, oldest first */
  services: { date: string; service: string }[];
  issued_at: string;
}

/** A motorcycle in the rider's account, as the shop sees it when making the record */
export interface RecordMotorcycle {
  id: string;
  model: string;
  plate_number: string;
  year_model: string | null;
}

const FUNCTION_NOT_FOUND = 'PGRST202';

/** "mr 7f3a9 c21d0" -> "MR-7F3A9C21D0" ("" when nothing was typed) */
export function normalizeRecordNo(input: string): string {
  const clean = input.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^MR/, '');
  return clean ? `MR-${clean}` : '';
}

/** "2026-12-08" or a timestamp -> "Dec 8, 2026" (Philippine time) */
export function recordDate(value: string): string {
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00+08:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric' });
}

/** Visits and first / last service, for the top of the record */
export function recordSummary(record: Pick<MaintenanceRecord, 'services'>) {
  const days = [...new Set(record.services.map((s) => s.date))].sort();
  return {
    visits: record.services.length,
    first: days.length ? recordDate(days[0]) : '—',
    last: days.length ? recordDate(days[days.length - 1]) : '—',
  };
}

/** The address inside the QR code */
export function recordVerifyUrl(recordNo: string): string {
  const site = (import.meta.env.VITE_SITE_URL || window.location.origin).replace(/\/$/, '');
  return `${site}/verify/${recordNo}`;
}

/** Public check page: the record, or null when there is none */
export async function fetchMaintenanceRecord(recordNo: string): Promise<MaintenanceRecord | null> {
  const { data, error } = await supabase.rpc('get_maintenance_record', { p_record_no: recordNo });
  if (error) throw error;
  return (data as MaintenanceRecord | null) || null;
}

/** Shop: the record already printed for a request (null when there is none yet) */
export async function fetchRecordForRequest(ownerId: string, requestId: string): Promise<MaintenanceRecord | null> {
  const { data, error } = await db()
    .from('maintenance_records')
    .select('record_no, model, plate_number, year_model, odometer_km, services, issued_at')
    .eq('owner_id', ownerId)
    .eq('request_id', requestId)
    .maybeSingle();
  if (error) throw error;
  return (data as MaintenanceRecord | null) || null;
}

/** Shop: which of these requests already have a printed record (keys are "ownerId:requestId") */
export async function fetchPrintedRequestKeys(requests: { userId: string; id: string }[]): Promise<Set<string>> {
  if (requests.length === 0) return new Set();
  const { data, error } = await db()
    .from('maintenance_records')
    .select('owner_id, request_id')
    .in('request_id', [...new Set(requests.map((r) => r.id))]);
  if (error) throw error;
  return new Set(((data || []) as { owner_id: string; request_id: string }[]).map((r) => `${r.owner_id}:${r.request_id}`));
}

/** Shop: the rider's motorcycles */
export async function fetchRecordMotorcycles(ownerId: string): Promise<RecordMotorcycle[]> {
  const { data, error } = await db()
    .from('motorcycles')
    .select('id, model, plate_number, year_model')
    .eq('user_id', ownerId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []) as RecordMotorcycle[];
}

/** Shop: the rider's motorcycle a request is for (older requests have no id, so the plate decides) */
export async function findRequestMotorcycle(request: {
  userId: string;
  motorcycleId?: string;
  plateNumber: string;
}): Promise<RecordMotorcycle | null> {
  const bikes = await fetchRecordMotorcycles(request.userId);
  const plate = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return (
    bikes.find((b) => b.id === request.motorcycleId) ??
    bikes.find((b) => plate(b.plate_number) === plate(request.plateNumber)) ??
    null
  );
}

/**
 * Shop: make the record of a request (printing again keeps the same record number).
 * The database takes the model, plate, year and services from the rider's motorcycle itself.
 */
export async function issueMaintenanceRecord(params: {
  ownerId: string;
  requestId: string;
  motorcycleId: string;
}): Promise<{ record?: MaintenanceRecord; error?: string }> {
  const { data, error } = await db().rpc('issue_maintenance_record', {
    p_owner_id: params.ownerId,
    p_request_id: params.requestId,
    p_motorcycle_id: params.motorcycleId,
  });
  if (error) {
    return {
      error:
        error.code === FUNCTION_NOT_FOUND
          ? 'The database is not updated yet. Run migration 48 in Supabase first.'
          : error.message || 'Could not make the record. Please try again.',
    };
  }
  return { record: data as MaintenanceRecord };
}
