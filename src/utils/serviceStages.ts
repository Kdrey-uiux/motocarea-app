/**
 * The 5 repair stage names, written once. Staff screens, the rider dashboard,
 * the tracking page and the homepage all use these exact words.
 */
export const STAGE_NAMES = ['Check-in', 'Inspection', 'Repair', 'Testing', 'Ready'] as const;

/** The stages as staff see them (same names as the rider, plus a short hint) */
export const SERVICE_STAGES = [
  { step: 1, name: STAGE_NAMES[0], staffHint: 'Checked in, needs a workstation' },
  { step: 2, name: STAGE_NAMES[1], staffHint: 'Diagnosing on the lift' },
  { step: 3, name: STAGE_NAMES[2], staffHint: 'Repair work' },
  { step: 4, name: STAGE_NAMES[3], staffHint: 'Quality & road test' },
  { step: 5, name: STAGE_NAMES[4], staffHint: 'Waiting for pickup' },
] as const;

/** Name of a stage (1–5); out-of-range values are clamped */
export function stageName(step: number): string {
  return STAGE_NAMES[Math.min(Math.max(Math.round(step) || 1, 1), 5) - 1];
}

/** Badge colors per stage, shared by the queue cards and table */
export const STAGE_BADGE_CLASS: Record<number, string> = {
  1: 'bg-blue-50 text-blue-800 border-blue-200',
  2: 'bg-amber-50 text-amber-800 border-amber-200',
  3: 'bg-orange-50 text-orange-800 border-orange-200',
  4: 'bg-purple-50 text-purple-800 border-purple-200',
  5: 'bg-emerald-50 text-emerald-800 border-emerald-200',
};

/** The same 5 stages as the rider sees them (dashboard, tracking page, notifications) */
export const RIDER_STAGES = [
  {
    step: 1,
    name: STAGE_NAMES[0],
    summary: 'We receive your motorcycle',
    desc: 'We take your motorcycle, write down its details and mileage, and give it a spot in the shop.',
  },
  {
    step: 2,
    name: STAGE_NAMES[1],
    summary: 'We check what needs fixing',
    desc: 'A mechanic looks at the problem you told us about. If it needs extra parts, we ask you before buying them.',
  },
  {
    step: 3,
    name: STAGE_NAMES[2],
    summary: 'We do the work',
    desc: 'The mechanic does the service you booked, plus any repairs you said yes to.',
  },
  {
    step: 4,
    name: STAGE_NAMES[3],
    summary: 'We test it',
    desc: 'We start it and take it for a short test ride to make sure everything works.',
  },
  {
    step: 5,
    name: STAGE_NAMES[4],
    summary: 'Ready for pickup',
    desc: 'All done. Pick it up at the counter and pay in cash there.',
  },
] as const;

/** Same as stageName (kept so rider files read clearly) */
export const riderStageName = stageName;

/**
 * Quick jobs (an hour or less, no lift) skip Inspection and Testing: the mechanic knows the job.
 * Staff move them 1 → 3 → 5, and the rider sees 3 steps instead of 5.
 */
export const QUICK_JOB_STAGES: readonly number[] = [1, 3, 5];

/** The steps the rider sees for a ticket */
export function riderStagesFor(quick: boolean) {
  return quick ? RIDER_STAGES.filter((s) => QUICK_JOB_STAGES.includes(s.step)) : RIDER_STAGES;
}

/** "Step N of total" for a stage, counting only the steps the rider sees */
export function riderStepOf(stage: number, quick: boolean): { step: number; total: number } {
  const steps = riderStagesFor(quick);
  return { step: Math.max(1, steps.filter((s) => s.step <= stage).length), total: steps.length };
}
