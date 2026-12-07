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
  XCircle,
  X,
  Star,
  Loader2,
  MapPin,
  Navigation,
  Phone,
  Info,
} from '../../components/icons';
import BookingRulesModal from '../modals/BookingRulesModal';
import { useShopInfo } from '../../utils/shopInfo';
import MechanicAvatar from '../../components/MechanicAvatar';
import CopyTicketCode from '../../components/CopyTicketCode';
import { mechanicPhotoKey, useMyMechanicPhotos } from '../../lib/mechanicPhotos';
import { getTicketDisplayDate } from '../../utils/ticketDates';
import { parseTicketNotes } from '../../utils/ticketNotesParser';
import { bikeStateOf, todayKey } from '../../utils/riderBookingState';
import { formatPauseDate, MISSED_POLICY, MISSED_POLICY_TEXT, MissedSummary } from '../../lib/missedPolicy';
import {
  getNextService,
  formatServiceDate,
  describeDaysLeft,
  nextServiceShort,
  NEXT_SERVICE_BADGE,
  PMS_INTERVAL_MONTHS,
  suggestBikeToBook,
} from '../../utils/serviceSchedule';

/** A missed drop-off stays on the dashboard this many days */
const MISSED_NOTICE_DAYS = 14;
const DISMISSED_MISSED_KEY = 'motocare_dismissed_missed_notices';

/** "2026-12-03" -> "Thu, Dec 3" (read as a local calendar day) */
function formatDropoffDay(dateKey?: string): string {
  const parts = (dateKey || '').split('-').map((p) => parseInt(p, 10));
  if (parts.length !== 3 || parts.some(isNaN)) return '';
  const date = new Date(parts[0], parts[1] - 1, parts[2]);
  if (dateKey === todayKey()) return 'today';
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

/** "08:00 AM - 10:00 AM" -> "8:00 AM – 10:00 AM" */
function formatWindow(window: string): string {
  return window.replace(/\b0(\d:)/g, '$1').replace(/\s*-\s*/, ' – ');
}

interface OverviewTabProps {
  userProfile?: UserProfile | null;
  activeTickets: ServiceTicket[];
  motorcycles: Motorcycle[];
  serviceHistory: ServiceTicket[];
  onBookClick: (bikeId?: string) => void;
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
  onViewHistoryClick,
  onRequestCancelTicket,
  onRescheduleClick,
  onRefreshData,
}: OverviewTabProps) {
  const shop = useShopInfo();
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
  const { primaryBike, otherBikeToBook } = useMemo(() => {
    const busy = new Set(activeTickets.map((t) => t.motorcycle_id).filter((id): id is string => Boolean(id)));
    const suggested = suggestBikeToBook(motorcycles, serviceHistory, busy);
    // While one motorcycle is in the shop, another one that is free can still be booked
    return { primaryBike: suggested, otherBikeToBook: suggested && !busy.has(suggested.id) ? suggested : null };
  }, [motorcycles, serviceHistory, activeTickets]);

  // Exact booked motorcycle details
  const activeBikeModel = activeTicket?.motorcycles?.model || primaryBike?.model || 'No motorcycle yet';
  const activeBikePlate = activeTicket?.motorcycles?.plate_number || primaryBike?.plate_number || '—';

  // The motorcycle in focus (in the shop, else the suggested one)
  const scheduleBike =
    (activeTicket?.motorcycle_id && motorcycles.find((b) => b.id === activeTicket.motorcycle_id)) || primaryBike;
  const primaryNextService = primaryBike ? getNextService(primaryBike, serviceHistory) : null;

  // "Your motorcycle" card: one plain line about where the motorcycle is
  const bikeState = bikeStateOf(activeTicket);
  const bikeStatus = (() => {
    const arrival = activeTicket ? parseTicketNotes(activeTicket.notes).arrivalWindow : '';
    const day = formatDropoffDay(activeTicket?.dropoff_date);
    const dropoff = [day ? day.charAt(0).toUpperCase() + day.slice(1) : '', arrival ? formatWindow(arrival) : '']
      .filter(Boolean)
      .join(', ');
    const service = activeTicket?.service_type || '—';
    switch (bikeState) {
      case 'waiting':
        return { label: 'Waiting for approval', tone: 'text-slate-700', secondLabel: 'Drop-off', secondValue: dropoff || '—' };
      case 'booked':
        return { label: 'Booked', tone: 'text-orange-600', secondLabel: 'Drop-off', secondValue: dropoff || '—' };
      case 'in_shop':
        return { label: 'Being repaired', tone: 'text-orange-600', secondLabel: 'Service', secondValue: service };
      case 'ready':
        return { label: 'Ready for pickup', tone: 'text-emerald-600', secondLabel: 'Service', secondValue: service };
      default:
        return { label: 'Not in the shop', tone: 'text-slate-700', secondLabel: '', secondValue: '' };
    }
  })();

  // Most recent finished job, for the "Last service" line
  const lastServiceLabel = (() => {
    const done = (serviceHistory || []).filter((t) => t.status === 'COMPLETED');
    if (done.length === 0) return 'None yet';
    const latest = done.reduce((a, b) => (getTicketDisplayDate(b) > getTicketDisplayDate(a) ? b : a));
    return getTicketDisplayDate(latest).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  })();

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
  if (inspectKey !== lastInspectKey) {
    setLastInspectKey(inspectKey);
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

  const [showRules, setShowRules] = useState(false);
  const [reviewRating, setReviewRating] = useState<number>(5);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [reviewComment, setReviewComment] = useState<string>('');
  const [isSubmittingReview, setIsSubmittingReview] = useState<boolean>(false);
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
    if (reviewRating < 1) {
      alert('Please select a star rating between 1 and 5 stars.');
      return;
    }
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
      alert('Failed to submit review. Please try again.');
    } finally {
      setIsSubmittingReview(false);
    }
  };

  const stages = [
    {
      step: 1,
      name: 'Check-in',
      summary: 'We receive your motorcycle',
      desc: "We note your motorcycle's details and odometer, then bring it to a bay.",
    },
    {
      step: 2,
      name: 'Inspection',
      summary: 'We check what needs fixing',
      desc: 'The mechanic checks your motorcycle and the problem you told us about. If extra parts are needed, we ask you first.',
    },
    {
      step: 3,
      name: 'Repair',
      summary: 'We do the work',
      desc: 'The mechanic does the service you booked and any repairs you approved.',
    },
    {
      step: 4,
      name: 'Testing',
      summary: 'We test it',
      desc: 'We start it up and test it to make sure everything works.',
    },
    {
      step: 5,
      name: 'Ready',
      summary: 'Ready for pickup',
      desc: 'Your motorcycle is ready. Pick it up at the counter and pay in cash there.',
    },
  ];

  const inspectedStage = stages.find((s) => s.step === inspectedStageStep) || stages[0];

  // "What's next": one plain sentence about what the rider should do or expect now
  // (The Book Service button for the suggested motorcycle is in the "Your motorcycle" card below.)
  const whatsNext: { title: string; detail: string; tone: string } = (() => {
    if (activeTicket) {
      const plate = activeBikePlate !== '—' ? activeBikePlate : activeBikeModel;
      switch (bikeState) {
        case 'waiting':
          return {
            title: 'Wait for the shop to accept your booking',
            detail: `${plate} · drop-off ${bikeStatus.secondValue}. We'll email you once it's accepted.`,
            tone: 'text-slate-900',
          };
        case 'booked':
          return {
            title: `Bring your motorcycle on ${bikeStatus.secondValue}`,
            detail: `${plate} · show your ticket code ${activeTicket.ticket_code} at the counter.`,
            tone: 'text-orange-600',
          };
        case 'ready':
          return {
            title: 'Your motorcycle is ready for pickup',
            detail: `${plate} · pay at the counter when you pick it up.`,
            tone: 'text-emerald-600',
          };
        default: {
          const stage = stages.find((st) => st.step === activeTicket.stage);
          return {
            title: stage ? `Step ${stage.step} of 5: ${stage.name}` : 'Your motorcycle is in the shop',
            detail: `${plate} · ${stage ? stage.summary + '. ' : ''}We'll tell you when it's ready for pickup.`,
            tone: 'text-orange-600',
          };
        }
      }
    }
    if (primaryBike && primaryNextService && (primaryNextService.status === 'OVERDUE' || primaryNextService.status === 'DUE_SOON')) {
      return {
        title: `Maintenance due for ${primaryBike.plate_number}`,
        detail: `${primaryBike.model} · due ${describeDaysLeft(primaryNextService.daysLeft ?? 0)}. Book a check-up to keep it running well.`,
        tone: primaryNextService.status === 'OVERDUE' ? 'text-rose-600' : 'text-amber-700',
      };
    }
    return {
      title: 'No booking right now',
      detail: primaryBike
        ? `Book a service anytime. ${primaryBike.plate_number} is due for maintenance ${primaryNextService?.dueDate ? 'on ' + formatServiceDate(primaryNextService.dueDate) : 'after its first service'}.`
        : 'Book your first service. Your motorcycle is saved to your account when you book.',
      tone: 'text-slate-900',
    };
  })();

  return (
    <div className="space-y-6 pb-8">
      {/* 1. Header Greeting & Action Row */}
      <div className="flex flex-row items-center sm:items-end justify-between gap-3 px-1 pt-1 sm:pt-2">
        <div className="min-w-0">
          {/* Phones: the name drops to its own line, so nothing gets cut off beside the button */}
          <h2 className="text-[1.6rem] sm:text-4xl lg:text-5xl font-extrabold text-slate-900 tracking-[-0.035em] leading-[1.05] break-words">
            Welcome back,{' '}
            <span className="block sm:inline text-orange-500 truncate">{userProfile?.full_name?.split(' ')[0] || 'Rider'}</span>
          </h2>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Primary Action Pill */}
          <button
            type="button"
            onClick={() => onBookClick()}
            className="bg-orange-500 hover:bg-orange-600 text-white rounded-full px-4 py-2.5 sm:px-5 sm:py-2.5 text-sm font-semibold shadow-md shadow-orange-500/25 flex items-center gap-1.5 transition-transform duration-150 hover:scale-105 active:scale-95 cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            <span className="sm:hidden">Book</span>
            <span className="hidden sm:inline">Book Service</span>
          </button>
        </div>
      </div>

      {/* 1.2 What's next */}
      <div className="bg-white border border-slate-200/80 rounded-2xl sm:rounded-[1.75rem] p-4 sm:p-5 card-elevated">
        <div className="min-w-0">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">What's next</span>
          <p className={`text-base sm:text-lg font-bold leading-snug break-words ${whatsNext.tone}`}>{whatsNext.title}</p>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5 break-words">{whatsNext.detail}</p>
          <button
            type="button"
            onClick={() => setShowRules(true)}
            className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-orange-600 hover:text-orange-700 underline underline-offset-2 cursor-pointer"
          >
            <Info className="w-3.5 h-3.5" />
            Booking rules
          </button>
        </div>
      </div>
      <BookingRulesModal isOpen={showRules} onClose={() => setShowRules(false)} />

      {/* 1.5 Active Service Units Quick-Switcher (When customer has multiple concurrent bookings) */}
      {activeTickets.length > 1 && (
        <div className="bg-white border border-slate-200/80 rounded-2xl sm:rounded-[1.75rem] p-3 sm:p-4 card-elevated space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
                <Bike className="w-4 h-4" />
              </div>
              <div className="flex items-center gap-2">
                <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                  Ongoing Service Units
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 text-[10px] sm:text-xs font-bold border border-orange-200/60">
                  {activeTickets.length} Active
                </span>
              </div>
            </div>

            <span className="text-[11px] text-slate-400 font-medium hidden md:inline">
              Select a vehicle to inspect live workshop stage
            </span>
          </div>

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
              const plateLabel = t.motorcycles?.plate_number || 'No Plate';

              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedTicketId(t.id)}
                  className={`flex items-center gap-3 p-2.5 sm:p-3 rounded-xl sm:rounded-2xl transition-colors duration-150 cursor-pointer text-left w-[80%] max-w-[280px] sm:w-auto sm:max-w-none min-w-0 snap-start shrink-0 sm:shrink bg-white border-2 card-elevated ${
                    isSelected
                      ? 'border-orange-500'
                      : 'border-slate-200/90 hover:border-slate-300 hover:bg-slate-50/50 text-slate-700'
                  }`}
                >
                  <div
                    className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors duration-150 ${
                      isSelected
                        ? 'bg-orange-500 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-500 border border-slate-200/60 shadow-2xs'
                    }`}
                  >
                    <Bike className="w-4 h-4 sm:w-5 sm:h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <span
                      className={`text-xs sm:text-sm font-bold line-clamp-2 leading-snug ${
                        isSelected ? 'text-slate-900' : 'text-slate-700'
                      }`}
                    >
                      {bikeLabel}
                    </span>
                    <div className="flex items-center gap-1.5 mt-1 min-w-0">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase shrink-0 transition-colors duration-150 ${
                          isTicketReady
                            ? 'bg-emerald-500 text-white shadow-xs'
                            : isSelected
                            ? 'bg-orange-500 text-white font-extrabold shadow-xs'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {isTicketReady ? 'Ready' : `Stage ${t.stage}`}
                      </span>
                      <span
                        className={`text-[11px] font-mono truncate ${
                          isSelected ? 'text-slate-500 font-medium' : 'text-slate-400'
                        }`}
                      >
                        {plateLabel} • #{t.ticket_code}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 1.8 Updates: missed drop-off and waiting-for-approval, in one card */}
      {(missedNotice || missedSummary?.pausedUntil || (isPending && activeTicket)) && (
        <ul className="bg-white border border-slate-200/70 rounded-2xl sm:rounded-[1.75rem] card-elevated divide-y divide-slate-100 overflow-hidden">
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
            <li className="relative pl-4 pr-12 py-4 sm:pl-5 sm:pr-14">
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-900 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-rose-600">You missed your drop-off</span>
                    <CopyTicketCode code={missedNotice.ticket_code} className="text-xs font-normal text-slate-500" />
                  </p>
                  <p className="text-sm text-slate-600 mt-0.5 leading-relaxed">
                    Your {missedNotice.motorcycles?.model || 'motorcycle'} was not brought in on{' '}
                    {getTicketDisplayDate(missedNotice).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}. You
                    can pick a new date anytime.
                  </p>
                  {/* Strike count: a warning from the 2nd missed booking */}
                  {missedSummary && missedSummary.missedCount >= MISSED_POLICY.strikes - 1 ? (
                    <p className="text-sm font-semibold text-rose-600 mt-1">
                      You have missed {missedSummary.missedCount} bookings within {MISSED_POLICY.windowDays} days. One more
                      and online booking is paused for {MISSED_POLICY.pauseDays} days.
                    </p>
                  ) : (
                    <p className="text-xs text-slate-500 mt-1">{MISSED_POLICY_TEXT}</p>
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
                className="absolute top-3 right-3 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Hide this notice"
                title="Hide"
              >
                <X className="w-4 h-4" />
              </button>
            </li>
          )}

          {isPending && activeTicket && (
            <li className="px-4 py-4 sm:px-5">
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-900 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-orange-600">Waiting for the shop to accept</span>
                    <CopyTicketCode code={activeTicket.ticket_code} className="text-xs font-normal text-slate-500" />
                  </p>
                  <p className="text-sm text-slate-600 mt-0.5 leading-relaxed">
                    {(() => {
                      const day = formatDropoffDay(activeTicket.dropoff_date);
                      return day
                        ? `We got your booking for ${day}. You will see an update here once it is accepted.`
                        : 'We got your booking. You will see an update here once it is accepted.';
                    })()}
                  </p>
                </div>
                {onRequestCancelTicket && (
                  <button
                    type="button"
                    onClick={() => onRequestCancelTicket(activeTicket)}
                    className="w-full sm:w-auto shrink-0 h-10 px-5 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition cursor-pointer"
                  >
                    Cancel booking
                  </button>
                )}
              </div>
            </li>
          )}
        </ul>
      )}

      {/* 1.96 Post-Service Star Rating & Customer Review Card */}
      {recentUnreviewedCompleted && (
        <div className="bg-white border border-slate-200/70 rounded-2xl sm:rounded-[1.75rem] p-4 sm:p-5 card-elevated space-y-3 animate-in fade-in duration-200">
          <div className="flex items-start sm:items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-3">
              <div className="hidden sm:flex w-10 h-10 rounded-[12px] bg-orange-500 text-white items-center justify-center shrink-0 shadow-sm shadow-orange-500/30">
                <Star className="w-5 h-5 fill-current" />
              </div>
              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900">
                  How was your service?
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Rate your recent service for <strong className="text-slate-800">{recentUnreviewedCompleted.motorcycles?.model || 'your motorcycle'}</strong> ({recentUnreviewedCompleted.ticket_code}).
                </p>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200/80 rounded-xl p-3.5 space-y-3 shadow-2xs">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-xs font-semibold text-slate-700">Rating:</span>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setReviewRating(star)}
                    onMouseEnter={() => setHoverRating(star)}
                    onMouseLeave={() => setHoverRating(0)}
                    className="p-1 text-slate-300 hover:scale-110 transition cursor-pointer"
                  >
                    <Star
                      className={`w-5 h-5 ${
                        (hoverRating || reviewRating) >= star
                          ? 'text-amber-400 fill-amber-400'
                          : 'text-slate-200'
                      }`}
                    />
                  </button>
                ))}
              </div>
              <span className="text-xs font-bold text-slate-700 ml-1">
                {reviewRating > 0 ? `${reviewRating}/5` : 'Tap a star'}
              </span>
            </div>

            <div className="space-y-1">
              <textarea
                rows={3}
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                placeholder="Optional: tell us about the repair, the wait, or the staff"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-orange-500 transition resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isSubmittingReview || reviewRating === 0}
                onClick={() => handleSubmitReview(recentUnreviewedCompleted)}
                className="w-full sm:w-auto justify-center px-4 py-2.5 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white font-semibold text-sm rounded-full shadow-md shadow-orange-500/25 transition cursor-pointer flex items-center gap-1.5"
              >
                {isSubmittingReview && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Submit review</span>
              </button>
            </div>
          </div>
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
          <div>
            <h3 className="text-sm font-bold text-slate-900">Your motorcycle</h3>
            <p className="text-xs text-slate-400">{activeTicket ? 'Booked for service' : 'Saved in your account'}</p>
          </div>

          {/* Orange motorcycle card (fixed colours so it looks the same in light and dark mode) */}
          <div className="rounded-2xl p-4 sm:p-5 text-white shadow-md shadow-orange-500/20 relative overflow-hidden space-y-3.5 bg-gradient-to-br from-[#fb923c] via-[#f97316] to-[#c2410c]">
            <Bike
              aria-hidden="true"
              className="pointer-events-none absolute -right-5 -bottom-7 w-36 h-36 text-white/10"
              strokeWidth={1.25}
            />

            <div className="flex items-center justify-between gap-2 relative z-10">
              <span className="text-xs font-bold tracking-wider uppercase text-white flex items-center gap-1.5 whitespace-nowrap">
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
              <div className="text-[11px] text-white/90 font-semibold uppercase tracking-wide break-words">
                {activeBikeModel}
              </div>
              <div className="text-2xl sm:text-3xl font-bold tracking-tight text-white font-mono break-all">
                {activeBikePlate}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-[11px] text-white pt-2.5 border-t border-white/25 relative z-10">
              <div className="min-w-0">
                <span className="text-white/75 text-[10px] block uppercase tracking-wider">
                  {activeTicket ? 'Ticket code' : 'Odometer'}
                </span>
                {activeTicket ? (
                  <CopyTicketCode code={activeTicket.ticket_code} tone="onColor" className="font-mono font-bold" />
                ) : (
                  <span className="font-mono font-bold truncate block">{primaryBike?.odometer || '—'}</span>
                )}
              </div>
              <div className="text-right min-w-0">
                <span className="text-white/75 text-[10px] block uppercase tracking-wider">
                  {activeTicket ? 'Bay' : 'Next check-up'}
                </span>
                <span className="font-bold truncate block">
                  {activeTicket
                    ? activeTicket.assigned_bay || 'Not yet'
                    : primaryNextService
                    ? nextServiceShort(primaryNextService)
                    : '—'}
                </span>
              </div>
            </div>
          </div>

          {/* Summary below the card */}
          <div className="p-3 sm:p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-500 font-medium shrink-0">Status</span>
              {/* Plain coloured text, no badge */}
              <span className={`font-bold text-right ${bikeStatus.tone}`}>{bikeStatus.label}</span>
            </div>

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200/60">
              <span className="text-slate-400 shrink-0">{activeTicket ? 'Mechanic' : 'Last service'}</span>
              <span className="font-bold text-slate-800 flex items-center gap-2 min-w-0">
                {activeTicket?.assigned_mechanic && activeMechanicPhoto && (
                  <MechanicAvatar name={activeTicket.assigned_mechanic} photoUrl={activeMechanicPhoto} size={28} />
                )}
                <span className="truncate">
                  {activeTicket ? activeTicket.assigned_mechanic || 'Not assigned yet' : lastServiceLabel}
                </span>
              </span>
            </div>

            {activeTicket && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-400 shrink-0">{bikeStatus.secondLabel}</span>
                <span className="font-bold text-slate-800 text-right break-words min-w-0">{bikeStatus.secondValue}</span>
              </div>
            )}
          </div>

          {/* Suggested motorcycle: book it in one tap (or add the first one) */}
          {!activeTicket ? (
            <button
              type="button"
              onClick={() => onBookClick(primaryBike?.id)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition active:scale-95 cursor-pointer"
            >
              {primaryBike ? <Wrench className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              {primaryBike ? 'Book Service for this motorcycle' : 'Book Service'}
            </button>
          ) : (
            otherBikeToBook && (
              <button
                type="button"
                onClick={() => onBookClick(otherBikeToBook.id)}
                className="w-full inline-flex flex-col items-center justify-center px-4 py-2 rounded-2xl border border-orange-200 bg-orange-50 hover:bg-orange-100 text-orange-700 transition active:scale-95 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 text-sm font-semibold">
                  <Wrench className="w-4 h-4" />
                  Book Service for your other motorcycle
                </span>
                <span className="text-[11px] text-orange-600/90 truncate max-w-full">
                  {otherBikeToBook.model} · {otherBikeToBook.plate_number}
                </span>
              </button>
            )
          )}
        </div>

        {/* Card 2: Interactive Workshop Progress (Clickable Stages & Booked Motorcycle Display) */}
        <div id="tour-active-tracker" className="lg:col-span-7 bg-white border border-slate-200/80 rounded-2xl sm:rounded-[1.75rem] p-3.5 sm:p-5 card-elevated flex flex-col justify-between space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
                <Wrench className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 leading-tight whitespace-nowrap">
                  Repair status
                </h3>
                <p className="text-xs text-slate-400 truncate">
                  {activeTicket
                    ? `What's happening now · ${activeBikePlate}`
                    : 'Nothing in the shop. Tap a step to see what happens.'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <div className="flex items-center bg-slate-100 p-0.5 rounded-full text-[11px] font-medium text-slate-600">
                <span className="px-2.5 py-0.5 rounded-full bg-orange-500 text-white font-semibold shadow-xs whitespace-nowrap">
                  {!activeTicket
                    ? 'How it works'
                    : bikeState === 'waiting'
                    ? 'Waiting for approval'
                    : bikeState === 'booked'
                    ? 'Not dropped off yet'
                    : isReady
                    ? 'Ready for pickup'
                    : `Step ${currentStage} of 5`}
                </span>
              </div>
            </div>
          </div>

          {/* Interactive Milestone Pillars (Clickable!) */}
          <div className="pt-2 sm:pt-3">
            <div className="flex items-end justify-between gap-1.5 sm:gap-2.5 h-28 sm:h-40 px-0.5 sm:px-2 pb-2">
              {stages.map((st) => {
                // Only a real job gets the orange "current stage" pillar
                const isActivePillar = Boolean(activeTicket) && st.step === currentStage;
                const isPassedPillar = activeTicket ? st.step < currentStage : false;
                const isInspected = st.step === inspectedStageStep;

                return (
                  <button
                    key={st.step}
                    type="button"
                    onClick={() => setInspectedStageStep(st.step)}
                    className="flex-1 flex flex-col items-center justify-end h-full relative group cursor-pointer focus:outline-none min-w-0"
                    title={`See step ${st.step}: ${st.name}`}
                  >
                    {/* Active Floating Badge (Centered perfectly via Flexbox wrapper) */}
                    {isActivePillar && (
                      <div className="absolute -top-4 left-0 right-0 flex justify-center pointer-events-none z-10">
                        <div className="px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-200 text-[10px] font-bold flex items-center gap-1 whitespace-nowrap">
                          <span className="w-1.5 h-1.5 rounded-full bg-orange-500" />
                          <span>{isReady && st.step === 5 ? 'Ready' : 'Now'}</span>
                        </div>
                      </div>
                    )}

                    {/* Milestone Pillar Container */}
                    <div
                      className={`w-full rounded-2xl transition-all duration-300 relative flex flex-col justify-between items-center py-2 ${
                        isActivePillar
                          ? 'bg-gradient-to-b from-orange-500 to-amber-500 text-white shadow-md shadow-orange-500/25 h-20 sm:h-32 ring-2 ring-orange-500 ring-offset-2'
                          : isPassedPillar
                          ? isInspected
                            ? 'bg-orange-500 text-white shadow-xs h-16 sm:h-28 ring-2 ring-orange-400 ring-offset-1'
                            : 'bg-orange-500 text-white shadow-xs h-16 sm:h-28'
                          : isInspected
                          ? 'bg-orange-50 text-orange-700 h-16 sm:h-28 ring-2 ring-orange-300 ring-offset-1'
                          : 'bg-slate-100 hover:bg-slate-200/80 text-slate-400 border border-slate-200/70 h-16 sm:h-28'
                      }`}
                    >
                      {/* Top Stage Step Indicator */}
                      <span className={`text-[10px] font-bold ${
                        isActivePillar || isPassedPillar ? 'text-white' : 'text-slate-400'
                      }`}>
                        {isPassedPillar ? '✓' : st.step}
                      </span>

                      {/* Faint subtle pillar accent */}
                      <div className={`w-3 sm:w-4 h-1 rounded-full ${
                        isActivePillar || isPassedPillar ? 'bg-white/40' : 'bg-slate-300/60'
                      }`} />
                    </div>

                    {/* Stage Label Below Pillar (No Truncate, Guaranteed to show READY) */}
                    <span className={`text-[10px] sm:text-xs font-bold uppercase mt-2 tracking-tight text-center leading-none transition ${
                      isInspected ? 'text-orange-600' : 'text-slate-500'
                    }`}>
                      {st.name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Interactive Inspection Detail Box (Explains What is Done at this Stage) */}
          <div className="p-3 sm:p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2">
              <strong className="text-slate-900 font-bold text-xs leading-snug min-w-0">
                Step {inspectedStage.step}: {inspectedStage.summary}
              </strong>
              {activeTicket && currentStage > 0 && (
                <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full shrink-0 w-fit self-start sm:self-auto ${
                  inspectedStage.step < currentStage
                    ? 'bg-orange-100 text-orange-800 border border-orange-200/60'
                    : inspectedStage.step === currentStage
                    ? 'bg-orange-500 text-white shadow-xs'
                    : 'bg-slate-200 text-slate-600'
                }`}>
                  {inspectedStage.step < currentStage ? 'Done' : inspectedStage.step === currentStage ? 'Now' : 'Next'}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              {inspectedStage.desc}
            </p>
          </div>

          {/* Booked Motorcycle Information Footer */}
          {activeTicket ? (
            <div className="pt-2 border-t border-slate-100">
              {/* Drop-off and cancel (motorcycle, bay and mechanic are in the card beside this one) */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="text-[11px] text-slate-500 font-medium">
                  {activeTicket.dropoff_date ? (
                    <span>
                      Drop-off:{' '}
                      <strong className="text-slate-700">
                        {(() => {
                          const day = formatDropoffDay(activeTicket.dropoff_date);
                          return day ? day.charAt(0).toUpperCase() + day.slice(1) : activeTicket.dropoff_date;
                        })()}
                      </strong>
                    </span>
                  ) : (
                    <span>
                      Ticket code: <CopyTicketCode code={activeTicket.ticket_code} className="font-semibold text-slate-700" />
                    </span>
                  )}
                </div>

                {(activeTicket.stage === 1 || isPending) ? (
                  onRequestCancelTicket && (
                    <button
                      type="button"
                      onClick={() => onRequestCancelTicket(activeTicket)}
                      className="px-3 py-1 rounded-full border border-rose-200 text-rose-700 hover:bg-rose-50 text-[11px] font-semibold transition cursor-pointer flex items-center justify-center gap-1.5 self-start sm:self-auto"
                      title="Cancel this booking"
                    >
                      <XCircle className="w-3.5 h-3.5 text-rose-500" />
                      <span>Cancel booking</span>
                    </button>
                  )
                ) : (
                  <span className="text-[10px] font-medium text-slate-400 bg-slate-100 px-2.5 py-0.5 rounded-full border border-slate-200/50 self-start sm:self-auto">
                    Already in the shop. Message us to make changes.
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-500">
              <span>No booking right now.</span>
              <button
                type="button"
                onClick={() => onBookClick()}
                className="text-orange-600 hover:text-orange-700 font-semibold cursor-pointer shrink-0"
              >
                Book Service →
              </button>
            </div>
          )}
        </div>
      </motion.div>

      {/* 3. Maintenance schedule: when each motorcycle is due next (separate from the repair status above) */}
      <motion.div
        id="tour-maintenance"
        className="bg-white border border-slate-200/80 rounded-2xl sm:rounded-[1.75rem] p-4 sm:p-6 card-elevated space-y-4"
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: '0px 0px -10% 0px' }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 shrink-0">
              <Clock className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-slate-900">Maintenance schedule</h3>
              <p className="text-xs text-slate-400">
                Preventive maintenance every {PMS_INTERVAL_MONTHS} months. We email you 7 days before and on the due date.
              </p>
            </div>
          </div>
          {onViewHistoryClick && serviceHistory.length > 0 && (
            <button
              type="button"
              onClick={onViewHistoryClick}
              className="text-xs font-semibold text-orange-600 hover:text-orange-700 cursor-pointer whitespace-nowrap self-start sm:self-auto"
            >
              View service history →
            </button>
          )}
        </div>

        {motorcycles.length === 0 ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-500">
              Your motorcycle is saved when you book your first service. The next maintenance date is set once it's released.
            </p>
            <button
              type="button"
              onClick={() => onBookClick()}
              className="text-xs font-semibold text-orange-600 hover:text-orange-700 bg-orange-50 hover:bg-orange-100 px-3.5 py-2 rounded-full transition cursor-pointer shrink-0 self-start"
            >
              Book Service
            </button>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {motorcycles.map((bike) => {
              const info = getNextService(bike, serviceHistory);
              const inShop = activeTickets.some((t) => t.motorcycle_id === bike.id);
              return (
                <li key={bike.id} className="py-3 first:pt-0 last:pb-0 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4 sm:items-center text-xs">
                  <div className="sm:col-span-4 flex items-start gap-2 min-w-0">
                    <Bike className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <span className="font-bold text-slate-800 block break-words">{bike.model}</span>
                      <span className="text-[11px] font-medium text-slate-500 block">{bike.plate_number}</span>
                    </div>
                  </div>
                  <div className="sm:col-span-3 pl-6 sm:pl-0">
                    <span className="text-[10px] text-slate-400 block uppercase tracking-wider">Last service</span>
                    <span className="font-semibold text-slate-700">
                      {info.lastServiceDate ? formatServiceDate(info.lastServiceDate) : 'None yet'}
                    </span>
                  </div>
                  <div className="sm:col-span-3 pl-6 sm:pl-0">
                    <span className="text-[10px] text-slate-400 block uppercase tracking-wider">Next maintenance</span>
                    <span className="font-semibold text-slate-900">{nextServiceShort(info)}</span>
                    {info.daysLeft !== null && <span className="text-slate-500"> · {describeDaysLeft(info.daysLeft)}</span>}
                  </div>
                  <div className="sm:col-span-2 pl-6 sm:pl-0 flex sm:flex-col sm:items-end items-center gap-2">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${NEXT_SERVICE_BADGE[info.status].className}`}
                    >
                      {NEXT_SERVICE_BADGE[info.status].label}
                    </span>
                    {inShop ? (
                      <span className="text-[11px] text-slate-400 whitespace-nowrap">In the shop now</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onBookClick(bike.id)}
                        className="text-xs font-semibold text-orange-600 hover:text-orange-700 bg-orange-50 hover:bg-orange-100 px-3 py-1.5 rounded-full transition cursor-pointer whitespace-nowrap"
                      >
                        Book Service
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </motion.div>

      {/* 4. Shop location: open the map or get directions in Google Maps */}
      <motion.div
        className="bg-white border border-slate-200/80 rounded-2xl sm:rounded-[1.75rem] card-elevated overflow-hidden grid grid-cols-1 lg:grid-cols-12"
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
            <span className="inline-flex items-center px-3 py-1 rounded-full text-[11px] sm:text-xs font-medium bg-orange-100/70 text-orange-700">
              Visit the shop
            </span>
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
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold transition"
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
