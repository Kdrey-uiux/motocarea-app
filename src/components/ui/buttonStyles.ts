/**
 * The two button looks used on rider pages, so every button matches and clearly looks
 * like something to tap:
 * - BTN_PRIMARY: the one main action (solid orange)
 * - BTN_SECONDARY: everything else (white, grey border, a small shadow that grows on hover)
 */
/** White button look (also used where a button needs its own size) */
export const SECONDARY_LOOK =
  'bg-white border border-slate-300 text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.08),0_2px_6px_-2px_rgba(15,23,42,0.12)] hover:border-slate-400 hover:shadow-[0_2px_4px_rgba(15,23,42,0.08),0_6px_14px_-4px_rgba(15,23,42,0.18)]';

const BASE =
  'inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-full text-sm font-semibold whitespace-nowrap shrink-0 transition active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

export const BTN_PRIMARY = `${BASE} bg-orange-500 hover:bg-orange-600 text-white shadow-md shadow-orange-500/25`;
export const BTN_SECONDARY = `${BASE} ${SECONDARY_LOOK}`;

/** Smaller white button for tight spots (e.g. next to a title on phones) */
export const BTN_SECONDARY_SM = `inline-flex items-center justify-center gap-1 h-8 px-3 sm:h-10 sm:px-4 rounded-full text-[13px] sm:text-sm font-semibold whitespace-nowrap shrink-0 transition active:scale-95 cursor-pointer ${SECONDARY_LOOK}`;
