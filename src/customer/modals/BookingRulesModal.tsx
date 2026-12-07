import { createPortal } from 'react-dom';
import { X, Info } from '../../components/icons';
import { ScrollLock } from '../../hooks/useLockBodyScroll';
import { MISSED_POLICY } from '../../lib/missedPolicy';
import { TIME_SLOTS } from '../../utils/bookingLifecycle';

interface BookingRulesModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const GRACE_MINUTES = TIME_SLOTS[0]?.graceMinutes ?? 30;

/** Plain-language booking rules for riders. Keep in step with the code these come from. */
const RULES: { title: string; items: string[] }[] = [
  {
    title: 'Booking',
    items: [
      'Pick your motorcycle, the service, a day and an arrival time.',
      'The shop checks your booking first. You will see "Waiting for the shop to accept" until they do.',
      'One booking per motorcycle at a time. Finish or cancel the current one before booking it again.',
      'The shop is closed on Sundays. Each day has a limited number of online bookings.',
      'Prices shown are estimates only. You pay at the counter.',
    ],
  },
  {
    title: 'Arriving',
    items: [
      `Come within your arrival time. You get ${GRACE_MINUTES} minutes extra after it ends.`,
      'If you do not arrive by then, the booking is marked as missed.',
      'Running late? Message the shop before your time ends.',
    ],
  },
  {
    title: 'Changing or cancelling',
    items: [
      'To change the day or time, use Messages › "Change my booking". The shop will update it for you.',
      'You can cancel while the shop has not accepted yet, or before the repair starts (Check-in).',
      'After a missed booking, you can pick a new day yourself with Reschedule.',
    ],
  },
  {
    title: 'Missed bookings',
    items: [
      `Missing ${MISSED_POLICY.strikes} bookings within ${MISSED_POLICY.windowDays} days pauses online booking for ${MISSED_POLICY.pauseDays} days.`,
      'You can still walk in while online booking is paused.',
      'Had a good reason? Tell the shop in Messages. They can excuse a missed booking.',
    ],
  },
  {
    title: 'If the shop cannot accept',
    items: [
      'The shop will tell you why in Messages, and it shows in Service History.',
      'You can book another day anytime.',
    ],
  },
];

export default function BookingRulesModal({ isOpen, onClose }: BookingRulesModalProps) {
  if (!isOpen) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="booking-rules-title"
    >
      <ScrollLock />
      <div
        className="bg-white border border-slate-200/90 rounded-[2rem] max-w-lg w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-xl animate-in fade-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-orange-50 flex items-center justify-center shrink-0">
              <Info className="w-4 h-4 text-orange-600" />
            </div>
            <h3 id="booking-rules-title" className="text-base font-bold text-slate-900">
              Booking rules
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {RULES.map((section) => (
          <section key={section.title} className="space-y-1.5">
            <h4 className="text-sm font-bold text-slate-900">{section.title}</h4>
            <ul className="list-disc pl-5 space-y-1 text-sm text-slate-600 leading-relaxed">
              {section.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ))}

        <button
          type="button"
          onClick={onClose}
          className="w-full h-10 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition cursor-pointer"
        >
          Got it
        </button>
      </div>
    </div>,
    document.body
  );
}
