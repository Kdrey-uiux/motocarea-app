import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { GUIDE_PARTS, readGuide, requestBookStep, subscribeGuide, type GuideState } from '../../lib/guideSignals';

interface Target {
  selector: string;
  /** Said instead of the step's body when this target is the one highlighted (phone menu) */
  body?: string;
}

interface TourStep {
  /** Which of the three parts (GUIDE_PARTS) this step belongs to: 0, 1 or 2 */
  part: number;
  /** First one that is on screen wins (sidebar on big screens; menu on phones) */
  targets: Target[];
  title: string;
  /** What to do. Names of buttons go in **bold**, so the rider can find them on screen. */
  body: string;
  /** The rider uses the highlighted part (taps, types). No Continue until it is done. */
  action?: boolean;
  /** Moves on by itself once this becomes true while the step is open */
  done?: (s: GuideState) => boolean;
  /** Already true when the step opens: skip it (e.g. a rider who already has a motorcycle) */
  skipIfDone?: boolean;
  /** Open this dashboard page first (needed when coming back with Back) */
  tab?: string;
  /** Book Service step this part is on (1 what, 2 when, 3 check); Back takes the form there too */
  formStep?: number;
  /** A button the rider must tap that may sit outside the highlighted part (the page's Next bar on
   *  phones): it stays tappable and the panel never covers it */
  keepClear?: string;
}

/** Six steps, one per screen. The rider taps the real buttons; only the last two are look-only. */
const STEPS: TourStep[] = [
  {
    part: 0,
    targets: [{ selector: '#tour-bike-form' }],
    title: 'Add your motorcycle',
    body: 'Type the model and plate number, then tap **Save motorcycle**.',
    action: true,
    done: (s) => s.hasBike,
    skipIfDone: true,
  },
  {
    part: 1,
    targets: [
      { selector: '#tour-nav-book' },
      { selector: '#tour-drawer-book' },
      { selector: '#tour-menu-button', body: 'Tap the **menu button** at the top, then **Book Service**.' },
    ],
    title: 'Open Book Service',
    body: 'Tap **Book Service** in the menu.',
    action: true,
    done: (s) => s.tab === 'book',
    skipIfDone: true,
  },
  {
    part: 1,
    targets: [{ selector: '#tour-booking-packages' }],
    tab: 'book',
    formStep: 1,
    title: 'Pick a service',
    body: 'Tap the service your motorcycle needs, then tap **Next**. Not sure what’s wrong? Pick **Check-up / Diagnose**.',
    action: true,
    done: (s) => s.bookStep > 1,
    keepClear: '#book-next-1',
  },
  {
    part: 1,
    targets: [{ selector: '#book-step-2' }],
    tab: 'book',
    formStep: 2,
    title: 'Pick a day and time',
    body: 'Tap a day on the calendar and the time you’ll arrive, then tap **Next**.',
    action: true,
    done: (s) => s.bookStep > 2,
    keepClear: '#book-next-2',
  },
  {
    part: 1,
    targets: [{ selector: '#book-summary' }],
    tab: 'book',
    formStep: 3,
    title: 'Check your booking',
    body: 'This is your booking: service, motorcycle and drop-off. In a real booking you tap **Confirm booking**. This is practice, so nothing is sent.',
  },
  {
    part: 2,
    targets: [{ selector: '#tour-active-tracker' }],
    tab: 'overview',
    title: 'Follow your repair',
    body: 'Once the shop checks in your motorcycle, this shows where it is: Check-in, Inspection, Repair, Testing, then Ready. It updates on its own.',
  },
];

/** Space between the highlighted part and its outline */
const PAD = 12;
/** Space around the panel */
const EDGE = 12;
/** Half the panel's width on bigger screens (it is 560px wide) */
const PANEL_HALF = 280;

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
  radius: number;
}

function isShown(el: Element): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return false;
  // The phone menu slides off screen instead of hiding
  if (rect.right <= 0 || rect.left >= window.innerWidth) return false;
  const style = window.getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none';
}

function findTarget(step: TourStep): { el: HTMLElement; index: number } | null {
  for (let i = 0; i < step.targets.length; i++) {
    const el = document.querySelector(step.targets[i].selector);
    if (el && isShown(el)) return { el, index: i };
  }
  return null;
}

function measure(el: HTMLElement, pad = PAD): Box {
  const rect = el.getBoundingClientRect();
  const radius = parseFloat(window.getComputedStyle(el).borderTopLeftRadius) || 12;
  return {
    top: rect.top - pad,
    left: rect.left - pad,
    width: rect.width + pad * 2,
    height: rect.height + pad * 2,
    radius: Math.min(radius + pad, 32),
  };
}

function sameBox(a: Box | null, b: Box | null) {
  if (!a || !b) return a === b;
  return (
    Math.round(a.top) === Math.round(b.top) &&
    Math.round(a.left) === Math.round(b.left) &&
    Math.round(a.width) === Math.round(b.width) &&
    Math.round(a.height) === Math.round(b.height)
  );
}

function overlaps(a: Box, b: { top: number; bottom: number; left: number; right: number }) {
  return a.top < b.bottom && a.top + a.height > b.top && a.left < b.right && a.left + a.width > b.left;
}

function edges(b: Box) {
  return { top: b.top, bottom: b.top + b.height, left: b.left, right: b.left + b.width };
}

/** One box around both (so two holes that touch never cancel each other out) */
function union(a: Box, b: Box): Box {
  const top = Math.min(a.top, b.top);
  const left = Math.min(a.left, b.left);
  return {
    top,
    left,
    width: Math.max(a.left + a.width, b.left + b.width) - left,
    height: Math.max(a.top + a.height, b.top + b.height) - top,
    radius: Math.min(a.radius, b.radius),
  };
}

function roundedRect(b: Box) {
  const { top: y, left: x, width: w, height: h } = b;
  const r = Math.max(0, Math.min(b.radius, w / 2, h / 2));
  return (
    `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}` +
    `A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}` +
    `V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`
  );
}

/** The whole screen minus rounded holes (for clip-path, even-odd; the holes never overlap) */
function holePath(holes: Box[], vw: number, vh: number) {
  return `path(evenodd, "M0 0H${vw}V${vh}H0Z ${holes.map(roundedRect).join(' ')}")`;
}

function reducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** Replays the short orange ring on a part (see .tour-nudge in theme.css) */
function playNudge(el: HTMLElement | null) {
  if (!el) return;
  el.classList.remove('tour-nudge');
  void el.offsetWidth; // restart the animation
  el.classList.add('tour-nudge');
}

/** The step text, with the names of buttons in bold */
function StepText({ text }: { text: string }) {
  return (
    <>
      {text.split('**').map((piece, i) =>
        i % 2 === 1 ? (
          <strong key={i} className="font-bold text-slate-900">
            {piece}
          </strong>
        ) : (
          <Fragment key={i}>{piece}</Fragment>
        )
      )}
    </>
  );
}

interface SpotlightTourProps {
  isOpen: boolean;
  /** finished: the last step was reached (Done); false when exited */
  onClose: (finished: boolean) => void;
  /** For steps that show another dashboard page */
  onTabChange: (tab: string) => void;
}

/**
 * The guide, learn-by-doing: each step highlights one real part of the app. On action steps the
 * rider uses it (saves the motorcycle, taps Book Service, picks a service...) and the guide moves on
 * by itself; look-only steps have Continue. The text and every button live in one panel that is
 * always at the bottom of the screen, so the rider always looks in the same place. Tapping outside
 * the highlight flashes it (or Continue), to show where to tap.
 */
export default function SpotlightTour({ isOpen, onClose, onTabChange }: SpotlightTourProps) {
  const [stepIdx, setStepIdx] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [clearBox, setClearBox] = useState<Box | null>(null);
  const [targetIndex, setTargetIndex] = useState(0);
  /** The highlighted part is in a popup, so it can't be scrolled out from under the panel */
  const [inPopup, setInPopup] = useState(false);
  /** False while the page moves to the next part */
  const [settled, setSettled] = useState(false);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1024,
    height: typeof window !== 'undefined' ? window.innerHeight : 768,
  }));
  const [panelHeight, setPanelHeight] = useState(180);

  const panelRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const outlineRef = useRef<HTMLDivElement>(null);

  const step = STEPS[Math.min(stepIdx, STEPS.length - 1)];
  const isLast = stepIdx === STEPS.length - 1;

  const close = useCallback(
    (finished: boolean) => {
      setStepIdx(0);
      setSettled(false);
      setBox(null);
      setClearBox(null);
      onClose(finished);
    },
    [onClose]
  );

  /** Came to this step with Back: don't skip ahead by itself just because it is already done */
  const cameBackRef = useRef(false);
  const advance = useCallback(() => {
    if (isLast) return close(true);
    cameBackRef.current = false;
    setSettled(false);
    setStepIdx((i) => i + 1);
  }, [isLast, close]);
  const goBack = useCallback(() => {
    if (stepIdx === 0) return;
    cameBackRef.current = true;
    setSettled(false);
    setStepIdx((i) => i - 1);
  }, [stepIdx]);
  // What the rider has done so far; an action step that is already done (after Back) gets Continue
  const guide = useSyncExternalStore(subscribeGuide, readGuide);
  const alreadyDone = Boolean(step.done?.(guide));

  // A new step: open its page if it has one, wait for its part, scroll it above the panel
  useEffect(() => {
    if (!isOpen) return;
    if (step.tab) onTabChange(step.tab);
    let cancelled = false;
    let tries = 0;
    let timer: number | undefined;
    const look = () => {
      if (cancelled) return;
      // Book Service may still be loading after a page change: ask again until it is on that step
      if (step.formStep && readGuide().bookStep !== step.formStep) requestBookStep(step.formStep);
      const found = findTarget(step);
      if (!found) {
        // Still loading: try again for a few seconds
        if (tries++ < 80) timer = window.setTimeout(look, 50);
        else setSettled(true); // the panel then offers Continue so the rider is never stuck
        return;
      }
      const rect = found.el.getBoundingClientRect();
      const header = document.querySelector('#tour-header-bar')?.getBoundingClientRect();
      const fixed =
        window.getComputedStyle(found.el).position === 'fixed' || found.el.closest('aside, header, [role="dialog"]');
      const room = (header?.bottom ?? 0) + 24;
      const panelTop = window.innerHeight - (panelRef.current?.offsetHeight ?? 180) - EDGE * 2;
      const behavior = reducedMotion() ? 'auto' : 'smooth';
      if (!fixed) {
        if (rect.height > panelTop - room) {
          // Taller than the free space: its top goes just under the header; the rider scrolls the rest
          if (Math.abs(rect.top - room) > 24) {
            found.el.style.scrollMarginTop = `${room}px`;
            found.el.scrollIntoView({ behavior, block: 'start' });
            window.setTimeout(() => (found.el.style.scrollMarginTop = ''), 600);
          }
        } else if (rect.top < room || rect.bottom > panelTop) {
          // Fits: put it in the middle of the free space above the panel
          window.scrollBy({ top: rect.top - (room + (panelTop - room - rect.height) / 2), behavior });
        }
      }
      timer = window.setTimeout(() => !cancelled && setSettled(true), reducedMotion() ? 0 : 350);
    };
    look();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [isOpen, stepIdx]); // eslint-disable-line react-hooks/exhaustive-deps

  // Follow the highlighted part every frame. The target is looked up again each time, so it
  // switches by itself (e.g. menu button → the menu's Book Service once the menu opens).
  useEffect(() => {
    if (!isOpen) return;
    let frame = 0;
    const tick = () => {
      const found = findTarget(step);
      setTargetIndex((prev) => (found && found.index !== prev ? found.index : prev));
      const next = found ? measure(found.el) : null;
      setBox((prev) => (sameBox(prev, next) ? prev : next));
      const popup = Boolean(found?.el.closest('[role="dialog"]'));
      setInPopup((prev) => (prev === popup ? prev : popup));
      const keep = step.keepClear ? document.querySelector(step.keepClear) : null;
      const nextClear = keep && isShown(keep) ? measure(keep, 6) : null;
      setClearBox((prev) => (sameBox(prev, nextClear) ? prev : nextClear));
      setViewport((prev) =>
        prev.width === window.innerWidth && prev.height === window.innerHeight
          ? prev
          : { width: window.innerWidth, height: window.innerHeight }
      );
      const h = panelRef.current?.offsetHeight;
      if (h) setPanelHeight((prev) => (prev === h ? prev : h));
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen, step]);

  // Action steps move on by themselves once the rider has done the thing. After Back, a step
  // that is already done waits for Continue (or for the rider to do it again).
  useEffect(() => {
    if (!isOpen || !step.done) return;
    let wasDone = step.done(readGuide());
    if (wasDone && step.skipIfDone && !cameBackRef.current) {
      advance();
      return;
    }
    return subscribeGuide(() => {
      const nowDone = Boolean(step.done?.(readGuide()));
      if (nowDone && !wasDone) {
        cameBackRef.current = false;
        advance();
        return;
      }
      wasDone = nowDone;
    });
  }, [isOpen, step, advance]);

  // Look-only steps: the page can't be scrolled away from the highlight (the guide scrolls it).
  // Action steps can scroll, e.g. the long service list.
  useEffect(() => {
    if (!isOpen || step.action) return;
    const stop = (e: Event) => e.preventDefault();
    window.addEventListener('wheel', stop, { passive: false });
    window.addEventListener('touchmove', stop, { passive: false });
    return () => {
      window.removeEventListener('wheel', stop);
      window.removeEventListener('touchmove', stop);
    };
  }, [isOpen, step.action]);

  // Extra room at the bottom of the page, so any part can be scrolled above the panel
  useEffect(() => {
    if (!isOpen) return;
    const before = document.body.style.paddingBottom;
    document.body.style.paddingBottom = `${panelHeight + EDGE * 3}px`;
    return () => {
      document.body.style.paddingBottom = before;
    };
  }, [isOpen, panelHeight]);

  // Esc exits the guide
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, close]);

  const shown = settled ? box : null;
  const showContinue = isLast || !step.action || alreadyDone || (settled && !box);

  useEffect(() => {
    if (isOpen && settled && showContinue) nextRef.current?.focus({ preventScroll: true });
  }, [isOpen, settled, showContinue, stepIdx]);

  if (!isOpen) return null;

  // The panel is always at the bottom. Two exceptions on small screens: a button the rider must
  // tap is stuck to the bottom right under it (Book Service's Next bar on phones), so the panel
  // sits just above that button; or a popup would be covered (Add your motorcycle on phones), so
  // the panel goes to the top for that step.
  const panelHalf = viewport.width >= 640 ? PANEL_HALF : viewport.width / 2 - EDGE;
  const panelZone = {
    top: viewport.height - panelHeight - EDGE,
    bottom: viewport.height,
    left: viewport.width / 2 - panelHalf,
    right: viewport.width / 2 + panelHalf,
  };
  const keep = settled ? clearBox : null;
  const panelBottom = keep && overlaps(keep, panelZone) ? viewport.height - keep.top + 8 : EDGE;
  const panelAtTop = Boolean(shown && inPopup && overlaps(shown, panelZone));

  // The highlighted part and the button it needs are both left undimmed (one hole if they touch)
  const holes = shown && keep ? (overlaps(keep, edges(shown)) ? [union(shown, keep)] : [shown, keep]) : shown ? [shown] : [];
  const clip = holePath(holes, viewport.width, viewport.height);
  const fade = reducedMotion() ? '' : 'transition-opacity duration-200';
  const body = step.targets[targetIndex]?.body ?? step.body;
  // "Continue", not "Next", so it is never mixed up with the page's own Next buttons
  const nextLabel = isLast ? 'Done' : 'Continue';
  // Back: to the step before, but never back to "Add your motorcycle" or "Open Book Service"
  // (they are already done, and the page is already there)
  const canGoBack = stepIdx > 0 && !STEPS[stepIdx - 1].skipIfDone;
  // A tap outside the highlight: flash what should be tapped instead
  const nudge = () => playNudge(showContinue ? nextRef.current : outlineRef.current);

  // At the end of <body>, above every popup (e.g. the Add your motorcycle popup)
  return createPortal(
    // pointer-events-none on the wrapper: on action steps the highlighted part underneath is used
    <div
      className="fixed inset-0 z-[70] select-none pointer-events-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tour-title"
      aria-describedby="tour-body"
    >
      {/* Dim and lightly blur everything except the highlighted part (and the button it needs).
          The holes let taps through; the rest of the page can't be tapped. */}
      <div
        aria-hidden="true"
        className="fixed inset-0 backdrop-blur-[2px] pointer-events-auto"
        style={{ clipPath: clip, WebkitClipPath: clip, backgroundColor: 'rgba(0, 0, 0, 0.68)' }}
        onClick={(e) => {
          e.stopPropagation();
          nudge();
        }}
      />

      {/* Look-only steps: the highlighted part can't be tapped either */}
      {!step.action && (
        <div
          className="fixed inset-0 pointer-events-auto"
          onClick={(e) => {
            e.stopPropagation();
            nudge();
          }}
        />
      )}

      {/* Orange outline around the highlighted part, with a soft pulsing glow */}
      {shown && (
        <>
          <div
            aria-hidden="true"
            className="fixed shadow-[0_0_0_8px_rgba(249,115,22,0.45),0_0_36px_10px_rgba(249,115,22,0.45)] motion-safe:animate-pulse"
            style={{ top: shown.top, left: shown.left, width: shown.width, height: shown.height, borderRadius: shown.radius }}
          />
          <div
            ref={outlineRef}
            aria-hidden="true"
            className="fixed border-[3px] border-orange-500 shadow-[0_0_0_2px_rgba(255,255,255,0.95)]"
            style={{ top: shown.top, left: shown.left, width: shown.width, height: shown.height, borderRadius: shown.radius }}
          />
        </>
      )}

      {/* One panel, always in the same place: progress, what to do, then Back / Continue.
          White in dark mode too, so it reads the same everywhere. */}
      <div
        ref={panelRef}
        className={`force-light fixed inset-x-3 sm:inset-x-auto sm:left-[calc(50%-280px)] sm:w-[560px] pointer-events-auto bg-white border border-slate-200 rounded-2xl shadow-[0_12px_40px_-8px_rgba(0,0,0,0.6)] tour-in ${
          panelBottom === EDGE && !panelAtTop ? 'mb-[env(safe-area-inset-bottom)]' : ''
        }`}
        style={panelAtTop ? { top: EDGE } : { bottom: panelBottom }}
      >
        <div className="px-5 pt-4">
          {/* Progress: one bar per step */}
          <div className="flex gap-1" aria-hidden="true">
            {STEPS.map((s, i) => (
              <span
                key={s.title}
                className={`h-1.5 flex-1 rounded-full transition-colors duration-300 ${
                  i <= stepIdx ? 'bg-orange-500' : 'bg-slate-200'
                }`}
              />
            ))}
          </div>

          <div className="mt-3 flex items-center justify-between gap-3">
            <p className="text-xs font-semibold">
              <span className="text-orange-600">{GUIDE_PARTS[step.part]}</span>
              <span className="text-slate-400">
                {' '}
                · {stepIdx + 1} of {STEPS.length}
              </span>
            </p>
            <button
              type="button"
              onClick={() => close(false)}
              className="-my-2 -mr-2.5 h-9 px-2.5 rounded-lg text-xs font-semibold text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-orange-500"
            >
              Exit tour
            </button>
          </div>

          <div aria-live="polite" className={`${fade} ${settled ? 'opacity-100' : 'opacity-0'}`}>
            <h2 id="tour-title" className="mt-1 text-lg font-extrabold text-slate-900 leading-snug">
              {step.title}
            </h2>
            <p id="tour-body" className="mt-1 text-[15px] text-slate-600 leading-relaxed">
              <StepText text={body} />
            </p>
          </div>
        </div>

        {canGoBack || showContinue ? (
          <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 px-3 py-3">
            {canGoBack ? (
              <button
                type="button"
                onClick={goBack}
                disabled={!settled}
                className="h-11 px-5 rounded-xl border border-slate-300 text-sm font-semibold text-slate-800 hover:bg-slate-100 transition cursor-pointer disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-orange-500"
              >
                Back
              </button>
            ) : (
              <span aria-hidden="true" />
            )}
            {showContinue && (
              <button
                ref={nextRef}
                type="button"
                onClick={advance}
                disabled={!settled}
                className="h-11 min-w-[120px] px-5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-bold shadow-md shadow-orange-500/40 transition cursor-pointer disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
              >
                {nextLabel}
              </button>
            )}
          </div>
        ) : (
          <div className="h-4" aria-hidden="true" />
        )}
      </div>
    </div>,
    document.body
  );
}
