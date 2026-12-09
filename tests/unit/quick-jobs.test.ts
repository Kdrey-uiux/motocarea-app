// Quick jobs (an hour or less, no lift) and the one-tap check-in placement
import { describe, expect, it } from 'vitest';
import { BASE_MOTORCYCLE_SERVICES, QUICK_JOB_MAX_MINS, isQuickService, otherServiceText } from '../../src/utils/serviceCatalog';
import { bayDisplay, isQuickJobTicket, QUICK_JOB_BAY } from '../../src/utils/workshopBays';
import { occupiesBay } from '../../src/internal/utils/bays';
import { placeOnFloor, needsReadyTime, NO_READY_TIME } from '../../src/internal/utils/floorPlacement';
import { QUICK_JOB_STAGES, riderStagesFor, riderStepOf, STAGE_NAMES } from '../../src/utils/serviceStages';

const catalog = BASE_MOTORCYCLE_SERVICES;
const hours = { openMinute: 8 * 60, closeMinute: 17 * 60 };
// Wednesday Dec 9, 2026, 10:00 AM Philippine time
const now = Date.UTC(2026, 11, 9, 2, 0);

describe('Which services are quick jobs', () => {
  it('is an hour or less in total, with no lift', () => {
    expect(QUICK_JOB_MAX_MINS).toBe(60);
    expect(isQuickService('Change Oil', catalog)).toBe(true);
  });

  it('adds up the services, so two short ones can go over the hour', () => {
    // Change Oil 20 + Change Brake Pad & Shoe 45 = 65 minutes
    expect(isQuickService('Change Oil, Change Brake Pad & Shoe', catalog)).toBe(false);
    expect(isQuickService('Change Oil, Check-up / Diagnose', catalog)).toBe(true);
  });

  it('is not a quick job when it needs a lift, takes long, or is not on the list', () => {
    expect(isQuickService('Change Mags Bearing', catalog)).toBe(false); // 60 min but needs a lift
    expect(isQuickService('CVT Cleaning', catalog)).toBe(false); // 90 min
    expect(isQuickService(otherServiceText('Seat cover'), catalog)).toBe(false);
    expect(isQuickService('Paint job', catalog)).toBe(false);
    expect(isQuickService('', catalog)).toBe(false);
  });

  it("follows the owner's minutes and lift setting", () => {
    expect(isQuickService('CVT Cleaning', [{ name: 'CVT Cleaning', durationMins: 45, needsWorkstation: false }])).toBe(true);
    expect(isQuickService('Change Oil', [{ name: 'Change Oil', durationMins: 20, needsWorkstation: true }])).toBe(false);
  });
});

describe('Quick jobs on the floor', () => {
  it('are not on a workstation, and show as "Quick job"', () => {
    const quick = { status: 'IN_PROGRESS', stage: 3, assigned_bay: QUICK_JOB_BAY };
    expect(isQuickJobTicket(quick)).toBe(true);
    expect(occupiesBay(quick)).toBe(false);
    expect(bayDisplay(QUICK_JOB_BAY)).toBe('Quick job');
    expect(occupiesBay({ status: 'IN_PROGRESS', stage: 2, assigned_bay: 'Bay 01' })).toBe(true);
  });

  it('skip Inspection and Testing: the rider sees 3 steps', () => {
    expect(QUICK_JOB_STAGES).toEqual([1, 3, 5]);
    expect(riderStagesFor(true).map((s) => s.name)).toEqual([STAGE_NAMES[0], STAGE_NAMES[2], STAGE_NAMES[4]]);
    expect(riderStagesFor(false)).toHaveLength(5);
    expect(riderStepOf(3, true)).toEqual({ step: 2, total: 3 });
    expect(riderStepOf(5, true)).toEqual({ step: 3, total: 3 });
    expect(riderStepOf(3, false)).toEqual({ step: 3, total: 5 });
  });
});

describe('Where a checked-in motorcycle goes', () => {
  const ticket = (service: string, estimated_pickup?: string) => ({ id: 't1', service_type: service, estimated_pickup });

  it('puts a quick job on the quick jobs list at Repair, with a ready time', () => {
    expect(placeOnFloor(ticket('Change Oil'), [], 3, {}, now, hours)).toEqual({
      assigned_bay: QUICK_JOB_BAY,
      stage: 3,
      estimated_pickup: 'Dec 9, 10:30 AM',
    });
  });

  it('puts other jobs on the first free workstation at Inspection, skipping busy and maintenance ones', () => {
    const floor = [{ id: 'x', status: 'IN_PROGRESS', stage: 3, assigned_bay: 'Bay 01' }];
    expect(placeOnFloor(ticket('CVT Cleaning'), floor, 3, { 'bay-2': true }, now, hours)).toEqual({
      assigned_bay: 'Bay 03',
      stage: 2,
      estimated_pickup: 'Dec 9, 11:30 AM',
    });
  });

  it('leaves it waiting at Check-in when every workstation is taken', () => {
    const floor = [1, 2, 3].map((n) => ({ id: `x${n}`, status: 'IN_PROGRESS', stage: 2, assigned_bay: `Bay 0${n}` }));
    expect(placeOnFloor(ticket('CVT Cleaning'), floor, 3, {}, now, hours)).toBeNull();
    // A quick job does not need a workstation, so it still goes on
    expect(placeOnFloor(ticket('Change Oil'), floor, 3, {}, now, hours)?.assigned_bay).toBe(QUICK_JOB_BAY);
  });

  it('keeps a ready time the shop already set', () => {
    expect(placeOnFloor(ticket('Change Oil', 'Dec 10, 3:00 PM'), [], 3, {}, now, hours)).not.toHaveProperty('estimated_pickup');
    expect(needsReadyTime(NO_READY_TIME[0])).toBe(true);
    expect(needsReadyTime('')).toBe(true);
    expect(needsReadyTime('Dec 10, 3:00 PM')).toBe(false);
  });
});

describe("The rider's Workstation line", () => {
  it('says "Not needed" for a quick job, even before check-in', async () => {
    const { riderWorkstationText } = await import('../../src/utils/workshopBays');
    expect(riderWorkstationText({ service_type: 'Change Oil', assigned_bay: null })).toBe('Not needed');
    expect(riderWorkstationText({ service_type: 'Change Oil', assigned_bay: QUICK_JOB_BAY })).toBe('Not needed');
    expect(riderWorkstationText({ service_type: 'CVT Cleaning', assigned_bay: null })).toBe('Not yet');
    expect(riderWorkstationText({ service_type: 'CVT Cleaning', assigned_bay: 'Bay 02' })).toBe('Workstation 02');
    // Staff put a quick service on a workstation anyway: show it
    expect(riderWorkstationText({ service_type: 'Change Oil', assigned_bay: 'Bay 01' })).toBe('Workstation 01');
  });
});

describe('Chat auto-reply for quick jobs (migration 41)', () => {
  it('uses the same quick job marker and 3 steps, and keeps every other line of migration 34', async () => {
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const read = (name: string) =>
      readFileSync(path.resolve(__dirname, '../../supabase/migrations', name), 'utf8').replace(/\r\n/g, '\n');
    const fn = (text: string) => {
      const start = text.indexOf('CREATE OR REPLACE FUNCTION public.auto_reply_to_rider()');
      return text.slice(start, text.indexOf('$$ LANGUAGE plpgsql', start));
    };
    const m41 = fn(read('41_quick_job_chat_reply.sql'));
    expect(m41).toContain(`btrim(COALESCE(t.assigned_bay, '')) = '${QUICK_JOB_BAY}'`);
    expect(m41).toContain("' of 3: '");
    const added = m41.slice(m41.indexOf("        ELSIF topic = 'status' AND"), m41.indexOf("        ELSIF topic = 'status' THEN"));
    expect(m41.replace(added, '')).toBe(fn(read('34_smarter_chat_replies.sql')));
  });
});
