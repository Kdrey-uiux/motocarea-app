/**
 * What the rider has really done, for the interactive guide (SpotlightTour). The guide waits on
 * these instead of a Next button: e.g. it moves on once a motorcycle is saved or a service is picked.
 * The dashboard and Book Service report here; nothing is saved anywhere.
 */
/** The three parts of the guide: listed on the welcome screen, and named in each step ("Step 1 of 3 · ...") */
export const GUIDE_PARTS = ['Add your motorcycle', 'Book a service', 'Follow your repair'] as const;

export interface GuideState {
  /** The rider has at least one motorcycle */
  hasBike: boolean;
  /** Dashboard page that is open ('overview', 'book', ...) */
  tab: string;
  /** Book Service step (1 what, 2 when, 3 check) */
  bookStep: number;
  /** Services picked in Book Service */
  services: number;
  /** Drop-off day picked (YYYY-MM-DD) or '' */
  date: string;
  /** A booking was just sent */
  booked: boolean;
}

let state: GuideState = { hasBike: false, tab: 'overview', bookStep: 1, services: 0, date: '', booked: false };
const listeners = new Set<() => void>();

export function reportGuide(next: Partial<GuideState>) {
  const merged = { ...state, ...next };
  if ((Object.keys(merged) as (keyof GuideState)[]).every((k) => merged[k] === state[k])) return;
  state = merged;
  listeners.forEach((fn) => fn());
}

export function readGuide(): GuideState {
  return state;
}

export function subscribeGuide(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** The guide's Back button asks Book Service to show one of its steps again */
const bookStepListeners = new Set<(step: number) => void>();
export function requestBookStep(step: number) {
  bookStepListeners.forEach((fn) => fn(step));
}
export function onBookStepRequest(fn: (step: number) => void): () => void {
  bookStepListeners.add(fn);
  return () => {
    bookStepListeners.delete(fn);
  };
}
