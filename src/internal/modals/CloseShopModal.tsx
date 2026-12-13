import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from '../../components/icons';
import { ScrollLock } from '../../hooks/useLockBodyScroll';
import { InternalTicket } from '../types/internal';
import {
  bookingEndMinute,
  clockText,
  CLOSURE_MAX_DAYS,
  CLOSURE_REASONS,
  CLOSURE_REASON_MAX,
  daysToClose,
  HALF_DAY_HOURS,
  isNotHereYet,
  needsNewDate,
  useShopClosures,
} from '../../utils/shopClosures';
import { holidayOn } from '../../utils/phHolidays';
import { formatDayDate, formatFullDayDate } from '../../utils/dates';

interface CloseShopModalProps {
  /** Closed all day (one day or a few), or open until noon or so on one day */
  kind: 'closed' | 'half';
  /** The day picked on the calendar ("2026-12-24") */
  startDate: string;
  todayKey: string;
  tickets: InternalTicket[];
  busy: boolean;
  onClose: () => void;
  /** hour: closing time of a half day (12 = 12:00 PM) */
  onConfirm: (from: string, to: string, reason: string, hour: number) => void;
}

const INPUT =
  'w-full bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10 transition';

/** Owner closes a day (or a few in a row), or sets a half day: when, why, and the bookings that will need a new date */
export default function CloseShopModal({ kind, startDate, todayKey, tickets, busy, onClose, onConfirm }: CloseShopModalProps) {
  const closures = useShopClosures();
  const [from, setFrom] = useState(startDate);
  const [to, setTo] = useState(startDate);
  // A holiday is its own reason ("Christmas Day")
  const holiday = holidayOn(startDate);
  const [choice, setChoice] = useState<string>(holiday ?? '');
  const isHalf = kind === 'half';
  const [hour, setHour] = useState(() => {
    const now = closures.early?.get(startDate);
    return now ? Math.floor(now.closesAt / 60) : 12;
  });
  const [other, setOther] = useState('');
  const [problem, setProblem] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const days = useMemo(() => daysToClose(from, to), [from, to]);
  const affected = useMemo(
    () =>
      tickets
        .filter(
          (t) =>
            t.dropoff_date &&
            days.includes(t.dropoff_date) &&
            !needsNewDate(t, closures) &&
            isNotHereYet(t) &&
            (!isHalf || (bookingEndMinute(t) ?? 0) > hour * 60)
        )
        .sort((a, b) => (a.dropoff_date || '').localeCompare(b.dropoff_date || '')),
    [tickets, days, closures, isHalf, hour]
  );

  const submit = () => {
    const reason = choice === 'Other' ? other.replace(/[[\]|]+/g, ' ').trim() : choice;
    if (!from || !to || from < todayKey) return setProblem('Pick today or a later day.');
    if (to < from) return setProblem('The last day must be on or after the first day.');
    if (days.length === 0) return setProblem('Sundays are already closed. Pick another day.');
    if (Date.parse(to) - Date.parse(from) >= CLOSURE_MAX_DAYS * 86_400_000)
      return setProblem(`You can close up to ${CLOSURE_MAX_DAYS} days at a time.`);
    if (!reason) return setProblem(choice === 'Other' ? 'Write a short reason.' : 'Pick a reason.');
    setProblem('');
    onConfirm(from, to, reason, hour);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[70] bg-slate-900/60 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <ScrollLock />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="close-shop-title"
        className="modal-surface bg-white rounded-[1.75rem] max-w-md w-full max-h-[calc(100dvh-2rem)] overflow-y-auto shadow-2xl p-6 space-y-4 animate-in fade-in zoom-in-95 duration-200"
      >
        <div>
          <h3 id="close-shop-title" className="font-display text-lg font-bold tracking-tight text-slate-900">
            {isHalf ? 'Half day' : 'Close the shop'}
          </h3>
          <p className="mt-1 text-sm text-slate-500">
            {isHalf
              ? `${formatFullDayDate(startDate)}. Riders can only book arrival times before closing.`
              : "Riders can't book these days. Closing one day only? Leave both dates the same."}
          </p>
        </div>

        {isHalf ? (
          <div className="space-y-1.5">
            <span className="text-sm font-semibold text-slate-800 block">The shop closes at</span>
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Closing time">
              {HALF_DAY_HOURS.map((h) => (
                <button
                  key={h}
                  type="button"
                  aria-pressed={hour === h}
                  onClick={() => setHour(h)}
                  className={`h-9 rounded-full border text-sm font-semibold transition cursor-pointer ${
                    hour === h ? 'border-orange-500 bg-orange-50 text-orange-700' : 'border-slate-200 bg-white text-slate-600 hover:border-orange-300'
                  }`}
                >
                  {clockText(h * 60)}
                </button>
              ))}
            </div>
          </div>
        ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="close-from" className="text-sm font-semibold text-slate-800 block">
              First day
            </label>
            <input
              id="close-from"
              type="date"
              min={todayKey}
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                if (to < e.target.value) setTo(e.target.value);
              }}
              className={INPUT}
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="close-to" className="text-sm font-semibold text-slate-800 block">
              Last day
            </label>
            <input id="close-to" type="date" min={from || todayKey} value={to} onChange={(e) => setTo(e.target.value)} className={INPUT} />
          </div>
        </div>
        )}

        <div className="space-y-1.5">
          <span className="text-sm font-semibold text-slate-800 block">Reason (riders will see this)</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Reason">
            {[...(holiday ? [holiday] : []), ...CLOSURE_REASONS.filter((r) => !holiday || r !== 'Holiday'), 'Other'].map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={choice === r}
                onClick={() => {
                  setChoice(r);
                  setProblem('');
                }}
                className={`h-9 px-3.5 rounded-full border text-sm font-semibold transition cursor-pointer ${
                  choice === r ? 'border-orange-500 bg-orange-50 text-orange-700' : 'border-slate-200 bg-white text-slate-600 hover:border-orange-300'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
          {choice === 'Other' && (
            <input
              type="text"
              value={other}
              maxLength={CLOSURE_REASON_MAX}
              onChange={(e) => setOther(e.target.value)}
              placeholder="e.g. Family event"
              aria-label="Other reason"
              className={INPUT}
            />
          )}
        </div>

        {affected.length > 0 ? (
          <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3.5 text-sm text-amber-900">
            <p className="font-semibold">
              {affected.length} {affected.length === 1 ? 'booking' : 'bookings'} will need a new date
            </p>
            <p className="mt-0.5">Not cancelled. Riders get a chat message, and you'll see them in Queue › Requests & check-in.</p>
            <ul className="mt-2 space-y-1 max-h-36 overflow-y-auto">
              {affected.map((t) => (
                <li key={t.id} className="break-words">
                  <span className="font-semibold">{formatDayDate(t.dropoff_date)}</span> · {t.customer_name || 'Rider'} ·{' '}
                  {t.motorcycles?.model || 'Motorcycle'}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-sm text-slate-500">
            {days.length > 0 ? isHalf ? 'No bookings after closing time.' : `No bookings on ${days.length === 1 ? 'this day' : `these ${days.length} days`}.` : ''}
          </p>
        )}

        {problem && (
          <p role="alert" className="text-sm text-rose-600">
            {problem}
          </p>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="h-10 px-4 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition cursor-pointer disabled:opacity-50"
          >
            Back
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={busy}
            className={`h-10 px-4 rounded-full ${isHalf ? 'bg-orange-500 hover:bg-orange-600' : 'bg-rose-600 hover:bg-rose-700'} text-white text-sm font-semibold transition cursor-pointer inline-flex items-center justify-center gap-1.5 disabled:opacity-50`}
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            {isHalf ? `Close at ${clockText(hour * 60)}` : days.length > 1 ? `Close ${days.length} days` : 'Close the shop'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
