import { useMemo, useState } from 'react';
import { InternalTicket, UserRole } from '../types/internal';
import ConfirmDialog from '../modals/ConfirmDialog';
import CloseShopModal from '../modals/CloseShopModal';
import { recordAuditLog } from '../utils/databaseAuditLogger';
import { toast } from '../utils/toast';
import { useNow } from '../hooks/useNow';
import { broadcastTicketSync } from '../../lib/realtimeSync';
import { isSundayDate } from '../../utils/workshopCapacity';
import {
  bookingEndMinute,
  clockText,
  closeShopDays,
  closeShopEarly,
  daysToClose,
  isNotHereYet,
  needsNewDate,
  reopenShopDay,
  useShopClosures,
} from '../../utils/shopClosures';
import { holidayOn, holidaysIn } from '../../utils/phHolidays';
import { parseTicketNotes } from '../../utils/ticketNotesParser';
import { formatArrivalWindow, formatDayDate, formatFullDayDate, localDateString } from '../../utils/dates';
import { ChevronLeft, ChevronRight } from '../../components/icons';

interface InternalCalendarTabProps {
  tickets: InternalTicket[];
  currentRole: UserRole;
  currentUserName: string;
  /** Opens Queue › Requests & check-in, where bookings on a closed day wait for a new date */
  onOpenNeedsNewDate: () => void;
}

const CARD = 'bg-white border border-slate-200/70 rounded-2xl sm:rounded-[1.75rem] card-elevated';
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ROUND_BTN =
  'w-9 h-9 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center transition cursor-pointer';

/** Bookings that no longer happen on their day */
const NOT_SHOWN = ['CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW'];

/** Bookings shown for a day before "Show all" */
const DAY_PREVIEW = 4;

const bookingsText = (n: number) => `${n} ${n === 1 ? 'booking' : 'bookings'}`;

/**
 * Shop Calendar: online bookings per day, the holidays, and the days the shop is closed. The
 * owner sets a day as Open, Half day or Closed; staff can only look. A holiday stays open until
 * the owner picks otherwise (the shop is open on many of them).
 * Bookings on a closed day are not cancelled: they wait for a new date in Queue › Requests & check-in.
 */
export default function InternalCalendarTab({ tickets, currentRole, currentUserName, onOpenNeedsNewDate }: InternalCalendarTabProps) {
  const isOwner = currentRole === 'admin';
  const closures = useShopClosures();
  const todayKey = localDateString(new Date(useNow()));
  const [selected, setSelected] = useState(todayKey);
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [isClosing, setIsClosing] = useState<'closed' | 'half' | null>(null);
  const [isReopening, setIsReopening] = useState(false);
  const [busy, setBusy] = useState(false);
  // A busy day shows its first few bookings; the rest on tap
  const [showAll, setShowAll] = useState(false);

  // Phones: the day's details are under the calendar, so bring them into view when a day is tapped
  const pickDay = (dateKey: string) => {
    setSelected(dateKey);
    setIsReopening(false);
    setShowAll(false);
    if (window.matchMedia('(max-width: 1023px)').matches) {
      requestAnimationFrame(() =>
        document.getElementById('calendar-day')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      );
    }
  };

  // Another month: pick today if it's in that month, else its first day, so the details below match
  const showMonth = (next: Date) => {
    const first = new Date(next.getFullYear(), next.getMonth(), 1);
    setMonth(first);
    const key = localDateString(first);
    setSelected(todayKey.slice(0, 7) === key.slice(0, 7) ? todayKey : key);
    setIsReopening(false);
    setShowAll(false);
  };

  const bookingsByDay = useMemo(() => {
    const map = new Map<string, InternalTicket[]>();
    for (const t of tickets) {
      if (!t.dropoff_date || t.is_walk_in || NOT_SHOWN.includes(t.status)) continue;
      const list = map.get(t.dropoff_date);
      if (list) list.push(t);
      else map.set(t.dropoff_date, [t]);
    }
    return map;
  }, [tickets]);

  const cells = useMemo(() => {
    const year = month.getFullYear();
    const m = month.getMonth();
    const days = new Date(year, m + 1, 0).getDate();
    return [
      ...Array.from({ length: new Date(year, m, 1).getDay() }, () => null),
      ...Array.from({ length: days }, (_, i) => localDateString(new Date(year, m, i + 1))),
    ];
  }, [month]);

  const monthBookings = cells.reduce((sum, d) => sum + (d ? bookingsByDay.get(d)?.length ?? 0 : 0), 0);
  const monthClosed = cells.filter((d) => d && closures.has(d)).length;
  const monthHalf = cells.filter((d) => d && closures.early?.has(d)).length;

  // The month on screen: its holidays (not Sundays, always closed) and every day the owner closed or made a half day
  const monthKey = localDateString(month).slice(0, 7);
  const monthName = month.toLocaleDateString('en-US', { month: 'long' });
  const comingDays = useMemo(() => {
    const inMonth = (date: string) => date.startsWith(monthKey);
    const byDate = new Map<string, string>();
    for (const [date, name] of holidaysIn(Number(monthKey.slice(0, 4)))) if (inMonth(date) && !isSundayDate(date)) byDate.set(date, name);
    for (const [date, reason] of closures) if (inMonth(date)) byDate.set(date, byDate.get(date) ?? reason);
    for (const [date, e] of closures.early ?? []) if (inMonth(date)) byDate.set(date, byDate.get(date) ?? e.reason);
    return [...byDate].map(([date, name]) => ({ date, name })).sort((a, b) => a.date.localeCompare(b.date));
  }, [closures, monthKey]);

  const goToDay = (date: string) => {
    const [y, m] = date.split('-').map(Number);
    setMonth(new Date(y, m - 1, 1));
    pickDay(date);
  };

  // Earliest arrival first
  const dayBookings = [...(bookingsByDay.get(selected) ?? [])].sort((a, b) => (bookingEndMinute(a) ?? 9999) - (bookingEndMinute(b) ?? 9999));
  const dayReason = closures.get(selected);
  const dayEarly = closures.early?.get(selected);
  const dayHoliday = holidayOn(selected);
  const isSunday = isSundayDate(selected);
  const isPast = selected < todayKey;
  const waiting = dayBookings.filter((t) => needsNewDate(t, closures)).length;

  const handleClose = async (from: string, to: string, reason: string, hour: number) => {
    setBusy(true);
    const isHalf = isClosing === 'half';
    const days = daysToClose(from, to);
    const moved = tickets.filter(
      (t) =>
        days.includes(t.dropoff_date || '') &&
        !needsNewDate(t, closures) &&
        isNotHereYet(t) &&
        (!isHalf || (bookingEndMinute(t) ?? 0) > hour * 60)
    ).length;
    const result = isHalf ? await closeShopEarly(from, hour, reason) : await closeShopDays(from, to, reason);
    setBusy(false);
    if (!result.success) {
      toast.error(result.error || 'Could not close the shop.');
      return;
    }
    setIsClosing(null);
    const before = dayReason ? 'Closed' : dayEarly ? `Half day, until ${clockText(dayEarly.closesAt)}` : 'Open';
    if (isHalf) {
      const until = clockText(hour * 60);
      toast.success(
        `${formatDayDate(from)}: open until ${until}.${moved > 0 ? ` ${bookingsText(moved)} moved to Queue › Requests & check-in for a new date.` : ''}`
      );
      broadcastTicketSync({ action: 'SHOP_CLOSED' });
      await recordAuditLog({
        ticketCode: 'SYSTEM',
        action: 'SHOP_HALF_DAY',
        actor: currentUserName,
        details: `${formatDayDate(from)}: closes at ${until}. Reason: ${reason}.${moved > 0 ? ` ${bookingsText(moved)} need a new date.` : ''}`,
        previousValue: before,
        newValue: `Half day, until ${until}`,
      });
      return;
    }
    const when = days.length > 1 ? `${formatDayDate(days[0])} to ${formatDayDate(days[days.length - 1])}` : formatDayDate(days[0]);
    toast.success(
      `Shop closed: ${when}.${moved > 0 ? ` ${bookingsText(moved)} moved to Queue › Requests & check-in for a new date.` : ''}`
    );
    broadcastTicketSync({ action: 'SHOP_CLOSED' });
    await recordAuditLog({
      ticketCode: 'SYSTEM',
      action: 'SHOP_CLOSED',
      actor: currentUserName,
      details: `Closed ${when}. Reason: ${reason}.${moved > 0 ? ` ${bookingsText(moved)} need a new date.` : ''}`,
      previousValue: before,
      newValue: 'Closed',
    });
  };

  const handleReopen = async () => {
    setBusy(true);
    const result = await reopenShopDay(selected);
    setBusy(false);
    if (!result.success) {
      toast.error(result.error || 'Could not reopen the shop.');
      return;
    }
    setIsReopening(false);
    toast.success(`${formatDayDate(selected)} is open again.`);
    broadcastTicketSync({ action: 'SHOP_REOPENED' });
    await recordAuditLog({
      ticketCode: 'SYSTEM',
      action: 'SHOP_REOPENED',
      actor: currentUserName,
      details: `Reopened ${formatDayDate(selected)} (was ${dayReason ? `closed: ${dayReason}` : `a half day: ${dayEarly?.reason}`}).`,
      previousValue: dayReason ? 'Closed' : 'Half day',
      newValue: 'Open',
    });
  };

  // Coming holidays and days off: what the owner decided for each
  const holidaysCard = (
<section className={CARD}>
          <div className="px-5 sm:px-6 py-4 border-b border-slate-100">
            <h2 className="font-display text-lg font-bold tracking-tight text-slate-900">Holidays and days off in {monthName}</h2>
            <p className="text-sm text-slate-500">
              {isOwner ? 'Tap one to change it. Holidays stay open unless you close them.' : 'Holidays stay open unless the owner closes them.'}
            </p>
          </div>
          {comingDays.length === 0 && (
            <p className="px-5 sm:px-6 py-6 text-sm text-slate-500">No holidays or days off this month. Sundays are always closed.</p>
          )}
          <ul className="p-3 sm:p-4 grid grid-cols-1 sm:grid-cols-2 gap-2 empty:hidden">
            {comingDays.map(({ date, name }) => {
              const early = closures.early?.get(date);
              const isClosed = closures.has(date);
              return (
                <li key={date}>
                  <button
                    type="button"
                    onClick={() => goToDay(date)}
                    className="w-full h-full px-4 py-3 rounded-2xl border border-slate-200 bg-white hover:border-orange-300 hover:bg-orange-50/40 flex items-center justify-between gap-3 text-left text-sm transition cursor-pointer"
                  >
                    <span className="min-w-0">
                      <span className="block font-semibold text-slate-900 break-words">{name}</span>
                      <span className="block text-slate-500">{formatDayDate(date)}</span>
                    </span>
                    <span
                      className={`shrink-0 px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${
                        isClosed ? 'bg-rose-100 text-rose-700' : early ? 'bg-amber-100 text-amber-800' : 'bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {isClosed ? 'Closed' : early ? `Until ${clockText(early.closesAt)}` : 'Open'}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
  );

  return (
    <div className="space-y-5">
      {/* Month */}
      <section className={`${CARD} p-3 sm:p-6`}>
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900" aria-live="polite">
              {month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
            </h2>
            <p className="text-sm text-slate-500">
              {bookingsText(monthBookings)}
              {monthClosed > 0 && ` · ${monthClosed} ${monthClosed === 1 ? 'day' : 'days'} closed`}
              {monthHalf > 0 && ` · ${monthHalf} half ${monthHalf === 1 ? 'day' : 'days'}`}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const now = new Date();
                setMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                setSelected(todayKey);
              }}
              className="h-9 px-3.5 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 transition cursor-pointer"
            >
              Today
            </button>
            <button type="button" aria-label="Previous month" onClick={() => showMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} className={ROUND_BTN}>
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button type="button" aria-label="Next month" onClick={() => showMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} className={ROUND_BTN}>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-7 gap-1 sm:gap-2 text-center text-xs font-semibold text-slate-500" aria-hidden="true">
          {WEEKDAYS.map((d) => (
            <div key={d}>{d}</div>
          ))}
        </div>

        <div className="mt-2 grid grid-cols-7 gap-1 sm:gap-2">
          {cells.map((dateKey, i) => {
            if (!dateKey) return <div key={`empty-${i}`} aria-hidden="true" />;
            const reason = closures.get(dateKey);
            const early = closures.early?.get(dateKey);
            const holiday = holidayOn(dateKey);
            const sunday = isSundayDate(dateKey);
            const count = bookingsByDay.get(dateKey)?.length ?? 0;
            const isSelected = dateKey === selected;
            const isToday = dateKey === todayKey;
            const isPastDay = dateKey < todayKey;
            const label = [
              formatFullDayDate(dateKey),
              isToday && 'today',
              reason ? `closed, ${reason}` : sunday ? 'closed' : early && `open until ${clockText(early.closesAt)}, ${early.reason}`,
              holiday && holiday !== reason && holiday !== early?.reason && holiday,
              count > 0 && bookingsText(count),
            ]
              .filter(Boolean)
              .join(', ');
            return (
              <button
                key={dateKey}
                type="button"
                aria-label={label}
                aria-pressed={isSelected}
                title={reason ? `Closed: ${reason}` : early ? `Open until ${clockText(early.closesAt)}: ${early.reason}` : holiday}
                onClick={() => pickDay(dateKey)}
                className={`min-h-[3.75rem] sm:min-h-[4.75rem] min-w-0 rounded-2xl border-2 p-1 sm:p-2 flex flex-col items-center sm:items-start gap-0.5 text-left transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 ${
                  // Highlights are borders only: orange = today, dark = the picked day
                  isToday ? 'border-orange-500' : isSelected ? 'border-slate-400' : reason ? 'border-rose-100' : early ? 'border-amber-100' : sunday ? 'border-transparent' : 'border-slate-100'
                } ${
                  reason
                    ? 'bg-rose-50 hover:bg-rose-100'
                    : early
                    ? 'bg-amber-50 hover:bg-amber-100'
                    : sunday
                    ? 'bg-slate-50 hover:bg-slate-100'
                    : 'bg-white hover:bg-slate-50'
                } ${isToday ? 'hover:border-orange-500' : ''}`}
              >
                <span
                  className={`text-sm sm:text-base leading-6 font-semibold tabular-nums ${
                    isToday ? 'text-orange-600' : isPastDay || sunday ? 'text-slate-400' : 'text-slate-900'
                  }`}
                >
                  {Number(dateKey.slice(8))}
                </span>
                {reason ? (
                  <>
                    <span className="text-[10px] sm:hidden font-semibold text-rose-700 leading-tight">Closed</span>
                    <span className="hidden sm:line-clamp-2 w-full text-xs font-semibold text-rose-700 leading-tight break-words">{reason}</span>
                  </>
                ) : early ? (
                  <span className="text-[10px] sm:text-xs font-semibold text-amber-800 leading-tight">
                    <span className="hidden sm:inline">Until </span>
                    {clockText(early.closesAt).replace(':00', '')}
                  </span>
                ) : (
                  sunday && <span className="text-[10px] sm:text-xs text-slate-400 leading-tight">Closed</span>
                )}
                {/* The holiday's name; the shop can still be open */}
                {holiday && !reason && (
                  <>
                    <span className={`text-[10px] sm:hidden leading-tight ${isPastDay ? 'text-slate-400' : 'text-slate-600'}`}>Holiday</span>
                    <span
                      className={`hidden sm:line-clamp-2 w-full text-[11px] leading-tight hyphens-auto ${isPastDay ? 'text-slate-400' : 'text-slate-600'}`}
                      lang="en"
                    >
                      {holiday}
                    </span>
                  </>
                )}
                {count > 0 && (
                  <span
                    className={`mt-auto sm:w-full inline-flex items-center justify-center sm:justify-start text-[10px] sm:text-xs font-medium whitespace-nowrap leading-5 ${
                      isPastDay ? 'text-slate-400' : 'text-slate-600'
                    }`}
                  >
                    {count} booked
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {/* What the looks mean */}
        <ul className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-500">
          <li className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded border-2 border-orange-500" /> Today
          </li>
          <li className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded bg-rose-100 border border-rose-200" /> Closed
          </li>
          <li className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded bg-amber-100 border border-amber-200" /> Half day
          </li>
          <li className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded bg-slate-100 border border-slate-200" /> Sunday (closed)
          </li>
          <li>Holidays are open unless the owner closes them</li>
        </ul>
      </section>

      {/* Under the calendar: the picked day, then the holidays and days off */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* The picked day */}
        <section id="calendar-day" className={`${CARD} scroll-mt-20`}>
          <div className="px-5 sm:px-6 py-4 border-b border-slate-100 space-y-3">
            <div>
              <h2 className="font-display text-lg font-bold tracking-tight text-slate-900">{formatFullDayDate(selected)}</h2>
              <span
                className={`mt-1.5 inline-block max-w-full px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                  dayReason ? 'bg-rose-100 text-rose-700' : dayEarly ? 'bg-amber-100 text-amber-800' : isSunday || isPast ? 'bg-slate-100 text-slate-600' : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                {dayReason
                  ? `Closed: ${dayReason}`
                  : dayEarly
                  ? `Open until ${clockText(dayEarly.closesAt)}: ${dayEarly.reason}`
                  : isSunday ? 'Closed on Sundays' : isPast ? 'Past' : 'Open'}
              </span>
              {dayBookings.length > 0 && <span className="ml-2 text-sm text-slate-500">{bookingsText(dayBookings.length)}</span>}
              {dayHoliday && (
                <p className="mt-2 text-sm text-slate-600">
                  <span className="font-semibold text-slate-900">Holiday: {dayHoliday}.</span>
                  {!isPast && !isSunday && !dayReason && !dayEarly && ' The shop is open unless the owner changes it.'}
                </p>
              )}
            </div>
            {isOwner && !isPast && !isSunday && (
              <div className="grid grid-cols-3 gap-1 p-1 rounded-full bg-slate-100" role="group" aria-label="The shop on this day">
                {[
                  { label: 'Open', on: !dayReason && !dayEarly, look: 'text-emerald-700', pick: () => (dayReason || dayEarly) && setIsReopening(true) },
                  { label: 'Half day', on: Boolean(dayEarly), look: 'text-amber-800', pick: () => setIsClosing('half') },
                  { label: 'Closed', on: Boolean(dayReason), look: 'text-rose-700', pick: () => !dayReason && setIsClosing('closed') },
                ].map((o) => (
                  <button
                    key={o.label}
                    type="button"
                    aria-pressed={o.on}
                    onClick={o.pick}
                    className={`h-9 rounded-full text-sm font-semibold transition cursor-pointer ${
                      o.on ? `bg-white shadow-sm ${o.look}` : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            )}
            {waiting > 0 && (
              <button
                type="button"
                onClick={onOpenNeedsNewDate}
                className="w-full h-10 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold shadow-md shadow-orange-500/25 transition cursor-pointer inline-flex items-center justify-center"
              >
                {waiting} {waiting === 1 ? 'needs' : 'need'} a new date
              </button>
            )}
          </div>
          {dayBookings.length === 0 ? (
            <p className="px-5 sm:px-6 py-8 text-center text-sm text-slate-500">No online bookings on this day.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {(showAll ? dayBookings : dayBookings.slice(0, DAY_PREVIEW)).map((t) => {
                const notes = parseTicketNotes(t.notes);
                const time = t.dropoff_window || notes.arrivalWindow;
                return (
                  <li key={t.id} className="px-5 sm:px-6 py-3 text-sm flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-slate-900 break-words">{t.customer_name || notes.customerName || 'Rider'}</p>
                      <p className="text-slate-500 break-words">
                        {[t.motorcycles?.model, t.motorcycles?.plate_number, t.service_type || 'General service'].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    {time && (
                      <span className="shrink-0 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-xs font-semibold whitespace-nowrap">
                        {formatArrivalWindow(time)}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {dayBookings.length > DAY_PREVIEW && (
            <div className="px-5 sm:px-6 py-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                className="text-sm font-semibold text-orange-600 hover:text-orange-700 cursor-pointer"
              >
                {showAll ? 'Show fewer' : `Show all ${dayBookings.length} bookings`}
              </button>
            </div>
          )}
        </section>

        {holidaysCard}
      </div>

      {isClosing && (
        <CloseShopModal
          kind={isClosing}
          startDate={selected}
          todayKey={todayKey}
          tickets={tickets}
          busy={busy}
          onClose={() => setIsClosing(null)}
          onConfirm={handleClose}
        />
      )}
      {isReopening && (dayReason || dayEarly) && (
        <ConfirmDialog
          title={`Open ${formatDayDate(selected)}?`}
          message={
            waiting > 0
              ? `Riders can book the whole day again. ${bookingsText(waiting)} without a new date will stay on this day, and those riders get a chat message.`
              : 'Riders can book the whole day again.'
          }
          confirmLabel="Open the shop"
          busy={busy}
          onConfirm={handleReopen}
          onClose={() => setIsReopening(false)}
        />
      )}
    </div>
  );
}
