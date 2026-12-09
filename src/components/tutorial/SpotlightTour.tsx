import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { TabType } from '../../types/dashboard';
import { ScrollLock } from '../../hooks/useLockBodyScroll';

type Lang = 'en' | 'tl';

interface TourStep {
  /** First one that is visible on this screen size wins */
  targets: string[];
  tab: TabType;
  title: Record<Lang, string>;
  body: Record<Lang, string>;
}

const TOUR_STEPS: TourStep[] = [
  {
    // Tablets and desktops: the left sidebar. Phones: the menu button.
    targets: ['#tour-side-nav', '#tour-menu-button'],
    tab: 'overview',
    title: { en: 'Getting around', tl: 'Paglipat ng page' },
    body: {
      en: 'Switch between your Dashboard, Book Service, Service History and Messages here.',
      tl: 'Dito ka lilipat sa Dashboard, Book Service, Service History at Messages.',
    },
  },
  {
    targets: ['#tour-active-tracker'],
    tab: 'overview',
    title: { en: 'Repair status', tl: 'Nasaan na ang motor mo' },
    body: {
      en: 'While your motorcycle is in the shop, this shows where it is: Check-in, Inspection, Repair, Testing, then Ready. It updates on its own.',
      tl: 'Habang nasa shop ang motor mo, makikita mo rito kung nasaan na ito: Check-in, Inspection, Repair, Testing, tapos Ready. Kusa itong nag-a-update.',
    },
  },
  {
    targets: ['#tour-maintenance'],
    tab: 'overview',
    title: { en: 'Maintenance schedule', tl: 'Kailan ang susunod na PMS' },
    body: {
      en: 'Each motorcycle is due for preventive maintenance 6 months after its last service. We email you a week before and on the due date.',
      tl: 'Kada 6 na buwan mula sa huling service ang susunod na PMS ng bawat motor. Mag-e-email kami isang linggo bago at sa mismong araw.',
    },
  },
  {
    targets: ['#tour-booking-packages'],
    tab: 'book',
    title: { en: 'Booking a service', tl: 'Pag-book ng service' },
    body: {
      en: 'Pick a service, a drop-off day and an arrival time. Days fill up by the work booked, and we are closed on Sundays. Prices are estimates; you pay cash at the counter.',
      tl: 'Pumili ng service, araw ng drop-off at oras ng dating. Napupuno ang araw ayon sa dami ng trabaho, at sarado kami tuwing Linggo. Estimate lang ang presyo; cash sa counter ang bayad.',
    },
  },
  {
    targets: ['#tour-records-header'],
    tab: 'history',
    title: { en: 'Service History', tl: 'Mga nagawa sa motor mo' },
    body: {
      en: 'Every service we have done on your motorcycle is listed here. Need it on paper? Request a printed copy and pick it up at the shop.',
      tl: 'Nandito ang lahat ng nagawa namin sa motor mo. Kailangan mo ng papel? Mag-request ng printed copy at kunin sa shop.',
    },
  },
  {
    targets: ['#tour-helpdesk-chat'],
    tab: 'overview',
    title: { en: 'Message the shop', tl: 'Mag-message sa shop' },
    body: {
      en: 'Questions about your booking or repair? Tap here or open Messages in the menu. You can open this guide again from the Guide button at the top.',
      tl: 'May tanong sa booking o sa gawa? Pindutin ito o buksan ang Messages sa menu. Mabubuksan mo ulit ang guide na ito sa Guide button sa itaas.',
    },
  },
];

const UI: Record<Lang, { of: string; back: string; next: string; done: string; close: string; other: string }> = {
  en: { of: 'of', back: 'Back', next: 'Next', done: 'Done', close: 'Close guide', other: 'Tagalog' },
  tl: { of: 'sa', back: 'Bumalik', next: 'Susunod', done: 'Tapos na', close: 'Isara ang guide', other: 'English' },
};

/** Space between the highlighted part and its outline */
const PAD = 6;
/** Space between the outline and the card (room for the arrow) */
const GAP = 14;
/** Card never touches the screen edge */
const EDGE = 12;
const CARD_WIDTH = 360;
/** Below this width the card sits at the top or bottom of the screen with no arrow */
const MOBILE_BREAKPOINT = 640;

type Side = 'bottom' | 'top' | 'right' | 'left';

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
  radius: number;
}

interface Placement {
  top: number;
  left: number;
  side: Side | null;
  /** Arrow position along the card edge, in px */
  arrow: number;
}

function isShown(el: Element): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return false;
  // Collapsed sidebars slide off screen instead of hiding
  if (rect.right <= 0 || rect.left >= window.innerWidth) return false;
  const style = window.getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none';
}

function findTarget(step: TourStep): HTMLElement | null {
  for (const selector of step.targets) {
    const el = document.querySelector(selector);
    if (el && isShown(el)) return el;
  }
  return null;
}

function measure(el: HTMLElement): Box {
  const rect = el.getBoundingClientRect();
  const radius = parseFloat(window.getComputedStyle(el).borderTopLeftRadius) || 12;
  return {
    top: rect.top - PAD,
    left: rect.left - PAD,
    width: rect.width + PAD * 2,
    height: rect.height + PAD * 2,
    radius: Math.min(radius + PAD, 32),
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

/** Next to the highlighted part: below, above, right, then left; a corner if none fits */
function place(box: Box, card: { width: number; height: number }, vw: number, vh: number): Placement {
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
  const centerX = box.left + box.width / 2;
  const centerY = box.top + box.height / 2;
  const fitsX = (left: number) => left >= EDGE && left + card.width <= vw - EDGE;
  const fitsY = (top: number) => top >= EDGE && top + card.height <= vh - EDGE;

  const horizontalLeft = clamp(centerX - card.width / 2, EDGE, vw - card.width - EDGE);
  const verticalTop = clamp(centerY - card.height / 2, EDGE, vh - card.height - EDGE);

  const options: Placement[] = [
    { side: 'bottom', top: box.top + box.height + GAP, left: horizontalLeft, arrow: centerX - horizontalLeft },
    { side: 'top', top: box.top - GAP - card.height, left: horizontalLeft, arrow: centerX - horizontalLeft },
    { side: 'right', top: verticalTop, left: box.left + box.width + GAP, arrow: centerY - verticalTop },
    { side: 'left', top: verticalTop, left: box.left - GAP - card.width, arrow: centerY - verticalTop },
  ];

  for (const option of options) {
    if (!fitsX(option.left) || !fitsY(option.top)) continue;
    const edgeLength = option.side === 'bottom' || option.side === 'top' ? card.width : card.height;
    return { ...option, arrow: clamp(option.arrow, 22, edgeLength - 22) };
  }

  // Highlighted part fills the screen: bottom-right corner, no arrow
  return { side: null, top: vh - card.height - EDGE - 72, left: vw - card.width - EDGE - 8, arrow: 0 };
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

interface SpotlightTourProps {
  isOpen: boolean;
  onClose: () => void;
  userId?: string | null;
  activeTab: TabType;
  onTabChange: (tab: TabType) => void;
}

export default function SpotlightTour({ isOpen, onClose, userId, activeTab, onTabChange }: SpotlightTourProps) {
  const [stepIdx, setStepIdx] = useState(0);
  const [lang, setLang] = useState<Lang>(() => {
    try {
      return localStorage.getItem('motocare_tour_lang') === 'tl' ? 'tl' : 'en';
    } catch {
      return 'en';
    }
  });
  const [box, setBox] = useState<Box | null>(null);
  /** False while the tab switches and the page scrolls to the next part */
  const [settled, setSettled] = useState(false);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1024,
    height: typeof window !== 'undefined' ? window.innerHeight : 768,
  }));
  const [cardSize, setCardSize] = useState({ width: CARD_WIDTH, height: 190 });

  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const targetRef = useRef<HTMLElement | null>(null);

  const step = TOUR_STEPS[stepIdx];
  const isFirst = stepIdx === 0;
  const isLast = stepIdx === TOUR_STEPS.length - 1;
  const text = UI[lang];
  const isMobile = viewport.width < MOBILE_BREAKPOINT;

  // Go to the step's tab, wait for its part to appear, then scroll it into view
  useEffect(() => {
    if (!isOpen) return;
    targetRef.current = null;
    if (activeTab !== step.tab) {
      onTabChange(step.tab);
    }

    let cancelled = false;
    let tries = 0;
    let timer: number | undefined;

    const look = () => {
      if (cancelled) return;
      const el = findTarget(step);
      if (!el && tries++ < 30) {
        timer = window.setTimeout(look, 50);
        return;
      }
      targetRef.current = el;
      if (el) {
        const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';
        const rect = el.getBoundingClientRect();
        const header = document.querySelector('#tour-header-bar')?.getBoundingClientRect();
        const covered = header && window.getComputedStyle(el).position !== 'fixed' && rect.top < header.bottom;
        if (covered || rect.top < 0 || rect.bottom > window.innerHeight) {
          el.scrollIntoView({ behavior, block: 'center' });
        }
      }
      timer = window.setTimeout(() => !cancelled && setSettled(true), prefersReducedMotion() ? 0 : 260);
    };
    look();

    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
    // activeTab is left out on purpose: switching the tab here must not restart the step
  }, [isOpen, stepIdx]); // eslint-disable-line react-hooks/exhaustive-deps

  // Follow the highlighted part every frame (scrolling, resizing, content loading in)
  useEffect(() => {
    if (!isOpen) return;
    let frame = 0;
    const tick = () => {
      const el = targetRef.current;
      const next = el && el.isConnected && isShown(el) ? measure(el) : null;
      setBox((prev) => (sameBox(prev, next) ? prev : next));
      setViewport((prev) =>
        prev.width === window.innerWidth && prev.height === window.innerHeight
          ? prev
          : { width: window.innerWidth, height: window.innerHeight }
      );
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen]);

  // Real card size, so it is placed without overlapping
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!isOpen || !card) return;
    const read = () => {
      const width = card.offsetWidth;
      const height = card.offsetHeight;
      setCardSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(card);
    return () => observer.disconnect();
  }, [isOpen, isMobile]);

  // Keyboard users land on the main button of each step
  useEffect(() => {
    if (isOpen && settled) nextRef.current?.focus({ preventScroll: true });
  }, [isOpen, settled, stepIdx]);

  const finish = useCallback(() => {
    try {
      localStorage.setItem(userId ? `motocare_tour_seen_${userId}` : 'motocare_tour_seen_guest', 'true');
      localStorage.setItem('motocare_tour_seen', 'true');
    } catch {
      // Private window: the tour may show again next time
    }
    // The next opening (Guide button) starts at step 1
    setStepIdx(0);
    setSettled(false);
    onClose();
  }, [userId, onClose]);

  const goNext = useCallback(() => {
    if (!settled) return;
    if (isLast) finish();
    else {
      setSettled(false);
      setStepIdx((i) => i + 1);
    }
  }, [settled, isLast, finish]);

  const goBack = useCallback(() => {
    if (!settled || isFirst) return;
    setSettled(false);
    setStepIdx((i) => i - 1);
  }, [settled, isFirst]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish();
      else if (e.key === 'ArrowRight') goNext();
      else if (e.key === 'ArrowLeft') goBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, finish, goNext, goBack]);

  const switchLang = () => {
    const next: Lang = lang === 'en' ? 'tl' : 'en';
    setLang(next);
    try {
      localStorage.setItem('motocare_tour_lang', next);
    } catch {
      // ignore
    }
  };

  if (!isOpen) return null;

  const visibleBox = settled ? box : null;
  const placement = visibleBox && !isMobile ? place(visibleBox, cardSize, viewport.width, viewport.height) : null;
  // Phones: card at the bottom, or at the top when the highlighted part is low on the screen
  const mobileAtTop = isMobile && visibleBox ? visibleBox.top + visibleBox.height / 2 > viewport.height / 2 : false;
  const progress = ((stepIdx + 1) / TOUR_STEPS.length) * 100;

  const cardPosition = isMobile
    ? mobileAtTop
      ? 'top-3 inset-x-3'
      : 'bottom-3 inset-x-3'
    : '';

  return (
    <div className="fixed inset-0 z-50 select-none">
      <ScrollLock />

      {/* Dim everything except the highlighted part */}
      <svg className="fixed inset-0 w-full h-full" aria-hidden="true">
        <defs>
          <mask id="motocare-tour-mask">
            <rect width="100%" height="100%" fill="white" />
            {visibleBox && (
              <rect
                x={visibleBox.left}
                y={visibleBox.top}
                width={visibleBox.width}
                height={visibleBox.height}
                rx={visibleBox.radius}
                fill="black"
              />
            )}
          </mask>
        </defs>
        {/* Plain black (no blue tint); darker in dark mode so the highlighted part still stands out */}
        <rect
          width="100%"
          height="100%"
          className="fill-black/55 dark:fill-black/70"
          mask="url(#motocare-tour-mask)"
        />
      </svg>

      {visibleBox && (
        <div
          // Softer outline in dark mode so it doesn't glare
          className="fixed pointer-events-none ring-2 ring-white/85 dark:ring-white/50 motion-safe:transition-all motion-safe:duration-200"
          style={{
            top: visibleBox.top,
            left: visibleBox.left,
            width: visibleBox.width,
            height: visibleBox.height,
            borderRadius: visibleBox.radius,
          }}
          aria-hidden="true"
        />
      )}

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="motocare-tour-title"
        aria-describedby="motocare-tour-body"
        className={`fixed z-[60] select-text motion-safe:transition-opacity motion-safe:duration-150 ${cardPosition} ${
          settled ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        style={
          isMobile
            ? undefined
            : placement
              ? { top: placement.top, left: placement.left, width: CARD_WIDTH }
              : { top: '50%', left: '50%', width: CARD_WIDTH, transform: 'translate(-50%, -50%)' }
        }
      >
        <div className="relative bg-white border border-slate-200 rounded-2xl shadow-2xl">
          {placement?.side && <Arrow side={placement.side} offset={placement.arrow} />}

          <div className="relative px-5 pt-4 pb-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500 tabular-nums">
                {stepIdx + 1} {text.of} {TOUR_STEPS.length}
              </span>
              <button
                type="button"
                onClick={finish}
                className="-mr-2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                aria-label={text.close}
                title={text.close}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <h2 id="motocare-tour-title" className="mt-1 text-base font-semibold text-slate-900 leading-snug">
              {step.title[lang]}
            </h2>
            <p id="motocare-tour-body" className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              {step.body[lang]}
            </p>

            <div
              className="mt-4 h-1 rounded-full bg-slate-100 overflow-hidden"
              role="progressbar"
              aria-valuemin={1}
              aria-valuemax={TOUR_STEPS.length}
              aria-valuenow={stepIdx + 1}
              aria-label={`${stepIdx + 1} ${text.of} ${TOUR_STEPS.length}`}
            >
              <div
                className="h-full rounded-full bg-orange-500 motion-safe:transition-[width] motion-safe:duration-300"
                style={{ width: `${progress}%` }}
              />
            </div>

            <div className="mt-3 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={switchLang}
                className="text-xs font-medium text-slate-500 hover:text-slate-800 underline underline-offset-2 decoration-slate-300 cursor-pointer"
                lang={lang === 'en' ? 'tl' : 'en'}
              >
                {text.other}
              </button>

              <div className="flex items-center gap-2">
                {!isFirst && (
                  <button
                    type="button"
                    onClick={goBack}
                    className="h-10 sm:h-9 px-3 rounded-lg text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer"
                  >
                    {text.back}
                  </button>
                )}
                <button
                  ref={nextRef}
                  type="button"
                  onClick={goNext}
                  className="h-10 sm:h-9 px-4 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
                >
                  {isLast ? text.done : text.next}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Small pointer on the card edge, aimed at the highlighted part */
function Arrow({ side, offset }: { side: Side; offset: number }) {
  const base = 'absolute w-3 h-3 rotate-45 bg-white border-slate-200';
  const half = 6; // half of the 12px square
  if (side === 'bottom') {
    return <span aria-hidden="true" className={`${base} border-l border-t`} style={{ top: -half - 1, left: offset - half }} />;
  }
  if (side === 'top') {
    return <span aria-hidden="true" className={`${base} border-r border-b`} style={{ bottom: -half - 1, left: offset - half }} />;
  }
  if (side === 'right') {
    return <span aria-hidden="true" className={`${base} border-l border-b`} style={{ left: -half - 1, top: offset - half }} />;
  }
  return <span aria-hidden="true" className={`${base} border-t border-r`} style={{ right: -half - 1, top: offset - half }} />;
}
