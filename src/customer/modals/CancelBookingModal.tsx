import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Bike, Calendar } from '../../components/icons';
import { ServiceTicket } from '../../types/dashboard';
import { ScrollLock } from '../../hooks/useLockBodyScroll';
import { BTN_SECONDARY } from '../../components/ui/buttonStyles';

interface CancelBookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Gets the rider's reason (required) */
  onConfirm: (reason: string) => Promise<void> | void;
  ticket: ServiceTicket | null;
  loading?: boolean;
}

/** "Tue, Dec 22" from "2026-12-22" (read as a calendar day, not a time) */
function formatDropoff(dateStr?: string | null): string | null {
  if (!dateStr) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

const REASONS = ['My schedule changed', 'No longer needed', 'Wrong date or service', 'Going to another shop', 'Other'];
const OTHER_MAX = 200;

/** Asks once before cancelling: which booking, why (required), what happens, two buttons. */
export default function CancelBookingModal({
  isOpen,
  onClose,
  onConfirm,
  ticket,
  loading = false,
}: CancelBookingModalProps) {
  const [reason, setReason] = useState<string | null>(null);
  const [otherText, setOtherText] = useState('');
  // A fresh choice each time the popup opens for a booking
  const [shownFor, setShownFor] = useState<string | null>(null);
  const ticketId = isOpen && ticket ? ticket.id : null;
  if (ticketId !== shownFor) {
    setShownFor(ticketId);
    setReason(null);
    setOtherText('');
  }

  if (!isOpen || !ticket) return null;

  const finalReason = reason === 'Other' ? otherText.trim() : reason;

  const bike = [ticket.motorcycles?.model, ticket.motorcycles?.plate_number].filter(Boolean).join(' · ') || 'Your motorcycle';
  const dropoff = formatDropoff(ticket.dropoff_date);

  // Rendered at the end of <body> so the dark overlay always covers the whole screen.
  // Phones: a sheet from the bottom; bigger screens: a small box in the middle.
  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center sm:p-4"
      onClick={() => !loading && onClose()}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="cancel-booking-title"
    >
      <ScrollLock />
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white w-full max-h-[calc(100dvh-1rem)] overflow-y-auto sm:max-w-sm rounded-t-[2rem] sm:rounded-[2rem] px-5 pt-3 sm:p-7 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl text-left animate-in fade-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200"
      >
        {/* Phones: grab handle, like other bottom sheets */}
        <div className="sm:hidden mx-auto mb-4 h-1.5 w-10 rounded-full bg-slate-200" aria-hidden="true" />

        <h3 id="cancel-booking-title" className="text-lg sm:text-xl font-bold text-slate-900 tracking-[-0.01em]">
          Cancel this booking?
        </h3>
        {/* Which booking */}
        <div className="mt-4 rounded-2xl border border-slate-200 divide-y divide-slate-100">
          <div className="flex items-center gap-3 px-4 py-3">
            <Bike className="w-4 h-4 text-slate-400 shrink-0" />
            <span className="text-sm font-semibold text-slate-900 break-words">{bike}</span>
          </div>
          {dropoff && (
            <div className="flex items-center gap-3 px-4 py-3">
              <Calendar className="w-4 h-4 text-slate-400 shrink-0" />
              <span className="text-sm text-slate-700">Drop-off {dropoff}</span>
            </div>
          )}
        </div>

        {/* Why (required, so the shop knows) */}
        <fieldset className="mt-4">
          <legend className="text-sm font-semibold text-slate-800">Why are you cancelling?</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {REASONS.map((r) => {
              const isOn = reason === r;
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => setReason(r)}
                  aria-pressed={isOn}
                  className={`h-9 px-3.5 rounded-full text-sm font-medium transition cursor-pointer ${
                    isOn
                      ? 'bg-orange-500 text-white'
                      : 'bg-white border border-slate-200 text-slate-700 hover:border-orange-300'
                  }`}
                >
                  {r}
                </button>
              );
            })}
          </div>
          {reason === 'Other' && (
            <textarea
              autoFocus
              rows={2}
              maxLength={OTHER_MAX}
              value={otherText}
              onChange={(e) => setOtherText(e.target.value)}
              placeholder="Tell the shop why"
              aria-label="Your reason"
              className="mt-2 w-full min-h-[64px] [field-sizing:content] max-h-32 resize-none rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/15"
            />
          )}
        </fieldset>

        <p className="mt-4 text-sm text-slate-500 leading-relaxed">
          Your slot goes to other riders. You can book again anytime.
        </p>

        <div className="mt-5 grid grid-cols-2 gap-2.5">
          <button type="button" disabled={loading} onClick={onClose} className={`${BTN_SECONDARY} w-full h-11`}>
            Keep it
          </button>
          <button
            type="button"
            disabled={loading || !finalReason}
            onClick={() => finalReason && onConfirm(finalReason)}
            className="inline-flex items-center justify-center gap-1.5 h-11 px-4 w-full rounded-full bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold whitespace-nowrap shadow-md shadow-rose-600/20 transition active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {loading ? 'Cancelling…' : 'Cancel booking'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
