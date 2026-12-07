/**
 * The 5 repair stages, named the same way the customer sees them
 * (customer dashboard and tracking page), so staff and riders talk about the same steps.
 */
export const SERVICE_STAGES = [
  { step: 1, name: 'Intake', staffHint: 'Checked in, needs a bay' },
  { step: 2, name: 'Inspect', staffHint: 'Diagnosing on the lift' },
  { step: 3, name: 'Service', staffHint: 'Repair work' },
  { step: 4, name: 'Test', staffHint: 'Quality & road test' },
  { step: 5, name: 'Ready', staffHint: 'Waiting for pickup' },
] as const;

export function stageName(step: number): string {
  return SERVICE_STAGES.find((s) => s.step === step)?.name ?? `Stage ${step}`;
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
    name: 'Check-in',
    summary: 'We receive your motorcycle',
    desc: "We note your motorcycle's details and odometer, then bring it to a bay.",
  },
  {
    step: 2,
    name: 'Inspection',
    summary: 'We check what needs fixing',
    desc: 'The mechanic checks your motorcycle and the problem you told us about. If extra parts are needed, we ask you first.',
  },
  {
    step: 3,
    name: 'Repair',
    summary: 'We do the work',
    desc: 'The mechanic does the service you booked and any repairs you approved.',
  },
  {
    step: 4,
    name: 'Testing',
    summary: 'We test it',
    desc: 'We start it up and test it to make sure everything works.',
  },
  {
    step: 5,
    name: 'Ready',
    summary: 'Ready for pickup',
    desc: 'Your motorcycle is ready. Pick it up at the counter and pay in cash there.',
  },
] as const;

export function riderStageName(step: number): string {
  return RIDER_STAGES.find((s) => s.step === step)?.name ?? 'Check-in';
}
