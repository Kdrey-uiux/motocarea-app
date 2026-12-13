import { Fragment, useState, useMemo, useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import InternalBaysTab from './InternalBaysTab';
import { db } from '../../lib/supabase';
import { broadcastTicketSync } from '../../lib/realtimeSync';
import { recordAuditLog } from '../utils/databaseAuditLogger';
import { InternalTicket, UserRole } from '../types/internal';
import { acceptOnlineBooking, advanceTicketStage, isAwaitingArrival, isPendingOnlineBooking, lateCheckIn, nextFloorStep } from '../utils/ticketActions';
import MoreMenu, { type MoreMenuItem } from '../components/MoreMenu';
import { useTicketTools } from '../hooks/useTicketTools';
import {
  adminAssistedReschedule,
  isArrivalWindowOver,
  parseTimeSlotFromNotes,
  TIME_SLOTS
} from '../../utils/bookingLifecycle';
import { bookedWorkOn, dayLimits, fitsInDay, isSundayDate, useBookingCapacity } from '../../utils/workshopCapacity';
import { getSharedServiceCatalog, ticketWork } from '../../utils/serviceCatalog';
import { useNow } from '../hooks/useNow';
import { normalizeBayNumber } from '../utils/bays';
import { bayDisplay, isQuickJobTicket, QUICK_JOB_BAY, useBayCount } from '../../utils/workshopBays';
import { placeOnFloor, FloorPlacement } from '../utils/floorPlacement';
import { parseOpenHours } from '../../utils/shopHours';
import { clockText, isWindowOpenOn, needsNewDate, useShopClosures } from '../../utils/shopClosures';
import { formatDayDate } from '../../utils/dates';
import { useShopInfo } from '../../utils/shopInfo';
import { readSharedSetting, SHARED_SETTINGS } from '../../lib/sharedSettings';
import { QUICK_JOB_STAGES, SERVICE_STAGES, stageName } from '../../utils/serviceStages';
import { Search, Wrench, ChevronRight, Check, Plus, KeyRound, CheckCircle2, UserCheck, X, CalendarClock, Inbox } from '../../components/icons';
import NewWalkInTicketModal from '../modals/NewWalkInTicketModal';
import StatusStrip from '../../components/ui/StatusStrip';
import ConfirmDialog from '../modals/ConfirmDialog';
import { parseTicketNotes } from '../../utils/ticketNotesParser';
import { matchesTicketSearch } from '../../utils/ticketSearch';
import { InternalStaffMember } from '../types/internal';
import { toast } from '../utils/toast';
import { flashTicketCard, focusInQueue, QUEUE_FOCUS_EVENT, type QueueFocus } from '../utils/queueFocus';
import { ScrollLock } from '../../hooks/useLockBodyScroll';
import MechanicPicker from '../components/MechanicPicker';
import { cleanMechanicName } from '../../utils/workshopMechanics';
import { MISSED_EXCUSED_TAG, MISSED_POLICY } from '../../lib/missedPolicy';

export interface InternalQueueTabProps {
  tickets: InternalTicket[];
  loading?: boolean;
  onRefresh: () => void;
  onOpenDispatch: (ticket: InternalTicket) => void;
  onOpenStage5Billing: (ticket: InternalTicket) => void;
  onOpenJobOrderPrint?: (ticket: InternalTicket) => void;
  currentRole: UserRole;
  currentStaffName?: string;
  onOpenHardcopyModal?: () => void;
  pendingHardcopyCount?: number;
  /** Opens this rider's conversation in Messages */
  onOpenChat?: (userId: string) => void;
  staffList?: InternalStaffMember[];
}

/** The four lists of the Queue, in the order a motorcycle goes through them */
export type QueueTab = 'todo' | 'inshop' | 'ready' | 'upcoming';
const QUEUE_TABS: QueueTab[] = ['todo', 'inshop', 'ready', 'upcoming'];
type TodoFilter = 'all' | 'newdate' | 'pending' | 'arriving' | 'missed';
type UpcomingFilter = 'all' | 'tomorrow' | 'week' | 'later';

// Shared button looks (same as the staff Dashboard)
const PRIMARY_BTN =
  'px-4 py-2 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold shadow-md shadow-orange-500/25 hover:shadow-lg hover:shadow-orange-500/30 transition cursor-pointer active:scale-95 disabled:opacity-50 flex items-center gap-1.5';
const ROW_BTN =
  'px-4 py-2 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition cursor-pointer active:scale-95 disabled:opacity-50 flex items-center justify-center gap-1.5 whitespace-nowrap';
const SECONDARY_BTN =
  'px-3.5 py-2 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition cursor-pointer flex items-center gap-1.5';

const formatArrivalWindow = (windowText: string) => windowText.replace(/^0/, '').replace(/ - 0?/, ' – ');

const CHIP = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium';

export function InternalQueueTab({
  tickets,
  loading: _loading,
  onRefresh,
  onOpenDispatch,
  onOpenStage5Billing,
  onOpenJobOrderPrint,
  currentRole,
  currentStaffName = 'Workshop Staff',
  onOpenChat,
}: InternalQueueTabProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  // Modals state
  const [isWalkInModalOpen, setIsWalkInModalOpen] = useState(false);
  // The "⋯" menu tools and their popups (same as the Workshop)
  const tools = useTicketTools({
    tickets,
    currentRole,
    currentStaffName,
    onRefresh,
    onOpenDispatch,
    onOpenJobOrderPrint,
    onOpenChat,
  });

  // Assisted Reschedule State
  const [rescheduleTarget, setRescheduleTarget] = useState<InternalTicket | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleSlot, setRescheduleSlot] = useState(TIME_SLOTS[0]?.id || 'slot-1');
  const [isRescheduling, setIsRescheduling] = useState(false);

  // One list at a time. The list is in the URL (?view=inshop), so refresh, Back and Dashboard links keep it.
  const [searchParams, setSearchParams] = useSearchParams();
  const viewParam = searchParams.get('view') as QueueTab | null;
  const chosenTab: QueueTab = viewParam && QUEUE_TABS.includes(viewParam) ? viewParam : 'todo';
  const setChosenTab = useCallback(
    (tab: QueueTab) => setSearchParams(tab === 'todo' ? {} : { view: tab }, { replace: true }),
    [setSearchParams]
  );
  // Filters inside Requests & check-in and Upcoming bookings
  const [todoFilter, setTodoFilter] = useState<TodoFilter>('all');
  const [upcomingFilter, setUpcomingFilter] = useState<UpcomingFilter>('all');

  // "View" on a toast: open the list the motorcycle moved to and light it up
  useEffect(() => {
    const handleFocus = (event: Event) => {
      const { tab, ticketId } = (event as CustomEvent<QueueFocus>).detail;
      setTodoFilter('all');
      setUpcomingFilter('all');
      setChosenTab(tab);
      flashTicketCard(ticketId);
    };
    window.addEventListener(QUEUE_FOCUS_EVENT, handleFocus);
    return () => window.removeEventListener(QUEUE_FOCUS_EVENT, handleFocus);
  }, [setChosenTab]);

  // Mechanic Quick Assign Modal State
  const [assigningMechanicTicket, setAssigningMechanicTicket] = useState<InternalTicket | null>(null);
  const [selectedMechanicName, setSelectedMechanicName] = useState<string>('');
  const [isAssigningMechanic, setIsAssigningMechanic] = useState(false);

  // Excuse missed booking: asks for the reason in the console's own popup
  const [excusingTicket, setExcusingTicket] = useState<InternalTicket | null>(null);
  const [isExcusing, setIsExcusing] = useState(false);
  const closeExcuseDialog = useCallback(() => setExcusingTicket(null), []);

  const now = useNow();

  const bayCount = useBayCount();
  const bookingCapacity = useBookingCapacity();
  const shop = useShopInfo();
  // Days the owner closed in the Calendar: their bookings need a new date
  const closures = useShopClosures();

  /** Where the system puts a motorcycle that was just checked in (null: every workstation is taken) */
  const floorPlacementFor = (ticket: InternalTicket): FloorPlacement | null =>
    placeOnFloor(
      ticket,
      tickets,
      bayCount,
      readSharedSetting<Record<string, boolean>>(SHARED_SETTINGS.bayMaintenance, {}),
      new Date().getTime(),
      parseOpenHours(shop.openHours, closures)
    );

  /** Tells staff where the motorcycle went, and logs the workstation like the popup does */
  const reportPlacement = async (ticket: InternalTicket, placement: FloorPlacement | null) => {
    const ready = placement?.estimated_pickup ? ` Ready around ${placement.estimated_pickup}.` : '';
    if (!placement) {
      toast.success(`#${ticket.ticket_code} checked in. All workstations are taken, so it waits for one in step 2, In the shop.`);
      setChosenTab('inshop');
      flashTicketCard(ticket.id);
      return;
    }
    const where = placement.assigned_bay === QUICK_JOB_BAY ? 'the quick jobs' : bayDisplay(placement.assigned_bay);
    toast.success(`#${ticket.ticket_code} checked in and put on ${where}.${ready}`);
    // Show staff where the motorcycle went
    setChosenTab('inshop');
    flashTicketCard(ticket.id);
    await recordAuditLog({
      ticketCode: ticket.ticket_code,
      action: 'BAY_ASSIGNMENT',
      actor: currentStaffName,
      details: `Placed automatically at check-in: ${bayDisplay(placement.assigned_bay)}${ready}`,
      previousValue: ticket.assigned_bay || 'Unassigned',
      newValue: placement.assigned_bay,
    });
  };

  // Follows the clock, so a console left open overnight rolls over to the new day
  const todayDateStr = useMemo(() => {
    const d = new Date(now);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, [now]);

  // First day that still counts toward the missed booking policy (90 days back)
  const missedWindowStart = useMemo(() => {
    const d = new Date(now);
    d.setDate(d.getDate() - MISSED_POLICY.windowDays);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, [now]);

  const riderRecords = useMemo(() => {
    const records = new Map<string, { visits: number; missed: number }>();
    for (const t of tickets) {
      if (!t.user_id) continue;
      const record = records.get(t.user_id) ?? { visits: 0, missed: 0 };
      if (t.status === 'COMPLETED') record.visits += 1;
      if (
        (t.status === 'MISSED' || t.status === 'NO_SHOW') &&
        !(t.notes || '').includes(MISSED_EXCUSED_TAG) &&
        (!t.dropoff_date || t.dropoff_date >= missedWindowStart)
      ) {
        record.missed += 1;
      }
      records.set(t.user_id, record);
    }
    return records;
  }, [tickets, missedWindowStart]);

  // Mechanics are names only (no accounts); shared list managed in Team


  // Helper to determine if a ticket is a confirmed scheduled advance booking awaiting physical arrival
  const isScheduledBooking = useCallback((t: InternalTicket) => {
    if (t.is_walk_in) return false;
    if (isPendingOnlineBooking(t)) return false;
    if (
      t.status === 'COMPLETED' ||
      t.status === 'CANCELLED' ||
      t.status === 'CANCELLED_BY_ADMIN' ||
      t.status === 'MISSED' ||
      t.status === 'NO_SHOW'
    ) return false;
    if (t.stage > 4) return false;
    // Already at the shop (checked in or late arrival approved)
    if (t.notes && (t.notes.includes('[CHECKED_IN') || t.notes.includes('[LATE_CHECKIN_OVERRIDE'))) return false;

    // Explicit dropoff pending status or confirmed advance booking
    if (t.status === 'PENDING_DROPOFF' || t.status === 'CONFIRMED_APPOINTMENT') return true;

    // Stage 1 booking without an occupied bay lift
    const hasRealBay = t.assigned_bay && t.assigned_bay !== 'Bay Assignment Pending';
    if (t.stage === 1 && !hasRealBay) {
      if (t.dropoff_date && t.dropoff_date > todayDateStr) {
        return true;
      }
      if (t.notes && t.notes.includes('[BOOKING:PENDING_DROPOFF]')) {
        return true;
      }
    }

    return false;
  }, [todayDateStr]);

  // Helper to determine if a ticket is physically on the active shop floor
  const isActiveFloorTicket = useCallback((t: InternalTicket) => {
    if (isPendingOnlineBooking(t)) return false;
    if (isScheduledBooking(t)) return false;
    if (
      t.status === 'COMPLETED' ||
      t.status === 'CANCELLED' ||
      t.status === 'CANCELLED_BY_ADMIN' ||
      t.status === 'MISSED' ||
      t.status === 'NO_SHOW'
    ) return false;
    return true;
  }, [isScheduledBooking]);

  // Riders booked to drop off today (shown when the shop floor is empty)
  const todaysArrivals = useMemo(
    () => tickets.filter((t) => isScheduledBooking(t) && t.dropoff_date === todayDateStr),
    [tickets, isScheduledBooking, todayDateStr]
  );

  // Date formatters
  const formatAppointmentDate = (dateStr?: string | null) => {
    if (!dateStr) return null;
    const parts = dateStr.split('-');
    if (parts.length !== 3) return { label: dateStr, isToday: false, isPast: false, diffDays: 0 };
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10) - 1;
    const d = parseInt(parts[2], 10);
    const target = new Date(y, m, d);
    target.setHours(0, 0, 0, 0);

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    today.setHours(0, 0, 0, 0);

    const diffDays = Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
    const formattedShort = target.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

    if (diffDays === 0) return { label: `Today, ${formattedShort}`, isToday: true, isPast: false, diffDays };
    if (diffDays === 1) return { label: `Tomorrow, ${formattedShort}`, isToday: false, isPast: false, diffDays };
    if (diffDays > 1 && diffDays <= 7) return { label: `In ${diffDays} days (${formattedShort})`, isToday: false, isPast: false, diffDays };
    if (diffDays < 0) return { label: `${formattedShort} (Past Due)`, isToday: false, isPast: true, diffDays };
    return { label: target.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }), isToday: false, isPast: false, diffDays };
  };

  // Search across every section
  const matchesSearch = useCallback(
    (t: InternalTicket) => {
      return matchesTicketSearch(searchQuery, [
        t.ticket_code,
        t.customer_name,
        t.customer_phone,
        t.motorcycles?.plate_number,
        t.motorcycles?.model,
        t.service_type,
      ]);
    },
    [searchQuery]
  );

  // The page, most urgent first: needs action, in service, upcoming, history
  const sections = useMemo(() => {
    const isClosed = (t: InternalTicket) =>
      ['MISSED', 'NO_SHOW', 'CANCELLED', 'CANCELLED_BY_ADMIN'].includes(t.status);
    const byDate = (a: InternalTicket, b: InternalTicket) =>
      (a.dropoff_date || '9999-99-99').localeCompare(b.dropoff_date || '9999-99-99') ||
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime();

    // Booked on a day the owner closed: waiting for a new date, whatever the list it was on
    const newDate = tickets.filter((t) => needsNewDate(t, closures) && matchesSearch(t)).sort(byDate);
    const onOpenDay = (t: InternalTicket) => !needsNewDate(t, closures);
    const pending = tickets.filter((t) => isPendingOnlineBooking(t) && !isClosed(t) && onOpenDay(t) && matchesSearch(t));
    const arrivingToday = todaysArrivals.filter((t) => onOpenDay(t) && matchesSearch(t));
    // Waiting for a bay first (they need something), then in bay order, so lines don't jump around
    const bayOrder = (t: InternalTicket) =>
      normalizeBayNumber(t.assigned_bay === 'Bay Assignment Pending' ? null : t.assigned_bay) ?? 0;
    const inShop = tickets
      .filter((t) => isActiveFloorTicket(t) && onOpenDay(t) && matchesSearch(t))
      .sort((a, b) => bayOrder(a) - bayOrder(b));
    const upcoming = tickets
      .filter((t) => isScheduledBooking(t) && t.dropoff_date !== todayDateStr && onOpenDay(t) && matchesSearch(t))
      .sort(byDate);
    // Riders who missed today's slot can still show up. Older ones are in History.
    const missedToday = tickets.filter(
      (t) => (t.status === 'MISSED' || t.status === 'NO_SHOW') && t.dropoff_date === todayDateStr && matchesSearch(t)
    );

    return {
      newDate,
      pending,
      arrivingToday,
      missedToday,
      needsAction: [...newDate, ...pending, ...arrivingToday, ...missedToday],
      inShop,
      upcoming,
    };
  }, [tickets, todaysArrivals, matchesSearch, isActiveFloorTicket, isScheduledBooking, todayDateStr, closures]);

  const totalShown =
    sections.needsAction.length +
    sections.inShop.length +
    sections.upcoming.length;

  // Open Quick Assign Mechanic Modal
  const handleOpenAssignMechanic = (ticket: InternalTicket) => {
    setAssigningMechanicTicket(ticket);
    setSelectedMechanicName(
      ticket.assigned_mechanic && ticket.assigned_mechanic !== 'Queued for Assignment'
        ? ticket.assigned_mechanic
        : ''
    );
  };

  // Save Mechanic Assignment
  const handleSaveMechanicAssignment = async () => {
    if (!assigningMechanicTicket) return;
    setIsAssigningMechanic(true);
    try {
      const mechName = cleanMechanicName(selectedMechanicName) || null;
      const updates = {
        assigned_mechanic: mechName,
      };

      const { data, error } = await db()
        .from('service_tickets')
        .update(updates)
        .eq('id', assigningMechanicTicket.id)
        .select('id, ticket_code');

      if (error) throw error;
      if (!data || data.length === 0) {
        throw new Error("This ticket could not be saved. It may have just changed, or your account can't edit it. Refresh and try again.");
      }

      await recordAuditLog({
        ticketCode: assigningMechanicTicket.ticket_code,
        action: 'MECHANIC_ASSIGNED',
        actor: currentStaffName,
        details: mechName ? `Assigned mechanic: ${mechName}` : 'Cleared mechanic assignment.',
        previousValue: assigningMechanicTicket.assigned_mechanic || 'None',
        newValue: mechName || 'None',
      });

      broadcastTicketSync({ id: assigningMechanicTicket.id, ticket_code: assigningMechanicTicket.ticket_code, ...updates });
      setAssigningMechanicTicket(null);
      onRefresh();
    } catch (err: unknown) {
      console.error('Failed to assign mechanic:', err);
      toast.error('Error: ' + (err instanceof Error ? err.message : 'Failed to update technician assignment.'));
    } finally {
      setIsAssigningMechanic(false);
    }
  };

  // Excuse a missed booking (rider had a good reason): it no longer counts toward the pause
  const handleExcuseMissed = async (ticket: InternalTicket, reason: string) => {
    const cleanReason = reason.replace(/[[\]|\r\n]+/g, ' ').trim() || 'No reason given';
    setUpdatingId(ticket.id);
    setIsExcusing(true);
    try {
      const tag = `[MISSED_EXCUSED: by ${currentStaffName} on ${new Date().toLocaleDateString('en-US')} — ${cleanReason}]`;
      const notes = ticket.notes ? `${ticket.notes} | ${tag}` : tag;
      const { data, error } = await db()
        .from('service_tickets')
        .update({ notes })
        .eq('id', ticket.id)
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) {
        throw new Error("This ticket could not be saved. It may have just changed, or your account can't edit it. Refresh and try again.");
      }
      await recordAuditLog({
        ticketCode: ticket.ticket_code,
        action: 'MISSED_EXCUSED',
        actor: currentStaffName,
        details: `Excused a missed booking: ${cleanReason}`,
      });
      broadcastTicketSync({ id: ticket.id, action: 'MISSED_EXCUSED' });
      toast.success('Missed booking excused. It no longer counts toward the pause.');
      setExcusingTicket(null);
      onRefresh();
    } catch (err: unknown) {
      console.error('Failed to excuse missed booking:', err);
      toast.error('Error: ' + (err instanceof Error ? err.message : 'Failed to excuse the missed booking.'));
    } finally {
      setUpdatingId(null);
      setIsExcusing(false);
    }
  };

  // Check-in Motorcycle (Rider physically arrived at the shop floor)
  const handleCheckInMotorcycle = async (ticket: InternalTicket) => {
    setUpdatingId(ticket.id);
    try {
      // Replace (not stack) any earlier check-in marker if staff check the unit in again
      const cleanedNotes = (ticket.notes || '')
        .replace('[BOOKING:PENDING_DROPOFF]', '')
        .replace(/\s*\|?\s*\[CHECKED_IN:[^\]]*\]/g, '')
        .trim();
      // Arrival marker so the missed-booking scan never expires a motorcycle that is already at the shop
      const checkInTag = `[CHECKED_IN: by ${currentStaffName} at ${new Date().toLocaleTimeString()}]`;
      // One tap: the system also puts it on the floor (quick jobs list or a free workstation)
      const placement = floorPlacementFor(ticket);
      const updates = {
        status: 'IN_PROGRESS',
        stage: 1,
        ...(placement ?? {}),
        notes: cleanedNotes ? `${cleanedNotes} | ${checkInTag}` : checkInTag,
        // Arrived earlier than booked: the unit is on the floor today
        ...(ticket.dropoff_date && ticket.dropoff_date > todayDateStr ? { dropoff_date: todayDateStr } : {}),
      };

      const { data, error } = await db()
        .from('service_tickets')
        .update(updates)
        .eq('id', ticket.id)
        .select('id, ticket_code');

      if (error) throw error;
      if (!data || data.length === 0) {
        throw new Error("This ticket could not be saved. It may have just changed, or your account can't edit it. Refresh and try again.");
      }

      await recordAuditLog({
        ticketCode: ticket.ticket_code,
        action: 'RIDER_CHECKIN',
        actor: currentStaffName,
        details: 'Rider arrived on site. Transferred from Scheduled Appointments to Active Shop Floor.',
        previousValue: ticket.status,
        newValue: 'IN_PROGRESS',
      });

      broadcastTicketSync({ id: ticket.id, ticket_code: ticket.ticket_code, ...updates });
      await reportPlacement(ticket, placement);
      onRefresh();
    } catch (err: unknown) {
      console.error('Failed to check in motorcycle:', err);
      toast.error('Error: ' + (err instanceof Error ? err.message : 'Failed to check in motorcycle.'));
    } finally {
      setUpdatingId(null);
    }
  };

  // Confirm Online Booking
  const handleConfirmBooking = async (ticket: InternalTicket) => {
    setUpdatingId(ticket.id);
    try {
      const result = await acceptOnlineBooking(ticket, currentStaffName);
      if (!result.success) throw new Error(result.error);
      if (ticket.dropoff_date === todayDateStr) {
        // Today's booking stays here, under Arriving today
        toast.success(`#${ticket.ticket_code} accepted. The rider comes today, so it stays here. Check it in when they arrive.`);
        flashTicketCard(ticket.id);
      } else {
        toast.success(
          `#${ticket.ticket_code} accepted${ticket.dropoff_date ? ` for ${formatDayDate(ticket.dropoff_date)}` : ''}. It moved to Upcoming bookings.`,
          { label: 'View', onClick: () => focusInQueue('upcoming', ticket.id) }
        );
      }
      onRefresh();
    } catch (err: unknown) {
      console.error('Failed to confirm booking:', err);
      toast.error('Error: ' + (err instanceof Error ? err.message : 'Failed to confirm booking.'));
    } finally {
      setUpdatingId(null);
    }
  };

  // Next repair stage. Stage 5 tells the rider the motorcycle is ready for pickup.
  const handleAdvanceStage = async (ticket: InternalTicket, nextStage: number) => {
    setUpdatingId(ticket.id);
    const result = await advanceTicketStage(ticket, nextStage, currentStaffName);
    setUpdatingId(null);
    if (!result.success) {
      toast.error('Error: ' + (result.error || 'Failed to advance stage.'));
      return;
    }
    if (nextStage === 5) toast.success(`#${ticket.ticket_code} marked ready for pickup.`);
    onRefresh();
  };

  // Late Arrival Check-in
  const handleLateCheckIn = async (ticket: InternalTicket) => {
    try {
      setUpdatingId(ticket.id);
      const result = await lateCheckIn(ticket, currentStaffName);
      if (result.success) {
        // Same one tap as a normal check-in: the system puts it on the floor
        const placement = floorPlacementFor(ticket);
        if (placement) {
          const { error } = await db().from('service_tickets').update({ status: 'IN_PROGRESS', ...placement }).eq('id', ticket.id);
          if (error) {
            toast.error('Checked in, but it could not be put on a workstation. Use Assign workstation.');
            onRefresh();
            return;
          }
          broadcastTicketSync({ id: ticket.id, action: 'BAY_ASSIGNMENT' });
        }
        await reportPlacement(ticket, placement);
        onRefresh();
      } else {
        toast.error(result.error || 'Failed to perform late check-in.');
      }
    } catch {
      toast.error('Network error while performing check-in.');
    } finally {
      setUpdatingId(null);
    }
  };

  // Assisted Reschedule
  const handleConfirmAssistedReschedule = async () => {
    if (!rescheduleTarget || !rescheduleDate) {
      toast.error('Please select a new appointment date.');
      return;
    }
    if (rescheduleDate < todayDateStr) {
      toast.error('Please pick today or a future date.');
      return;
    }
    if (isSundayDate(rescheduleDate)) {
      toast.error('The shop is closed on Sundays. Please pick Monday to Saturday.');
      return;
    }
    const closedReason = closures.get(rescheduleDate);
    if (closedReason) {
      toast.error(`The shop is closed on ${formatDayDate(rescheduleDate)} (${closedReason}). Please pick another date.`);
      return;
    }
    const early = closures.early?.get(rescheduleDate);
    if (early && !isWindowOpenOn(rescheduleDate, rescheduleSlot, closures)) {
      toast.error(`The shop closes at ${clockText(early.closesAt)} on ${formatDayDate(rescheduleDate)} (${early.reason}). Please pick an earlier time.`);
      return;
    }
    if (isArrivalWindowOver(rescheduleDate, rescheduleSlot)) {
      toast.error('That time slot has already ended today. Please pick a later slot or date.');
      return;
    }
    // Same day check as online bookings: the day's work time (migration 39)
    const catalog = getSharedServiceCatalog();
    const bookedThatDay = bookedWorkOn(tickets, rescheduleDate, catalog, rescheduleTarget.id);
    if (!fitsInDay(bookedThatDay, ticketWork(rescheduleTarget.service_type, catalog), dayLimits(bookingCapacity, bayCount, early?.closesAt))) {
      toast.error(`${rescheduleDate} is full. Please pick another date.`);
      return;
    }

    setIsRescheduling(true);
    const result = await adminAssistedReschedule(
      rescheduleTarget.id,
      rescheduleTarget.ticket_code,
      rescheduleDate,
      rescheduleSlot,
      currentStaffName
    );
    setIsRescheduling(false);

    if (result.success) {
      setRescheduleTarget(null);
      setRescheduleDate('');
      onRefresh();
    } else {
      toast.error(result.error || 'Failed to reschedule ticket.');
    }
  };

  // Elapsed time helper
  const getElapsedText = (createdAtStr: string) => {
    const created = new Date(createdAtStr).getTime();
    const diffMins = Math.max(1, Math.floor((now - created) / 60000));

    if (diffMins < 60) {
      return `${diffMins}m in shop`;
    }
    const hours = Math.floor(diffMins / 60);
    const mins = diffMins % 60;
    return `${hours}h ${mins > 0 ? `${mins}m` : ''} in shop`;
  };

  // The one next step for a motorcycle in the shop (only shown here in search results; the Workshop has the same)
  const getNextAction = (ticket: InternalTicket) => {
    const step = nextFloorStep(ticket);
    if (step.kind === 'assign') return { label: step.label, icon: Wrench, run: () => onOpenDispatch(ticket) };
    if (step.kind === 'release') return { label: step.label, icon: CheckCircle2, run: () => onOpenStage5Billing(ticket) };
    return {
      label: step.label,
      icon: step.stage === 5 ? KeyRound : ChevronRight,
      run: () => handleAdvanceStage(ticket, step.stage),
    };
  };

  const openReschedule = (ticket: InternalTicket, date: string) => {
    setRescheduleTarget(ticket);
    setRescheduleDate(date);
    // Keep the time they picked, when it can still be booked
    const saved = ticket.dropoff_window || parseTimeSlotFromNotes(ticket.notes)?.id;
    setRescheduleSlot(TIME_SLOTS.find((slot) => slot.id === saved)?.id || TIME_SLOTS[0]?.id || 'slot-1');
  };

  // Less-used tools for a ticket, the same on the board and the cards
  const getMenuItems = (ticket: InternalTicket): MoreMenuItem[] => {
    const isClosed = ['COMPLETED', 'CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW'].includes(ticket.status);
    const isNewDate = needsNewDate(ticket, closures);
    const isActive = !isPendingOnlineBooking(ticket) && !isScheduledBooking(ticket) && !isClosed && !isNewDate;
    const isMissed = ticket.status === 'MISSED' || ticket.status === 'NO_SHOW';
    return [
      ...(isScheduledBooking(ticket) || isMissed
        ? [
            {
              label: 'Reschedule',
              icon: CalendarClock,
              onClick: () => openReschedule(ticket, isMissed || isNewDate ? '' : ticket.dropoff_date || ''),
            },
          ]
        : []),
      // The rider came in before the closed day anyway
      ...(isNewDate && isScheduledBooking(ticket) && !closures.has(todayDateStr)
        ? [{ label: 'Check in early', icon: CheckCircle2, onClick: () => handleCheckInMotorcycle(ticket) }]
        : []),
      ...(isMissed && ticket.user_id && !(ticket.notes || '').includes(MISSED_EXCUSED_TAG)
        ? [{ label: 'Excuse missed booking', icon: CheckCircle2, onClick: () => setExcusingTicket(ticket) }]
        : []),
      ...tools.menuItemsFor(ticket, isActive),
    ];
  };

  // Every ticket looks the same: where it is, what it is, how far along, and the next step
  /** One booking in Requests & check-in: a slim card with its one main button */
  const renderTodoStrip = (ticket: InternalTicket, kind: 'newdate' | 'pending' | 'arriving' | 'missed') => {
    const notes = parseTicketNotes(ticket.notes);
    const name = ticket.customer_name || notes.customerName || 'Rider';
    const arrival = ticket.dropoff_window || notes.arrivalWindow;
    const when = [ticket.dropoff_date && formatDayDate(ticket.dropoff_date), arrival && formatArrivalWindow(arrival)].filter(Boolean).join(' · ');
    const record = ticket.user_id ? riderRecords.get(ticket.user_id) : undefined;
    const isUpdating = updatingId === ticket.id;
    const day = ticket.dropoff_date || '';
    const closedWhy = closures.get(day) ?? closures.early?.get(day)?.reason;
    const closesAt = closures.early?.get(day)?.closesAt;

    // Only the arrival time gets a pill; "new request", "missed" and "shop closed" are already the heading
    const status = kind === 'arriving' && arrival ? formatArrivalWindow(arrival) : undefined;
    const verified = !ticket.is_walk_in && ticket.customer_phone_verified === true;

    // The extra lines under the card: when, what the rider said, their record
    const lines = [
      kind === 'pending' && when && `Wants ${when}`,
      kind === 'newdate' &&
        `${closures.has(day) ? 'Shop closed' : `Shop closes at ${clockText(closesAt ?? 0)}`} on ${formatDayDate(day)}${closedWhy ? ` (${closedWhy})` : ''}.${
          ticket.customer_phone ? ` Call the rider: ${ticket.customer_phone}` : ''
        }`,
      kind === 'missed' && 'Did not arrive. Use Late check-in if they came, or excuse it in the ⋯ menu.',
      notes.symptoms && `“${notes.symptoms}”`,
    ].filter(Boolean) as string[];

    return (
      <div key={ticket.id} data-ticket-id={ticket.id} className="rounded-2xl transition-shadow">
        <StatusStrip
          status={status}
          tone={kind === 'arriving' ? 'info' : 'action'}
          title={
            <>
              {name}
              {ticket.customer_blocked ? (
                <span className="ml-1.5 text-xs font-semibold text-rose-600">Blocked</span>
              ) : verified ? (
                <span className="ml-1.5 text-xs font-semibold text-emerald-600" title="Mobile number verified by text code">✓ Verified</span>
              ) : null}
            </>
          }
          detail={[ticket.motorcycles?.model || 'Motorcycle', ticket.motorcycles?.plate_number, ticket.service_type].filter(Boolean).join(' · ')}
          actions={
            <>
              <MoreMenu items={getMenuItems(ticket)} />
              {kind === 'pending' && (
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => tools.openCancel(ticket)}
                  className={`${SECONDARY_BTN} hover:text-rose-700 hover:border-rose-200 hover:bg-rose-50`}
                >
                  Decline
                </button>
              )}
              {kind === 'pending' ? (
                <button type="button" disabled={isUpdating} onClick={() => handleConfirmBooking(ticket)} className={ROW_BTN}>
                  Accept
                </button>
              ) : kind === 'arriving' ? (
                <button type="button" disabled={isUpdating} onClick={() => handleCheckInMotorcycle(ticket)} className={ROW_BTN}>
                  Check in
                </button>
              ) : kind === 'missed' ? (
                <button type="button" disabled={isUpdating} onClick={() => handleLateCheckIn(ticket)} className={ROW_BTN}>
                  Late check-in
                </button>
              ) : (
                <button type="button" disabled={isUpdating} onClick={() => openReschedule(ticket, '')} className={ROW_BTN}>
                  Pick new date
                </button>
              )}
            </>
          }
        >
          {(lines.length > 0 || (record && record.visits > 0)) && (
            <div className="mt-1.5 space-y-0.5 text-sm text-slate-500">
              {lines.map((line) => (
                <p key={line} className="truncate" title={line}>
                  {line}
                </p>
              ))}
              {record && record.visits > 0 && (
                <p>
                  <span className="font-medium text-emerald-700">Returning customer</span>
                  {` · ${record.visits} ${record.visits === 1 ? 'visit' : 'visits'} · `}
                  <span
                    className={
                      record.missed >= MISSED_POLICY.strikes ? 'font-semibold text-rose-600' : record.missed > 0 ? 'font-medium text-amber-600' : undefined
                    }
                  >
                    {record.missed} missed in {MISSED_POLICY.windowDays} days
                  </span>
                </p>
              )}
            </div>
          )}
        </StatusStrip>
      </div>
    );
  };

  const renderTicketRow = (ticket: InternalTicket) => {
    const isPending = isPendingOnlineBooking(ticket);
    const isMissed = ticket.status === 'MISSED' || ticket.status === 'NO_SHOW';
    // The shop is closed on its day
    const isNewDate = needsNewDate(ticket, closures);
    const isScheduled = !isPending && !isMissed && (isNewDate || isScheduledBooking(ticket));
    const isInShop = !isPending && !isMissed && !isScheduled;
    const isUpdating = updatingId === ticket.id;

    const notes = parseTicketNotes(ticket.notes);
    const customerName = ticket.customer_name || notes.customerName || 'Rider Customer';
    const arrivalWindow = ticket.dropoff_window || notes.arrivalWindow || null;
    const appt = formatAppointmentDate(ticket.dropoff_date);
    const bayNumber = normalizeBayNumber(ticket.assigned_bay === 'Bay Assignment Pending' ? null : ticket.assigned_bay);
    const mechanic =
      ticket.assigned_mechanic && ticket.assigned_mechanic !== 'Queued for Assignment' ? ticket.assigned_mechanic : null;
    const dropoff = ticket.dropoff_date ? new Date(`${ticket.dropoff_date}T00:00:00`) : null;
    const whenText =
      isScheduled && appt && !appt.isPast
        ? appt.isToday
          ? null
          : appt.diffDays === 1
            ? 'Tomorrow'
            : `In ${appt.diffDays} days`
        : appt?.label;
    const isToDoRow = isNewDate || isPending || isMissed || (isScheduled && !!appt?.isToday);
    const riderRecord = isToDoRow && ticket.user_id ? riderRecords.get(ticket.user_id) : undefined;
    const scheduleText = [whenText, arrivalWindow && formatArrivalWindow(arrivalWindow)].filter(Boolean).join(' · ');

    const tileBase = 'w-12 h-12 rounded-2xl flex flex-col items-center justify-center text-center shrink-0 leading-none';
    const tile = isInShop ? (
      bayNumber ? (
        <span className={`${tileBase} bg-orange-50 text-orange-700`}>
          <span className="text-[10px] font-medium text-orange-600">Station</span>
          <span className="font-display text-lg font-bold">{String(bayNumber).padStart(2, '0')}</span>
        </span>
      ) : isQuickJobTicket(ticket) ? (
        <span className={`${tileBase} bg-orange-50 text-orange-700 text-xs font-semibold`} title="Quick job: no workstation needed">
          Quick
        </span>
      ) : (
        <span className={`${tileBase} bg-amber-50 text-amber-800 text-[11px] font-semibold leading-tight`}>No station</span>
      )
    ) : isNewDate ? (
      <span className={`${tileBase} bg-rose-50 text-rose-700 text-[11px] font-semibold`}>Closed</span>
    ) : isPending ? (
      <span className={`${tileBase} bg-amber-50 text-amber-800 text-xs font-semibold`}>New</span>
    ) : isMissed ? (
      <span className={`${tileBase} bg-rose-50 text-rose-700 text-[11px] font-semibold`}>Missed</span>
    ) : appt?.isToday ? (
      <span className={`${tileBase} bg-orange-50 text-orange-700 text-xs font-semibold`}>Today</span>
    ) : (
      <span className={`${tileBase} bg-slate-100 text-slate-700`}>
        <span className="text-[10px] font-medium text-slate-500">
          {dropoff?.toLocaleDateString('en-US', { month: 'short' })}
        </span>
        <span className="font-display text-lg font-bold">{dropoff?.getDate()}</span>
      </span>
    );

    const nextAction = isInShop ? getNextAction(ticket) : null;
    const NextIcon = nextAction?.icon;

    return (
      <li
        key={ticket.id}
        id={`ticket-${ticket.id}`}
        data-ticket-id={ticket.id}
        className="scroll-mt-28 px-4 sm:px-6 py-5 grid grid-cols-1 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_auto] xl:items-center gap-3.5 xl:gap-8 transition"
      >
        <div className="flex items-start gap-3 min-w-0">
          {tile}
          <div className="min-w-0">
            <p className="font-semibold text-slate-900 leading-snug truncate" title={ticket.motorcycles?.model || undefined}>
              {ticket.motorcycles?.model || 'Motorcycle'}
            </p>
            <p className="mt-0.5 text-sm text-slate-700 truncate">
              <span className="font-medium">{ticket.motorcycles?.plate_number || 'No plate'}</span>
              <span className="text-slate-400"> · </span>
              {customerName}
              {!ticket.is_walk_in && ticket.customer_blocked ? (
                <span className="ml-1.5 text-[11px] font-semibold text-rose-600">Blocked</span>
              ) : !ticket.is_walk_in && ticket.customer_phone_verified === true ? (
                <span className="ml-1.5 text-[11px] font-semibold text-emerald-600" title="Mobile number verified by text code">
                  ✓ Verified
                </span>
              ) : null}
            </p>
            <p className="mt-0.5 flex text-sm text-slate-500">
              <span className="truncate" title={ticket.service_type || undefined}>
                {ticket.service_type || 'General service'}
              </span>
              {ticket.is_walk_in && (
                <span className="shrink-0 whitespace-nowrap">
                  &nbsp;· Walk-in<span className="hidden sm:inline">, {getElapsedText(ticket.created_at)}</span>
                </span>
              )}
            </p>
          </div>
        </div>

        {isInShop ? (
          <div
            className={`grid ${isQuickJobTicket(ticket) ? 'grid-cols-3' : 'grid-cols-5'} gap-1 min-w-0`}
            aria-label={`Stage ${ticket.stage}: ${stageName(ticket.stage)}`}
          >
            {/* Quick jobs skip Inspection and Testing */}
            {SERVICE_STAGES.filter((st) => !isQuickJobTicket(ticket) || QUICK_JOB_STAGES.includes(st.step)).map((st) => (
              <div key={st.step} className="space-y-1 min-w-0">
                <div
                  className={`h-2 rounded-full ${
                    st.step < ticket.stage ? 'bg-orange-200' : st.step === ticket.stage ? 'bg-orange-500' : 'bg-slate-100'
                  }`}
                />
                <span className={`block text-xs truncate ${st.step === ticket.stage ? 'text-slate-900 font-semibold' : 'text-slate-500'}`}>
                  {st.name}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="min-w-0 text-sm">
            {/* What staff should do with this ticket, in a few words */}
            <p className={`text-xs font-semibold ${isNewDate ? 'text-rose-600' : isPending ? 'text-orange-600' : isMissed ? 'text-rose-600' : appt?.isToday ? 'text-emerald-600' : 'text-slate-500'}`}>
              {isNewDate
                ? `Needs new date: ${
                    closures.has(ticket.dropoff_date || '') ? 'shop closed' : `shop closes at ${clockText(closures.early?.get(ticket.dropoff_date || '')?.closesAt ?? 0)}`
                  } on ${formatDayDate(ticket.dropoff_date)} (${
                    closures.get(ticket.dropoff_date || '') ?? closures.early?.get(ticket.dropoff_date || '')?.reason
                  })`
                : isPending
                ? 'New request: accept, or decline with a reason'
                : isMissed
                ? 'Did not arrive: late check-in if they came, or excuse it in the menu'
                : isScheduled && appt?.isToday
                ? 'Arriving today: check in when the motorcycle is here'
                : isScheduled
                ? 'Accepted: check in on the day'
                : null}
            </p>
            {isNewDate && ticket.customer_phone && (
              <p className="font-medium text-slate-800">
                Call the rider: <span className="select-all">{ticket.customer_phone}</span>
              </p>
            )}
            {scheduleText && !isNewDate && <p className="font-medium text-slate-800">{scheduleText}</p>}
            {notes.symptoms && (
              <p className="mt-0.5 text-slate-600 truncate" title={notes.symptoms}>
                {notes.symptoms}
              </p>
            )}
            {riderRecord && riderRecord.visits > 0 && (
              <p className="mt-0.5 text-slate-500 truncate">
                <span className="font-medium text-emerald-700">Returning customer</span>
                {` · ${riderRecord.visits} ${riderRecord.visits === 1 ? 'visit' : 'visits'} · `}
                <span
                  className={
                    riderRecord.missed >= MISSED_POLICY.strikes
                      ? 'font-semibold text-rose-600'
                      : riderRecord.missed > 0
                      ? 'font-medium text-amber-600'
                      : undefined
                  }
                >
                  {riderRecord.missed} missed in {MISSED_POLICY.windowDays} days
                </span>
              </p>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between xl:justify-end gap-2">
          {isInShop ? (
            <button
              type="button"
              onClick={() => handleOpenAssignMechanic(ticket)}
              className={`${CHIP} max-w-[10rem] transition cursor-pointer ${
                mechanic
                  ? 'bg-slate-100 hover:bg-orange-50 text-slate-800 hover:text-orange-700'
                  : 'border border-dashed border-slate-300 hover:border-orange-300 text-slate-500 hover:text-orange-700'
              }`}
              title={mechanic ? 'Change mechanic' : 'Assign a mechanic'}
            >
              {mechanic ? <UserCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" /> : <Plus className="w-3.5 h-3.5 shrink-0" />}
              <span className="truncate">{mechanic || 'Mechanic'}</span>
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2 ml-auto xl:ml-0">
            <MoreMenu items={getMenuItems(ticket)} />
            {isPending && (
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => tools.openCancel(ticket)}
                className={`${SECONDARY_BTN} hover:text-rose-700 hover:border-rose-200 hover:bg-rose-50`}
              >
                Decline
              </button>
            )}
            {isNewDate ? (
              <button type="button" disabled={isUpdating} onClick={() => openReschedule(ticket, '')} className={`${ROW_BTN} xl:min-w-[10rem]`}>
                <CalendarClock className="w-4 h-4" />
                <span>Pick new date</span>
              </button>
            ) : isPending ? (
              <button type="button" disabled={isUpdating} onClick={() => handleConfirmBooking(ticket)} className={ROW_BTN}>
                <CheckCircle2 className="w-4 h-4" />
                <span>Accept</span>
              </button>
            ) : isMissed ? (
              <button type="button" disabled={isUpdating} onClick={() => handleLateCheckIn(ticket)} className={`${ROW_BTN} xl:min-w-[10rem]`}>
                <CheckCircle2 className="w-4 h-4" />
                <span>Late check-in</span>
              </button>
            ) : isScheduled ? (
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => handleCheckInMotorcycle(ticket)}
                className={
                  appt?.isToday
                    ? `${ROW_BTN} xl:min-w-[10rem]`
                    : `${SECONDARY_BTN} justify-center whitespace-nowrap disabled:opacity-50 hover:text-orange-700 hover:border-orange-200 hover:bg-orange-50 xl:min-w-[10rem]`
                }
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{appt?.isToday ? 'Check in' : 'Check in early'}</span>
              </button>
            ) : (
              nextAction &&
              NextIcon && (
                <button type="button" disabled={isUpdating} onClick={nextAction.run} className={`${ROW_BTN} xl:min-w-[10rem]`}>
                  <NextIcon className="w-4 h-4" />
                  <span>{nextAction.label}</span>
                </button>
              )
            )}
          </div>
        </div>
      </li>
    );
  };

  const isSearching = searchQuery.trim().length > 0;
  const activeTab: QueueTab = chosenTab;

  // Counts for the shop-floor lists (same rules as the floor itself)
  const inShopCount = useMemo(
    () => tickets.filter((t) => t.status === 'IN_PROGRESS' && (t.stage ?? 1) < 5 && !isAwaitingArrival(t)).length,
    [tickets]
  );
  const readyCount = useMemo(
    () => tickets.filter((t) => t.status === 'READY_FOR_PICKUP' || (t.status === 'IN_PROGRESS' && t.stage === 5)).length,
    [tickets]
  );

  // Needs action filter: all, or one kind of work
  const todoOptions: { id: TodoFilter; label: string; list: InternalTicket[] }[] = [
    { id: 'all', label: 'All', list: sections.needsAction },
    { id: 'newdate', label: 'Needs new date', list: sections.newDate },
    { id: 'pending', label: 'New requests', list: sections.pending },
    { id: 'arriving', label: 'Arriving today', list: sections.arrivingToday },
    { id: 'missed', label: 'Missed today', list: sections.missedToday },
  ];
  // A filter that just became empty (work done) falls back to All
  const todoChoice = todoOptions.find((o) => o.id === todoFilter && o.list.length > 0) ?? todoOptions[0];

  // Upcoming filter: by how far away the booked day is
  const daysFromToday = (date?: string | null) => {
    if (!date) return Number.POSITIVE_INFINITY;
    const [y, m, d] = date.split('-').map(Number);
    const [ty, tm, td] = todayDateStr.split('-').map(Number);
    return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / 86400000);
  };
  const upcomingOptions: { id: UpcomingFilter; label: string; list: InternalTicket[] }[] = [
    { id: 'all', label: 'All', list: sections.upcoming },
    { id: 'tomorrow', label: 'Tomorrow', list: sections.upcoming.filter((t) => daysFromToday(t.dropoff_date) <= 1) },
    {
      id: 'week',
      label: 'Next 7 days',
      list: sections.upcoming.filter((t) => {
        const days = daysFromToday(t.dropoff_date);
        return days > 1 && days <= 7;
      }),
    },
    { id: 'later', label: 'Later', list: sections.upcoming.filter((t) => daysFromToday(t.dropoff_date) > 7) },
  ];
  const upcomingChoice = upcomingOptions.find((o) => o.id === upcomingFilter && o.list.length > 0) ?? upcomingOptions[0];

  /** The count in words, so it reads as "how many" and not as a code */
  // The line under the name: what the badge counts (or that there is nothing)
  const countText = (id: QueueTab, n: number): string => {
    if (id === 'todo') return n === 0 ? 'All clear' : 'Waiting for you';
    if (id === 'inshop') return n === 0 ? 'No motorcycles' : 'Being worked on';
    if (id === 'ready') return n === 0 ? 'None waiting' : 'Waiting for the rider';
    return n === 0 ? 'None yet' : 'Booked for later days';
  };

  const tabs: {
    id: QueueTab;
    label: string;
    /** Shorter name for phones */
    short?: string;
    /** Small line above the name: the step in the shop, or "Later days" */
    step: string;
    /** What is in the list, in plain words, under the name */
    hint: string;
    icon: typeof Inbox;
    count: number;
    tone: 'orange' | 'green';
  }[] = [
    { id: 'todo', label: 'Requests & check-in', short: 'Requests', step: 'Step 1', hint: 'Accept new bookings and check in today’s riders', icon: Inbox, count: sections.needsAction.length, tone: 'orange' },
    { id: 'inshop', label: 'In the shop', step: 'Step 2', hint: 'Motorcycles being worked on now', icon: Wrench, count: inShopCount, tone: 'orange' },
    { id: 'ready', label: 'Ready for pickup', step: 'Step 3', hint: 'Done, waiting for the rider to pick up', icon: KeyRound, count: readyCount, tone: 'green' },
    { id: 'upcoming', label: 'Upcoming bookings', short: 'Upcoming', step: 'Later days', hint: 'Accepted bookings for later days', icon: CalendarClock, count: sections.upcoming.length, tone: 'orange' },
  ];

  // Header and empty text of the two booking lists
  const listMeta =
    activeTab === 'upcoming'
      ? {
          title: 'Upcoming bookings',
          hint: 'By day. Check them in when the rider arrives.',
          emptyTitle: 'No upcoming bookings',
          emptyHint: 'Bookings for tomorrow and later show up here once they’re accepted.',
          options: upcomingOptions,
          choice: upcomingChoice,
          choose: (id: string) => setUpcomingFilter(id as UpcomingFilter),
        }
      : {
          title: 'Requests & check-in',
          hint:
            [
              sections.newDate.length > 0 && `${sections.newDate.length} ${sections.newDate.length === 1 ? 'needs' : 'need'} a new date (shop closed)`,
              sections.pending.length > 0 && `${sections.pending.length} to accept or decline`,
              sections.arrivingToday.length > 0 && `${sections.arrivingToday.length} arriving today`,
              sections.missedToday.length > 0 && `${sections.missedToday.length} missed today`,
            ]
              .filter(Boolean)
              .join(' · ') || 'Booking requests, today’s arrivals and missed bookings',
          emptyTitle: 'Nothing to do right now',
          emptyHint: 'New booking requests and riders due today show up here.',
          options: todoOptions,
          choice: todoChoice,
          choose: (id: string) => setTodoFilter(id as TodoFilter),
        };
  // Filter chips only when there is something to narrow down (two or more kinds)
  const filterChips = listMeta.options.filter((o) => o.id === 'all' || o.list.length > 0);
  const showFilters = filterChips.length > 2;
  const showsFloor = !isSearching && (activeTab === 'inshop' || activeTab === 'ready');
  const shownTickets = isSearching ? [...sections.needsAction, ...sections.inShop, ...sections.upcoming] : listMeta.choice.list;

  return (
    <div className="space-y-5">
      {/* Toolbar: search, New walk-in, and the four lists */}
      <div className="bg-white border border-slate-200/70 rounded-2xl sm:rounded-[1.75rem] card-elevated p-3 sm:p-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search name, plate or ticket"
              aria-label="Search by name, plate, ticket code, phone or motorcycle"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-slate-50 focus:bg-white border border-slate-200 rounded-full pl-10 pr-9 py-2.5 text-sm text-slate-900 placeholder:not-italic placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10 transition"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button type="button" onClick={() => setIsWalkInModalOpen(true)} className={`self-start sm:self-auto shrink-0 ${PRIMARY_BTN}`}>
            <Plus className="w-4 h-4" />
            <span>New walk-in</span>
          </button>
        </div>
        {/* One list at a time, in the order a motorcycle goes through the shop */}
        {!isSearching && (
          <div className="mt-3 grid grid-cols-2 gap-2 lg:flex lg:items-center" role="tablist" aria-label="Queue">
            {tabs.map((tab, i) => {
              const isActive = tab.id === activeTab;
              const urgent = tab.id === 'todo' && tab.count > 0;
              return (
                <Fragment key={tab.id}>
                {/* Arrow between the steps; a line before Later days (wide screens) */}
                {i > 0 && tab.id !== 'upcoming' && (
                  <ChevronRight className="hidden lg:block w-4 h-4 shrink-0 text-slate-300" aria-hidden="true" />
                )}
                {tab.id === 'upcoming' && <span className="hidden lg:block w-px h-9 mx-2 shrink-0 bg-slate-200" aria-hidden="true" />}
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-label={`${tab.label}: ${tab.count}. ${tab.hint}`}
                  title={tab.hint}
                  onClick={() => setChosenTab(tab.id)}
                  className={`min-w-0 lg:flex-1 flex flex-col items-stretch justify-center px-3 sm:px-4 py-2.5 rounded-xl border bg-white text-left transition cursor-pointer active:scale-[0.98] ${
                    isActive
                      ? 'border-orange-500 ring-2 ring-orange-500/15 shadow-[0_6px_16px_-6px_rgba(249,115,22,0.45)]'
                      : 'border-slate-300 shadow-[0_2px_5px_-1px_rgba(15,23,42,0.14),0_1px_2px_rgba(15,23,42,0.08)] hover:border-orange-300 hover:-translate-y-px hover:shadow-[0_8px_18px_-8px_rgba(15,23,42,0.3)]'
                  }`}
                >
                  {/* Step on the left, how many on the right */}
                  <span className="flex items-start justify-between gap-2">
                    <span className={`text-[11px] font-medium leading-tight ${isActive ? 'text-orange-600' : 'text-slate-400'}`}>{tab.step}</span>
                    {/* Same round badge as the sidebar, like a notification */}
                    {tab.count > 0 && (
                      <span className="shrink-0 min-w-[1.375rem] h-[1.375rem] px-1.5 rounded-full bg-orange-500 text-white text-xs font-bold leading-[1.375rem] text-center tabular-nums shadow-sm shadow-orange-500/30">
                        {tab.count}
                      </span>
                    )}
                  </span>
                  <span className={`max-w-full truncate text-[13px] sm:text-sm font-semibold leading-snug ${isActive ? 'text-orange-700' : 'text-slate-900'}`}>
                    <span className="sm:hidden">{tab.short ?? tab.label}</span>
                    <span className="hidden sm:inline">{tab.label}</span>
                  </span>
                  {/* What the number means, in words */}
                  <span
                    className={`max-w-full truncate text-xs leading-tight mt-0.5 ${
                      urgent ? 'font-semibold text-orange-600' : tab.count > 0 ? 'text-slate-500' : 'text-slate-400'
                    }`}
                  >
                    {countText(tab.id, tab.count)}
                  </span>
                </button>
                </Fragment>
              );
            })}
          </div>
        )}
      </div>

      {showsFloor ? (
        /* In service and Ready for pickup: the shop floor (workstations, quick jobs, waiting, release) */
        <InternalBaysTab
          tickets={tickets}
          onOpenDispatch={onOpenDispatch}
          onOpenStage5Billing={onOpenStage5Billing}
          onOpenJobOrderPrint={onOpenJobOrderPrint}
          onOpenChat={onOpenChat}
          onRefresh={onRefresh}
          currentRole={currentRole}
          currentStaffName={currentStaffName}
          view={activeTab === 'ready' ? 'ready' : 'floor'}
        />
      ) : activeTab === 'todo' && !isSearching && sections.needsAction.length > 0 ? (
        /* Requests & check-in: one slim card per booking, grouped by what to do (same look as the other lists) */
        <div className="space-y-4">
          {(
            [
              { key: 'newdate', title: 'Needs a new date', list: sections.newDate },
              { key: 'pending', title: 'New booking requests', list: sections.pending },
              { key: 'arriving', title: 'Arriving today', list: sections.arrivingToday },
              { key: 'missed', title: 'Missed today', list: sections.missedToday },
            ] as const
          )
            .filter((group) => group.list.length > 0)
            .map((group) => (
              <div key={group.key} className="space-y-2">
                <h3 className="px-1 text-sm font-semibold text-slate-900">
                  {group.title}
                  <span className="font-normal text-slate-500"> · {group.list.length}</span>
                </h3>
                {group.list.map((t) => renderTodoStrip(t, group.key))}
              </div>
            ))}
        </div>
      ) : activeTab === 'upcoming' && !isSearching && shownTickets.length > 0 ? (
        /* Upcoming: one slim card per booking under its day, the same look as Ready for pickup */
        <div className="space-y-4">
          {showFilters && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter upcoming bookings">
              {filterChips.map((option) => {
                const isOn = option.id === listMeta.choice.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={isOn}
                    onClick={() => listMeta.choose(option.id)}
                    className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-xs font-semibold transition cursor-pointer ${
                      isOn
                        ? 'border-orange-500 bg-orange-50 text-orange-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-orange-300 hover:text-slate-900'
                    }`}
                  >
                    {option.label}
                    <span className={`tabular-nums ${isOn ? 'text-orange-600' : 'text-slate-400'}`}>{option.list.length}</span>
                  </button>
                );
              })}
            </div>
          )}
          {[...new Set(shownTickets.map((t) => t.dropoff_date || ''))].map((day) => {
            const dayTickets = shownTickets.filter((t) => (t.dropoff_date || '') === day);
            const inDays = daysFromToday(day);
            return (
              <div key={day} className="space-y-2">
                <h3 className="px-1 text-sm font-semibold text-slate-900">
                  {inDays === 1 ? `Tomorrow, ${formatDayDate(day)}` : formatDayDate(day)}
                  <span className="font-normal text-slate-500">
                    {inDays > 1 ? ` · in ${inDays} days` : ''} · {dayTickets.length} {dayTickets.length === 1 ? 'booking' : 'bookings'}
                  </span>
                </h3>
                {dayTickets.map((t) => {
                  const notes = parseTicketNotes(t.notes);
                  const arrival = t.dropoff_window || notes.arrivalWindow;
                  return (
                    <div key={t.id} data-ticket-id={t.id} className="rounded-2xl transition-shadow">
                      <StatusStrip
                        status={arrival ? formatArrivalWindow(arrival) : 'Any time'}
                        tone="info"
                        title={t.customer_name || notes.customerName || 'Rider'}
                        detail={[t.motorcycles?.model || 'Motorcycle', t.motorcycles?.plate_number, t.service_type].filter(Boolean).join(' · ')}
                        actions={
                          <>
                            <MoreMenu items={getMenuItems(t)} />
                            <button
                              type="button"
                              disabled={updatingId === t.id}
                              onClick={() => handleCheckInMotorcycle(t)}
                              className={`${SECONDARY_BTN} whitespace-nowrap disabled:opacity-50 hover:text-orange-700 hover:border-orange-200 hover:bg-orange-50`}
                            >
                              Check in early
                            </button>
                          </>
                        }
                      />
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      ) : (
        <section className="bg-white border border-slate-200/70 rounded-2xl sm:rounded-[1.75rem] card-elevated">
          {isSearching && (
          <div className="px-5 sm:px-6 py-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center gap-3">
            <div className="min-w-0">
              <h2 className="font-display text-lg font-bold tracking-tight text-slate-900">
                {isSearching ? 'Search results' : listMeta.title}
              </h2>
              <p className="text-sm text-slate-500">
                {isSearching ? `${totalShown} ${totalShown === 1 ? 'ticket' : 'tickets'} found` : listMeta.hint}
              </p>
            </div>
            {!isSearching && showFilters && (
              <div className="flex flex-wrap gap-1.5 lg:ml-auto" role="group" aria-label={`Filter ${listMeta.title}`}>
                {filterChips.map((option) => {
                  const isOn = option.id === listMeta.choice.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={isOn}
                      onClick={() => listMeta.choose(option.id)}
                      className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-xs font-semibold transition cursor-pointer ${
                        isOn
                          ? 'border-orange-500 bg-orange-50 text-orange-700'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-orange-300 hover:text-slate-900'
                      }`}
                    >
                      {option.label}
                      <span className={`tabular-nums ${isOn ? 'text-orange-600' : 'text-slate-400'}`}>{option.list.length}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          )}

          {shownTickets.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <h3 className="font-display text-base font-bold text-slate-900">
                {isSearching ? 'No tickets match your search' : listMeta.emptyTitle}
              </h3>
              <p className="text-sm text-slate-500 mt-1">
                {isSearching ? 'Try another plate, name, or ticket number.' : listMeta.emptyHint}
              </p>
              {/* Nothing here: point to the list that has something */}
              {!isSearching && activeTab === 'todo' && (inShopCount > 0 || sections.upcoming.length > 0) && (
                <button
                  type="button"
                  onClick={() => setChosenTab(inShopCount > 0 ? 'inshop' : 'upcoming')}
                  className={`${SECONDARY_BTN} mt-4 mx-auto`}
                >
                  {inShopCount > 0
                    ? `See ${inShopCount} in the shop`
                    : `See ${sections.upcoming.length} upcoming`}
                </button>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
{shownTickets.map((t) => renderTicketRow(t))}
            </ul>
          )}
        </section>
      )}

      {/* The "⋯" menu popups: previous visits, walk-in slip, cancel or decline */}
      {tools.modals}

      {/* New Walk-in Ticket Modal */}
      {isWalkInModalOpen && (
        <NewWalkInTicketModal
          isOpen={isWalkInModalOpen}
          onClose={() => setIsWalkInModalOpen(false)}
          onTicketCreated={() => {
            onRefresh();
            setIsWalkInModalOpen(false);
            // A walk-in goes straight into the shop
            setChosenTab('inshop');
          }}
          currentStaffName={currentStaffName}
        />
      )}


      {/* Reschedule a booking for the rider */}
      {rescheduleTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <ScrollLock />
          <div className="bg-white rounded-[1.75rem] p-6 max-w-md w-full max-h-[92vh] overflow-y-auto shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-200">
            <div>
              <h3 className="font-display text-lg font-bold tracking-tight text-slate-900">Reschedule booking</h3>
              <p className="text-sm text-slate-500">
                <span className="font-mono">#{rescheduleTarget.ticket_code}</span>
                {rescheduleTarget.customer_name ? ` · ${rescheduleTarget.customer_name}` : ''}
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="reschedule-date" className="text-sm font-semibold text-slate-800 block">
                New date
              </label>
              <input
                id="reschedule-date"
                type="date"
                value={rescheduleDate}
                onChange={(e) => setRescheduleDate(e.target.value)}
                min={todayDateStr}
                className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2.5 text-base sm:text-sm text-slate-900 focus:bg-white focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10 transition"
              />
            </div>

            <div className="space-y-1.5">
              <span className="text-sm font-semibold text-slate-800 block">Arrival time</span>
              <div className="space-y-1.5" role="group" aria-label="Arrival time">
                {TIME_SLOTS.map((slot) => {
                  // Half day: not after closing time
                  const isOpen = isWindowOpenOn(rescheduleDate, slot.id, closures);
                  const selected = isOpen && rescheduleSlot === slot.id;
                  return (
                    <button
                      key={slot.id}
                      type="button"
                      disabled={!isOpen}
                      aria-pressed={selected}
                      onClick={() => setRescheduleSlot(slot.id)}
                      className={`w-full disabled:opacity-50 disabled:cursor-not-allowed px-3.5 py-2.5 rounded-2xl border text-sm text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                        selected
                          ? 'border-orange-500 bg-orange-50 font-semibold text-orange-700'
                          : 'border-slate-200 bg-white font-medium text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      {slot.id}
                      {!isOpen && <span className="text-xs">Shop closes early</span>}
                      {selected && <Check className="w-4 h-4 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                disabled={isRescheduling}
                className={SECONDARY_BTN}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmAssistedReschedule}
                disabled={isRescheduling}
                className={PRIMARY_BTN}
              >
                {isRescheduling ? 'Saving…' : 'Reschedule'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Set the mechanic's name */}
      {assigningMechanicTicket && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <ScrollLock />
          <div className="bg-white rounded-[1.75rem] p-6 max-w-md w-full max-h-[calc(100dvh-2rem)] overflow-y-auto shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-200">
            <div>
              <h3 className="font-display text-lg font-bold tracking-tight text-slate-900">Mechanic</h3>
              <p className="text-sm text-slate-500 break-words">
                {assigningMechanicTicket.motorcycles?.model || 'Motorcycle'}
                <span className="font-mono"> · {assigningMechanicTicket.ticket_code}</span>
              </p>
            </div>

            {/* Mechanics don't have accounts: pick one from the owner's list (Team page) */}
            <form
              id="assign-mechanic-form"
              onSubmit={(e) => {
                e.preventDefault();
                handleSaveMechanicAssignment();
              }}
              className="space-y-1.5"
            >
              <label htmlFor="assign-mechanic-name" className="text-sm font-semibold text-slate-800 block">
                Name
              </label>
              <MechanicPicker
                id="assign-mechanic-name"
                autoFocus
                value={selectedMechanicName}
                onChange={setSelectedMechanicName}
                tickets={tickets}
              />
              <p className="text-xs text-slate-400">Choose “Not assigned yet” and save to remove the mechanic.</p>
            </form>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setAssigningMechanicTicket(null)}
                disabled={isAssigningMechanic}
                className={SECONDARY_BTN}
              >
                Cancel
              </button>
              <button
                type="submit"
                form="assign-mechanic-form"
                disabled={isAssigningMechanic}
                className={PRIMARY_BTN}
              >
                {isAssigningMechanic ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {excusingTicket && (
        <ConfirmDialog
          title="Excuse this missed booking?"
          message={
            <>
              <span className="font-mono">#{excusingTicket.ticket_code}</span>
              {excusingTicket.customer_name ? ` · ${excusingTicket.customer_name}` : ''}. It will not count toward
              the online booking pause.
            </>
          }
          input={{ label: 'Reason', placeholder: 'e.g. Called ahead, emergency' }}
          confirmLabel="Excuse"
          busy={isExcusing}
          onConfirm={(reason) => handleExcuseMissed(excusingTicket, reason)}
          onClose={closeExcuseDialog}
        />
      )}
    </div>
  );
}

export default InternalQueueTab;
