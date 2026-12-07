// Bays stage timer: counts only the shop's open hours (Philippine time), pauses at closing and on Sundays
import { describe, expect, it } from 'vitest';
import { parseOpenHours, isShopOpenAt, openMinutesBetween, DEFAULT_OPEN_HOURS } from '../../src/utils/shopHours';
import { stageTimes, formatStageTime } from '../../src/internal/utils/stageTimer';

// Philippine time helper: ph('2026-12-08 09:30') -> UTC ms
const ph = (s: string) => Date.parse(`${s.replace(' ', 'T')}:00+08:00`);
const hours = DEFAULT_OPEN_HOURS; // 8:00 AM – 8:00 PM

describe('shop open hours', () => {
  it('reads the hours text from Website content', () => {
    expect(parseOpenHours('8:00 AM – 8:00 PM')).toEqual({ openMinute: 480, closeMinute: 1200 });
    expect(parseOpenHours('7:30 am - 6 pm')).toEqual({ openMinute: 450, closeMinute: 1080 });
    expect(parseOpenHours('12:00 PM – 9:00 PM')).toEqual({ openMinute: 720, closeMinute: 1260 });
  });

  it('falls back to 8 AM – 8 PM when it cannot read the text', () => {
    expect(parseOpenHours('')).toEqual(hours);
    expect(parseOpenHours('Open daily')).toEqual(hours);
    expect(parseOpenHours('8:00 PM – 8:00 AM')).toEqual(hours);
  });

  it('knows when the shop is open (closed at night and on Sundays)', () => {
    expect(isShopOpenAt(ph('2026-12-08 09:00'), hours)).toBe(true); // Tuesday morning
    expect(isShopOpenAt(ph('2026-12-08 07:59'), hours)).toBe(false);
    expect(isShopOpenAt(ph('2026-12-08 20:00'), hours)).toBe(false); // closing time
    expect(isShopOpenAt(ph('2026-12-13 10:00'), hours)).toBe(false); // Sunday
  });

  it('counts only open minutes', () => {
    expect(openMinutesBetween(ph('2026-12-08 09:00'), ph('2026-12-08 10:30'), hours)).toBe(90);
    // 7 PM to 9 AM next day: 1 hour before closing + 1 hour after opening
    expect(openMinutesBetween(ph('2026-12-08 19:00'), ph('2026-12-09 09:00'), hours)).toBe(120);
    // Saturday 7 PM to Monday 9 AM: Sunday is skipped
    expect(openMinutesBetween(ph('2026-12-12 19:00'), ph('2026-12-14 09:00'), hours)).toBe(120);
    expect(openMinutesBetween(ph('2026-12-08 21:00'), ph('2026-12-08 23:00'), hours)).toBe(0);
  });
});

describe('stage times on a bay', () => {
  const ev = (stage: number, at: string) => ({ ticket_id: 't1', stage, started_at: new Date(ph(at)).toISOString() });

  it('adds up time per stage and keeps counting the current one', () => {
    const events = [ev(1, '2026-12-08 09:00'), ev(2, '2026-12-08 09:15'), ev(3, '2026-12-08 10:00')];
    const t = stageTimes(events, 3, ph('2026-12-08 11:30'), hours);
    expect(t.minutesByStage).toEqual({ 1: 15, 2: 45, 3: 90 });
    expect(t.currentMinutes).toBe(90);
    expect(t.totalMinutes).toBe(150);
  });

  it('pauses overnight: a job left in Repair at closing does not count the night', () => {
    const events = [ev(3, '2026-12-08 19:00')];
    const t = stageTimes(events, 3, ph('2026-12-09 08:30'), hours);
    expect(t.currentMinutes).toBe(90); // 60 before closing + 30 after opening
  });

  it('a stage visited twice is added up', () => {
    const events = [ev(3, '2026-12-08 09:00'), ev(4, '2026-12-08 10:00'), ev(3, '2026-12-08 10:30')];
    const t = stageTimes(events, 3, ph('2026-12-08 11:00'), hours);
    expect(t.minutesByStage[3]).toBe(90);
    expect(t.minutesByStage[4]).toBe(30);
  });

  it('formats as hours:minutes', () => {
    expect(formatStageTime(5)).toBe('0:05');
    expect(formatStageTime(125)).toBe('2:05');
  });
});
