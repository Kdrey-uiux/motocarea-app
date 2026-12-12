import { useState, useMemo } from 'react';
import { motion } from 'motion/react';
import { broadcastTicketSync } from '../../lib/realtimeSync';
import { parseTicketReview, submitTicketReview, TicketReview } from '../../utils/ticketReviews';
import { ServiceTicket, Motorcycle, UserProfile } from '../../types/dashboard';
import {
  Wrench,
  Plus,
  Clock,
  Bike,
  X,
  Star,
  Loader2,
  MapPin,
  Navigation,
  Phone,
  ChevronRight,
} from '../../components/icons';
import { BTN_PRIMARY, BTN_SECONDARY } from '../../components/ui/buttonStyles';
import { useShopInfo } from '../../utils/shopInfo';
import MechanicAvatar from '../../components/MechanicAvatar';
import CopyTicketCode from '../../components/CopyTicketCode';
import { mechanicPhotoKey, useMyMechanicPhotos } from '../../lib/mechanicPhotos';
import { getTicketDisplayDate } from '../../utils/ticketDates';
import { parseTicketNotes } from '../../utils/ticketNotesParser';
import { bikeStateOf, todayKey } from '../../utils/riderBookingState';
import { formatPauseDate, MISSED_POLICY, MissedSummary } from '../../lib/missedPolicy';
import {
  getNextService,
  formatServiceDate,
  nextServiceShort,
  PMS_INTERVAL_MONTHS,
  suggestBikeToBook,
} from '../../utils/serviceSchedule';
import { CARD } from '../ui';
import StatusStrip from '../../components/ui/StatusStrip';
import { formatDayDate, formatArrivalWindow } from '../../utils/dates';
import { riderStageName, riderStagesFor, riderStepOf } from '../../utils/serviceStages';
import { closedDayText, needsNewDate, useShopClosures } from '../../utils/shopClosures';
import { isQuickJobTicket, riderWorkstationText } from '../../utils/workshopBays';

/** A missed drop-off stays on the dashboard this many days */
const MISSED_NOTICE_DAYS = 14;
const DISMISSED_MISSED_KEY = 'motocare_dismissed_missed_notices';

/** "2026-12-03" -> "Thu, Dec 3", or "today" */
function formatDropoffDay(dateKey?: string): string {
  if (dateKey && dateKey === todayKey()) return 'today';
  return formatDayDate(dateKey);
}

interface OverviewTabProps {
  userProfile?: UserProfile | null;
  activeTickets: ServiceTicket[];
  motorcycles: Motorcycle[];
  serviceHistory: ServiceTicket[];
  onBookClick: (bikeId?: string) => void;
  /** No motorcycle yet: opens "Add a motorcycle" */
  onAddMotorcycle?: () => void;
  onViewHistoryClick?: () => void;
  onRequestCancelTicket?: (ticket: ServiceTicket) => void;
  onRescheduleClick?: (ticket: ServiceTicket) => void;
  onRefreshData?: () => void;
  /** Missed booking policy: count and pause (null before migration 35) */
  missedSummary?: MissedSummary | null;
}

export default function OverviewTab({
  missedSummary = null,
  userProfile,
  activeTickets,
  motorcycles,
  serviceHistory,
  onBookClick,
  onAddMotorcycle,
  onViewHistoryClick,
  onRequestCancelTicket,
  onRescheduleClick,
  onRefreshData,
}: OverviewTabProps) {
  const shop = useShopInfo();
  // Bookings on a day the owner closed the shop need a new date
  const closures = useShopClosures();
  const closedBookings = activeTickets.filter((t) => needsNewDate(t, closures));
  const closedText = (t: ServiceTicket) => closedDayText(t.dropoff_date, closures);
  // Support switching between multiple active booked motorcycles
  const [selectedTicketId, setSelectedTicketId] = useState<string>(
    activeTickets.length > 0 ? activeTickets[0].id : ''
  );

  // If the selected ticket is gone (completed/cancelled), the first active ticket is shown instead

  const activeTicket =
    activeTickets.find((t) => t.id === selectedTicketId) ||
    (activeTickets.length > 0 ? activeTickets[0] : null);

  // Photo of the mechanic on the rider's own ticket (only when the owner added one with consent)
  const mechanicPhotos = useMyMechanicPhotos(mechanicPhotoKey(activeTickets));
  const activeMechanicPhoto = activeTicket ? mechanicPhotos.get(activeTicket.id) ?? null : null;

  // The motorcycle suggested after login: not in the shop, maintenance due soonest
  const { primaryBike } = useMemo(() => {
    const busy = new Set(activeTickets.map((t) => t.motorcycle_id).filter((id): id is string => Boolean(id)));
    const suggested = suggestBikeToBook(motorcycles, serviceHistory, busy);
    // While one motorcycle is in the shop, another one that is free can still be booked
    return { primaryBike: suggested };
  }, [motorcycles, serviceHistory, activeTickets]);

  // Exact booked motorcycle details
  const activeBikeModel = activeTicket?.motorcycles?.model || primaryBike?.model || 'No motorcycle yet';
  const activeBikePlate = activeTicket?.motorcycles?.plate_number || primaryBike?.plate_number || '—';

  // The motorcycle in focus (in the shop, else the suggested one)
  const scheduleBike =
    (activeTicket?.motorcycle_id && motorcycles.find((b) => b.id === activeTicket.motorcycle_id)) || primaryBike;
  const primaryNextService = primaryBike ? getNextService(primaryBike, serviceHistory) : null;

  // Where the motorcycle is: waiting, booked, in the shop, or ready
  const bikeState = bikeStateOf(activeTicket);

  const isReady = activeTicket?.status === 'READY_FOR_PICKUP';
  const isPending =
    activeTicket?.status === 'PENDING_CONFIRMATION' ||
    Boolean(activeTicket?.notes && activeTicket.notes.includes('[BOOKING:PENDING_CONFIRMATION]'));
  const notArrivedYet = bikeState === 'waiting' || bikeState === 'booked';
  const currentStage = activeTicket ? (isReady ? 5 : isPending || notArrivedYet ? 0 : activeTicket.stage) : 0;

  // Interactive Stage Inspection State (Defaults to active stage or Stage 1)
  const [inspectedStageStep, setInspectedStageStep] = useState<number>(currentStage > 0 ? currentStage : 1);

  // Synchronize inspected stage when the ticket, its stage, or its status changes
  // (not on every data refresh, so the rider's selected stage stays put)
  const activeTicketId = activeTicket?.id;
  const activeStageForInspect = activeTicket
    ? activeTicket.status === 'READY_FOR_PICKUP'
      ? 5
      : activeTicket.status === 'PENDING_CONFIRMATION' ||
        Boolean(activeTicket.notes && activeTicket.notes.includes('[BOOKING:PENDING_CONFIRMATION]'))
      ? 1
      : activeTicket.stage
    : 0;
  const inspectKey = `${activeTicketId ?? ''}:${activeStageForInspect}`;
  const [lastInspectKey, setLastInspectKey] = useState(inspectKey);
  // Whether the rider tapped a step (before that, a motorcycle not in the shop shows a hint instead)
  const [stepTapped, setStepTapped] = useState(false);
  if (inspectKey !== lastInspectKey) {
    setLastInspectKey(inspectKey);
    setStepTapped(false);
    if (activeTicketId) setInspectedStageStep(activeStageForInspect > 0 ? activeStageForInspect : 1);
  }

  // Detect any missed drop-off bookings to prompt immediate rescheduling
  // Missed drop-off notice: the latest missed booking from the last 14 days, unless the rider
  // already has a new booking for that motorcycle or hid the notice on this device
  const [dismissedMissed, setDismissedMissed] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(DISMISSED_MISSED_KEY) || '[]');
      return Array.isArray(saved) ? saved.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  });
  const dismissMissed = (ticketId: string) => {
    const next = [...dismissedMissed, ticketId].slice(-50);
    setDismissedMissed(next);
    try {
      localStorage.setItem(DISMISSED_MISSED_KEY, JSON.stringify(next));
    } catch {
      // private window: hidden until the page reloads
    }
  };
  // Fixed when the dashboard opens (enough for a 14-day window)
  const [missedCutoff] = useState(() => Date.now() - MISSED_NOTICE_DAYS * 24 * 60 * 60 * 1000);
  const missedNotice = useMemo(() => {
    const cutoff = missedCutoff;
    const sameBike = (a: ServiceTicket, b: ServiceTicket) =>
      (a.motorcycle_id && a.motorcycle_id === b.motorcycle_id) ||
      (a.motorcycles?.plate_number && a.motorcycles.plate_number === b.motorcycles?.plate_number);
    return (
      (serviceHistory || [])
        .filter((t) => t.status === 'MISSED' || t.status === 'NO_SHOW')
        .filter((t) => getTicketDisplayDate(t).getTime() >= cutoff)
        .filter((t) => !dismissedMissed.includes(t.id))
        .filter((t) => !activeTickets.some((a) => sameBike(a, t)))
        .sort((a, b) => getTicketDisplayDate(b).getTime() - getTicketDisplayDate(a).getTime())[0] || null
    );
  }, [serviceHistory, activeTickets, dismissedMissed, missedCutoff]);

  const [reviewRating, setReviewRating] = useState<number>(5);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [reviewComment, setReviewComment] = useState<string>('');
  const [isSubmittingReview, setIsSubmittingReview] = useState<boolean>(false);
  // Shown under the Submit button when sending the review failed
  const [reviewError, setReviewError] = useState('');
  const [submittedReviewTicketId, setSubmittedReviewTicketId] = useState<string | null>(null);

  const recentUnreviewedCompleted = useMemo(() => {
    return (serviceHistory || []).find(
      (t) =>
        t.status === 'COMPLETED' &&
        !parseTicketReview(t.notes) &&
        t.id !== submittedReviewTicketId
    );
  }, [serviceHistory, submittedReviewTicketId]);

  const handleSubmitReview = async (ticket: ServiceTicket) => {
    // The button stays off until a star is tapped
    if (reviewRating < 1) return;
    setReviewError('');
    setIsSubmittingReview(true);
    try {
      const newReview: TicketReview = {
        rating: reviewRating,
        comment: reviewComment.trim(),
        reviewed_at: new Date().toISOString(),
        reviewer_name: userProfile?.full_name || 'Verified Rider',
        bike_model: ticket.motorcycles?.model || 'Motorcycle Unit',
      };
      await submitTicketReview(ticket, newReview);

      setSubmittedReviewTicketId(ticket.id);
      setReviewComment('');

      broadcastTicketSync({ ticketId: ticket.id, action: 'REVIEW_SUBMITTED' });

      if (onRefreshData) onRefreshData();
    } catch (err) {
      console.error('Failed to submit review:', err);
      setReviewError("Couldn't send your review. Please check your connection and try again.");
    } finally {
      setIsSubmittingReview(false);
    }
  };

  // Quick jobs (an hour or less, no lift) skip Inspection and Testing, so the rider sees 3 steps
  const isQuickJob = Boolean(activeTicket && isQuickJobTicket(activeTicket));
  const stages = riderStagesFor(isQuickJob);

  const inspectedStage = stages.find((s) => s.step === inspectedStageStep) || stages[0];

  // "What's next": the status, a short title, and one short line (details are in the cards below)
  // Shown only when there is something to tell (no card for "no booking": the menu has Book Service)
  const whatsNext: { status: string; tone: 'action' | 'info'; title: string; detail: string } | null = (() => {
    if (activeTicket && needsNewDate(activeTicket, closures)) {
      return {
        status: 'Needs a new date',
        tone: 'action',
        title: 'Pick a new date',
        detail: `${closedText(activeTicket)} Your booking is saved.`,
      };
    }
    if (activeTicket) {
      const day = formatDropoffDay(activeTicket.dropoff_date);
      const arrival = parseTicketNotes(activeTicket.notes).arrivalWindow;
      const when = [day, arrival ? formatArrivalWindow(arrival) : ''].filter(Boolean).join(', ');
      switch (bikeState) {
        case 'waiting':
          return {
            status: 'Waiting for approval',
            tone: 'info',
            title: when ? `Drop-off ${when.startsWith('today') ? '' : 'on '}${when}` : '',
            detail: "We'll email you once it's accepted.",
          };
        case 'booked':
          return {
            status: 'Accepted',
            tone: 'action',
            title: when ? `Bring it in ${when.startsWith('today') ? '' : 'on '}${when}` : 'Bring it in',
            detail: 'Show your ticket code at the counter.',
          };
        case 'ready':
          return {
            status: 'Ready for pickup',
            tone: 'action',
            title: 'Come pick it up',
            detail: 'Pay cash at the counter.',
          };
        default: {
          const stage = stages.find((st) => st.step === activeTicket.stage);
          return {
            status: 'In the shop',
            tone: 'action',
            title: stage ? `${stage.name} · step ${riderStepOf(stage.step, isQuickJob).step} of ${stages.length}` : '',
            detail: "We'll tell you when it's ready.",
          };
        }
      }
    }
    if (primaryBike && primaryNextService && (primaryNextService.status === 'OVERDUE' || primaryNextService.status === 'DUE_SOON')) {
      const overdue = primaryNextService.status === 'OVERDUE';
      const left = primaryNextService.daysLeft ?? 0;
      return {
        status: overdue ? 'Check-up overdue' : 'Check-up soon',
        tone: 'action',
        title: primaryBike.model,
        detail: overdue
          ? `${Math.abs(left)} day${Math.abs(left) === 1 ? '' : 's'} late.`
          : left === 0
          ? 'Today.'
          : `In ${left} day${left === 1 ? '' : 's'}.`,
      };
    }
    return null;
  })();

  return (
    <div className="space-y-6 pb-8">
      {/* 1. Greeting: one line on most phones; grows smoothly with the screen; long names wrap */}
      <h2 className="px-1 pt-1 sm:pt-2 text-[clamp(1.5rem,5.5vw,2.5rem)] font-extrabold text-slate-900 tracking-[-0.03em] leading-tight break-words">
        {/* New riders (nothing booked yet) get a plain welcome, not "welcome back" */}
        {activeTickets.length === 0 && serviceHistory.length === 0 ? 'Welcome' : 'Welcome back'}, <span className="text-orange-500">{userProfile?.full_name?.trim().split(/\s+/)[0] || 'Rider'}</span>
      </h2>

      {/* 1.2 What's next: status, short title, one short line. Phones: stacked; bigger screens: one line.
          Same height with or without the Cancel button, so switching bookings doesn't make it jump. */}
      {whatsNext && (
        <StatusStrip
          status={whatsNext.status}
          tone={whatsNext.tone}
          title={whatsNext.title}
          detail={whatsNext.detail}
          actions={
            <>
              {activeTicket && onRescheduleClick && needsNewDate(activeTicket, closures) && (
                <button type="button" onClick={() => onRescheduleClick(activeTicket)} className={BTN_PRIMARY}>
                  Pick a new date
                </button>
              )}
              {/* Cancel sits with the booking it cancels; only before work starts */}
              {activeTicket && onRequestCancelTicket && (activeTicket.stage === 1 || isPending) && (
                <button type="button" onClick={() => onRequestCancelTicket(activeTicket)} className={BTN_SECONDARY}>
                  Cancel booking
                </button>
              )}
            </>
          }
        />
      )}

      {/* 1.5 More than one booking: pick which one the cards below show */}
      {activeTickets.length > 1 && (
        <div className={`${CARD} p-4 sm:p-5 space-y-3`}>
          <h3 className="text-sm font-bold text-slate-900">
            Your bookings <span className="font-normal text-slate-400">({activeTickets.length})</span>
          </h3>

          <div
            className={`flex gap-2.5 overflow-x-auto pb-1 scrollbar-none snap-x sm:grid sm:overflow-visible sm:pb-0 ${
              activeTickets.length === 2
                ? 'sm:grid-cols-2'
                : activeTickets.length === 3
                ? 'sm:grid-cols-3'
                : 'sm:grid-cols-2 lg:grid-cols-4'
            }`}
          >
            {activeTickets.map((t, idx) => {
              const isSelected = t.id === activeTicket?.id;
              const isTicketReady = t.status === 'READY_FOR_PICKUP';
              const bikeLabel = t.motorcycles?.model || `Motorcycle ${idx + 1}`;
              const plateLabel = t.motorcycles?.plate_number || 'No plate';

              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedTicketId(t.id)}
                  aria-pressed={isSelected}
                  className={`px-4 py-3 rounded-2xl transition cursor-pointer text-left w-[75%] max-w-[260px] sm:w-auto sm:max-w-none min-w-0 snap-start shrink-0 sm:shrink border ${
                    isSelected
                      ? 'border-orange-500 ring-1 ring-orange-500 bg-white'
                      : 'border-slate-200 bg-white hover:border-orange-300'
                  }`}
                >
                  <span className="block text-sm font-bold text-slate-900 truncate">{bikeLabel}</span>
                  <span className="mt-0.5 block text-xs truncate">
                    <span className={`font-semibold ${isSelected ? 'text-orange-600' : 'text-slate-600'}`}>
                      {isTicketReady ? 'Ready' : riderStageName(t.stage)}
                    </span>
                    <span className="text-slate-400"> · {plateLabel}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 1.8 Updates: missed drop-off and booking pause ("waiting for the shop" is already in What's next) */}
      {(missedNotice || missedSummary?.pausedUntil || closedBookings.some((t) => t.id !== activeTicket?.id)) && (
        <ul className={`${CARD} divide-y divide-slate-100 overflow-hidden`}>
          {/* Other bookings on a closed day (the one on screen is already in What's next) */}
          {closedBookings
            .filter((t) => t.id !== activeTicket?.id)
            .map((t) => (
              <li key={t.id} className="px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-bold text-slate-900">{t.motorcycles?.model || 'Your booking'} needs a new date</p>
                  <p className="text-sm text-slate-600">{closedText(t)}</p>
                </div>
                {onRescheduleClick && (
                  <button type="button" onClick={() => onRescheduleClick(t)} className={BTN_PRIMARY}>
                    Pick a new date
                  </button>
                )}
              </li>
            ))}
          {missedSummary?.pausedUntil && (
            <li className="px-4 py-4 sm:px-5">
              <p className="text-sm font-bold text-rose-600">
                Online booking is paused until {formatPauseDate(missedSummary.pausedUntil)}
              </p>
              <p className="text-sm text-slate-600 mt-0.5 leading-relaxed">
                You missed {missedSummary.missedCount} bookings within {MISSED_POLICY.windowDays} days. You can still walk in
                during shop hours. If you had a reason, please call or message the shop.
              </p>
            </li>
          )}

          {missedNotice && !missedSummary?.pausedUntil && (
            <li className="relative px-4 py-3.5 sm:px-5 pr-12 sm:pr-14">
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-100 text-rose-700 whitespace-nowrap">
                      Missed
                    </span>
                    <span className="text-[15px] font-bold text-slate-900">
                      {missedNotice.motorcycles?.model || 'Drop-off'} ·{' '}
                      {getTicketDisplayDate(missedNotice).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                    </span>
                  </div>
                  {/* Warning only from the 2nd miss */}
                  {missedSummary && missedSummary.missedCount >= MISSED_POLICY.strikes - 1 && (
                    <p className="text-[13px] font-semibold text-rose-600">
                      One more miss and online booking stops for {MISSED_POLICY.pauseDays} days.
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => (onRescheduleClick ? onRescheduleClick(missedNotice) : onBookClick())}
                  className="w-full sm:w-auto shrink-0 h-10 px-5 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition cursor-pointer"
                >
                  Pick a new date
                </button>
              </div>
              {/* Hide this notice (remembered on this device) */}
              <button
                type="button"
                onClick={() => dismissMissed(missedNotice.id)}
                className="absolute top-3 right-3 sm:top-1/2 sm:-translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Hide this notice"
                title="Hide"
              >
                <X className="w-4 h-4" />
              </button>
            </li>
          )}

        </ul>
      )}

      {/* 1.96 Post-Service Star Rating & Customer Review Card */}
      {recentUnreviewedCompleted && (
        <div className={`${CARD} px-4 py-3 sm:px-5 animate-in fade-in duration-200`}>
          <div className="flex flex-col lg:flex-row lg:items-center gap-2.5 lg:gap-4">
            {/* Title */}
            <div className="flex items-center gap-2.5 min-w-0 lg:w-64 shrink-0">
              <div className="flex w-8 h-8 rounded-[10px] bg-orange-500 text-white items-center justify-center shrink-0 shadow-sm shadow-orange-500/30">
                <Star className="w-4 h-4 fill-current" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 leading-tight">How was your service?</h3>
                <p className="text-[11px] text-slate-500 truncate">
                  <strong className="text-slate-700">{recentUnreviewedCompleted.motorcycles?.model || 'Your motorcycle'}</strong> · {recentUnreviewedCompleted.ticket_code}
                </p>
              </div>
            </div>

            {/* Stars */}
            <div className="flex items-center gap-1.5 shrink-0">
              <div className="flex items-center" role="radiogroup" aria-label="Rating">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    role="radio"
                    aria-checked={reviewRating === star}
                    aria-label={`${star} star${star > 1 ? 's' : ''}`}
                    onClick={() => setReviewRating(star)}
                    onMouseEnter={() => setHoverRating(star)}
                    onMouseLeave={() => setHoverRating(0)}
                    className="p-0.5 text-slate-300 hover:scale-110 transition cursor-pointer"
                  >
                    <Star
                      className={`w-5 h-5 ${
                        (hoverRating || reviewRating) >= star
                          ? 'text-orange-400 fill-orange-400'
                          : 'text-slate-200'
                      }`}
                    />
                  </button>
                ))}
              </div>
              <span className="text-[11px] font-semibold text-slate-500 w-14">
                {reviewRating > 0 ? `${reviewRating}/5` : 'Tap a star'}
              </span>
            </div>

            {/* Comment + submit */}
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <input
                type="text"
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                placeholder="Optional comment"
                aria-label="Optional comment about the repair, the wait, or the staff"
                className="flex-1 min-w-0 h-9 bg-slate-50 border border-slate-200 rounded-full px-3.5 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-orange-500 transition"
              />
              <button
                type="button"
                disabled={isSubmittingReview || reviewRating === 0}
                onClick={() => handleSubmitReview(recentUnreviewedCompleted)}
                className="h-9 shrink-0 px-4 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white font-semibold text-xs rounded-full shadow-sm shadow-orange-500/25 transition cursor-pointer flex items-center gap-1.5"
              >
                {isSubmittingReview && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Submit</span>
              </button>
            </div>
          </div>
          {reviewError && (
            <p role="alert" className="mt-2 text-xs text-rose-600">
              {reviewError}
            </p>
          )}
        </div>
      )}

      {/* 2. Top Bento Grid Row: VIP Pass (5 cols) & Interactive Stage Stepper (7 cols) */}
      <motion.div
        className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5"
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: '0px 0px -10% 0px' }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
      >
        {/* Card 1: the rider's motorcycle and where it is right now */}
        <div className="lg:col-span-5 bg-white border border-slate-200/80 rounded-2xl sm:rounded-[1.75rem] p-4 sm:p-5 card-elevated flex flex-col justify-between space-y-3.5">
          <h3 className="text-sm font-bold text-slate-900">Your motorcycle</h3>

          {!activeTicket && !primaryBike ? (
            <p className="flex-1 flex items-center justify-center text-center p-6 rounded-2xl border border-dashed border-slate-200 bg-slate-50 text-sm text-slate-500">
              No motorcycle saved yet. Add it once and booking only takes a few taps.
            </p>
          ) : (
          <>
          {/* Orange motorcycle card (fixed colours so it looks the same in light and dark mode) */}
          <div className="rounded-2xl p-4 sm:p-5 text-white shadow-md shadow-orange-500/20 relative overflow-hidden space-y-3.5 bg-gradient-to-br from-[#fb923c] via-[#f97316] to-[#c2410c]">
            <Bike
              aria-hidden="true"
              className="pointer-events-none absolute -right-5 -bottom-7 w-36 h-36 text-white/10"
              strokeWidth={1.25}
            />

            <div className="flex items-center justify-between gap-2 relative z-10">
              <span className="text-xs font-bold tracking-wider uppercase text-white/90 flex items-center gap-1.5 whitespace-nowrap">
                <Bike className="w-4 h-4" />
                MotoCare
              </span>
              {scheduleBike?.year_model && (
                <span className="text-[10px] bg-white/20 px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider text-white border border-white/25 whitespace-nowrap">
                  {scheduleBike.year_model} model
                </span>
              )}
            </div>

            <div className="relative z-10 space-y-0.5 min-w-0">
              <div className="text-sm text-white font-semibold break-words">{activeBikeModel}</div>
              <div className="text-3xl sm:text-4xl font-extrabold tracking-wide text-white break-all">
                {activeBikePlate}
              </div>
            </div>

            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 text-white pt-3 border-t border-white/25 relative z-10">
              <div className="min-w-0">
                <span className="text-white/85 text-xs block mb-0.5">
                  {activeTicket ? 'Ticket code' : 'Odometer'}
                </span>
                {activeTicket ? (
                  <CopyTicketCode code={activeTicket.ticket_code} tone="onColor" />
                ) : (
                  <span className="text-base font-bold truncate block">{primaryBike?.odometer || '—'}</span>
                )}
              </div>
              {activeTicket && (
                <div className="text-right min-w-0">
                  <span className="text-white/85 text-xs block mb-0.5">Workstation</span>
                  <span className="text-base sm:text-lg font-bold truncate block">{riderWorkstationText(activeTicket)}</span>
                </div>
              )}
            </div>
          </div>

          {/* Service and mechanic (the status itself is in What's next) */}
          {activeTicket && (
            <dl className="divide-y divide-slate-100 text-sm">
              <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0">
                <dt className="text-slate-500 shrink-0">Service</dt>
                <dd className="font-semibold text-slate-900 text-right break-words min-w-0">{activeTicket.service_type || '—'}</dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-2.5 last:pb-0">
                <dt className="text-slate-500 shrink-0">Mechanic</dt>
                <dd className="flex items-center justify-end gap-2 min-w-0">
                  {activeTicket.assigned_mechanic && activeMechanicPhoto && (
                    <MechanicAvatar name={activeTicket.assigned_mechanic} photoUrl={activeMechanicPhoto} size={24} />
                  )}
                  {activeTicket.assigned_mechanic ? (
                    <span className="font-semibold text-slate-900 truncate">{activeTicket.assigned_mechanic}</span>
                  ) : (
                    <span className="text-slate-400 truncate">
                      {bikeState === 'waiting' || bikeState === 'booked' ? 'Assigned when it arrives' : 'Not assigned yet'}
                    </span>
                  )}
                </dd>
              </div>
            </dl>
          )}
          </>
          )}

          {/* The one Book Service button on this page (or add the first motorcycle) */}
          {!activeTicket ? (
            <button
              type="button"
              onClick={() => (primaryBike || !onAddMotorcycle ? onBookClick(primaryBike?.id) : onAddMotorcycle())}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition active:scale-95 cursor-pointer"
            >
              {primaryBike ? <Wrench className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              {primaryBike ? 'Book Service for this motorcycle' : onAddMotorcycle ? 'Add your motorcycle' : 'Book Service'}
            </button>
          ) : null}
        </div>

        {/* Card 2: Interactive Workshop Progress (Clickable Stages & Booked Motorcycle Display) */}
        <div id="tour-active-tracker" className="lg:col-span-7 bg-white border border-slate-200/80 rounded-2xl sm:rounded-[1.75rem] p-3.5 sm:p-5 card-elevated flex flex-col justify-between space-y-4">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900">Repair status</h3>
            {!activeTicket && <p className="text-xs text-slate-400">How a repair goes, step by step</p>}
          </div>

          {/* The steps as circles on one line: orange up to where the motorcycle is now. Tap a step to read about it. */}
          <ol aria-label="Repair steps" className="grid pt-2 sm:pt-4" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}>
            {stages.map((st, i) => {
              // Only a real job gets the orange steps
              const isNow = Boolean(activeTicket) && st.step === currentStage;
              const isDone = activeTicket ? st.step < currentStage : false;
              // Nothing is highlighted until a step is picked (or the motorcycle is at a step)
              const isInspected = st.step === inspectedStageStep && (currentStage > 0 || stepTapped);

              return (
                <li key={st.step} className="relative flex justify-center" aria-current={isNow ? 'step' : undefined}>
                  {/* The line from the step before */}
                  {i > 0 && (
                    <span
                      aria-hidden="true"
                      className={`absolute top-[15px] sm:top-[17px] right-1/2 w-full h-1 rounded-full ${
                        isDone || isNow ? 'bg-orange-500' : 'bg-slate-200'
                      }`}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      // Tapping the open step again closes it (back to the hint / the current step)
                      if (stepTapped && st.step === inspectedStageStep) {
                        setStepTapped(false);
                        setInspectedStageStep(currentStage > 0 ? currentStage : 1);
                        return;
                      }
                      setInspectedStageStep(st.step);
                      setStepTapped(true);
                    }}
                    className="group relative z-[1] flex flex-col items-center gap-2 min-w-0 px-0.5 rounded-xl cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
                    title={`What happens at ${st.name}`}
                  >
                    <span
                      className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center text-xs sm:text-sm font-bold transition ${
                        isNow
                          ? 'bg-orange-500 text-white ring-4 ring-orange-100'
                          : isDone
                          ? 'bg-orange-500 text-white'
                          : 'bg-white border-2 border-slate-200 text-slate-400 group-hover:border-orange-300'
                      } ${isInspected && !isNow ? 'outline outline-2 outline-offset-2 outline-orange-300' : ''}`}
                    >
                      {isDone ? '✓' : i + 1}
                    </span>
                    <span
                      className={`text-[10px] sm:text-xs font-bold uppercase tracking-tight text-center leading-none ${
                        isInspected || isNow ? 'text-orange-600' : 'text-slate-500'
                      }`}
                    >
                      {st.name}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>

          {/* What happens at the step: plain text, no box */}
          {currentStage === 0 && !stepTapped ? (
            <p className="text-sm text-slate-500 text-center">
              <span className="font-medium text-slate-700">Tap a step</span> to see what happens there.
            </p>
          ) : (
            <div className="space-y-0.5">
              <div className="flex items-start justify-between gap-3">
              <p className="text-sm font-semibold text-slate-900">
                {inspectedStage.name}
                {activeTicket && currentStage > 0 && (
                  <span
                    className={`font-semibold ${
                      inspectedStage.step < currentStage
                        ? 'text-slate-500'
                        : inspectedStage.step === currentStage
                        ? 'text-orange-600'
                        : 'text-slate-400'
                    }`}
                  >
                    {' · '}
                    {inspectedStage.step < currentStage ? 'Done' : inspectedStage.step === currentStage ? 'Now' : 'Next'}
                  </span>
                )}
              </p>
              {stepTapped && (currentStage === 0 || inspectedStage.step !== currentStage) && (
                <button
                  type="button"
                  onClick={() => {
                    setStepTapped(false);
                    setInspectedStageStep(currentStage > 0 ? currentStage : 1);
                  }}
                  className="text-xs font-semibold text-orange-600 hover:text-orange-700 cursor-pointer shrink-0"
                >
                  {currentStage > 0 ? 'Back to now' : 'Close'}
                </button>
              )}
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">{inspectedStage.desc}</p>
            </div>
          )}

        </div>
      </motion.div>

      {/* 3. Maintenance schedule: when each motorcycle is due next */}
      <motion.div
        id="tour-maintenance"
        className={`${CARD} p-4 sm:p-6 space-y-4`}
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: '0px 0px -10% 0px' }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900">Maintenance reminder</h3>
            <p className="text-sm text-slate-500">
              A friendly reminder {PMS_INTERVAL_MONTHS} months after the last service, by email. Come in sooner if something feels wrong.
            </p>
          </div>
          {onViewHistoryClick && serviceHistory.length > 0 && (
            <button
              type="button"
              onClick={onViewHistoryClick}
              className={`${BTN_SECONDARY} self-start`}
            >
              View history <ChevronRight className="w-4 h-4" />
            </button>
          )}
        </div>

        {motorcycles.length === 0 ? (
          // No motorcycle yet: say what this card will do, and the one step to get there
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-5 py-7 text-center">
            <span className="mx-auto w-11 h-11 rounded-full bg-white border border-slate-200 text-orange-500 flex items-center justify-center">
              <Bike className="w-5 h-5" />
            </span>
            <p className="mt-3 text-sm font-semibold text-slate-900">No motorcycle yet</p>
            <p className="mt-1 text-sm text-slate-500 max-w-sm mx-auto">
              Add your motorcycle and we&apos;ll remind you when it&apos;s time for a check-up.
            </p>
            {onAddMotorcycle && (
              <button type="button" onClick={onAddMotorcycle} className={`${BTN_PRIMARY} mt-4`}>
                Add motorcycle
              </button>
            )}
          </div>
        ) : (
          <ul className={`grid gap-2.5 ${motorcycles.length > 1 ? 'sm:grid-cols-2' : ''}`}>
            {motorcycles.map((bike) => {
              const info = getNextService(bike, serviceHistory);
              const open = activeTickets.find((t) => t.motorcycle_id === bike.id) ?? null;
              const openState = open ? bikeStateOf(open) : null;
              const due = info.daysLeft !== null && info.daysLeft <= 0;
              const soon = info.status === 'DUE_SOON';
              return (
                <li
                  key={bike.id}
                  className={`rounded-2xl border p-4 flex flex-col gap-3 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_10px_24px_-12px_rgba(15,23,42,0.25)] ${
                    due && !open ? 'border-orange-200 bg-orange-50/50' : 'border-slate-200/80 bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex items-center gap-3">
                      <span className="shrink-0 w-11 h-11 rounded-xl bg-orange-50 text-orange-500 flex items-center justify-center" aria-hidden="true">
                        <Bike className="w-6 h-6" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 break-words">{bike.model}</p>
                        <p className="text-[13px] text-slate-500">{bike.plate_number}</p>
                      </div>
                    </div>
                    {open && (
                      <span className="shrink-0 text-xs font-semibold text-slate-500">
                        {openState === 'ready' ? 'Ready for pickup' : openState === 'in_shop' ? 'At the shop' : 'Booked'}
                      </span>
                    )}
                  </div>

                  {info.status === 'NO_RECORD' ? (
                    <p className="text-sm text-slate-500 pt-3 border-t border-slate-100">Reminders start after its first service with us.</p>
                  ) : (
                    <>
                      <div className="pt-3 border-t border-slate-100">
                        {due ? (
                          <p className="text-sm font-semibold text-orange-700">Time for a check-up</p>
                        ) : (
                          <p className="text-sm text-slate-600">
                            We&apos;ll remind you on{' '}
                            <span className={`font-semibold ${soon ? 'text-orange-600' : 'text-slate-900'}`}>{nextServiceShort(info)}</span>
                          </p>
                        )}
                        <p className="mt-0.5 text-xs text-slate-500">
                          Last service {info.lastServiceDate ? formatServiceDate(info.lastServiceDate) : '—'}
                        </p>
                      </div>
                      {(due || soon) && !open && (
                        <button type="button" onClick={() => onBookClick(bike.id)} className={`${BTN_PRIMARY} self-start`}>
                          Book a check-up
                        </button>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </motion.div>

      {/* 4. Shop location: open the map or get directions in Google Maps */}
      <motion.div
        className={`${CARD} overflow-hidden grid grid-cols-1 lg:grid-cols-12`}
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: '0px 0px -10% 0px' }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="lg:col-span-7 h-52 sm:h-64 lg:h-auto lg:min-h-[260px] bg-slate-100">
          <iframe
            title={`Map of ${shop.name}`}
            src={shop.mapEmbedUrl}
            className="w-full h-full border-0"
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
          />
        </div>
        <div className="lg:col-span-5 p-5 sm:p-7 flex flex-col justify-between gap-5">
          <div className="space-y-3">
            <h3 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              Find <span className="text-orange-500">MotoCare</span>
            </h3>
            <div className="space-y-2 text-sm text-slate-600">
              <p className="flex items-start gap-2">
                <MapPin className="w-4 h-4 text-orange-500 shrink-0 mt-0.5" />
                <span>{shop.address}</span>
              </p>
              <p className="flex items-start gap-2">
                <Clock className="w-4 h-4 text-orange-500 shrink-0 mt-0.5" />
                <span>{shop.hours}</span>
              </p>
              <p className="flex items-start gap-2">
                <Phone className="w-4 h-4 text-orange-500 shrink-0 mt-0.5" />
                <span className="select-all">{shop.phone}</span>
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <a
              href={shop.directionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition active:scale-95"
            >
              <Navigation className="w-4 h-4" />
              Get directions
            </a>
            <a
              href={shop.mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-white border border-slate-300 text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.08),0_2px_6px_-2px_rgba(15,23,42,0.12)] hover:border-slate-400 hover:shadow-[0_2px_4px_rgba(15,23,42,0.08),0_6px_14px_-4px_rgba(15,23,42,0.18)] text-slate-800 text-sm font-semibold transition"
            >
              <MapPin className="w-4 h-4 text-orange-500" />
              Open in Google Maps
            </a>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
