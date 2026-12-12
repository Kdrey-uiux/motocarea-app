// Verified maintenance record: what it may show, who can ask for one, and the numbers on it
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hasOpenRecordRequest, recordEligibleBikes } from '../../src/lib/hardcopyService';
import { normalizeRecordNo, recordDate, recordSummary } from '../../src/lib/maintenanceRecord';
import { isRealPlate } from '../../src/lib/riderMotorcycles';

const sql = readFileSync('supabase/migrations/42_verified_maintenance_record.sql', 'utf8');
const bike = { model: 'Honda Click 125', plate_number: 'ND 45821' };

describe('maintenance record', () => {
  it('reads a typed or scanned record number', () => {
    expect(normalizeRecordNo('mr-7f3a9c21d0')).toBe('MR-7F3A9C21D0');
    expect(normalizeRecordNo(' 7F3A9 C21D0 ')).toBe('MR-7F3A9C21D0');
    expect(normalizeRecordNo('--')).toBe('');
  });


  it('sums up the services, whatever their order', () => {
    const s = recordSummary({
      services: [
        { date: '2026-11-20', service: 'CVT Cleaning' },
        { date: '2026-03-02', service: 'Change Oil' },
      ],
    });
    expect(s).toEqual({ visits: 2, first: 'Mar 2, 2026', last: 'Nov 20, 2026' });
    expect(recordDate('2026-12-31')).toBe('Dec 31, 2026');
  });

  it('can be asked only for a motorcycle with a Released service', () => {
    const bikes = recordEligibleBikes([
      { status: 'CANCELLED', motorcycle_id: 'a', motorcycles: bike },
      { status: 'COMPLETED', motorcycle_id: 'b', motorcycles: bike },
      { status: 'COMPLETED', motorcycle_id: 'b', motorcycles: bike },
      { status: 'COMPLETED', motorcycle_id: null, motorcycles: bike },
    ]);
    expect(bikes.map((b) => b.id)).toEqual(['b']);
  });

  it('allows one open request per motorcycle', () => {
    const b = { id: 'b', ...bike };
    expect(hasOpenRecordRequest(b, [])).toBe(false);
    expect(hasOpenRecordRequest(b, [{ motorcycleId: 'b', plateNumber: 'x', status: 'PENDING' }])).toBe(true);
    expect(hasOpenRecordRequest(b, [{ motorcycleId: 'b', plateNumber: 'x', status: 'CLAIMED' }])).toBe(false);
    expect(hasOpenRecordRequest(b, [{ plateNumber: 'ND 45821', status: 'READY_FOR_PICKUP' }])).toBe(true);
  });

  it('a placeholder plate is not a real one', () => {
    expect(isRealPlate('ND 45821')).toBe(true);
    expect(isRealPlate('TEMP')).toBe(false);
  });

  it('the public page never returns personal details', () => {
    const publicFn = sql.slice(
      sql.indexOf('FUNCTION public.get_maintenance_record'),
      sql.indexOf('REVOKE EXECUTE ON FUNCTION public.issue')
    );
    expect(publicFn.length).toBeGreaterThan(100);
    expect(publicFn).not.toMatch(/owner_id|issued_by|request_id|full_name|phone|email|mechanic|ticket_code|estimate/);
  });

  it('migration 48: the shop just prints the requested motorcycle (no odometer, no editing)', () => {
    const simple = readFileSync('supabase/migrations/48_simple_maintenance_record.sql', 'utf8');
    expect(simple).toMatch(/issue_maintenance_record\(\s*p_owner_id UUID,\s*p_request_id TEXT,\s*p_motorcycle_id UUID\s*\)/);
    expect(simple).toMatch(/IF NOT public\.is_workshop_user\(\)/);
    expect(simple).toMatch(/WHERE id = p_motorcycle_id AND user_id = p_owner_id/);
    expect(simple).not.toMatch(/UPDATE public\.motorcycles/);
  });

  it('only the shop can make a record', () => {
    expect(sql).toMatch(/issue_maintenance_record[\s\S]*IF NOT public\.is_workshop_user\(\)/);
    expect(sql).toMatch(/REVOKE ALL ON public\.maintenance_records FROM authenticated/);
  });
});
