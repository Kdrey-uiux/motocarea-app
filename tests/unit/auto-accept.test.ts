// Bookings accepted right away (migration 40) and the ready time set when a motorcycle goes on a workstation
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  BASE_MOTORCYCLE_SERVICES,
  SHOP_REVIEW_SERVICES,
  needsShopReview,
  otherServiceText,
} from '../../src/utils/serviceCatalog';
import { addOpenMinutes, roundUpToQuarter } from '../../src/utils/shopHours';

const sql = readFileSync(path.resolve(__dirname, '../../supabase/migrations/40_auto_accept_bookings.sql'), 'utf8').replace(/\r\n/g, '\n');
const catalog = BASE_MOTORCYCLE_SERVICES;

describe('Which bookings are accepted right away', () => {
  it('accepts quick and usual services right away', () => {
    expect(needsShopReview('Change Oil', catalog)).toBe(false);
    expect(needsShopReview('CVT Cleaning, Change Brake Pad & Shoe', catalog)).toBe(false);
  });

  it('lets the shop check overhauls, Something else, and services it does not know', () => {
    expect(needsShopReview('Engine Overhaul', catalog)).toBe(true);
    expect(needsShopReview('Change Oil, Top Overhaul / Refresh', catalog)).toBe(true);
    expect(needsShopReview(otherServiceText('Air filter cleaning'), catalog)).toBe(true);
    expect(needsShopReview('Something else', catalog)).toBe(true);
    expect(needsShopReview('Paint job', catalog)).toBe(true);
    expect(needsShopReview('', catalog)).toBe(true);
  });

  it("follows the owner's choice per service", () => {
    expect(needsShopReview('Change Oil', [{ name: 'Change Oil', autoAccept: false }])).toBe(true);
    expect(needsShopReview('Engine Overhaul', [{ name: 'Engine Overhaul', autoAccept: true }])).toBe(false);
    // A service the owner added is known, so it is accepted unless they say otherwise
    expect(needsShopReview('Seat cover', [{ id: 'Seat cover', name: 'Seat cover' }])).toBe(false);
  });

  it('uses the same list and rule in the database', () => {
    const list = sql.match(/i\.name IN \(([^)]*)\) THEN true END/);
    expect(list && [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(SHOP_REVIEW_SERVICES);
    expect(sql).toContain("WHERE i.name = 'Something else'");
    expect(sql).toContain("left(i.name, 16) = 'Something else: '");
    expect("Something else: ".length).toBe(16);
    expect(sql).toContain("replace(NEW.notes, '[BOOKING:PENDING_CONFIRMATION]', '[BOOKING:PENDING_DROPOFF]')");
    expect(sql).toContain("'auto_accept', public.booking_auto_accept_on()");
  });

  it('keeps every rule of the booking guard from migration 39', () => {
    const m39 = readFileSync(path.resolve(__dirname, '../../supabase/migrations/39_booking_by_work_time.sql'), 'utf8');
    const body = (raw: string) => {
      const text = raw.replace(/\r\n/g, '\n');
      const start = text.indexOf('CREATE OR REPLACE FUNCTION public.guard_customer_ticket_changes()');
      return text.slice(start, text.indexOf('$$ LANGUAGE plpgsql', start));
    };
    const before = body(m39);
    const after = body(sql);
    const added = after.slice(after.indexOf('  -- Auto-accept (migration 40)'), after.lastIndexOf('  RETURN NEW;'));
    expect(after.replace(added, '')).toBe(before);
  });
});

describe('Ready time when a motorcycle goes on a workstation', () => {
  const hours = { openMinute: 8 * 60, closeMinute: 17 * 60 };
  // Philippine time (UTC+8) as a timestamp
  const ph = (y: number, m: number, d: number, h: number, min = 0) => Date.UTC(y, m - 1, d, h - 8, min);

  it('adds the work time within the same day', () => {
    expect(addOpenMinutes(ph(2026, 12, 9, 10), 90, hours)).toBe(ph(2026, 12, 9, 11, 30));
  });

  it('continues the next open day after closing, skipping Sunday', () => {
    // Saturday 4 PM + 2 hrs: 1 hr on Saturday, 1 hr on Monday from 8 AM
    expect(addOpenMinutes(ph(2026, 12, 12, 16), 120, hours)).toBe(ph(2026, 12, 14, 9));
  });

  it('starts at opening when the shop is not open yet', () => {
    expect(addOpenMinutes(ph(2026, 12, 9, 6), 20, hours)).toBe(ph(2026, 12, 9, 8, 20));
  });

  it('rounds up to the next quarter hour', () => {
    expect(roundUpToQuarter(ph(2026, 12, 9, 14, 7))).toBe(ph(2026, 12, 9, 14, 15));
    expect(roundUpToQuarter(ph(2026, 12, 9, 14, 30))).toBe(ph(2026, 12, 9, 14, 30));
  });
});
