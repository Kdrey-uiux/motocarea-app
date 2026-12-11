import { createPortal } from 'react-dom';
import { X } from '../../components/icons';
import { ScrollLock } from '../../hooks/useLockBodyScroll';
import { MISSED_POLICY } from '../../lib/missedPolicy';
import { TIME_SLOTS } from '../../utils/bookingLifecycle';

interface BookingRulesModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The shop accepts most bookings right away (Settings > Online bookings) */
  autoAccept?: boolean;
}

const GRACE_MINUTES = TIME_SLOTS[0]?.graceMinutes ?? 30;

/** Plain-language booking rules for riders. Keep in step with the code these come from. */
const rulesFor = (autoAccept: boolean): { title: string; items: string[] }[] => [
  {
    title: 'How booking works',
    items: [
      'Choose your motorcycle, the service, the day, and the time you will arrive.',
      autoAccept
        ? 'Most bookings are accepted right away. Overhauls and requests not on the list wait for the shop to check them first. We email you when your booking is accepted.'
        : 'The shop looks at your booking and accepts it. We email you when it is accepted.',
      'Each motorcycle can have one booking at a time. Finish or cancel it before booking that motorcycle again.',
      'We are closed on Sundays and on days marked Closed on the calendar. A day fills up by the work booked, so quick services fit even on busy days.',
      'Prices are estimates. You pay in cash at the shop.',
    ],
  },
  {
    title: 'On the day',
    items: [
      `Arrive within the time you picked. We wait ${GRACE_MINUTES} minutes more after it ends.`,
      'If you do not come by then, it counts as a missed booking.',
      'Running late? Send us a message before your time ends.',
    ],
  },
  {
    title: 'Changing or cancelling',
    items: [
      'Need a different day or time? Send us a message and we will change it for you.',
      'You can cancel anytime before we start working on your motorcycle.',
      'Missed your day? You can pick a new one yourself.',
    ],
  },
  {
    title: 'If you miss bookings',
    items: [
      `Miss ${MISSED_POLICY.strikes} bookings within ${MISSED_POLICY.windowDays} days and you cannot book online for ${MISSED_POLICY.pauseDays} days. You can still walk in.`,
      'Had a good reason? Tell us, and we will not count it.',
    ],
  },
  {
    title: 'If we cannot accept your booking',
    items: ['We send you a message with the reason. You can book another day anytime.'],
  },
];

export default function BookingRulesModal({ isOpen, onClose, autoAccept = false }: BookingRulesModalProps) {
  if (!isOpen) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="booking-rules-title"
    >
      <ScrollLock />
      <div
        className="bg-white w-full sm:max-w-lg max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden animate-in fade-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 sm:px-6 pt-5 pb-4 border-b border-slate-100">
          <div>
            <h3 id="booking-rules-title" className="text-lg font-bold text-slate-900">
              Booking rules
            </h3>
            <p className="text-sm text-slate-500 mt-0.5">What to know before you book.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 -mr-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition cursor-pointer shrink-0"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Rules */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-6">
          {rulesFor(autoAccept).map((section, i) => (
            <section key={section.title} className="flex gap-3.5">
              <span className="w-7 h-7 rounded-full bg-orange-100 text-orange-700 text-sm font-bold flex items-center justify-center shrink-0">
                {i + 1}
              </span>
              <div className="min-w-0 space-y-2 pt-0.5">
                <h4 className="text-[15px] font-bold text-slate-900">{section.title}</h4>
                <ul className="space-y-2">
                  {section.items.map((item) => (
                    <li key={item} className="text-[15px] sm:text-sm text-slate-600 leading-relaxed">
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          ))}
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="w-full h-11 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition cursor-pointer"
          >
            Got it
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
