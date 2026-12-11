import { openMinutesBetween, type OpenHours } from '../../utils/shopHours';

/** One row of ticket_stage_events: the moment a job started a stage (written by the database) */
export interface StageEvent {
  ticket_id: string;
  stage: number;
  started_at: string;
}

export interface StageTimes {
  /** Open-hours minutes spent in each stage (1–5); a stage visited twice is added up */
  minutesByStage: Record<number, number>;
  /** Open-hours minutes in the stage the job is in now (null when there is no record yet) */
  currentMinutes: number | null;
  /** Open-hours minutes since the job's first recorded stage */
  totalMinutes: number;
}

/**
 * How long a job has been in each stage, counting only the shop's open hours
 * (so the timer stops at closing time, on Sundays and on closed days without anyone pressing anything).
 */
export function stageTimes(events: StageEvent[], currentStage: number, now: number, hours: OpenHours): StageTimes {
  const sorted = [...events].sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
  const minutesByStage: Record<number, number> = {};
  let currentMinutes: number | null = null;
  let totalMinutes = 0;

  sorted.forEach((event, i) => {
    const start = Date.parse(event.started_at);
    const end = i + 1 < sorted.length ? Date.parse(sorted[i + 1].started_at) : now;
    const minutes = openMinutesBetween(start, end, hours);
    minutesByStage[event.stage] = (minutesByStage[event.stage] ?? 0) + minutes;
    totalMinutes += minutes;
    if (i === sorted.length - 1 && event.stage === currentStage) currentMinutes = minutes;
  });

  return { minutesByStage, currentMinutes, totalMinutes };
}

/** 0:45, 2:05, 12:30 (hours:minutes) */
export function formatStageTime(minutes: number): string {
  const safe = Math.max(0, Math.floor(minutes));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

/** A stage this long (open-hours minutes) is shown in amber so the shop sees where work is slow */
export const SLOW_STAGE_MINUTES = 120;
