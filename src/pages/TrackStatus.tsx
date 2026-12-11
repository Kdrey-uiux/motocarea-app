import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import {
  Search,
  ArrowLeft,
  AlertCircle,
  ShieldCheck,
  Loader2,
  Store
} from 'lucide-react';
import MotoCareLogo from '../components/brand/MotoCareLogo';
import { BTN_PRIMARY } from '../components/ui/buttonStyles';
import { normalizeTicketCode } from '../utils/ticketCode';
import { formatDayDate } from '../utils/dates';
import { closedDayText, useShopClosures } from '../utils/shopClosures';
import { riderStagesFor, riderStepOf } from '../utils/serviceStages';
import { isQuickJobTicket, riderWorkstationText } from '../utils/workshopBays';

interface PublicTicket {
  id: string;
  ticket_code: string;
  service_type: string;
  stage: number;
  assigned_bay: string;
  assigned_mechanic: string;
  estimated_pickup: string;
  total_estimate: string;
  status: string;
  dropoff_date?: string;
  created_at: string;
  motorcycles?: {
    model: string;
    plate_number: string;
  } | null;
}

const FUNCTION_NOT_FOUND = 'PGRST202';

/**
 * Public ticket lookup. Uses the track_ticket() database function (migration 11), which
 * returns only public-safe fields. Falls back to a direct read on older databases.
 */
async function lookupPublicTicket(code: string): Promise<PublicTicket | null> {
  const { data: rpcData, error: rpcError } = await supabase.rpc('track_ticket', { p_code: code });
  if (!rpcError) return (rpcData as PublicTicket | null) || null;
  if (rpcError.code !== FUNCTION_NOT_FOUND) throw rpcError;

  const { data, error } = await supabase
    .from('service_tickets')
    .select(
      'id, ticket_code, service_type, stage, assigned_bay, assigned_mechanic, estimated_pickup, total_estimate, status, dropoff_date, created_at, motorcycles (model, plate_number)'
    )
    .eq('ticket_code', code)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const rawBike = data.motorcycles as PublicTicket['motorcycles'] | PublicTicket['motorcycles'][];
  return {
    ...data,
    motorcycles: (Array.isArray(rawBike) ? rawBike[0] : rawBike) || null,
  } as PublicTicket;
}

type TicketKind = 'account' | 'walkin';

// YYYY-MM-DD of a timestamp in Philippine time (the shop's calendar day)
function manilaDateKey(timestamp: string): string {
  return new Date(timestamp).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
}

/**
 * Whether a code belongs to a rider account or is a walk-in ticket (null = not found).
 * Uses ticket_lookup_kind() (migration 12); older databases fall back to a direct read.
 */
async function lookupTicketKind(code: string): Promise<TicketKind | null> {
  const { data, error } = await supabase.rpc('ticket_lookup_kind', { p_code: code });
  if (!error) return (data as TicketKind | null) || null;
  if (error.code !== FUNCTION_NOT_FOUND) throw error;

  const { data: row } = await supabase
    .from('service_tickets')
    .select('user_id')
    .eq('ticket_code', code)
    .maybeSingle();
  if (row) return row.user_id ? 'account' : 'walkin';
  // The row may just be hidden by row-level security; let the public lookup decide
  return (await lookupPublicTicket(code)) ? 'account' : null;
}

/**
 * Walk-in lookup: returns the ticket only when the creation date matches.
 * The database checks the date (migration 12); older databases check it here.
 */
async function lookupWalkInTicket(code: string, createdOn: string): Promise<PublicTicket | null> {
  const { data, error } = await supabase.rpc('track_ticket', { p_code: code, p_created_on: createdOn });
  if (!error) return (data as PublicTicket | null) || null;
  if (error.code !== FUNCTION_NOT_FOUND) throw error;

  const found = await lookupPublicTicket(code);
  return found && manilaDateKey(found.created_at) === createdOn ? found : null;
}

function isSearchableCode(code: string): boolean {
  return Boolean(code) && code !== 'MC-' && code !== 'MC-W-';
}

/** "Tue, Dec 8, 2026" from a "YYYY-MM-DD" day or a timestamp */
function formatDay(value?: string | null): string {
  if (!value) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const date = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

export default function TrackStatus() {
  const { ticketCode } = useParams<{ ticketCode?: string }>();
  const navigate = useNavigate();

  const [ticketInput, setTicketInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [ticket, setTicket] = useState<PublicTicket | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Walk-in tickets (no rider account) need the ticket's creation date before details are shown
  const [verifyCode, setVerifyCode] = useState<string | null>(null);
  const [verifyDate, setVerifyDate] = useState('');
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  // Codes the visitor already verified this visit, so live refreshes keep working
  // A walk-in slip's QR code links to /track/MC-W-7KQ4P9?d=YYYY-MM-DD: the date on the slip,
  // so scanning it shows the status right away (a wrong date falls back to the form)
  const [verifiedDates] = useState(() => {
    const dates = new Map<string, string>();
    const qrDate = new URLSearchParams(window.location.search).get('d');
    if (ticketCode && qrDate && /^\d{4}-\d{2}-\d{2}$/.test(qrDate)) {
      dates.set(normalizeTicketCode(ticketCode), qrDate);
    }
    return dates;
  });

  // Looks up a (normalized) code; the spinner is switched on by whoever starts the search
  const fetchTicket = useCallback((cleanCode: string) => {
    const notFound = `No service record found for ticket code "${cleanCode}". Please verify your ticket reference.`;
    return lookupTicketKind(cleanCode)
      .then(async (kind) => {
        if (!kind) {
          setTicket(null);
          setVerifyCode(null);
          setErrorMsg(notFound);
          return;
        }

        const verifiedOn = verifiedDates.get(cleanCode);
        if (kind === 'walkin' && !verifiedOn) {
          // Ask for the creation date before showing anything
          setTicket(null);
          setErrorMsg(null);
          setVerifyCode(cleanCode);
          return;
        }

        const data = kind === 'walkin' && verifiedOn
          ? await lookupWalkInTicket(cleanCode, verifiedOn)
          : await lookupPublicTicket(cleanCode);
        if (!data && kind === 'walkin') {
          // The saved or scanned date didn't match: ask for it instead
          verifiedDates.delete(cleanCode);
          setTicket(null);
          setErrorMsg(null);
          setVerifyCode(cleanCode);
          return;
        }
        setVerifyCode(null);
        setTicket(data);
        setErrorMsg(data ? null : notFound);
      })
      .catch((err: unknown) => {
        console.error('Track lookup error:', err);
        setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch ticket details.');
        setTicket(null);
      })
      .finally(() => setLoading(false));
  }, [verifiedDates]);

  const handleVerifyWalkIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyCode || !verifyDate) return;
    setIsVerifying(true);
    setVerifyError(null);
    try {
      const data = await lookupWalkInTicket(verifyCode, verifyDate);
      if (!data) {
        setVerifyError(
          "The ticket number and date don't match our records. Check the date on your slip from the counter, or ask our staff."
        );
        return;
      }
      verifiedDates.set(verifyCode, verifyDate);
      setVerifyCode(null);
      setVerifyDate('');
      setTicket(data);
    } catch (err: unknown) {
      console.error('Walk-in verification error:', err);
      setVerifyError(err instanceof Error ? err.message : 'Unable to verify the ticket. Please try again.');
    } finally {
      setIsVerifying(false);
    }
  };

  // The code in the URL (/track/MC-7KQ4P9) fills the search box and starts the lookup
  const urlCode = ticketCode ? normalizeTicketCode(ticketCode) : '';
  const urlCodeIsValid = isSearchableCode(urlCode);
  const [shownUrlCode, setShownUrlCode] = useState('');
  if (urlCode !== shownUrlCode) {
    setShownUrlCode(urlCode);
    if (urlCodeIsValid) {
      setTicketInput(urlCode.startsWith('MC-') ? urlCode.slice(3) : urlCode);
      setLoading(true);
      setErrorMsg(null);
    }
  }
  useEffect(() => {
    if (urlCodeIsValid) fetchTicket(urlCode);
  }, [urlCode, urlCodeIsValid, fetchTicket]);

  // Live real-time updates for customers tracking their active service
  useEffect(() => {
    if (!ticket?.id && !ticket?.ticket_code) return;

    const currentTicketCode = ticket.ticket_code;
    const currentTicketId = ticket.id;

    const channel = supabase
      .channel(`public_track_realtime_${currentTicketCode}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'service_tickets',
          filter: `id=eq.${currentTicketId}`,
        },
        () => {
          fetchTicket(currentTicketCode);
        }
      )
      .on(
        'broadcast',
        { event: 'TICKET_DISPATCH_SYNC' },
        // Broadcasts carry only the ticket id (no codes or customer details)
        (payload: { payload?: { id?: string } }) => {
          if (currentTicketId && payload?.payload?.id === currentTicketId) {
            fetchTicket(currentTicketCode);
          }
        }
      )
      .subscribe();

    // Visitors who aren't signed in don't receive database change events, so also poll
    const pollInterval = setInterval(() => fetchTicket(currentTicketCode), 30000);

    return () => {
      clearInterval(pollInterval);
      supabase.removeChannel(channel);
    };
  }, [ticket?.id, ticket?.ticket_code, fetchTicket]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeTicketCode(ticketInput);
    if (!isSearchableCode(normalized)) return;
    if (normalized === urlCode) {
      // Same code as the URL: search again
      setLoading(true);
      setErrorMsg(null);
      fetchTicket(normalized);
    } else {
      navigate(`/track/${normalized}`, { replace: true });
    }
  };

  // Same stages and words as the rider dashboard (src/utils/serviceStages.ts); quick jobs show 3 steps
  const isQuickJob = Boolean(ticket && isQuickJobTicket(ticket));
  const stages = riderStagesFor(isQuickJob).map((s) => ({ step: s.step, name: s.name, guidance: s.desc }));

  const isCompleted = ticket?.status === 'COMPLETED';
  const isCancelled = ticket?.status === 'CANCELLED' || ticket?.status === 'CANCELLED_BY_ADMIN';
  const isMissed = ticket?.status === 'MISSED' || ticket?.status === 'NO_SHOW';
  const isReady = !isCompleted && (ticket?.status === 'READY_FOR_PICKUP' || ticket?.stage === 5);
  const isWalkIn = Boolean(ticket?.ticket_code?.startsWith('MC-W-'));
  // An online booking still at Stage 1 without a bay hasn't started intake yet
  const isWaitingForIntake =
    !isCompleted && !isCancelled && !isMissed && !isWalkIn && ticket?.stage === 1 && !ticket?.assigned_bay;
  // The owner closed the shop on the drop-off day
  const closures = useShopClosures();
  const closedReason = closures.get(ticket?.dropoff_date || '');
  const isClosedEarly = isCancelled || isMissed;
  const effectiveStage = isCompleted ? 5 : (ticket?.stage || 1);
  const stepNow = riderStepOf(effectiveStage, isQuickJob);
  const currentStage = stages[stepNow.step - 1];

  // Still coming in or in the shop (details like bay and mechanic only matter then)
  const isActive = !isCompleted && !isClosedEarly;

  const statusTitle = isCompleted
    ? 'Released'
    : isCancelled
    ? 'Cancelled'
    : isMissed
    ? 'Missed drop-off'
    : isReady
    ? 'Ready for pickup'
    : isWaitingForIntake
    ? 'Waiting for drop-off'
    : currentStage?.name || 'In the shop';

  const phaseText = isCompleted
    ? 'All done. The motorcycle was released to its owner.'
    : isCancelled
    ? 'This booking was cancelled.'
    : isMissed
    ? 'The drop-off time passed without a check-in.'
    : isWaitingForIntake && closures.early?.has(ticket?.dropoff_date || '')
    ? `${closedDayText(ticket?.dropoff_date, closures)} Bring the motorcycle before then, or sign in to pick a new date.`
    : isWaitingForIntake && closedReason
    ? `The shop is closed on ${formatDayDate(ticket?.dropoff_date)} (${closedReason}). If the motorcycle is not at the shop yet, sign in to pick a new date.`
    : isWaitingForIntake
    ? "Bring the motorcycle during your arrival time. The repair starts once it's checked in."
    : currentStage?.guidance;

  return (
    <div className="min-h-screen bg-slate-100/60 text-slate-800 flex flex-col font-sans antialiased selection:bg-orange-500 selection:text-white">
      {/* Top Navigation */}
      <header className="bg-white border-b border-slate-200/80 sticky top-0 z-30">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 py-2 text-xs font-semibold text-slate-600 hover:text-orange-600 transition whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            <span><span className="hidden sm:inline">Back to </span>Home</span>
          </Link>

          <MotoCareLogo className="h-10 sm:h-11 w-auto text-slate-900" />

          <Link
            to="/login"
            className="text-xs font-semibold text-orange-600 hover:text-orange-700 bg-orange-50 px-3.5 py-2 rounded-full border border-orange-200/80 transition whitespace-nowrap"
          >
            Log In
          </Link>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-3xl w-full mx-auto px-4 py-8 sm:py-12 space-y-6">
        {/* Search Header */}
        <div className="text-center space-y-3">
          <h1 className="text-2xl sm:text-4xl font-bold text-slate-900 tracking-tight">
            Track your service
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
            Type the ticket code from your booking or your slip from the counter.
          </p>

          <form onSubmit={handleSearch} className="max-w-md mx-auto pt-2">
            <div className="relative flex items-center bg-white border border-slate-200/90 rounded-full shadow-xs focus-within:border-orange-500 focus-within:ring-4 focus-within:ring-orange-500/10 transition p-1.5 pl-3 sm:pl-3.5">
              <Search className="w-4 h-4 text-slate-400 shrink-0 mr-2" />
              
              {/* Every code starts with MC- (typed for the rider) */}
              <span className="text-sm font-semibold text-slate-400 tracking-wider select-none shrink-0 mr-0.5">MC-</span>

              <input
                type="text"
                autoCapitalize="characters"
                maxLength={10}
                value={ticketInput}
                onChange={(e) => {
                  let val = e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '');
                  if (val.startsWith('MC-')) val = val.slice(3);
                  setTicketInput(val.slice(0, 10));
                }}
                placeholder="7KQ4P9 or W-7KQ4P9"
                className="w-full bg-transparent text-slate-900 placeholder-slate-400 text-sm font-semibold tracking-wider focus:outline-none"
              />
              <button
                type="submit"
                disabled={loading || !ticketInput.trim()}
                className="bg-orange-500 hover:bg-orange-600 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold px-4 sm:px-5 py-2 rounded-full transition flex items-center gap-1 shadow-sm shadow-orange-500/20 active:scale-95 cursor-pointer shrink-0"
              >
                {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Track'}
              </button>
            </div>
          </form>
        </div>

        {/* Error Alert */}
        {errorMsg && (
          <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-3 text-rose-700 text-xs animate-in fade-in">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Walk-in Verification (ticket has no rider account) */}
        {verifyCode && !ticket && (
          <div className="bg-white border border-slate-200/80 rounded-2xl sm:rounded-[2rem] p-5 sm:p-8 shadow-xs space-y-5 animate-in fade-in max-w-md mx-auto w-full">
            <div className="text-center space-y-2">
              <div className="w-11 h-11 rounded-2xl bg-orange-50 border border-orange-200/80 text-orange-600 flex items-center justify-center mx-auto">
                <Store className="w-5 h-5" />
              </div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900">Verify your walk-in ticket</h2>
              <p className="text-xs text-slate-500 leading-relaxed">
                This ticket was created at our counter and isn't linked to a MotoCare account. To protect your
                details, confirm the date the shop created your ticket.
              </p>
            </div>

            {verifyError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2 text-rose-700 text-xs">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{verifyError}</span>
              </div>
            )}

            <form onSubmit={handleVerifyWalkIn} className="space-y-3.5 text-xs">
              <div>
                <span className="font-bold text-slate-700 block mb-1">Ticket number</span>
                <div className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 font-mono font-bold text-slate-900 tracking-wider">
                  {verifyCode}
                </div>
              </div>
              <div>
                <label htmlFor="walkin-created-date" className="font-bold text-slate-700 block mb-1">
                  Date the ticket was created
                </label>
                <input
                  id="walkin-created-date"
                  type="date"
                  required
                  value={verifyDate}
                  max={manilaDateKey(new Date().toISOString())}
                  onChange={(e) => {
                    setVerifyDate(e.target.value);
                    setVerifyError(null);
                  }}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-slate-900 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10"
                />
                <p className="text-[11px] text-slate-400 mt-1">It's the date on your slip from the counter.</p>
              </div>
              <button
                type="submit"
                disabled={isVerifying || !verifyDate}
                className="w-full bg-orange-500 hover:bg-orange-600 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-2.5 rounded-full transition flex items-center justify-center gap-2 shadow-sm shadow-orange-500/20 active:scale-[0.98] cursor-pointer"
              >
                {isVerifying ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                <span>{isVerifying ? 'Checking...' : 'Verify & Show Status'}</span>
              </button>
            </form>
          </div>
        )}

        {/* Ticket Details Card */}
        {ticket && (
          <div className="bg-white border border-slate-200/80 rounded-2xl sm:rounded-[2rem] p-5 sm:p-8 shadow-xs space-y-6 animate-in fade-in">
            {/* Which motorcycle */}
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-400 tracking-wider">{ticket.ticket_code}</p>
              <h2 className="mt-1 text-lg sm:text-2xl font-bold text-slate-900 tracking-[-0.01em] break-words">
                {ticket.motorcycles?.model || 'Motorcycle'}
              </h2>
              <p className="mt-0.5 text-sm text-slate-500 break-words">
                {[ticket.motorcycles?.plate_number, ticket.service_type].filter(Boolean).join(' · ')}
              </p>
            </div>

            {/* Where it is now: the status once, the bars, then what it means */}
            <div className="p-4 sm:p-5 rounded-2xl bg-orange-50/50 border border-orange-200/80 space-y-3">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-base sm:text-lg font-bold text-slate-900">{statusTitle}</p>
                {isActive && !isWaitingForIntake && (
                  <span className="text-xs sm:text-sm text-slate-500 whitespace-nowrap">Step {stepNow.step} of {stepNow.total}</span>
                )}
              </div>

              {/* Bars: only while the motorcycle is (or will be) in the shop, or once it's released */}
              {!isClosedEarly && (
                <ol className={`grid ${isQuickJob ? 'grid-cols-3' : 'grid-cols-5'} gap-1.5 sm:gap-2`} aria-label="Repair steps">
                  {stages.map((st) => {
                    const isDone = isCompleted || (!isWaitingForIntake && st.step < effectiveStage);
                    const isCurrent = !isCompleted && !isWaitingForIntake && st.step === effectiveStage;
                    return (
                      <li key={st.step} className="space-y-1.5 text-center" aria-current={isCurrent ? 'step' : undefined}>
                        <div
                          className={`h-1.5 rounded-full ${
                            isDone ? 'bg-orange-500' : isCurrent ? 'bg-orange-500 animate-pulse' : 'bg-slate-200'
                          }`}
                        />
                        <div
                          className={`text-[10px] sm:text-xs truncate ${
                            isCurrent ? 'text-orange-600 font-bold' : isDone ? 'text-slate-600 font-medium' : 'text-slate-400 font-medium'
                          }`}
                        >
                          {st.name}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
                <p className="flex-1 text-sm text-slate-600 leading-relaxed">{phaseText}</p>
                {(isMissed || isCancelled) && !isWalkIn && (
                  <Link to="/login" className={`${BTN_PRIMARY} w-full sm:w-auto shrink-0`}>
                    {isMissed ? 'Sign in to reschedule' : 'Sign in to book'}
                  </Link>
                )}
              </div>
            </div>

            {/* Details not said above */}
            <dl className={`grid grid-cols-2 gap-x-4 gap-y-4 text-sm ${isActive ? 'sm:grid-cols-4' : ''}`}>
              <div>
                <dt className="text-xs text-slate-400">{isWalkIn ? 'Checked in' : 'Drop-off'}</dt>
                <dd className="mt-0.5 font-semibold text-slate-800">{formatDay(ticket.dropoff_date || ticket.created_at)}</dd>
              </div>
              {isActive && (
                <>
                  <div>
                    <dt className="text-xs text-slate-400">Estimated pickup</dt>
                    <dd className="mt-0.5 font-semibold text-slate-800">{ticket.estimated_pickup || 'After inspection'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">Mechanic</dt>
                    <dd className="mt-0.5 font-semibold text-slate-800">{ticket.assigned_mechanic || 'Not yet assigned'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">Workstation</dt>
                    <dd className="mt-0.5 font-semibold text-slate-800">{riderWorkstationText(ticket)}</dd>
                  </div>
                </>
              )}
            </dl>

            {/* No payments go through the system: the final amount is settled in cash at pickup */}
            <p className="pt-4 border-t border-slate-100 text-xs text-slate-400 leading-relaxed">
              {isActive && 'Pay at the counter when you pick it up. '}
              The owner's name, number and private notes are hidden on this page.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}