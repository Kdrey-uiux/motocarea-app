import { useState, useMemo, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ScrollLock } from '../../hooks/useLockBodyScroll';
import { supabase } from '../../lib/supabase';
import { broadcastTicketSync } from '../../lib/realtimeSync';
import { Motorcycle, ServiceTicket } from '../../types/dashboard';
import MotorcycleFields from '../components/MotorcycleFields';
import TopToast, { type TopToastMessage } from '../components/TopToast';
import { addRiderMotorcycle, cleanPlate } from '../../lib/riderMotorcycles';
import {
  AlertCircle,
  Loader2,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  ArrowLeft,
  Check,
  Plus,
  Search,
  X,
} from '../../components/icons';
import { readBookingDraft, saveBookingDraft, clearBookingDraft, cleanBookingDraft } from '../../utils/bookingDraft';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_SECONDARY_SM, SECONDARY_LOOK } from '../../components/ui/buttonStyles';
import BookingRulesModal from '../modals/BookingRulesModal';
import { reportGuide, onBookStepRequest } from '../../lib/guideSignals';
import { TabType } from '../../types/dashboard';
import { clockText, closedDayText, isShopClosedOn, isWindowOpenOn, useShopClosures } from '../../utils/shopClosures';
import { dayStatus, isSundayDate, DayWork } from '../../utils/workshopCapacity';
import { getBayCount } from '../../utils/workshopBays';
import { rescheduleServiceTicket, isArrivalWindowOver, TIME_SLOTS, formatSlotTime } from '../../utils/bookingLifecycle';

interface BookServiceTabProps {
  userId: string | null;
  userProfile?: { full_name?: string; phone_number?: string; email?: string } | null;
  motorcycles: Motorcycle[];
  selectedBikeId: string;
  setSelectedBikeId: (id: string) => void;
  activeTickets?: ServiceTicket[];
  onBookingComplete: () => Promise<void>;
  onNavigateTab?: (tab: TabType) => void;
  onOpenChat?: () => void;
  onRequestCancelTicket?: (ticket: ServiceTicket) => void;
  rescheduleTicket?: ServiceTicket | null;
  onCancelReschedule?: () => void;
  /** The guide's practice booking is open: a new rider may have no motorcycle yet (it is added after the guide) */
  practice?: boolean;
}

import { 
  getSharedServiceCatalog, 
  SERVICE_CATEGORIES, 
  ServiceCategoryKey, 
  ServiceCategoryOption,
  FREE_WITH_SERVICE,
  SERVICE_JOIN,
  ticketWork,
  needsShopReview,
  OTHER_SERVICE_ID,
  OTHER_REQUEST_MAX,
  otherServiceText,
  otherRequestOf,
  matchServiceSearch,
  serviceBlockReason,
  servicesIncludedBy,
  serviceLevel,
  sortServicesByLevel,
  SERVICE_LEVELS,
  SERVICE_LEVEL_ORDER,
  MORNING_ONLY_SERVICES,
  PRICE_NOTE,
  formatServicePrice,
  formatEstimateTotal,
  priceForBike,
  SMALL_CC_MAX,
} from '../../utils/serviceCatalog';
import { ccFromName } from '../../utils/motorcycleCatalog';
import { newTicketCode } from '../../utils/ticketCode';
import { MISSED_POLICY_TEXT } from '../../lib/missedPolicy';
import { CARD } from '../ui';
import { formatDayDate, formatFullDayDate, formatArrivalWindow } from '../../utils/dates';
import { CheckboxMark } from '../../components/ui/Checkbox';

export { SERVICE_CATEGORIES };
export type { ServiceCategoryKey, ServiceCategoryOption };

export interface ServicePackageOption {
  id: string;
  title: string;
  /** Saved name (the database also matches a ticket's services by it) */
  name?: string;
  category: ServiceCategoryKey;
  estimatedCost: string;
  priceMin?: number | null;
  priceMax?: number | null;
  priceFrom?: boolean;
  priceDetails?: string[];
  priceSmallCc?: number;
  description: string;
  inclusions: string[];
  isDiagnostic?: boolean;
  /** "45 mins – 1.5 hrs" (shown on the card) */
  timeText?: string;
  durationMins?: number;
  needsWorkstation?: boolean;
}

/** The shop's services from easy to hard (Quick, Standard, Major), then "Something else" */
const getActiveServicePackages = (): ServicePackageOption[] => {
  const shared = getSharedServiceCatalog();
  return sortServicesByLevel(shared.map((s): ServicePackageOption => ({
    id: s.id,
    title: s.title || s.name,
    name: s.name,
    category: s.category,
    estimatedCost: formatServicePrice(s),
    priceMin: s.priceMin,
    priceMax: s.priceMax,
    priceFrom: s.priceFrom,
    priceDetails: s.priceDetails,
    priceSmallCc: s.priceSmallCc,
    description: s.description,
    inclusions: s.inclusions || s.checklist || [],
    isDiagnostic: s.isDiagnostic || s.category === 'diagnostic',
    timeText: (s.estimatedTime || s.estimatedDuration || '').trim() || undefined,
    durationMins: s.durationMins,
    needsWorkstation: s.needsWorkstation,
  }))).concat(OTHER_PACKAGE);
};

/** "Something else" (always last): the rider writes what they need, the shop gives the price */
const OTHER_PACKAGE: ServicePackageOption = {
  id: OTHER_SERVICE_ID,
  title: 'Something else',
  category: 'all',
  estimatedCost: 'Quoted at the shop',
  priceMin: null,
  description: "Not on the list? Tell us what you need. The shop will check if they can do it and give you the price.",
  inclusions: [],
};


/** Longest note a rider can send with a booking */
const NOTES_MAX = 300;

export default function BookServiceTab({
  userId,
  userProfile,
  motorcycles,
  selectedBikeId,
  setSelectedBikeId,
  activeTickets = [],
  onBookingComplete,
  onNavigateTab,
  onOpenChat,
  onRequestCancelTicket,
  rescheduleTicket,
  onCancelReschedule,
  practice = false,
}: BookServiceTabProps) {
  // Days the owner closed in the Calendar (holidays, bad weather...), on top of Sundays
  const closures = useShopClosures();
  // Guide practice with no motorcycle yet: skip the motorcycle part (it is added right after the guide)
  const practiceNoBike = practice && motorcycles.length === 0;
  // What the rider filled in before a page refresh (same account, same booking or reschedule),
  // checked against today first: see utils/bookingDraft.ts. Read once, when this tab opens.
  const [initialDraft] = useState(() => {
    const saved = readBookingDraft(userId);
    if (!saved || saved.rescheduleId !== (rescheduleTicket?.id ?? null)) return null;
    return cleanBookingDraft(saved, {
      todayKey: new Date().toLocaleDateString('en-CA'),
      isClosedDay: (dateKey) => isShopClosedOn(dateKey),
      serviceIds: getActiveServicePackages().map((p) => p.id),
      bikeIds: motorcycles.map((b) => b.id),
      windowIds: TIME_SLOTS.map((w) => w.id),
    });
  });
  const draft = initialDraft?.draft ?? null;
  // Rescheduling opens straight on Step 2 (Day & time) with the original service kept.
  // The dashboard remounts this tab (key) whenever a different ticket is rescheduled and
  // pre-selects that ticket's motorcycle, so everything here comes from the initial state.
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3>(draft?.step ?? (rescheduleTicket ? 2 : 1));
  const [showRules, setShowRules] = useState(false);

  // Active Reschedule state
  const [activeReschedule, setActiveReschedule] = useState<ServiceTicket | null>(rescheduleTicket || null);


  // Step 1: Selected service package, category filter & mobile accordion toggle
  const [selectedCategory, setSelectedCategory] = useState<ServiceCategoryKey>('all');
  // Picked services (several allowed); a reschedule keeps the ones already booked
  const [pickedServices, setPickedServices] = useState<string[]>(() =>
    draft
      ? draft.picked
      : rescheduleTicket?.service_type
      ? rescheduleTicket.service_type
          .split(SERVICE_JOIN)
          .filter(Boolean)
          .map((entry) => (otherRequestOf(entry) != null ? OTHER_SERVICE_ID : entry))
      : []
  );
  // What the rider wrote for "Something else"
  const [otherRequest, setOtherRequest] = useState<string>(() => {
    if (draft) return draft.otherRequest ?? '';
    const entry = rescheduleTicket?.service_type?.split(SERVICE_JOIN).find((e) => otherRequestOf(e) != null);
    return entry ? otherRequestOf(entry) ?? '' : '';
  });
  // Search box above the service list
  const [serviceQuery, setServiceQuery] = useState('');
  // Short message after a pick (removed because included, limit reached, can't combine)
  const [pickNotice, setPickNotice] = useState<string | null>(null);
  const [expandedPackageId, setExpandedPackageId] = useState<string | null>(null);
  // The "What's included" popup closes on any tap outside it, or with Escape
  useEffect(() => {
    if (!expandedPackageId) return;
    const close = () => setExpandedPackageId(null);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    // Next tick, so the tap that opened it doesn't close it right away
    const t = window.setTimeout(() => document.addEventListener('click', close), 0);
    document.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [expandedPackageId]);

  // Dynamic Service Packages reactive sync
  const [servicePackages, setServicePackages] = useState<ServicePackageOption[]>(() => getActiveServicePackages());
  useEffect(() => {
    const handleServicesUpdate = () => {
      setServicePackages(getActiveServicePackages());
    };
    window.addEventListener('motocare_services_updated', handleServicesUpdate);
    return () => window.removeEventListener('motocare_services_updated', handleServicesUpdate);
  }, []);

  // Step 2: Date & arrival window
  const [dropoffDate, setDropoffDate] = useState(draft?.date ?? '');
  const [selectedTimeWindow, setSelectedTimeWindow] = useState(draft?.timeWindow ?? TIME_SLOTS[0].id);
  const [calendarMonth, setCalendarMonth] = useState(() => {
    // Open on the month of the saved date
    const [y, m] = (draft?.date ?? '').split('-').map(Number);
    return y && m ? new Date(y, m - 1, 1) : new Date();
  });

  // Step 1: Vehicle & symptoms
  const [bikeMode, setBikeMode] = useState<'existing' | 'new'>(
    draft?.bikeMode ?? (motorcycles.length > 0 ? 'existing' : 'new')
  );
  const [newBikeModel, setNewBikeModel] = useState(draft?.newBike.model ?? '');
  const [newBikePlate, setNewBikePlate] = useState(draft?.newBike.plate ?? '');
  // Year of a new motorcycle ('' = not sure); used to be saved as 2024 for everyone
  const [newBikeYear, setNewBikeYear] = useState(draft?.newBike.year ?? '');

  const [notes, setNotes] = useState(draft?.notes ?? '');

  // The saved motorcycle pick lives on the dashboard: put it back once, when this tab opens
  useEffect(() => {
    if (draft?.selectedBikeId) setSelectedBikeId(draft.selectedBikeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on open
  }, []);

  // Keep the draft up to date (skips the first run, so opening the tab never overwrites a
  // draft that belongs to a reschedule still loading)
  const draftReady = useRef(false);
  // Set once the booking is sent or the reschedule is dropped: nothing more to save
  const draftDone = useRef(false);
  const finishDraft = () => {
    draftDone.current = true;
    clearBookingDraft(userId);
  };
  useEffect(() => {
    if (!draftReady.current) {
      draftReady.current = true;
      return;
    }
    if (draftDone.current) return;
    saveBookingDraft(userId, {
      rescheduleId: activeReschedule?.id ?? null,
      step: currentStep,
      bikeMode,
      selectedBikeId,
      newBike: { model: newBikeModel, plate: newBikePlate, year: newBikeYear },
      picked: pickedServices,
      date: dropoffDate,
      timeWindow: selectedTimeWindow,
      notes,
      otherRequest,
    });
  }, [userId, activeReschedule, currentStep, bikeMode, selectedBikeId, newBikeModel, newBikePlate, newBikeYear, pickedServices, dropoffDate, selectedTimeWindow, notes, otherRequest]);

  // Tell the guide what is done here, so it moves on by itself (lib/guideSignals.ts)
  const pickedCount = pickedServices.length + (otherRequest.trim() ? 1 : 0);
  useEffect(() => {
    reportGuide({ bookStep: currentStep, services: pickedCount, date: dropoffDate, booked: false });
  }, [currentStep, pickedCount, dropoffDate]);
  // The guide's Back button can bring the form back to an earlier step
  useEffect(
    () =>
      onBookStepRequest((step) => {
        if (step >= 1 && step <= 3) setCurrentStep(step as 1 | 2 | 3);
      }),
    []
  );

  // Guards against a double tap on Confirm sending two bookings
  const submittingRef = useRef(false);

  // Work already booked on each day, and how much a day can take (migration 39).
  // Riders can't read other riders' tickets, so the database sends minutes only.
  // Before migration 39 runs: the old count per day (1 booking per workstation).
  const [bookingLoad, setBookingLoad] = useState<{
    limits: DayWork;
    /** Half days take less work (migration 44) */
    early?: Record<string, DayWork>;
    days: Record<string, DayWork>;
    byCount: boolean;
    /** Most bookings are accepted right away (migration 40) */
    autoAccept: boolean;
  } | null>(null);

  useEffect(() => {
    let isMounted = true;
    const loadWorkshopBookings = async () => {
      try {
        const { data: load, error: loadError } = await supabase.rpc('get_booking_load');
        if (!loadError && load && typeof load === 'object') {
          const row = load as {
            work_limit: number;
            workstation_limit: number;
            auto_accept?: boolean;
            days?: { date: string; work: number; workstation: number }[];
            early?: { date: string; work_limit: number; workstation_limit: number }[];
          };
          if (isMounted) {
            setBookingLoad({
              limits: { work: Number(row.work_limit) || 0, workstation: Number(row.workstation_limit) || 0 },
              early: Object.fromEntries(
                (row.early ?? []).map((d) => [
                  d.date,
                  { work: Number(d.work_limit) || 0, workstation: Number(d.workstation_limit) || 0 },
                ])
              ),
              days: Object.fromEntries(
                (row.days ?? []).map((d) => [d.date, { work: Number(d.work) || 0, workstation: Number(d.workstation) || 0 }])
              ),
              byCount: false,
              autoAccept: row.auto_accept === true,
            });
          }
          return;
        }

        const { data: counts, error: rpcError } = await supabase.rpc('get_booking_counts');
        if (!rpcError && Array.isArray(counts) && isMounted) {
          setBookingLoad({
            limits: { work: getBayCount(), workstation: 0 },
            days: Object.fromEntries(
              (counts as { dropoff_date: string; booking_count: number }[]).map((row) => [
                row.dropoff_date,
                { work: Number(row.booking_count) || 0, workstation: 0 },
              ])
            ),
            byCount: true,
            autoAccept: false,
          });
        }
      } catch (err) {
        console.error('Error fetching workshop capacity bookings:', err);
      }
    };

    loadWorkshopBookings();
    // Other riders' bookings don't reach this screen through realtime, so refresh regularly
    const pollInterval = setInterval(loadWorkshopBookings, 60000);

    const channel = supabase
      .channel('motocare_capacity_sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'service_tickets' }, () => {
        loadWorkshopBookings();
      })
      .on('broadcast', { event: 'TICKET_DISPATCH_SYNC' }, () => {
        loadWorkshopBookings();
      })
      .subscribe();

    return () => {
      isMounted = false;
      clearInterval(pollInterval);
      supabase.removeChannel(channel);
    };
  }, []);

  // Status
  const [loading, setLoading] = useState(false);
  // Errors from sending the booking (shown in a popup)
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // Missing details on a step (shown next to the Next button and on the field)
  const [showProblems, setShowProblems] = useState(false);
  const [toast, setToast] = useState<TopToastMessage | null>(() =>
    initialDraft?.dateDropped
      ? { key: Date.now(), tone: 'problem', title: 'Pick a new date', message: 'The day you picked before is no longer open.' }
      : null
  );
  const closeToast = useCallback(() => setToast(null), []);

  // No saved motorcycles yet: the only option is registering a new one
  if (motorcycles.length === 0 && bikeMode !== 'new') {
    setBikeMode('new');
  }


  // Helper: Find if a motorcycle (by ID or Plate) already has an active ongoing ticket in the workshop
  const getActiveTicketForBike = useCallback((bikeIdOrPlate?: string) => {
    if (!bikeIdOrPlate || !bikeIdOrPlate.trim()) return null;
    const clean = cleanPlate(bikeIdOrPlate);
    return (activeTickets || []).find((ticket) => {
      if (ticket.status === 'COMPLETED' || ticket.status === 'CANCELLED' || ticket.status === 'MISSED' || ticket.status === 'NO_SHOW' || ticket.status === 'CANCELLED_BY_ADMIN') return false;
      if (activeReschedule && ticket.id === activeReschedule.id) return false;
      const matchId = ticket.motorcycle_id && ticket.motorcycle_id === bikeIdOrPlate;
      const matchPlate = ticket.motorcycles?.plate_number && cleanPlate(ticket.motorcycles.plate_number) === clean;
      return matchId || matchPlate;
    });
  }, [activeTickets, activeReschedule]);

  // Real-time detection: Does the currently selected motorcycle have an active ticket in progress?
  const activeTicketForSelectedBike = useMemo(() => {
    if (bikeMode === 'existing') {
      const selectedBike = motorcycles.find((b) => b.id === selectedBikeId) || motorcycles[0];
      if (!selectedBike) return null;
      return getActiveTicketForBike(selectedBike.id) || getActiveTicketForBike(selectedBike.plate_number);
    } else {
      if (!newBikePlate.trim()) return null;
      return getActiveTicketForBike(newBikePlate);
    }
  }, [bikeMode, selectedBikeId, motorcycles, newBikePlate, getActiveTicketForBike]);


  // Selected package details (null when nothing is chosen yet)
  // Picked services in workshop order (the catalog's order), not in the order they were tapped
  const orderedPicks = useMemo(() => {
    const index = (name: string) => {
      const i = servicePackages.findIndex((p) => p.id === name);
      return i === -1 ? Number.MAX_SAFE_INTEGER : i;
    };
    return [...pickedServices].sort((a, b) => index(a) - index(b));
  }, [pickedServices, servicePackages]);
  const selectedPackages = useMemo(
    () => orderedPicks.map((name) => servicePackages.find((p) => p.id === name) ?? { id: name, title: name, isDiagnostic: false, priceMin: null }),
    [orderedPicks, servicePackages]
  );
  // What is saved on the ticket: "CVT Cleaning, Magneto Clean / Paint"
  const serviceType = orderedPicks.map((n) => (n === OTHER_SERVICE_ID ? otherServiceText(otherRequest) : n)).join(SERVICE_JOIN);

  // The work this booking fills in its day (the same count the database makes).
  // A reschedule keeps the booking's saved services.
  const myWork = useMemo(
    () => ticketWork(activeReschedule ? activeReschedule.service_type : serviceType, servicePackages),
    [activeReschedule, serviceType, servicePackages]
  );

  // A new booking without services the shop checks first is accepted the moment it is sent
  const acceptedRightAway =
    !activeReschedule && Boolean(bookingLoad?.autoAccept) && !needsShopReview(serviceType, servicePackages);

  /** Full, almost full or open for this booking on a day (Mon–Sat) */
  const statusOnDay = (dateKey: string): 'AVAILABLE' | 'LIMITED' | 'FULL' => {
    if (!bookingLoad) return 'AVAILABLE';
    const booked = bookingLoad.days[dateKey] ?? { work: 0, workstation: 0 };
    const add = bookingLoad.byCount ? { work: 1, workstation: 0 } : myWork;
    // Rescheduling to the same day: this booking's own work is already counted there
    const own =
      activeReschedule && activeReschedule.dropoff_date === dateKey && activeReschedule.status !== 'MISSED' ? add : { work: 0, workstation: 0 };
    const used = { work: Math.max(0, booked.work - own.work), workstation: Math.max(0, booked.workstation - own.workstation) };
    return dayStatus(used, add, bookingLoad.early?.[dateKey] ?? bookingLoad.limits);
  };
  // An overhaul takes most of the day: only the morning window can be booked
  const morningOnly = orderedPicks.some((n) => MORNING_ONLY_SERVICES.includes(n));
  const openWindows = morningOnly ? TIME_SLOTS.slice(0, 1) : TIME_SLOTS;
  /** Not over yet today, and not after closing time on a half day */
  const canArriveIn = (dateKey: string, windowId: string) =>
    !isArrivalWindowOver(dateKey, windowId) && isWindowOpenOn(dateKey, windowId, closures);

  const togglePick = (name: string) => {
    if (errorMsg) setErrorMsg(null);
    if (pickedServices.includes(name)) {
      setPickedServices((list) => list.filter((n) => n !== name));
      setPickNotice(null);
      return;
    }
    const blocked = serviceBlockReason(name, pickedServices);
    if (blocked) {
      setPickNotice(blocked);
      return;
    }
    // Picking a bigger job drops the smaller ones it already covers
    const covered = servicesIncludedBy(name).filter((n) => pickedServices.includes(n));
    const next = [...pickedServices.filter((n) => !covered.includes(n)), name];
    setPickedServices(next);
    // Overhaul picked: move the arrival time to the morning
    if (MORNING_ONLY_SERVICES.includes(name)) setSelectedTimeWindow(TIME_SLOTS[0].id);
    setPickNotice(covered.length > 0 ? `${covered.join(' and ')} ${covered.length === 1 ? 'is' : 'are'} already included in ${name}.` : null);
  };

  // Filtered packages based on active category
  // Category and search; "Something else" always stays at the end so nobody gets stuck
  const filteredPackages = useMemo(() => {
    return servicePackages.filter((pkg) => {
      if (pkg.id === OTHER_SERVICE_ID) return true;
      if (selectedCategory !== 'all' && pkg.category !== selectedCategory) return false;
      return matchServiceSearch(pkg, serviceQuery).match;
    });
  }, [selectedCategory, servicePackages, serviceQuery]);
  const searchHits = filteredPackages.filter((p) => p.id !== OTHER_SERVICE_ID).length;
  /** Quick, Standard or Major for each service (from its work time and workstation need) */
  const levelLabel = useMemo(
    () =>
      new Map(
        servicePackages
          .filter((p) => p.id !== OTHER_SERVICE_ID)
          .map((p) => [p.id, SERVICE_LEVELS[serviceLevel(p.name || p.title, servicePackages)].label])
      ),
    [servicePackages]
  );

  // Clear all works on the services shown right now (category and search)
  const shownServiceIds = filteredPackages.filter((p) => p.id !== OTHER_SERVICE_ID).map((p) => p.id);
  const canClearShown = filteredPackages.some((p) => pickedServices.includes(p.id));
  const clearAllShown = () => {
    const shown = new Set(filteredPackages.map((p) => p.id));
    setPickedServices((list) => list.filter((n) => !shown.has(n)));
    setPickNotice(null);
  };

  // Monthly Calendar Matrix Generation
  const calendarData = useMemo(() => {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    const firstDayOfWeek = new Date(year, month, 1).getDay(); // 0 = Sun, 1 = Mon ...
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const cells: Array<{
      empty: boolean;
      key: string;
      dayNum?: number;
      dateKey?: string;
      isPast?: boolean;
      isToday?: boolean;
      isSunday?: boolean;
      /** Why the owner closed this day */
      closedReason?: string;
      /** "Thursday, December 10", read out by screen readers */
      dateLabel?: string;
      capacity?: {
        date: string;
        status: 'AVAILABLE' | 'LIMITED' | 'FULL' | 'CLOSED';
      };
    }> = [];

    // Preceding empty cells
    for (let i = 0; i < firstDayOfWeek; i++) {
      cells.push({ empty: true, key: `empty-${i}` });
    }

    // Days in current month
    for (let day = 1; day <= daysInMonth; day++) {
      const dObj = new Date(year, month, day);
      dObj.setHours(0, 0, 0, 0);
      const dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const isPast = dObj < today;
      const isToday = dObj.getTime() === today.getTime();
      const isSunday = dObj.getDay() === 0;
      const dateLabel = dObj.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

      // Sunday: shop is closed (no bookings)
      if (isSunday) {
        cells.push({
          empty: false,
          key: dateKey,
          dayNum: day,
          dateKey,
          isPast,
          isToday,
          isSunday: true,
          dateLabel,
          capacity: { date: dateKey, status: 'CLOSED' as const },
        });
        continue;
      }

      // A day the owner closed
      const closedReason = closures.get(dateKey);
      if (closedReason) {
        cells.push({
          empty: false,
          key: dateKey,
          dayNum: day,
          dateKey,
          isPast,
          isToday,
          isSunday: false,
          closedReason,
          dateLabel,
          capacity: { date: dateKey, status: 'CLOSED' as const },
        });
        continue;
      }

      // Monday to Saturday: full when this booking's work no longer fits in the day
      const status = statusOnDay(dateKey);

      cells.push({
        empty: false,
        key: dateKey,
        dayNum: day,
        dateKey,
        isPast,
        isToday,
        isSunday: false,
        dateLabel,
        capacity: { date: dateKey, status },
      });
    }

    return {
      monthLabel: calendarMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
      cells,
    };
    // statusOnDay reads bookingLoad, myWork and activeReschedule
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calendarMonth, bookingLoad, myWork, activeReschedule, closures]);

  const isCurrentMonth = useMemo(() => {
    const now = new Date();
    return (
      calendarMonth.getFullYear() === now.getFullYear() &&
      calendarMonth.getMonth() === now.getMonth()
    );
  }, [calendarMonth]);

  const handlePrevMonth = () => {
    if (isCurrentMonth) return;
    setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1));
  };

  const handleNextMonth = () => {
    setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1));
  };

  const handleJumpToToday = () => {
    const today = new Date();
    setCalendarMonth(today);
  };

  // The picked day: closed, full, almost full or open for this booking
  const currentCapacity = useMemo((): { status: 'UNSELECTED' | 'CLOSED' | 'AVAILABLE' | 'LIMITED' | 'FULL'; isSunday: boolean } => {
    if (!dropoffDate) return { status: 'UNSELECTED', isSunday: false };
    if (isSundayDate(dropoffDate)) return { status: 'CLOSED', isSunday: true };
    if (closures.has(dropoffDate)) return { status: 'CLOSED', isSunday: false };
    return { status: statusOnDay(dropoffDate), isSunday: false };
    // statusOnDay reads bookingLoad, myWork and activeReschedule
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropoffDate, bookingLoad, myWork, activeReschedule, closures]);

  const isDateFullyBooked = dropoffDate
    ? isSundayDate(dropoffDate) || currentCapacity.status === 'FULL' || currentCapacity.status === 'CLOSED'
    : false;

  const selectedExistingBike = useMemo(() => {
    return motorcycles.find((b) => b.id === selectedBikeId) || motorcycles[0];
  }, [motorcycles, selectedBikeId]);

  // Engine size of the motorcycle being booked (from its model name): picks the overhaul price
  const bookingBikeModel = bikeMode === 'existing' && selectedExistingBike ? selectedExistingBike.model : newBikeModel;
  const bikeCc = ccFromName(bookingBikeModel || '');
  // Estimate for the picked services together (labor only; saved on the ticket)
  const estimateText = formatEstimateTotal(selectedPackages.map((p) => priceForBike(p, bikeCc)));



  /**
   * What is still missing on this step, or null when the rider can go on.
   * Shown only after they tap Next, and it goes away by itself once they fix it.
   */
  const stepProblem = (step: 1 | 2 | 3 = currentStep): { field: ProblemField; title: string; msg: string } | null => {
    if (step === 1) {
      if (bikeMode === 'new' && !practiceNoBike && !newBikeModel.trim())
        return { field: 'bike-model', title: 'Motorcycle model is missing', msg: 'Type your motorcycle model, like Honda Click 125i.' };
      if (bikeMode === 'new' && !practiceNoBike && !newBikePlate.trim())
        return { field: 'bike-plate', title: 'Plate number is missing', msg: 'Add your plate number. No plate yet? Type TEMP.' };
      if (activeTicketForSelectedBike)
        return {
          field: 'bike',
          title: 'This motorcycle already has a booking',
          msg: 'Pick another motorcycle, or open the booking it already has.',
        };
      if (!serviceType) return { field: 'service', title: 'No service picked yet', msg: 'Pick at least one service to continue.' };
      if (pickedServices.includes(OTHER_SERVICE_ID) && !otherRequest.trim())
        return { field: 'other', title: 'Tell us what you need', msg: 'Write what you need in Something else.' };
    }
    if (step === 2) {
      if (!dropoffDate) return { field: 'date', title: 'No day picked yet', msg: 'Pick a day on the calendar.' };
      if (isSundayDate(dropoffDate)) return { field: 'date', title: 'Closed on Sundays', msg: 'Pick another day.' };
      if (closures.has(dropoffDate))
        return { field: 'date', title: 'The shop is closed that day', msg: `${closures.get(dropoffDate)}. Pick another day.` };
      if (isDateFullyBooked) return { field: 'date', title: 'That day is full', msg: 'It has no room left for what you picked. Pick another day.' };
      if (!selectedTimeWindow) return { field: 'window', title: 'No arrival time yet', msg: 'Pick the time you will arrive.' };
      if (isArrivalWindowOver(dropoffDate, selectedTimeWindow))
        return { field: 'window', title: 'That time has passed', msg: 'Pick a later time or another day.' };
      if (!isWindowOpenOn(dropoffDate, selectedTimeWindow, closures))
        return { field: 'window', title: 'The shop closes early that day', msg: 'Pick an earlier time or another day.' };
      if (morningOnly && !openWindows.some((w) => w.id === selectedTimeWindow))
        return { field: 'window', title: 'Overhauls start in the morning', msg: 'Pick 8:00 – 10:00 AM.' };
    }
    return null;
  };
  const problem = showProblems ? stepProblem() : null;

  /** Scroll to the part that needs fixing (and put the cursor in it when it is a text box) */
  const goToProblem = (field: ProblemField) => {
    requestAnimationFrame(() => {
      const el = document.getElementById(PROBLEM_TARGET[field]);
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (el instanceof HTMLInputElement) el.focus({ preventScroll: true });
    });
  };


  const handleNextStep = () => {
    setErrorMsg(null);
    const found = stepProblem();
    if (found) {
      setShowProblems(true);
      setToast(null); // the field itself shows what is missing (red outline and message)
      goToProblem(found.field);
      return;
    }
    setShowProblems(false);
    setToast(null);
    setCurrentStep(currentStep === 1 ? 2 : 3);
  };

  /**
   * Tapping a step in the bar: goes there when everything before it is filled in.
   * Otherwise it shows what is still missing (same popup as Next) and goes to that step's field.
   */
  const goToStep = (target: 1 | 2 | 3) => {
    if (target === currentStep) return;
    setErrorMsg(null);
    for (let s = 1 as 1 | 2; s < target; s = (s + 1) as 1 | 2) {
      const found = stepProblem(s);
      if (found) {
        if (s !== currentStep) setCurrentStep(s);
        setShowProblems(true);
        setToast(null); // the field itself shows what is missing (red outline and message)
        goToProblem(found.field);
        return;
      }
    }
    setShowProblems(false);
    setToast(null);
    setCurrentStep(target);
  };

  const goBack = (step: 1 | 2) => {
    setShowProblems(false);
    setCurrentStep(step);
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    // Guide practice: Confirm only moves the guide on; nothing is sent to the shop
    if (practice) {
      reportGuide({ confirmed: true });
      return;
    }
    if (submittingRef.current) return;
    submittingRef.current = true;
    try {
      await submitBooking();
    } finally {
      submittingRef.current = false;
    }
  };

  const submitBooking = async () => {
    if (!userId) {
      setErrorMsg('Please sign in again to send your booking.');
      return;
    }

    if (!dropoffDate || isSundayDate(dropoffDate)) {
      setErrorMsg('The shop is closed on Sundays. Go back and pick another day.');
      return;
    }

    const closedReason = closures.get(dropoffDate);
    if (closedReason) {
      setErrorMsg(`The shop is closed on ${formatDayDate(dropoffDate)} (${closedReason}). Go back and pick another day.`);
      return;
    }

    if (isDateFullyBooked) {
      setErrorMsg(`${formatDayDate(dropoffDate)} just got fully booked. Go back and pick another day.`);
      return;
    }

    if (isArrivalWindowOver(dropoffDate, selectedTimeWindow)) {
      setErrorMsg('Your arrival time has already passed. Go back and pick a later time or another day.');
      return;
    }

    if (!isWindowOpenOn(dropoffDate, selectedTimeWindow, closures)) {
      setErrorMsg(`${closedDayText(dropoffDate, closures)} Go back and pick an earlier time or another day.`);
      return;
    }

    if (activeReschedule) {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await rescheduleServiceTicket({
          ticketId: activeReschedule.id,
          ticketCode: activeReschedule.ticket_code,
          newDropoffDate: dropoffDate,
          newTimeWindow: selectedTimeWindow,
          customNotes: notes.trim() || undefined,
          userId: userId || undefined,
        });

        if (!res.success) {
          throw new Error(res.error || 'Failed to reschedule reservation.');
        }

        finishDraft();
        setActiveReschedule(null);
        await onBookingComplete();
        return;
      } catch (err: unknown) {
        console.error('Error rescheduling ticket:', err);
        setErrorMsg(err instanceof Error ? err.message : 'Failed to reschedule reservation.');
        setLoading(false);
        return;
      }
    }

    // One booking per motorcycle (a booking may have arrived while this page was open)
    if (activeTicketForSelectedBike) {
      setErrorMsg(`This motorcycle already has a booking (ticket ${activeTicketForSelectedBike.ticket_code}).`);
      return;
    }

    let targetMotorcycleId = selectedBikeId;

    if (bikeMode === 'new' || motorcycles.length === 0) {
      if (!newBikeModel.trim() || !newBikePlate.trim()) {
        setErrorMsg('Go back and enter your motorcycle model and plate number.');
        return;
      }

      setLoading(true);
      setErrorMsg(null);

      try {
        const saved = await addRiderMotorcycle(userId, { model: newBikeModel, plate: newBikePlate, year: newBikeYear }, motorcycles);
        if (saved.error || !saved.bike) throw new Error(saved.error || 'Failed to register motorcycle.');
        targetMotorcycleId = saved.bike.id;
        setSelectedBikeId(saved.bike.id);
      } catch (err: unknown) {
        console.error('Error registering motorcycle:', err);
        setErrorMsg(err instanceof Error ? err.message : 'Failed to register motorcycle.');
        setLoading(false);
        return;
      }
    }

    if (!targetMotorcycleId) {
      setErrorMsg('Go back and pick a motorcycle.');
      return;
    }

    setLoading(true);
    setErrorMsg(null);

    try {
      let customerName = userProfile?.full_name?.trim() || '';
      let customerPhone = userProfile?.phone_number?.trim() || '';

      if (!customerName || !customerPhone || customerPhone === 'N/A') {
        try {
          const { data: prof } = await supabase
            .from('profiles')
            .select('full_name, phone_number')
            .eq('id', userId)
            .maybeSingle();
          if (prof) {
            if (!customerName && prof.full_name) customerName = prof.full_name;
            if ((!customerPhone || customerPhone === 'N/A') && prof.phone_number) customerPhone = prof.phone_number;
          }
        } catch {
          // ignore
        }
      }

      const customerPrefix = [
        customerName ? `Customer: ${customerName}` : '',
        customerPhone && customerPhone !== 'N/A' ? `Contact: ${customerPhone}` : '',
      ]
        .filter(Boolean)
        .join(' | ');

      const combinedNotes = [
        customerPrefix,
        // Free text can't carry [tags] or | separators (they'd be read as shop tags / new fields)
        notes.trim() ? `Instructions: ${notes.trim().replace(/[[\]|\r\n]+/g, ' ')}` : '',
        `Arrival Window: ${selectedTimeWindow}`,
      ]
        .filter(Boolean)
        .join(' | ');
      const pendingTag = '[BOOKING:PENDING_CONFIRMATION]';
      const notesWithTag = combinedNotes ? `${combinedNotes}\n${pendingTag}` : pendingTag;

      // ticket_code is UNIQUE: retry with a fresh random code on the rare collision
      let randomCode = '';
      for (let attempt = 1; attempt <= 5; attempt++) {
        randomCode = newTicketCode();
        const { error: ticketError } = await supabase.from('service_tickets').insert({
          user_id: userId,
          motorcycle_id: targetMotorcycleId,
          ticket_code: randomCode,
          service_type: serviceType,
          stage: 1,
          assigned_bay: null,
          assigned_mechanic: null,
          estimated_pickup: 'To be assessed upon arrival',
          total_estimate: estimateText,
          status: 'IN_PROGRESS',
          dropoff_date: dropoffDate,
          notes: notesWithTag,
        });
        if (!ticketError) break;
        if (ticketError.code !== '23505' || attempt === 5) throw ticketError;
      }

      // Broadcast real-time new booking to Admin and Staff consoles live
      broadcastTicketSync({ action: 'NEW_BOOKING', ticket_code: randomCode });

      // Sent: the draft must not come back after a refresh
      reportGuide({ booked: true });
      finishDraft();
      setNewBikeModel('');
      setNewBikePlate('');
      setNotes('');
      await onBookingComplete();
    } catch (err: unknown) {
      console.error('Booking submission error:', err);
      const postgrestErr = err as { message?: string; details?: string; hint?: string; code?: string };
      const displayMsg = postgrestErr?.message || (err instanceof Error ? err.message : 'Failed to submit service booking.');
      setErrorMsg(displayMsg);
    } finally {
      setLoading(false);
    }
  };

  // Three steps: what (motorcycle and services), when (day and time), then check and confirm
  const stepsList = [
    { num: 1, title: 'Motorcycle & service' },
    { num: 2, title: 'Day & time' },
    { num: 3, title: 'Review & confirm' },
  ];

  return (
    <div className="w-full space-y-6">
      {/* Page header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 px-1.5 sm:px-1">
        <div className="min-w-0">
          <span className="inline-flex items-center px-3 py-1 rounded-full text-[11px] sm:text-xs font-medium bg-orange-100/70 text-orange-700">
            {activeReschedule ? 'Reschedule' : 'New Booking'}
          </span>
          <h2 className="mt-2 text-3xl sm:text-4xl lg:text-5xl font-extrabold text-slate-900 tracking-[-0.035em] leading-[1.05]">
            {activeReschedule ? (
              <>Pick a new <span className="text-orange-500">schedule</span></>
            ) : (
              <>Book a <span className="text-orange-500">service</span></>
            )}
          </h2>
          <p className="mt-2 text-sm text-slate-500">
            {bookingLoad?.autoAccept
              ? 'Three steps. Most bookings are accepted right away.'
              : 'Three steps. The shop accepts your booking before your drop-off day.'}{' '}
            <button
              type="button"
              onClick={() => setShowRules(true)}
              className="font-semibold text-orange-600 hover:text-orange-700 hover:underline underline-offset-4 cursor-pointer"
            >
              Booking rules
            </button>
          </p>
        </div>
      </div>
      <BookingRulesModal isOpen={showRules} onClose={() => setShowRules(false)} autoAccept={Boolean(bookingLoad?.autoAccept)} />

      {/* Rescheduling: same look as the other notices (light orange card, one title, one line, white button) */}
      {activeReschedule && (
        <div className="p-3.5 sm:p-4 bg-orange-50/50 border border-orange-200/80 rounded-2xl flex flex-col sm:flex-row sm:items-center gap-3 animate-in fade-in duration-200">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-slate-900">Picking a new date</p>
            <p className="text-xs text-slate-500 mt-0.5 break-words">
              {[activeReschedule.motorcycles?.model, activeReschedule.motorcycles?.plate_number].filter(Boolean).join(' · ') ||
                'Your motorcycle'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              finishDraft();
              setActiveReschedule(null);
              onCancelReschedule?.();
              setCurrentStep(1);
            }}
            className={`${BTN_SECONDARY} w-full sm:w-auto`}
          >
            Keep the old date
          </button>
        </div>
      )}

      {/* Steps: one bar for phones and desktops. A step can be tapped once everything before it
          is filled in; tapping one that isn't ready yet says what is missing. */}
      <div className={`${CARD} p-3 sm:p-4`}>
        <ol className="grid grid-cols-3 gap-2">
          {stepsList.map((step) => {
            const num = step.num as 1 | 2 | 3;
            const isDone = currentStep > num;
            const isCurrent = currentStep === num;
            const isReady = !isCurrent && (num === 1 || (!stepProblem(1) && (num === 2 || !stepProblem(2))));
            return (
              <li key={num}>
                <button
                  type="button"
                  aria-current={isCurrent ? 'step' : undefined}
                  aria-label={`Step ${num}: ${step.title}${isCurrent || isReady ? '' : ' (not ready yet)'}`}
                  onClick={() => goToStep(num)}
                  className={`w-full flex items-center justify-center sm:justify-start gap-2.5 p-2 sm:p-2.5 rounded-2xl text-left transition ${
                    isCurrent
                      ? 'bg-orange-500 text-white shadow-md shadow-orange-500/20 cursor-default'
                      : isReady
                      ? 'bg-white text-slate-800 border border-slate-300 shadow-[0_1px_2px_rgba(15,23,42,0.06)] hover:border-orange-300 hover:shadow-md hover:-translate-y-px active:scale-95 cursor-pointer'
                      : 'bg-slate-50 text-slate-400 border border-slate-200/60 cursor-pointer'
                  }`}
                >
                  <span
                    className={`w-7 h-7 rounded-full text-xs font-bold flex items-center justify-center shrink-0 ${
                      isCurrent
                        ? 'bg-[#fff] text-[#ea580c]' // fixed colours: stays a white circle in dark mode
                        : isReady
                        ? 'bg-orange-100 text-orange-600 dark:bg-[rgba(249,115,22,0.2)] dark:text-[#fdba74]'
                        : 'bg-slate-200 text-slate-500'
                    }`}
                  >
                    {isDone ? <Check className="w-4 h-4" /> : step.num}
                  </span>
                  <span className="hidden sm:block text-sm font-semibold truncate">{step.title}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      {errorMsg && <BookingErrorDialog message={errorMsg} onClose={() => setErrorMsg(null)} />}
      <TopToast toast={toast} onClose={closeToast} />

      {/* ========================================================================= */}
      {/* STEP 1 (first part): MOTORCYCLE & WHAT YOU NOTICE                          */}
      {/* ========================================================================= */}
      {currentStep === 1 && !practiceNoBike && (
        <div className="space-y-4">
          <div id="book-bike" className={`${CARD} p-4 sm:p-7 space-y-4 sm:space-y-6`}>
            <StepTitle
              title="Your motorcycle"
              required
              subtitle="Pick the motorcycle you'll bring in."
              aside={
                motorcycles.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setBikeMode(bikeMode === 'existing' ? 'new' : 'existing');
                      if (errorMsg) setErrorMsg(null);
                    }}
                    className={BTN_SECONDARY_SM}
                    aria-label={bikeMode === 'existing' ? 'Add another motorcycle' : 'Use a saved motorcycle'}
                  >
                    {/* Phones: short words so it fits beside the title */}
                    {bikeMode === 'existing' ? (
                      <>
                        <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                        <span className="sm:hidden">Add</span>
                        <span className="hidden sm:inline">Add another motorcycle</span>
                      </>
                    ) : (
                      <>
                        <span className="sm:hidden">Use saved</span>
                        <span className="hidden sm:inline">Use a saved motorcycle ({motorcycles.length})</span>
                      </>
                    )}
                  </button>
                )
              }
            />
            {problem?.field === 'bike' && <MissingNote problem={problem} />}

            {/* Motorcycle Selector */}
            {bikeMode === 'existing' && motorcycles.length > 0 ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {motorcycles.map((bike) => {
                    const isSelected = selectedBikeId === bike.id;
                    const bikeActiveTicket = getActiveTicketForBike(bike.id) || getActiveTicketForBike(bike.plate_number);
                    const isBikeActive = Boolean(bikeActiveTicket);

                    return (
                      <div
                        key={bike.id}
                        role="radio"
                        aria-checked={isSelected}
                        tabIndex={0}
                        onClick={() => setSelectedBikeId(bike.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedBikeId(bike.id);
                          }
                        }}
                        className={`p-3.5 sm:p-4 rounded-2xl border cursor-pointer transition flex items-start gap-3 ${
                          isSelected
                            ? 'border-orange-500 bg-orange-50/40 ring-2 ring-orange-500/15'
                            : 'border-slate-200 hover:border-slate-300 bg-white hover:bg-slate-50/60'
                        }`}
                      >
                        <span
                          className={`mt-0.5 w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition ${
                            isSelected ? 'border-orange-500' : 'border-slate-300'
                          }`}
                          aria-hidden="true"
                        >
                          {isSelected && <span className="w-2.5 h-2.5 rounded-full bg-orange-500" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-sm text-slate-900 leading-snug break-words">{bike.model}</p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            <span className="font-semibold tracking-wide text-slate-700">{bike.plate_number}</span>
                            {bike.year_model ? <span> · {bike.year_model}</span> : null}
                            {/* Same line as the plate, so every motorcycle card stays the same height */}
                            {isBikeActive && <span className="font-semibold text-orange-600"> · Booked</span>}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              /* A new motorcycle (saved to the rider's account when the booking is sent) */
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/90">
                <MotorcycleFields
                  value={{ model: newBikeModel, plate: newBikePlate, year: newBikeYear }}
                  onChange={(next) => {
                    setNewBikeModel(next.model);
                    setNewBikePlate(next.plate);
                    setNewBikeYear(next.year);
                  }}
                  idPrefix="book-bike"
                  showMissing={showProblems}
                />
              </div>
            )}

            {/* One booking per motorcycle: one notice, whether the motorcycle was picked or typed */}
            {activeTicketForSelectedBike && (
              <div
                id="book-bike-booked"
                role="status"
                className={`p-3.5 sm:p-4 bg-orange-50/50 border rounded-2xl flex flex-col sm:flex-row sm:items-center gap-3 ${
                  problem?.field === 'bike' ? 'border-rose-400 ring-4 ring-rose-500/15' : 'border-orange-200/80'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900">This motorcycle already has a booking</p>
                </div>
                {/* Phones: two equal buttons side by side */}
                <div className="grid grid-cols-2 sm:flex gap-2 [&>button]:w-full sm:[&>button]:w-auto">
                  {onNavigateTab && (
                    <button type="button" onClick={() => onNavigateTab('overview')} className={BTN_PRIMARY}>
                      View booking
                    </button>
                  )}
                  {onRequestCancelTicket && activeTicketForSelectedBike.stage === 1 ? (
                    <button
                      type="button"
                      onClick={() => onRequestCancelTicket(activeTicketForSelectedBike)}
                      className={BTN_SECONDARY}
                    >
                      Cancel booking
                    </button>
                  ) : (
                    onOpenChat && (
                      <button type="button" onClick={onOpenChat} className={BTN_SECONDARY}>
                        Message the shop
                      </button>
                    )
                  )}
                </div>
              </div>
            )}


          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 1 (second part): SERVICES                                            */}
      {/* ========================================================================= */}
      {currentStep === 1 && (
        <div className="space-y-4 pb-16 sm:pb-8">
          <div
            id="tour-booking-packages"
            className={`${CARD} p-4 sm:p-7 space-y-4 ${problem?.field === 'service' ? 'ring-2 ring-rose-400' : ''}`}
          >
            <StepTitle
              title="Choose a service"
              required
              subtitle={
                <>
                  Pick one or more. Not sure what&apos;s wrong? Pick{' '}
                  <strong className="font-semibold text-slate-700">Check-up / Diagnose</strong>.
                </>
              }
            />
            {(problem?.field === 'service' || problem?.field === 'other') && <MissingNote problem={problem} />}

            {/* Search: finds services by name, and by the jobs a package includes */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={serviceQuery}
                onChange={(e) => {
                  setServiceQuery(e.target.value);
                  if (e.target.value.trim()) setSelectedCategory('all');
                }}
                placeholder="Search services"
                aria-label="Search services"
                className="w-full h-11 bg-white border border-slate-300 hover:border-slate-400 rounded-full pl-10 pr-10 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/15 transition [&::-webkit-search-cancel-button]:hidden"
              />
              {serviceQuery && (
                <button
                  type="button"
                  onClick={() => setServiceQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            {serviceQuery.trim() && searchHits === 0 && (
              <p className="text-sm text-slate-500">
                No service matches &quot;{serviceQuery.trim()}&quot;. Pick <strong className="font-semibold text-slate-700">Something else</strong> below and tell us what you need.
              </p>
            )}

            {/* Category filter: swipes on phones, wraps on larger screens */}
            <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-1 no-scrollbar sm:flex-wrap -mx-4 px-4 pr-10 sm:mx-0 sm:px-0 [mask-image:linear-gradient(to_right,black_80%,transparent)] sm:[mask-image:none]">
              {SERVICE_CATEGORIES.map((cat) => {
                const isCatActive = selectedCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    aria-pressed={isCatActive}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition shrink-0 cursor-pointer border ${
                      isCatActive
                        ? 'bg-orange-500 text-white border-orange-500'
                        : 'bg-white hover:bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    {cat.shortLabel}
                  </button>
                );
              })}
            </div>

            {/* Clear all, for the services shown */}
            {shownServiceIds.length > 0 && (
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs sm:text-sm text-slate-500">
                  Showing {shownServiceIds.length} {shownServiceIds.length === 1 ? 'service' : 'services'}
                </p>
                <button
                  type="button"
                  onClick={clearAllShown}
                  disabled={!canClearShown}
                  className={`${BTN_SECONDARY_SM} disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100`}
                >
                  Clear all
                </button>
              </div>
            )}

            {/* Service list: tidy rows of equal height. "What's included" opens as a small popup
                over the list, so the cards never grow or leave gaps. */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredPackages.map((pkg) => {
                const isSelected = pickedServices.includes(pkg.id);
                const isExpanded = expandedPackageId === pkg.id;
                const hasList = pkg.inclusions.length > 0;
                // Included in, or can't be combined with, something already picked
                const blockedReason = isSelected ? null : serviceBlockReason(pkg.id, pickedServices);
                const choose = () => togglePick(pkg.id);

                return (
                  <div
                    key={pkg.id}
                    role="checkbox"
                    aria-checked={isSelected}
                    aria-disabled={!!blockedReason}
                    tabIndex={0}
                    onClick={choose}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        choose();
                      }
                    }}
                    className={`relative h-full p-3.5 sm:p-4 rounded-2xl border transition ${isExpanded ? 'z-20' : ''} ${
                      isSelected
                        ? 'border-orange-500 bg-white ring-2 ring-orange-500/15 cursor-pointer'
                        : blockedReason
                        ? 'border-slate-200 bg-slate-50 opacity-60 cursor-not-allowed'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:shadow-md cursor-pointer'
                    }`}
                  >
                    <div className="flex items-start gap-3 h-full">
                      <CheckboxMark checked={isSelected} className="mt-0.5" />
                      <div className="min-w-0 flex-1 h-full flex flex-col">
                        <h3 className="font-semibold text-sm text-slate-900 leading-snug">{pkg.title}</h3>
                        {/* Quick, Standard or Major; how long it usually takes; how many jobs a package has */}
                        {(() => {
                          const level = levelLabel.get(pkg.id);
                          const rest = [pkg.timeText, pkg.inclusions.length >= 2 ? `Package · ${pkg.inclusions.length} jobs` : null]
                            .filter(Boolean)
                            .join(' · ');
                          if (!level && !rest) return null;
                          return (
                            <p className="text-xs font-medium text-slate-400">
                              {level && <span className="font-semibold text-slate-600">{level}</span>}
                              {level && rest ? ' · ' : ''}
                              {rest}
                            </p>
                          );
                        })()}
                        <p className="text-xs sm:text-[13px] text-slate-500 leading-relaxed mt-0.5">{pkg.description}</p>
                        {pkg.priceSmallCc != null && bikeCc != null && bikeCc <= SMALL_CC_MAX ? (
                          <p className="mt-1 text-xs text-slate-500">Price for your {bookingBikeModel}</p>
                        ) : pkg.priceDetails && pkg.priceDetails.length > 0 && (
                          <ul className="mt-1 text-xs text-slate-500 space-y-0.5">
                            {pkg.priceDetails.map((line) => (
                              <li key={line}>{line}</li>
                            ))}
                          </ul>
                        )}
                        {blockedReason && <p className="mt-1 text-xs font-medium text-slate-600">{blockedReason}</p>}
                        {(() => {
                          const via = serviceQuery.trim() ? matchServiceSearch(pkg, serviceQuery).viaInclusion : null;
                          return via ? (
                            <p className="mt-1 text-xs text-slate-600">
                              Includes <span className="font-semibold text-orange-700">{via}</span>
                            </p>
                          ) : null;
                        })()}

                        {/* Something else: what the rider needs (required once picked) */}
                        {pkg.id === OTHER_SERVICE_ID && isSelected && (
                          <div className="mt-2.5" onClick={(e) => e.stopPropagation()}>
                            <label htmlFor="book-other-request" className="sr-only">
                              What do you need?
                            </label>
                            <textarea
                              id="book-other-request"
                              autoFocus
                              rows={2}
                              maxLength={OTHER_REQUEST_MAX}
                              value={otherRequest}
                              onChange={(e) => setOtherRequest(e.target.value)}
                              onKeyDown={(e) => e.stopPropagation()}
                              placeholder="What do you need?"
                              className={`w-full min-h-[64px] [field-sizing:content] max-h-32 resize-none rounded-xl border bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/15 ${
                                problem?.field === 'other' ? 'border-rose-400 ring-4 ring-rose-500/15' : 'border-slate-300'
                              }`}
                            />
                          </div>
                        )}

                        {/* Bottom row, same place on every card: price, then What's included */}
                        <div className="mt-auto pt-2.5 flex items-center justify-between gap-3">
                          <span
                            className={`whitespace-nowrap ${
                              pkg.priceMin != null ? 'text-sm font-bold text-slate-900' : 'text-xs font-medium text-slate-500'
                            }`}
                          >
                            {formatServicePrice(priceForBike(pkg, bikeCc))}
                          </span>
                          {hasList && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedPackageId(isExpanded ? null : pkg.id);
                              }}
                              aria-expanded={isExpanded}
                              className="text-xs font-semibold text-orange-600 hover:text-orange-700 flex items-center gap-0.5 cursor-pointer py-1 -my-1 shrink-0"
                            >
                              <span>{isExpanded ? 'Hide' : "What's included"}</span>
                              {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                            </button>
                          )}
                        </div>

                        {hasList && isExpanded && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="absolute left-3 right-3 top-full -mt-2 z-30 bg-white border border-slate-200 rounded-2xl shadow-xl p-4 cursor-default animate-in fade-in slide-in-from-top-1 duration-150"
                          >
                            <p className="text-xs font-semibold text-slate-900">What's included</p>
                            <p className="text-xs text-slate-500 mt-0.5 mb-2">
                              {pkg.priceMin != null
                                ? `All of these are done together for ${formatServicePrice(priceForBike(pkg, bikeCc))}.`
                                : 'All of these are done together, for one price.'}
                            </p>
                            <ul className="space-y-1 text-xs text-slate-600 list-disc pl-4 marker:text-slate-300">
                              {pkg.inclusions.map((inc, i) => (
                                <li key={i}>{inc}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {pickNotice && (
              <p role="status" className="text-sm font-medium text-orange-700">
                {pickNotice}
              </p>
            )}

            <div className="space-y-2.5">
              {/* Why the list is in this order (easy to hard) */}
              <details className="group text-sm text-slate-500">
                <summary className="w-fit inline-flex items-center gap-1 cursor-pointer text-xs font-semibold text-orange-600 hover:text-orange-700 list-none [&::-webkit-details-marker]:hidden">
                  What do Quick, Standard and Major mean?
                  <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" />
                </summary>
                <ul className="mt-2 space-y-0.5 text-xs leading-relaxed">
                  {SERVICE_LEVEL_ORDER.map((l) => (
                    <li key={l}>
                      <strong className="font-semibold text-slate-700">{SERVICE_LEVELS[l].label}:</strong> {SERVICE_LEVELS[l].rule}
                    </li>
                  ))}
                  <li>The list goes from Quick to Major.</li>
                </ul>
              </details>
              <details className="group text-sm text-slate-500">
                <summary className="w-fit inline-flex items-center gap-1 cursor-pointer text-xs font-semibold text-orange-600 hover:text-orange-700 list-none [&::-webkit-details-marker]:hidden">
                  About prices
                  <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" />
                </summary>
                <p className="mt-2 text-xs leading-relaxed">
                  {PRICE_NOTE} {FREE_WITH_SERVICE}
                </p>
              </details>
            </div>

            <StepActions
              left={
                <div className="min-w-0 leading-tight">
                  <p className="text-xs text-slate-500">
                    {selectedPackages.length > 0
                      ? `${selectedPackages.length} service${selectedPackages.length === 1 ? '' : 's'} · estimate`
                      : 'Services'}
                  </p>
                  <p className={`truncate font-bold ${selectedPackages.length > 0 ? 'text-base text-slate-900' : 'text-sm text-slate-400'}`}>
                    {selectedPackages.length > 0
                      ? estimateText.replace(' + the rest quoted at the shop', '+')
                      : 'None picked yet'}
                  </p>
                </div>
              }
            >
              <button
                id="book-next-1"
                type="button"
                onClick={handleNextStep}
                className={PRIMARY_BTN}
              >
                <span>Next<span className="hidden min-[400px]:inline">: day &amp; time</span></span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </StepActions>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 2: DATE & ARRIVAL WINDOW                                             */}
      {/* ========================================================================= */}
      {currentStep === 2 && (
        <div className="space-y-4">
          <div id="book-step-2" className={`${CARD} p-4 sm:p-7 space-y-4 sm:space-y-6`}>
            <StepTitle
              title="Pick a drop-off day and time"
              required
              subtitle="Choose a day on the calendar, then the time you will arrive."
            />
            {(problem?.field === 'date' || problem?.field === 'window') && <MissingNote problem={problem} />}

            {/* Calendar */}
            <div
              id="book-calendar"
              className={`scroll-mt-24 rounded-2xl transition ${
                problem?.field === 'date' ? 'ring-2 ring-rose-400 ring-offset-4 ring-offset-white' : ''
              }`}
            >
              {/* A card of its own on bigger screens; on phones it uses the full width for bigger days */}
              <div className="sm:border sm:border-slate-200 sm:rounded-2xl sm:bg-white sm:p-5 sm:shadow-[0_1px_2px_rgba(15,23,42,0.04),0_10px_28px_-12px_rgba(15,23,42,0.12)]">
                {/* The month on the left; Today and the arrows always in the same place on the right */}
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-base sm:text-lg font-bold text-slate-900 tracking-[-0.01em]" aria-live="polite">
                    {calendarData.monthLabel}
                  </h3>
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <button type="button" onClick={handleJumpToToday} className={BTN_SECONDARY_SM}>
                      Today
                    </button>
                    <button
                      type="button"
                      onClick={handlePrevMonth}
                      disabled={isCurrentMonth}
                      aria-label="Previous month"
                      className={MONTH_ARROW}
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button type="button" onClick={handleNextMonth} aria-label="Next month" className={MONTH_ARROW}>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Days of the week (Sunday in grey like the rest: red is only for errors) */}
                <div
                  className="mt-4 grid grid-cols-7 gap-1 sm:gap-2 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-400"
                  aria-hidden="true"
                >
                  {WEEKDAYS.map((d) => (
                    <div key={d}>{d}</div>
                  ))}
                </div>

                {/* The days. A day gets one short word only when it needs one:
                    Closed (Sunday, or a day the owner closed), Full, Busy (almost full) or Today. */}
                <div className="mt-2 grid grid-cols-7 gap-1 sm:gap-2">
                  {calendarData.cells.map((cell) => {
                    if (cell.empty) return <div key={cell.key} aria-hidden="true" />;

                    const { dayNum, dateKey, isPast, isToday, capacity, isSunday, closedReason, dateLabel } = cell;
                    const isClosedDay = isSunday || Boolean(closedReason);
                    const isSelected = dropoffDate === dateKey;
                    const isFull = capacity?.status === 'FULL';
                    const isBusy = capacity?.status === 'LIMITED';
                    // Today closes once every arrival window has ended
                    const isTodayClosed = Boolean(
                      isToday && dateKey && openWindows.every((w) => !canArriveIn(dateKey, w.id))
                    );
                    const early = closures.early?.get(dateKey ?? '');
                    const isDisabled = Boolean(isPast || isTodayClosed || isFull || isClosedDay);
                    const word = isPast
                      ? null
                      : isClosedDay
                      ? 'Closed'
                      : isFull
                      ? 'Full'
                      : early && !isTodayClosed
                      ? 'Half day'
                      : isBusy && !isTodayClosed
                      ? 'Busy'
                      : isToday
                      ? 'Today'
                      : null;

                    return (
                      <button
                        key={cell.key}
                        type="button"
                        disabled={isDisabled}
                        aria-pressed={isSelected}
                        aria-label={[dateLabel, word, !isPast && (closedReason || (early && `open until ${clockText(early.closesAt)}`))].filter(Boolean).join(', ')}
                        title={
                          closedReason
                            ? `Closed: ${closedReason}`
                            : isTodayClosed
                            ? 'Booking for today has ended'
                            : early
                            ? `Open until ${clockText(early.closesAt)}: ${early.reason}`
                            : undefined
                        }
                        onClick={() => {
                          if (isDisabled || !dateKey) return;
                          setDropoffDate(dateKey);
                          if (!canArriveIn(dateKey, selectedTimeWindow)) {
                            const firstOpen = openWindows.find((w) => canArriveIn(dateKey, w.id));
                            if (firstOpen) setSelectedTimeWindow(firstOpen.id);
                          }
                          if (errorMsg) setErrorMsg(null);
                        }}
                        className={`h-12 sm:h-16 rounded-xl border flex flex-col items-center justify-center gap-1 transition ${
                          isSelected
                            ? 'bg-orange-500 border-orange-500 text-white shadow-md shadow-orange-500/30 cursor-pointer'
                            : isPast || isTodayClosed
                            ? 'border-transparent text-slate-300 cursor-not-allowed'
                            : isDisabled
                            ? 'bg-slate-100 border-slate-100 text-slate-400 cursor-not-allowed'
                            : `bg-white text-slate-900 hover:border-orange-400 hover:bg-orange-50/40 cursor-pointer ${
                                isToday ? 'border-orange-300' : 'border-slate-200'
                              }`
                        }`}
                      >
                        <span
                          className={`text-sm sm:text-base leading-none ${
                            isSelected ? 'font-bold' : isToday && !isDisabled ? 'font-bold text-orange-600' : 'font-semibold'
                          }`}
                        >
                          {dayNum}
                        </span>
                        {word && (
                          <span
                            className={`text-[10px] sm:text-[11px] font-semibold leading-none ${
                              isSelected ? 'text-white/90' : isDisabled ? 'text-slate-400' : 'text-orange-600'
                            }`}
                          >
                            {word}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Closed days and half days this month and why (phones have no hover) */}
                {calendarData.cells.some((c) => !c.isPast && (c.closedReason || closures.early?.has(c.dateKey ?? ''))) && (
                  <ul className="mt-3 pt-3 border-t border-slate-100 space-y-0.5 text-xs text-slate-600">
                    {calendarData.cells.map((c) => {
                      const early = closures.early?.get(c.dateKey ?? '');
                      if (c.isPast || (!c.closedReason && !early)) return null;
                      return (
                        <li key={c.key}>
                          <span className="font-semibold text-slate-800">
                            {early ? `Open until ${clockText(early.closesAt)}` : 'Closed'} {formatDayDate(c.dateKey)}
                          </span>
                          : {early?.reason ?? c.closedReason}
                        </li>
                      );
                    })}
                  </ul>
                )}

                <p className="mt-3 pt-3 border-t border-slate-100 text-xs text-slate-500 leading-relaxed">
                  Grey days can&apos;t be booked: Sundays, closed days, past days, and days already full for what you picked.{' '}
                  <span className="font-semibold text-orange-600">Busy</span> means almost full.
                </p>
              </div>
            </div>

            {/* Arrival time: one choice, same look as picking a motorcycle */}
            <div
              id="book-arrival"
              className={`space-y-3 pt-2 rounded-2xl transition ${
                problem?.field === 'window' ? 'ring-2 ring-rose-400 ring-offset-4 ring-offset-white' : ''
              }`}
            >
              <h3 id="book-arrival-title" className="text-sm font-bold text-slate-900">
                {dropoffDate ? `Arrival time on ${formatDayDate(dropoffDate)}` : 'Arrival time'}{' '}
                <span className="text-rose-500">*</span>
                {!dropoffDate && <span className="ml-2 text-xs font-normal text-slate-500">Pick a day first.</span>}
              </h3>

              {morningOnly && (
                <p className="text-sm font-medium text-orange-700">
                  Overhauls take most of the day, so they start in the morning (8:00 – 10:00 AM).
                </p>
              )}
              <div
                role="radiogroup"
                aria-labelledby="book-arrival-title"
                className={`grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3 transition-opacity duration-200 ${
                  dropoffDate ? '' : 'opacity-40'
                }`}
              >
                {TIME_SLOTS.map((w) => {
                  const isOver = Boolean(dropoffDate) && isArrivalWindowOver(dropoffDate, w.id);
                  // Not for an overhaul (morning only)
                  const notForThisJob = morningOnly && w.id !== TIME_SLOTS[0].id;
                  // Half day: the shop is already closed by then
                  const tooLate = Boolean(dropoffDate) && !isWindowOpenOn(dropoffDate, w.id, closures);
                  const unavailable = !dropoffDate || isOver || notForThisJob || tooLate;
                  const isSelected = !unavailable && selectedTimeWindow === w.id;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      disabled={unavailable}
                      onClick={() => setSelectedTimeWindow(w.id)}
                      className={`text-left p-3.5 rounded-2xl border transition flex items-start gap-3 ${
                        isSelected
                          ? 'border-orange-500 bg-orange-50/40 ring-2 ring-orange-500/15 cursor-pointer'
                          : unavailable
                          ? `border-slate-200 bg-slate-50 cursor-not-allowed ${dropoffDate ? 'opacity-60' : ''}`
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60 cursor-pointer'
                      }`}
                    >
                      <span
                        className={`mt-0.5 w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition ${
                          isSelected ? 'border-orange-500' : 'border-slate-300'
                        }`}
                        aria-hidden="true"
                      >
                        {isSelected && <span className="w-2.5 h-2.5 rounded-full bg-orange-500" />}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-bold text-slate-900 leading-snug">{formatSlotTime(w.id)}</span>
                        <span className="block text-xs font-semibold text-slate-500">{w.label}</span>
                        <span className="block mt-1 text-xs text-slate-500 leading-snug">
                          {isOver ? 'Closed for today' : tooLate ? 'Shop closes early' : notForThisJob ? 'Not for overhauls' : w.hint}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <StepActions onBack={() => goBack(1)}>
              <button id="book-next-2" type="button" onClick={handleNextStep} className={PRIMARY_BTN}>
                <span>Next<span className="hidden min-[400px]:inline">: check booking</span></span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </StepActions>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 3: REVIEW & CONFIRM BOOKING                                          */}
      {/* ========================================================================= */}
      {currentStep === 3 && (
        <div className="space-y-4">
          <div className={`${CARD} p-4 sm:p-7 space-y-4 sm:space-y-6`}>
            <StepTitle title="Check your booking" subtitle="Make sure everything is right before you confirm." />

            {/* One summary list; "Change" jumps back to that step */}
            <dl id="book-summary" className="rounded-2xl border border-slate-200 divide-y divide-slate-100 text-sm">
              {[
                {
                  label: 'Service',
                  value: serviceType || '—',
                  sub: '',
                  step: 1 as const,
                },
                {
                  label: 'Estimate',
                  value: estimateText,
                  sub: 'Labor only. Parts and oil are extra.',
                  step: 1 as const,
                },
                {
                  label: 'Motorcycle',
                  value:
                    bikeMode === 'existing' && selectedExistingBike
                      ? selectedExistingBike.model
                      : practiceNoBike
                        ? 'Add after the guide'
                        : newBikeModel || 'Not set',
                  sub:
                    bikeMode === 'existing' && selectedExistingBike
                      ? selectedExistingBike.plate_number
                      : practiceNoBike
                        ? 'You only add it once'
                        : newBikePlate || 'No plate',
                  step: 1 as const,
                },
                {
                  label: 'Drop-off',
                  value: dropoffDate
                    ? formatFullDayDate(dropoffDate)
                    : 'Not set',
                  sub: formatArrivalWindow(selectedTimeWindow),
                  step: 2 as const,
                },
              ].map((row) => (
                <div key={row.label} className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
                  <dt className="w-24 sm:w-32 shrink-0 text-slate-500 pt-px">{row.label}</dt>
                  <dd className="min-w-0 flex-1">
                    <span className="block font-semibold text-slate-900 break-words">{row.value}</span>
                    {row.sub && <span className="block text-xs text-slate-500 mt-0.5">{row.sub}</span>}
                  </dd>
                  {/* Guide practice with no motorcycle yet: nothing to change there */}
                  {!(practiceNoBike && row.label === 'Motorcycle') && (
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setCurrentStep(row.step);
                      }}
                      className="shrink-0 text-xs font-semibold text-orange-600 hover:text-orange-700 cursor-pointer py-1 -my-1"
                      aria-label={`Change ${row.label.toLowerCase()}`}
                    >
                      Change
                    </button>
                  )}
                </div>
              ))}
            </dl>

            {/* Anything for the mechanic (optional), last, right before Confirm */}
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <label htmlFor="book-notes" className="text-sm font-semibold text-slate-800">
                  {selectedPackages.some((p) => p.isDiagnostic) ? "What's wrong with it?" : 'Notes for the mechanic'}{' '}
                  <span className="font-normal text-slate-500">(optional)</span>
                </label>
                <span className="text-xs text-slate-400 tabular-nums">
                  {notes.length}/{NOTES_MAX}
                </span>
              </div>
              <textarea
                id="book-notes"
                rows={2}
                maxLength={NOTES_MAX}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. noise when braking, hard to start in the morning"
                className="w-full min-h-[76px] max-h-48 [field-sizing:content] bg-white border border-slate-300 hover:border-slate-400 rounded-xl px-3.5 py-2.5 text-base sm:text-sm font-medium text-slate-900 placeholder:font-normal placeholder:not-italic placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/15 transition resize-none leading-relaxed"
              />
            </div>

            {/* What happens next + payment, as plain text */}
            <div className="space-y-2 text-sm text-slate-600 leading-relaxed">
              <p>
                <strong className="font-semibold text-slate-900">What happens next:</strong>{' '}
                {acceptedRightAway
                  ? 'your booking is accepted right away. Bring your motorcycle on the day and time you picked.'
                  : 'the shop checks your booking and lets you know once it is accepted.'}
              </p>
              <p>
                <strong className="font-semibold text-slate-900">Can't make it?</strong> Message the shop (Messages ›
                &quot;Change my booking&quot;) before your drop-off. {MISSED_POLICY_TEXT}
              </p>
              <p>
                <strong className="font-semibold text-slate-900">Payment:</strong> cash at the counter when you pick it up.
                The shop asks you first before adding any parts.
              </p>
            </div>

            <StepActions onBack={() => goBack(2)}>
              <button
                id="book-confirm"
                type="button"
                disabled={loading}
                onClick={() => handleSubmit()}
                className={PRIMARY_BTN}
              >
                {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                {loading ? 'Sending your booking…' : activeReschedule ? 'Confirm new schedule' : 'Confirm booking'}
              </button>
            </StepActions>
          </div>
        </div>
      )}
    </div>
  );
}

type ProblemField = 'bike-model' | 'bike-plate' | 'bike' | 'service' | 'other' | 'date' | 'window';

/** Where each problem is on the page (ids set in the form) */
const PROBLEM_TARGET: Record<ProblemField, string> = {
  'bike-model': 'book-bike-model',
  'bike-plate': 'book-bike-plate',
  bike: 'book-bike-booked',
  service: 'tour-booking-packages',
  other: 'book-other-request',
  date: 'book-calendar',
  window: 'book-arrival',
};

/** Calendar: previous / next month (same white look as the Today button) */
const MONTH_ARROW = `w-8 h-8 sm:w-10 sm:h-10 rounded-full inline-flex items-center justify-center shrink-0 transition active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100 ${SECONDARY_LOOK}`;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const PRIMARY_BTN =
  'shrink-0 h-11 px-5 sm:px-6 bg-orange-500 hover:bg-orange-600 text-white font-semibold text-sm whitespace-nowrap rounded-full flex items-center justify-center gap-1.5 shadow-md shadow-orange-500/25 transition active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

/** Heading of each step's card, with an optional item on the right */
function StepTitle({
  title,
  subtitle,
  aside,
  required = false,
}: {
  title: string;
  subtitle?: ReactNode;
  aside?: ReactNode;
  /** Red * : this part must be filled in */
  required?: boolean;
}) {
  return (
    <div className="flex items-start sm:items-center justify-between pb-3 sm:pb-4 border-b border-slate-100 gap-3">
      <div className="min-w-0">
        <h2 className="text-[17px] sm:text-xl font-bold text-slate-900 tracking-[-0.02em] leading-snug">
          {title}
          {required && (
            <span className="text-rose-500" aria-label="required">
              {' '}*
            </span>
          )}
        </h2>
        {subtitle && <p className="text-[13px] sm:text-sm text-slate-500 mt-0.5 sm:mt-1">{subtitle}</p>}
      </div>
      {aside}
    </div>
  );
}

/** Red line under a section title: what is missing there and what to do */
function MissingNote({ problem }: { problem: { title: string; msg: string } }) {
  return (
    <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-rose-600">
      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
      <span>
        {problem.title}. {problem.msg}
      </span>
    </p>
  );
}

/** Bottom of each step: Back (or a summary) on the left, the main button on the right */
function StepActions({
  onBack,
  left,
  children,
}: {
  onBack?: () => void;
  left?: ReactNode;
  children: ReactNode;
}) {
  // Phones: a bar fixed to the bottom of the screen, edge to edge (like an app's action bar).
  // Bigger screens: sticks to the bottom while scrolling and settles at the bottom of the card.
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-white/95 backdrop-blur-md rounded-t-3xl border-t border-slate-200/80 shadow-[0_-10px_30px_-12px_rgba(15,23,42,0.25)] sm:sticky sm:inset-x-auto sm:z-30 sm:-mx-7 sm:-mb-7 sm:px-7 sm:py-4 sm:rounded-t-none sm:rounded-b-[1.75rem] sm:border-slate-100 sm:shadow-[0_-6px_16px_-12px_rgba(15,23,42,0.25)]">
      <div className="flex items-center justify-between gap-3">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="shrink-0 h-11 w-11 sm:w-auto sm:px-5 rounded-full bg-white border border-slate-300 text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.08),0_2px_6px_-2px_rgba(15,23,42,0.12)] hover:border-slate-400 hover:shadow-[0_2px_4px_rgba(15,23,42,0.08),0_6px_14px_-4px_rgba(15,23,42,0.18)] font-semibold text-sm flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Back</span>
          </button>
        ) : (
          left ?? <span />
        )}
        {/* With Back on a phone, the main button fills the rest of the bar */}
        <div className={`flex justify-end ${onBack ? 'flex-1 sm:flex-none [&>button]:flex-1 sm:[&>button]:flex-none' : 'shrink-0'}`}>
          {children}
        </div>
      </div>
    </div>
  );
}

/** Popup for errors when sending the booking, so the rider sees it even on a phone */
function BookingErrorDialog({ message, onClose }: { message: string; onClose: () => void }) {
  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      onClick={onClose}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="booking-error-title"
      aria-describedby="booking-error-text"
    >
      <ScrollLock />
      <div
        className="bg-white border border-slate-200/90 rounded-3xl max-w-sm w-full max-h-[calc(100dvh-2rem)] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-xl animate-in fade-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-full bg-rose-50 flex items-center justify-center shrink-0">
            <AlertCircle className="w-5 h-5 text-rose-600" />
          </div>
          <div className="space-y-1 min-w-0">
            <h3 id="booking-error-title" className="text-base font-bold text-slate-900">
              Booking not sent
            </h3>
            <p id="booking-error-text" className="text-sm text-slate-600 leading-relaxed">
              {message}
            </p>
          </div>
        </div>
        <button
          type="button"
          autoFocus
          onClick={onClose}
          className="w-full bg-orange-500 hover:bg-orange-600 text-white font-semibold text-sm py-2.5 rounded-full transition cursor-pointer"
        >
          OK
        </button>
      </div>
    </div>,
    document.body
  );
}
