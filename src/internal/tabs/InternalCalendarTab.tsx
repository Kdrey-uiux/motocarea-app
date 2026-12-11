import { useMemo, useState } from 'react';
import { InternalTicket, UserRole } from '../types/internal';
import ConfirmDialog from '../modals/ConfirmDialog';
import CloseShopModal from '../modals/CloseShopModal';
import { recordAuditLog } from '../utils/databaseAuditLogger';
import { toast } from '../utils/toast';
import { useNow } from '../hooks/useNow';
import { broadcastTicketSync } from '../../lib/realtimeSync';
import { isSundayDate } from '../../utils/workshopCapacity';
import { closeShopDays, daysToClose, isNotHereYet, needsNewDate, reopenShopDay, useShopClosures } from '../../utils/shopClosures';
import { parseTicketNotes } from '../../utils/ticketNotesParser';
import { formatArrivalWindow, formatDayDate, formatFullDayDate, localDateString } from '../../utils/dates';
import { Bike, ChevronLeft, ChevronRight, Inbox } from '../../components/icons';

interface InternalCalendarTabProps {
  tickets: InternalTicket[];
  currentRole: UserRole;
  currentUserName: string;
  /** Opens Queue › Needs action, where bookings on a closed day wait for a new date */
  onOpenNeedsNewDate: () => void;
}

const CARD = 'bg-white border border-slate-200/70 rounded-2xl sm:rounded-[1.75rem] card-elevated';
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ROUND_BTN =
  'w-9 h-9 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center transition cursor-pointer';

/** Bookings that no longer happen on their day */
const NOT_SHOWN = ['CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW'];

const bookingsText = (n: number) => `${n} ${n === 1 ? 'booking' : 'bookings'}`;

/**
 * Shop Calendar: online bookings per day, and the days the shop is closed. The owner closes
 * or reopens a day here (holiday, emergency, bad weather...); staff can only look.
 * Bookings on a closed day are not cancelled: they wait for a new date in Queue › Needs action.
 */
export default function InternalCalendarTab({ tickets, currentRole, currentUserName, onOpenNeedsNewDate }: InternalCalendarTabProps) {
  const isOwner = currentRole === 'admin';
  const closures = useShopClosures();
  const todayKey = localDateString(new Date(useNow()));
  const [selected, setSelected] = useState(todayKey);
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [isClosing, setIsClosing] = useState(false);
  const [isReopening, setIsReopening] = useState(false);
  const [busy, setBusy] = useState(false);

  // Phones: the day's details are under the calendar, so bring them into view when a day is tapped
  const pickDay = (dateKey: string) => {
    setSelected(dateKey);
    setIsReopening(false);
    if (window.matchMedia('(max-width: 1023px)').matches) {
      requestAnimationFrame(() =>
        document.getElementById('calendar-day')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      );
    }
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

  const upcomingClosed = useMemo(
    () => [...closures].filter(([date]) => date >= todayKey).sort(([a], [b]) => a.localeCompare(b)),
    [closures, todayKey]
  );

  const dayBookings = bookingsByDay.get(selected) ?? [];
  const dayReason = closures.get(selected);
  const isSunday = isSundayDate(selected);
  const isPast = selected < todayKey;
  const waiting = dayBookings.filter((t) => needsNewDate(t, closures)).length;

  const handleClose = async (from: string, to: string, reason: string) => {
    setBusy(true);
    const days = daysToClose(from, to);
    const moved = tickets.filter((t) => days.includes(t.dropoff_date || '') && !closures.has(t.dropoff_date || '') && isNotHereYet(t)).length;
    const result = await closeShopDays(from, to, reason);
    setBusy(false);
    if (!result.success) {
      toast.error(result.error || 'Could not close the shop.');
      return;
    }
    setIsClosing(false);
    const when = days.length > 1 ? `${formatDayDate(days[0])} to ${formatDayDate(days[days.length - 1])}` : formatDayDate(days[0]);
    toast.success(
      `Shop closed: ${when}.${moved > 0 ? ` ${bookingsText(moved)} moved to Queue, Needs action for a new date.` : ''}`
    );
    broadcastTicketSync({ action: 'SHOP_CLOSED' });
    await recordAuditLog({
      ticketCode: 'SYSTEM',
      action: 'SHOP_CLOSED',
      actor: currentUserName,
      details: `Closed ${when}. Reason: ${reason}.${moved > 0 ? ` ${bookingsText(moved)} need a new date.` : ''}`,
      previousValue: 'Open',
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
      details: `Reopened ${formatDayDate(selected)} (was closed: ${dayReason}).`,
      previousValue: 'Closed',
      newValue: 'Open',
    });
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] gap-5 items-start">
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
            <button type="button" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} className={ROUND_BTN}>
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button type="button" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} className={ROUND_BTN}>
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
            const sunday = isSundayDate(dateKey);
            const count = bookingsByDay.get(dateKey)?.length ?? 0;
            const isSelected = dateKey === selected;
            const isToday = dateKey === todayKey;
            const isPastDay = dateKey < todayKey;
            const label = [
              formatFullDayDate(dateKey),
              isToday && 'today',
              reason ? `closed, ${reason}` : sunday && 'closed',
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
                title={reason ? `Closed: ${reason}` : undefined}
                onClick={() => pickDay(dateKey)}
                className={`min-h-[4rem] sm:min-h-[5.5rem] min-w-0 rounded-2xl border-2 p-1 sm:p-2.5 flex flex-col items-center sm:items-start gap-0.5 text-left transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 ${
                  // Highlights are borders only: orange = today, dark = the picked day
                  isToday ? 'border-orange-500' : isSelected ? 'border-slate-400' : reason ? 'border-rose-100' : sunday ? 'border-transparent' : 'border-slate-100'
                } ${
                  reason
                    ? 'bg-rose-50 hover:bg-rose-100'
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
                ) : (
                  sunday && <span className="text-[10px] sm:text-xs text-slate-400 leading-tight">Closed</span>
                )}
                {count > 0 && (
                  <span
                    className={`mt-auto sm:w-full inline-flex items-center justify-center sm:justify-start gap-1 text-[11px] sm:text-xs font-medium leading-5 ${
                      isPastDay ? 'text-slate-400' : 'text-slate-600'
                    }`}
                  >
                    <Bike className="w-3.5 h-3.5 shrink-0" />
                    {count}
                    <span className="hidden sm:inline">booked</span>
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
            <Bike className="w-3.5 h-3.5 text-slate-600" /> Online bookings
          </li>
          <li className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded bg-rose-100 border border-rose-200" /> Closed by the owner
          </li>
        </ul>
      </section>

      <div className="space-y-5">
        {/* The picked day */}
        <section id="calendar-day" className={`${CARD} scroll-mt-20`}>
          <div className="px-5 py-4 border-b border-slate-100 space-y-3">
            <div>
              <h2 className="font-display text-lg font-bold tracking-tight text-slate-900">{formatFullDayDate(selected)}</h2>
              <span
                className={`mt-1.5 inline-block max-w-full px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                  dayReason ? 'bg-rose-100 text-rose-700' : isSunday ? 'bg-slate-100 text-slate-600' : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                {dayReason ? `Closed: ${dayReason}` : isSunday ? 'Closed on Sundays' : isPast ? 'Past' : 'Open'}
              </span>
              {dayBookings.length > 0 && <span className="ml-2 text-sm text-slate-500">{bookingsText(dayBookings.length)}</span>}
            </div>
            {isOwner && !isPast && !isSunday && (
              dayReason ? (
                <button
                  type="button"
                  onClick={() => setIsReopening(true)}
                  className="w-full h-10 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold transition cursor-pointer"
                >
                  Reopen
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsClosing(true)}
                  className="w-full h-10 rounded-full border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-sm font-semibold transition cursor-pointer"
                >
                  Close this day
                </button>
              )
            )}
            {waiting > 0 && (
              <button
                type="button"
                onClick={onOpenNeedsNewDate}
                className="w-full h-10 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition cursor-pointer inline-flex items-center justify-center gap-1.5"
              >
                <Inbox className="w-4 h-4" />
                {waiting} {waiting === 1 ? 'needs' : 'need'} a new date
              </button>
            )}
          </div>
          {dayBookings.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-slate-500">No online bookings on this day.</p>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-[26rem] overflow-y-auto">
              {dayBookings.map((t) => {
                const notes = parseTicketNotes(t.notes);
                const time = t.dropoff_window || notes.arrivalWindow;
                return (
                  <li key={t.id} className="px-5 py-3 text-sm">
                    <p className="font-semibold text-slate-900 break-words">
                      {t.customer_name || notes.customerName || 'Rider'}
                      <span className="font-normal text-slate-500"> · {t.motorcycles?.model || 'Motorcycle'}</span>
                    </p>
                    <p className="text-slate-600 break-words">{t.service_type || 'General service'}</p>
                    <p className="text-xs text-slate-500">
                      {[time && formatArrivalWindow(time), `#${t.ticket_code}`].filter(Boolean).join(' · ')}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* What is already closed from today on */}
        {upcomingClosed.length > 0 && (
          <section className={CARD}>
            <h2 className="px-5 py-4 border-b border-slate-100 font-display text-lg font-bold tracking-tight text-slate-900">Closed days</h2>
            <ul className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
              {upcomingClosed.map(([date, reason]) => (
                <li key={date}>
                  <button
                    type="button"
                    onClick={() => {
                      const [y, m] = date.split('-').map(Number);
                      setMonth(new Date(y, m - 1, 1));
                      pickDay(date);
                    }}
                    className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left text-sm hover:bg-slate-50 transition cursor-pointer"
                  >
                    <span className="font-semibold text-slate-900 whitespace-nowrap">{formatDayDate(date)}</span>
                    <span className="text-slate-500 truncate">{reason}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {isClosing && (
        <CloseShopModal
          startDate={selected}
          todayKey={todayKey}
          tickets={tickets}
          busy={busy}
          onClose={() => setIsClosing(false)}
          onConfirm={handleClose}
        />
      )}
      {isReopening && dayReason && (
        <ConfirmDialog
          title={`Reopen ${formatDayDate(selected)}?`}
          message={
            waiting > 0
              ? `Riders can book this day again. ${bookingsText(waiting)} without a new date will stay on this day, and those riders get a chat message.`
              : 'Riders can book this day again.'
          }
          confirmLabel="Reopen"
          busy={busy}
          onConfirm={handleReopen}
          onClose={() => setIsReopening(false)}
        />
      )}
    </div>
  );
}
