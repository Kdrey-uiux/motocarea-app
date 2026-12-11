import { db, supabase } from './supabase';

/**
 * Verified maintenance record (migration 42): the paper a rider can show when selling a motorcycle.
 * The rider only requests it; the shop checks the motorcycle and its OR/CR, then prints and stamps it.
 * The QR code on the paper opens /verify/<record number>, so a buyer can check it is not edited.
 * It never holds the owner's name, number or email, the mechanic, ticket codes or prices.
 */

/** Printed as "Verified by …" (the shop agreed to the use of its name on Dec 2026) */
export const VERIFIED_SHOP_NAME = 'Garahe Motoworks';

export const RECORD_DISCLAIMER =
  'This covers only the services done at this shop. It does not certify the overall condition of the motorcycle.';

export interface MaintenanceRecord {
  /** e.g. "MR-7F3A9C21D0" */
  record_no: string;
  model: string;
  plate_number: string;
  year_model: string | null;
  odometer_km: number;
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

/** "12,345 km" -> 12345; null when it is not a usable reading */
export function parseOdometer(input: string): number | null {
  const digits = input.replace(/[^0-9]/g, '');
  const km = Number(digits);
  return digits && km >= 1 && km <= 999999 ? km : null;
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

/** Shop: make (or correct) the record of a request. The database picks the services itself. */
export async function issueMaintenanceRecord(params: {
  ownerId: string;
  requestId: string;
  motorcycleId: string;
  model: string;
  plate: string;
  year: string;
  odometerKm: number;
}): Promise<{ record?: MaintenanceRecord; error?: string }> {
  const { data, error } = await db().rpc('issue_maintenance_record', {
    p_owner_id: params.ownerId,
    p_request_id: params.requestId,
    p_motorcycle_id: params.motorcycleId,
    p_model: params.model.trim(),
    p_plate: params.plate.trim().toUpperCase(),
    p_year: params.year.trim(),
    p_odometer_km: params.odometerKm,
  });
  if (error) {
    return {
      error:
        error.code === FUNCTION_NOT_FOUND
          ? 'The database is not updated yet. Run migration 42 in Supabase first.'
          : error.message || 'Could not make the record. Please try again.',
    };
  }
  return { record: data as MaintenanceRecord };
}
