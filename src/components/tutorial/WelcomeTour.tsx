import { createPortal } from 'react-dom';
import { ScrollLock } from '../../hooks/useLockBodyScroll';
import MotoCareLogo from '../brand/MotoCareLogo';
import { GUIDE_PARTS } from '../../lib/guideSignals';

const SHELL = 'fixed inset-0 z-[75] bg-black/60 flex items-end sm:items-center justify-center sm:p-4';
const CARD =
  'modal-surface bg-white w-full sm:max-w-md rounded-t-[1.75rem] sm:rounded-[1.75rem] shadow-2xl max-h-[calc(100dvh-1rem)] overflow-y-auto tour-in';
const PRIMARY =
  'w-full h-12 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold shadow-sm shadow-orange-500/30 transition active:scale-[0.98] cursor-pointer';

/** One short line under each part of the tour, same order as GUIDE_PARTS */
const PART_NOTES = [
  'Practice only. Nothing is sent to the shop.',
  'See each step of the work as it happens.',
];

/**
 * First thing a new rider sees: who we are, what the guide will show, then Start or Skip.
 * So the spotlight never starts out of nowhere.
 */
export function WelcomeModal({ firstName, onStart, onSkip }: { firstName: string; onStart: () => void; onSkip: () => void }) {
  return createPortal(
    <div className={SHELL} role="dialog" aria-modal="true" aria-labelledby="welcome-title" aria-describedby="welcome-text">
      <ScrollLock />
      <div className={CARD}>
        <div className="bg-gradient-to-b from-orange-50 to-transparent px-6 sm:px-8 pt-8 pb-2 text-center">
          <MotoCareLogo className="h-11 w-auto text-slate-900 mx-auto" />
          <h2 id="welcome-title" className="mt-5 text-2xl font-extrabold tracking-tight text-slate-900">
            Hi {firstName}, welcome to <span className="text-orange-500">MotoCare</span>!
          </h2>
          <p id="welcome-text" className="mt-1.5 text-sm text-slate-500">
            Book, track and message the shop in one place.
          </p>
        </div>

        <div className="px-6 sm:px-8 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          <div className="flex items-baseline justify-between">
            <p className="text-sm font-bold text-slate-900">Quick tour</p>
            <p className="text-xs text-slate-400">About 1 minute</p>
          </div>

          <ol className="mt-4">
            {GUIDE_PARTS.map((part, i) => (
              <li key={part} className="relative flex gap-3.5 pb-4 last:pb-0">
                {i < GUIDE_PARTS.length - 1 && (
                  <span aria-hidden className="absolute left-[13px] top-8 bottom-1 w-px bg-slate-200" />
                )}
                <span className="w-7 h-7 rounded-full border border-orange-200 bg-orange-50 text-orange-600 text-xs font-bold flex items-center justify-center shrink-0">
                  {i + 1}
                </span>
                <div className="pt-0.5 min-w-0">
                  <p className="text-sm font-semibold text-slate-900 leading-tight">{part}</p>
                  <p className="mt-0.5 text-xs text-slate-500">{PART_NOTES[i]}</p>
                </div>
              </li>
            ))}
          </ol>

          <p className="mt-5 text-xs text-slate-500 text-center">
            You&apos;ll tap the real buttons as we go. You can exit anytime.
          </p>

          <button type="button" autoFocus onClick={onStart} className={`mt-3 ${PRIMARY}`}>
            Start the tour
          </button>
          <button
            type="button"
            onClick={onSkip}
            className="mt-1.5 w-full h-10 rounded-full text-sm font-semibold text-slate-500 hover:text-slate-800 transition cursor-pointer"
          >
            Skip for now
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** End of the guide: book for real now, or later; and where to see the guide again */
export function AllSetModal({
  booked,
  needsBike = false,
  onBook,
  onClose,
}: {
  booked: boolean;
  /** No motorcycle saved yet: the next thing to do is add one (a booking needs it) */
  needsBike?: boolean;
  onBook: () => void;
  onClose: () => void;
}) {
  return createPortal(
    <div className={SHELL} role="dialog" aria-modal="true" aria-labelledby="allset-title" aria-describedby="allset-text">
      <ScrollLock />
      <div className={`${CARD} text-center`}>
        <div className="bg-gradient-to-b from-orange-50 to-transparent px-6 sm:px-8 pt-8 pb-2">
          <MotoCareLogo className="h-9 w-auto text-slate-900 mx-auto" />
          <h2 id="allset-title" className="mt-5 text-2xl font-extrabold tracking-tight text-slate-900">
            You&apos;re all set!
          </h2>
        </div>
        <div className="px-6 sm:px-8 pt-2 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          <p id="allset-text" className="text-sm text-slate-500 leading-relaxed">
            {needsBike ? (
              <>
                One last thing: add your motorcycle. You only do this once, and every booking needs it.{' '}
              </>
            ) : booked ? (
              'Your booking is in. We emailed you the details. '
            ) : (
              <>
                Ready when you are: book for real from{' '}
                <strong className="font-semibold text-slate-700">Book Service</strong> in the menu.{' '}
              </>
            )}
            To see this tour again, tap <strong className="font-semibold text-slate-700">Guide</strong> (the book icon)
            at the top.
          </p>
          {needsBike ? (
            <button type="button" autoFocus onClick={onClose} className={`mt-6 ${PRIMARY}`}>
              Add your motorcycle
            </button>
          ) : booked ? (
            <button type="button" autoFocus onClick={onClose} className={`mt-6 ${PRIMARY}`}>
              Got it
            </button>
          ) : (
            <>
              <button type="button" autoFocus onClick={onBook} className={`mt-6 ${PRIMARY}`}>
                Book a service now
              </button>
              <button
                type="button"
                onClick={onClose}
                className="mt-1.5 w-full h-10 rounded-full text-sm font-semibold text-slate-500 hover:text-slate-800 transition cursor-pointer"
              >
                Maybe later
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
