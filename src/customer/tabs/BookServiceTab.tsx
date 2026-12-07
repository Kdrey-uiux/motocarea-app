import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { supabase } from '../../lib/supabase';
import { broadcastTicketSync } from '../../lib/realtimeSync';
import { Motorcycle, BikeModel, ServiceTicket } from '../../types/dashboard';
import {
  AlertCircle,
  Loader2,
  CheckCircle2,
  Search,
  Activity,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  ArrowLeft,
  Check,
  Lock,
  MessageSquare,
  XCircle,
  CalendarSync,
  Info
} from '../../components/icons';
import BookingRulesModal from '../modals/BookingRulesModal';
import { TabType } from '../../types/dashboard';
import { isAlmostFull, isSundayDate } from '../../utils/workshopCapacity';
import { useBayCount } from '../../utils/workshopBays';
import {
  getCompleteMotorcycleCatalog,
  searchMotorcycleModels,
  modelYearsLabel,
  yearOptionsFor,
  registerNewMotorcycleModel
} from '../../utils/motorcycleCatalog';
import { rescheduleServiceTicket, isArrivalWindowOver, TIME_SLOTS, formatSlotTime } from '../../utils/bookingLifecycle';

interface BookServiceTabProps {
  userId: string | null;
  userProfile?: { full_name?: string; phone_number?: string; email?: string } | null;
  motorcycles: Motorcycle[];
  selectedBikeId: string;
  setSelectedBikeId: (id: string) => void;
  activeTickets?: ServiceTicket[];
  serviceHistory?: ServiceTicket[];
  onBookingComplete: () => Promise<void>;
  onNavigateTab?: (tab: TabType) => void;
  onOpenChat?: () => void;
  onRequestCancelTicket?: (ticket: ServiceTicket) => void;
  rescheduleTicket?: ServiceTicket | null;
  onCancelReschedule?: () => void;
}

import { 
  getSharedServiceCatalog, 
  SERVICE_CATEGORIES, 
  ServiceCategoryKey, 
  ServiceCategoryOption,
  FREE_WITH_SERVICE,
  SERVICE_JOIN,
  serviceBlockReason,
  servicesIncludedBy,
  MORNING_ONLY_SERVICES,
  PRICE_NOTE,
  formatServicePrice,
  formatEstimateTotal,
} from '../../utils/serviceCatalog';
import { newTicketCode } from '../../utils/ticketCode';
import { MISSED_POLICY_TEXT } from '../../lib/missedPolicy';
import { getNextService, isForBike, formatServiceDate, NEXT_SERVICE_BADGE } from '../../utils/serviceSchedule';
import { getTicketDisplayDate } from '../../utils/ticketDates';

export { SERVICE_CATEGORIES };
export type { ServiceCategoryKey, ServiceCategoryOption };

export interface ServicePackageOption {
  id: string;
  title: string;
  category: ServiceCategoryKey;
  estimatedCost: string;
  priceMin?: number | null;
  priceMax?: number | null;
  priceFrom?: boolean;
  priceDetails?: string[];
  description: string;
  inclusions: string[];
  isDiagnostic?: boolean;
}

const getActiveServicePackages = (): ServicePackageOption[] => {
  const shared = getSharedServiceCatalog();
  return shared.map((s) => ({
    id: s.id,
    title: s.title || s.name,
    category: s.category,
    estimatedCost: formatServicePrice(s),
    priceMin: s.priceMin,
    priceMax: s.priceMax,
    priceFrom: s.priceFrom,
    priceDetails: s.priceDetails,
    description: s.description,
    inclusions: s.inclusions || s.checklist || [],
    isDiagnostic: s.isDiagnostic || s.category === 'diagnostic',
  }));
};


const COMMON_SYMPTOMS = [
  'Engine won’t start or hard to start',
  'Dragging, shuddering, or sluggish acceleration',
  'Unusual engine ticking, knocking, or rattling noise',
  'Weak or spongy brakes / screeching brake sound',
  'Fluid leak detected (engine oil or radiator coolant)',
  'Engine stalling at idle or jerky throttle response',
  'Heavy engine vibration or wobble at speed',
  'Dead battery, dim lights, or electrical glitch',
  'White or blue smoke coming from exhaust',
  'Steering stiffness or suspension bottoming out',
];

export default function BookServiceTab({
  userId,
  userProfile,
  motorcycles,
  selectedBikeId,
  setSelectedBikeId,
  activeTickets = [],
  serviceHistory = [],
  onBookingComplete,
  onNavigateTab,
  onOpenChat,
  onRequestCancelTicket,
  rescheduleTicket,
  onCancelReschedule,
}: BookServiceTabProps) {
  // Online bookings per day = number of bays (the owner can add or remove bays; updates live)
  const dailyCapacity = useBayCount();
  // Rescheduling opens straight on Step 2 (Day & time) with the original service kept.
  // The dashboard remounts this tab (key) whenever a different ticket is rescheduled and
  // pre-selects that ticket's motorcycle, so everything here comes from the initial state.
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3>(rescheduleTicket ? 2 : 1);
  const [showRules, setShowRules] = useState(false);

  // Active Reschedule state
  const [activeReschedule, setActiveReschedule] = useState<ServiceTicket | null>(rescheduleTicket || null);


  // Step 1: Selected service package, category filter & mobile accordion toggle
  const [selectedCategory, setSelectedCategory] = useState<ServiceCategoryKey>('all');
  // Picked services (several allowed); a reschedule keeps the ones already booked
  const [pickedServices, setPickedServices] = useState<string[]>(() =>
    rescheduleTicket?.service_type ? rescheduleTicket.service_type.split(SERVICE_JOIN).filter(Boolean) : []
  );
  // Short message after a pick (removed because included, limit reached, can't combine)
  const [pickNotice, setPickNotice] = useState<string | null>(null);
  const [expandedPackageId, setExpandedPackageId] = useState<string | null>(null);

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
  const [dropoffDate, setDropoffDate] = useState('');
  const [selectedTimeWindow, setSelectedTimeWindow] = useState(TIME_SLOTS[0].id);
  const [calendarMonth, setCalendarMonth] = useState(() => new Date());

  // Step 1: Vehicle & symptoms
  const [bikeMode, setBikeMode] = useState<'existing' | 'new'>(
    motorcycles.length > 0 ? 'existing' : 'new'
  );
  const [newBikeModel, setNewBikeModel] = useState('');
  const [newBikePlate, setNewBikePlate] = useState('');
  // Year of a new motorcycle ('' = not sure); used to be saved as 2024 for everyone
  const [newBikeYear, setNewBikeYear] = useState('');
  const [catalog, setCatalog] = useState<BikeModel[]>([]);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const [selectedSymptoms, setSelectedSymptoms] = useState<string[]>([]);
  const [notes, setNotes] = useState('');

  // Dynamic workshop capacity sync (workshop-wide from database)
  const [workshopBookings, setWorkshopBookings] = useState<{ dropoff_date: string; status: string }[]>([]);

  useEffect(() => {
    let isMounted = true;
    const loadWorkshopBookings = async () => {
      try {
        // Shop-wide counts per day (migration 11). Customers can't read other riders' tickets,
        // so the database function returns only the dates and how many bookings each has.
        const { data: counts, error: rpcError } = await supabase.rpc('get_booking_counts');
        if (!rpcError && Array.isArray(counts)) {
          if (isMounted) {
            setWorkshopBookings(
              (counts as { dropoff_date: string; booking_count: number }[]).flatMap((row) =>
                Array.from({ length: Number(row.booking_count) || 0 }, () => ({
                  dropoff_date: row.dropoff_date,
                  status: 'IN_PROGRESS',
                }))
              )
            );
          }
          return;
        }

        // Before migration 11: read the tickets directly
        const { data } = await supabase
          .from('service_tickets')
          .select('dropoff_date, status')
          .not('status', 'in', '("CANCELLED","CANCELLED_BY_ADMIN","MISSED","NO_SHOW")');
        if (isMounted && data) {
          setWorkshopBookings(data);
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
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Close catalog suggestions when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Fetch catalog for model autocomplete
  useEffect(() => {
    let isMounted = true;
    async function loadCatalog() {
      try {
        const fullCatalog = await getCompleteMotorcycleCatalog();
        if (isMounted) setCatalog(fullCatalog);
      } catch (err) {
        console.error('Catalog fetch error:', err);
      }
    }
    loadCatalog();
    const handleCatalogUpdate = () => { loadCatalog(); };
    window.addEventListener('motocare_catalog_updated', handleCatalogUpdate);
    return () => {
      isMounted = false;
      window.removeEventListener('motocare_catalog_updated', handleCatalogUpdate);
    };
  }, []);

  // No saved motorcycles yet: the only option is registering a new one
  if (motorcycles.length === 0 && bikeMode !== 'new') {
    setBikeMode('new');
  }

  const cleanPlate = (str: string) => str.replace(/[^A-Za-z0-9]/g, '').toUpperCase();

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

  // Duplicate Check: Same motorcycle cannot be scheduled if it has an active ticket OR already booked on the selected date
  const activeDuplicate = useMemo(() => {
    if (activeTicketForSelectedBike) {
      return activeTicketForSelectedBike;
    }

    const selectedExistingBike = motorcycles.find((b) => b.id === selectedBikeId);
    const targetPlate =
      bikeMode === 'existing' && selectedExistingBike
        ? selectedExistingBike.plate_number
        : newBikePlate;

    if (!targetPlate || !targetPlate.trim()) return null;
    const cleanTarget = cleanPlate(targetPlate);

    return (activeTickets || []).find((ticket) => {
      if (ticket.status === 'CANCELLED' || ticket.status === 'COMPLETED' || ticket.status === 'MISSED' || ticket.status === 'NO_SHOW' || ticket.status === 'CANCELLED_BY_ADMIN') return false;
      if (activeReschedule && ticket.id === activeReschedule.id) return false;
      const ticketPlate = ticket.motorcycles?.plate_number
        ? cleanPlate(ticket.motorcycles.plate_number)
        : '';
      const ticketDate = ticket.dropoff_date || '';

      // Block if same plate on the same date (regardless of service type!), OR if motorcycle is currently in progress
      return (
        (ticketPlate === cleanTarget && ticketDate === dropoffDate) ||
        (ticketPlate === cleanTarget && (ticket.status === 'IN_PROGRESS' || ticket.status === 'READY_FOR_PICKUP'))
      );
    });
  }, [activeTicketForSelectedBike, bikeMode, selectedBikeId, motorcycles, newBikePlate, activeTickets, dropoffDate, activeReschedule]);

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
  const serviceType = orderedPicks.join(SERVICE_JOIN);
  // Estimate for the picked services together (labor only; saved on the ticket)
  const estimateText = formatEstimateTotal(selectedPackages);
  // An overhaul takes most of the day: only the morning window can be booked
  const morningOnly = orderedPicks.some((n) => MORNING_ONLY_SERVICES.includes(n));
  const openWindows = morningOnly ? TIME_SLOTS.slice(0, 1) : TIME_SLOTS;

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
  const filteredPackages = useMemo(() => {
    if (selectedCategory === 'all') return servicePackages;
    return servicePackages.filter((pkg) => pkg.category === selectedCategory);
  }, [selectedCategory, servicePackages]);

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
      capacity?: {
        date: string;
        dayLabel: string;
        status: 'AVAILABLE' | 'LIMITED' | 'FULL' | 'CLOSED';
        occupiedCount: number;
        totalSlots: number;
        remainingSlots: number;
        isSunday?: boolean;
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

      // Sunday: shop is closed (0 slots)
      if (isSunday) {
        cells.push({
          empty: false,
          key: dateKey,
          dayNum: day,
          dateKey,
          isPast,
          isToday,
          isSunday: true,
          capacity: {
            date: dateKey,
            dayLabel: dObj.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
            status: 'CLOSED' as const,
            occupiedCount: 0,
            totalSlots: 0,
            remainingSlots: 0,
            isSunday: true,
          },
        });
        continue;
      }

      // Monday to Saturday: Fixed daily slots (Workshop-wide real-time bookings)
      const realBookingsOnDate = workshopBookings.filter(
        (t) => t.dropoff_date === dateKey && t.status !== 'CANCELLED' && t.status !== 'CANCELLED_BY_ADMIN' && t.status !== 'MISSED' && t.status !== 'NO_SHOW'
      ).length;
      const totalSlots = dailyCapacity;
      const totalOccupied = Math.min(totalSlots, realBookingsOnDate);
      const remainingSlots = Math.max(0, totalSlots - totalOccupied);
      const status: 'AVAILABLE' | 'LIMITED' | 'FULL' =
        remainingSlots === 0 ? 'FULL' : isAlmostFull(remainingSlots, totalSlots) ? 'LIMITED' : 'AVAILABLE';

      cells.push({
        empty: false,
        key: dateKey,
        dayNum: day,
        dateKey,
        isPast,
        isToday,
        isSunday: false,
        capacity: {
          date: dateKey,
          dayLabel: dObj.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
          totalSlots,
          occupiedCount: totalOccupied,
          remainingSlots,
          status,
          isSunday: false,
        },
      });
    }

    return {
      monthLabel: calendarMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
      cells,
    };
  }, [calendarMonth, workshopBookings, dailyCapacity]);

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

  // Live capacity calculation for daily slots limit (Fixed daily slots, Closed Sunday)
  const currentCapacity = useMemo(() => {
    if (!dropoffDate) {
      return {
        date: '',
        occupiedCount: 0,
        totalSlots: dailyCapacity,
        remainingSlots: dailyCapacity,
        status: 'UNSELECTED' as const,
        isSunday: false,
      };
    }
    const isSun = isSundayDate(dropoffDate);
    if (isSun) {
      return {
        date: dropoffDate,
        occupiedCount: 0,
        totalSlots: 0,
        remainingSlots: 0,
        status: 'CLOSED' as const,
        isSunday: true,
      };
    }

    const realBookingsOnDate = workshopBookings.filter(
      (t) => t.dropoff_date === dropoffDate && t.status !== 'CANCELLED' && t.status !== 'CANCELLED_BY_ADMIN' && t.status !== 'MISSED' && t.status !== 'NO_SHOW'
    ).length;

    const totalSlots = dailyCapacity;
    const totalOccupied = Math.min(totalSlots, realBookingsOnDate);
    const remaining = Math.max(0, totalSlots - totalOccupied);
    const status = remaining === 0 ? 'FULL' : isAlmostFull(remaining, totalSlots) ? 'LIMITED' : 'AVAILABLE';

    return {
      date: dropoffDate,
      occupiedCount: totalOccupied,
      totalSlots,
      remainingSlots: remaining,
      status,
      isSunday: false,
    };
  }, [dropoffDate, workshopBookings, dailyCapacity]);

  const isDateFullyBooked = dropoffDate
    ? isSundayDate(dropoffDate) || currentCapacity.status === 'FULL' || currentCapacity.status === 'CLOSED'
    : false;

  // Autocomplete bikes list
  const filteredBikes = useMemo(() => searchMotorcycleModels(catalog, newBikeModel, 12), [catalog, newBikeModel]);
  // The picked model from the list (undefined for a typed custom model)
  const pickedCatalogModel = useMemo(
    () => catalog.find((b) => b.name.toLowerCase() === newBikeModel.trim().toLowerCase()),
    [catalog, newBikeModel]
  );
  const yearChoices = useMemo(() => yearOptionsFor(pickedCatalogModel), [pickedCatalogModel]);

  const selectedExistingBike = useMemo(() => {
    return motorcycles.find((b) => b.id === selectedBikeId) || motorcycles[0];
  }, [motorcycles, selectedBikeId]);

  // Step 1: the chosen motorcycle's last 3 released services and its next maintenance
  const selectedBikeRecord = useMemo(() => {
    if (!selectedExistingBike) return null;
    const recent = serviceHistory
      .filter((t) => t.status === 'COMPLETED' && isForBike(t, selectedExistingBike))
      .sort((a, b) => getTicketDisplayDate(b).getTime() - getTicketDisplayDate(a).getTime())
      .slice(0, 3);
    return { recent, next: getNextService(selectedExistingBike, serviceHistory) };
  }, [selectedExistingBike, serviceHistory]);

  const toggleSymptom = (symptom: string) => {
    setSelectedSymptoms((prev) =>
      prev.includes(symptom) ? prev.filter((s) => s !== symptom) : [...prev, symptom]
    );
  };

  const handleNextStep = () => {
    setErrorMsg(null);
    if (currentStep === 1) {
      if (bikeMode === 'new' && (!newBikeModel.trim() || !newBikePlate.trim())) {
        setErrorMsg('Please enter both your motorcycle model and plate number.');
        return;
      }
      if (activeTicketForSelectedBike) {
        setErrorMsg(
          `This motorcycle already has active Ticket #${activeTicketForSelectedBike.ticket_code} (${activeTicketForSelectedBike.service_type}). A motorcycle can only have one active service ticket at a time.`
        );
        return;
      }
      if (!serviceType) {
        setErrorMsg('Please select a service package to continue.');
        return;
      }
      setCurrentStep(2);
    } else if (currentStep === 2) {
      if (!dropoffDate) {
        setErrorMsg('Please select an available booking date from the monthly calendar.');
        return;
      }
      if (isSundayDate(dropoffDate)) {
        setErrorMsg('MotoCare is closed on Sundays (Shop rest day). Please select a date from Monday to Saturday.');
        return;
      }
      if (isDateFullyBooked) {
        setErrorMsg(`Please select an available date. This date has reached its maximum ${dailyCapacity} booking capacity.`);
        return;
      }
      if (!selectedTimeWindow) {
        setErrorMsg('Please select your preferred arrival time window.');
        return;
      }
      if (isArrivalWindowOver(dropoffDate, selectedTimeWindow)) {
        setErrorMsg('This arrival window has already ended today. Please pick a later window or another date.');
        return;
      }
      if (morningOnly && !openWindows.some((w) => w.id === selectedTimeWindow)) {
        setErrorMsg('Overhauls start in the morning. Please pick 8:00 – 10:00 AM.');
        return;
      }
      if (activeDuplicate) {
        setErrorMsg(
          `Active booking detected for this motorcycle (Ticket #${activeDuplicate.ticket_code}). Cannot create duplicate reservations.`
        );
        return;
      }
      setCurrentStep(3);
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!userId) {
      setErrorMsg('Please log in to finalize your service reservation.');
      return;
    }

    if (!dropoffDate || isSundayDate(dropoffDate)) {
      setErrorMsg('MotoCare is closed on Sundays (Shop rest day). Please select a date from Monday to Saturday.');
      return;
    }

    if (isDateFullyBooked) {
      setErrorMsg(`This date (${dropoffDate}) is fully booked. Please select another date.`);
      return;
    }

    if (isArrivalWindowOver(dropoffDate, selectedTimeWindow)) {
      setErrorMsg('This arrival window has already ended today. Please pick a later window or another date.');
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

    if (activeDuplicate || activeTicketForSelectedBike) {
      const conflictTicket = activeDuplicate || activeTicketForSelectedBike;
      setErrorMsg(
        `Active booking detected. Ticket #${conflictTicket?.ticket_code} (${conflictTicket?.service_type}) is already open for this motorcycle.`
      );
      return;
    }

    let targetMotorcycleId = selectedBikeId;

    if (bikeMode === 'new' || motorcycles.length === 0) {
      if (!newBikeModel.trim() || !newBikePlate.trim()) {
        setErrorMsg('Please enter both your motorcycle model and plate number.');
        return;
      }

      setLoading(true);
      setErrorMsg(null);

      try {
        const inputClean = cleanPlate(newBikePlate);
        const localMatch = motorcycles.find((b) => cleanPlate(b.plate_number) === inputClean);

        if (localMatch) {
          targetMotorcycleId = localMatch.id;
          setSelectedBikeId(localMatch.id);
        } else {
          const { data: createdBike, error: bikeError } = await supabase
            .from('motorcycles')
            .insert({
              user_id: userId,
              model: newBikeModel.trim(),
              plate_number: newBikePlate.trim().toUpperCase(),
              year_model: newBikeYear || '',
              odometer: '0 km',
              status: 'Active',
              next_service: 'Due in 3,000 km',
            })
            .select()
            .single();

          if (bikeError) throw bikeError;
          targetMotorcycleId = createdBike.id;
          setSelectedBikeId(createdBike.id);
        }

        if (newBikeModel.trim()) {
          await registerNewMotorcycleModel(newBikeModel.trim());
        }
      } catch (err: unknown) {
        console.error('Error registering motorcycle:', err);
        setErrorMsg(err instanceof Error ? err.message : 'Failed to register motorcycle.');
        setLoading(false);
        return;
      }
    }

    if (!targetMotorcycleId) {
      setErrorMsg('Please select a valid motorcycle.');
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
        selectedSymptoms.length > 0 ? `Reported Symptoms: ${selectedSymptoms.join(', ')}` : '',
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

      // Reset
      setNewBikeModel('');
      setNewBikePlate('');
      setNotes('');
      setSelectedSymptoms([]);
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
          <p className="mt-2 text-sm text-slate-500">Four quick steps. The shop confirms your booking before your drop-off day.</p>
        </div>
        <p className="text-xs text-slate-500 sm:text-right shrink-0">
          Open Monday to Saturday
          <br className="hidden sm:block" />
          <span className="sm:hidden"> · </span>{dailyCapacity} bookings a day · Pay cash at the counter
        </p>
      </div>

      {/* Reschedule Active Banner */}
      {activeReschedule && (
        <div className="bg-white border border-slate-200/70 rounded-2xl sm:rounded-[1.75rem] p-4 sm:p-5 card-elevated flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3.5 animate-in fade-in duration-200">
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-[12px] bg-orange-500 text-white flex items-center justify-center shrink-0 shadow-sm shadow-orange-500/30">
              <CalendarSync className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-bold text-slate-900">Rescheduling your booking</span>
                <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 border border-orange-200/60">
                  Ticket #{activeReschedule.ticket_code}
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-0.5 leading-snug">
                {activeReschedule.motorcycles?.model || 'Motorcycle'} ({activeReschedule.motorcycles?.plate_number || 'N/A'}) • {activeReschedule.service_type}. Pick a new date and arrival window below.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setActiveReschedule(null);
              onCancelReschedule?.();
              setCurrentStep(1);
            }}
            className="w-full sm:w-auto shrink-0 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 px-3.5 py-2 rounded-full text-xs font-semibold shadow-2xs transition cursor-pointer"
          >
            Cancel Reschedule
          </button>
        </div>
      )}

      {/* SERVICE BOOKING STEPPER NAVIGATION BAR (Responsive Mobile & Desktop) */}
      <div className="bg-white border border-slate-200/80 rounded-[2rem] p-4 sm:p-5 card-elevated">
        {/* Mobile Stepper (< sm) */}
        <div className="sm:hidden space-y-2">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-xs font-semibold text-orange-600 block">Step {currentStep} of 3</span>
              <span className="text-xs font-bold text-slate-900 block">
                {stepsList[currentStep - 1].title}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {stepsList.map((st) => {
                const isPast = st.num < currentStep;
                const isCurrent = st.num === currentStep;
                return (
                  <button
                    key={st.num}
                    type="button"
                    disabled={st.num > currentStep}
                    onClick={() => {
                      if (isPast) {
                        setErrorMsg(null);
                        setCurrentStep(st.num as 1 | 2 | 3);
                      }
                    }}
                    className={`w-8 h-8 rounded-full text-xs font-bold flex items-center justify-center transition-all ${
                      isCurrent
                        ? 'bg-orange-500 text-white shadow-xs scale-105'
                        : isPast
                        ? 'bg-orange-100 text-orange-600 cursor-pointer active:scale-95'
                        : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                    }`}
                  >
                    {isPast ? <Check className="w-3.5 h-3.5" /> : st.num}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
            <div
              className="bg-orange-500 h-full rounded-full transition-all duration-300"
              style={{ width: `${(currentStep / 3) * 100}%` }}
            />
          </div>
        </div>

        {/* Desktop Stepper (>= sm) */}
        <div className="hidden sm:grid sm:grid-cols-3 gap-2.5">
          {stepsList.map((step) => {
            const isCompleted = currentStep > step.num;
            const isCurrent = currentStep === step.num;

            return (
              <button
                key={step.num}
                type="button"
                onClick={() => {
                  if (step.num < currentStep) {
                    setErrorMsg(null);
                    setCurrentStep(step.num as 1 | 2 | 3);
                  }
                }}
                disabled={step.num > currentStep}
                className={`flex items-center gap-2.5 p-2.5 rounded-2xl text-left transition-all ${
                  isCurrent
                    ? 'bg-orange-500 text-white shadow-md shadow-orange-500/20'
                    : isCompleted
                    ? 'bg-white hover:bg-slate-50 text-slate-800 cursor-pointer border border-slate-200'
                    : 'bg-slate-50 text-slate-400 cursor-not-allowed border border-slate-200/60'
                }`}
              >
                <div
                  className={`w-7 h-7 rounded-full text-xs font-bold flex items-center justify-center shrink-0 ${
                    isCurrent
                      ? 'bg-[#ffffff] text-[#ea580c]'
                      : isCompleted
                      ? 'bg-orange-100 text-orange-600'
                      : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  {isCompleted ? <Check className="w-4 h-4" /> : step.num}
                </div>
                <div className="truncate">
                  <span className={`text-[11px] block ${isCurrent ? 'text-white/80' : 'text-slate-400'}`}>
                    Step {step.num}
                  </span>
                  <span className="text-sm font-semibold truncate block">{step.title}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex justify-end -mt-2">
        <button
          type="button"
          onClick={() => setShowRules(true)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-600 hover:text-orange-700 underline underline-offset-2 cursor-pointer"
        >
          <Info className="w-3.5 h-3.5" />
          Booking rules
        </button>
      </div>
      <BookingRulesModal isOpen={showRules} onClose={() => setShowRules(false)} />

      {/* ERROR NOTICE */}
      {errorMsg && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-3 text-rose-800 text-xs shadow-xs">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <strong className="font-bold block">Notice</strong>
            <span>{errorMsg}</span>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 1 (first part): MOTORCYCLE & WHAT YOU NOTICE                          */}
      {/* ========================================================================= */}
      {currentStep === 1 && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200/80 rounded-[1.75rem] sm:rounded-[2rem] p-4 sm:p-7 card-elevated space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-slate-100 gap-2">
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-[-0.02em] leading-snug">
                  Your motorcycle
                </h2>
                <p className="text-sm text-slate-500 mt-1">
                  Pick the motorcycle you will bring in, and tell us what you notice.
                </p>
              </div>

              {motorcycles.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setBikeMode(bikeMode === 'existing' ? 'new' : 'existing');
                    if (errorMsg) setErrorMsg(null);
                  }}
                  className="text-xs font-semibold text-orange-600 hover:text-orange-700 bg-orange-50 px-3.5 py-2 rounded-full transition flex items-center gap-1 self-start sm:self-auto cursor-pointer"
                >
                  {bikeMode === 'existing' ? 'Add another motorcycle' : `Use a saved motorcycle (${motorcycles.length})`}
                </button>
              )}
            </div>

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
                          </p>
                          {isBikeActive && (
                            <p className="text-xs font-semibold text-amber-700 mt-1">Already has a booking</p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* What was done before on the chosen motorcycle, and when its next maintenance is due */}
                {selectedBikeRecord && selectedExistingBike && !activeTicketForSelectedBike && (
                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold text-slate-800">
                        {selectedExistingBike.plate_number} · recent services
                      </p>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border shrink-0 ${NEXT_SERVICE_BADGE[selectedBikeRecord.next.status].className}`}
                      >
                        {NEXT_SERVICE_BADGE[selectedBikeRecord.next.status].label}
                      </span>
                    </div>
                    {selectedBikeRecord.recent.length === 0 ? (
                      <p className="text-slate-500">No service with us yet. This will be the first one.</p>
                    ) : (
                      <ul className="space-y-1">
                        {selectedBikeRecord.recent.map((t) => (
                          <li key={t.id} className="flex gap-3">
                            <span className="text-slate-500 w-24 shrink-0">{formatServiceDate(getTicketDisplayDate(t))}</span>
                            <span className="text-slate-800 break-words min-w-0">{t.service_type}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70">
                      <span className="text-slate-600">
                        Next maintenance:{' '}
                        <strong className="text-slate-900">
                          {selectedBikeRecord.next.dueDate ? formatServiceDate(selectedBikeRecord.next.dueDate) : 'set after this service'}
                        </strong>
                      </span>
                      {onNavigateTab && selectedBikeRecord.recent.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onNavigateTab('history')}
                          className="font-semibold text-orange-600 hover:text-orange-700 cursor-pointer"
                        >
                          See full history
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Active Ticket Alert Card for Selected Motorcycle */}
                {activeTicketForSelectedBike && (
                  <div className="p-4 bg-amber-50 border border-amber-200/90 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-amber-900 shadow-xs animate-in fade-in duration-200">
                    <div className="flex items-start gap-3">
                      <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                      <div className="space-y-0.5 text-xs">
                        <strong className="font-bold text-amber-950 block">
                          Motorcycle Currently in Workshop (Ticket #{activeTicketForSelectedBike.ticket_code})
                        </strong>
                        <p className="text-amber-800 leading-relaxed">
                          This vehicle is actively being serviced for <strong>{activeTicketForSelectedBike.service_type}</strong> (Stage {activeTicketForSelectedBike.stage}). A motorcycle cannot have concurrent bookings until the current ticket is completed.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto pt-2 sm:pt-0 border-t sm:border-t-0 border-amber-200/60">
                      {onRequestCancelTicket && activeTicketForSelectedBike.stage === 1 && (
                        <button
                          type="button"
                          onClick={() => onRequestCancelTicket(activeTicketForSelectedBike)}
                          className="flex-1 sm:flex-initial px-3 py-1.5 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 text-xs font-semibold transition cursor-pointer flex items-center justify-center gap-1.5 shadow-xs"
                        >
                          <XCircle className="w-3.5 h-3.5 text-rose-600" />
                          <span>Cancel booking</span>
                        </button>
                      )}
                      {onNavigateTab && (
                        <button
                          type="button"
                          onClick={() => onNavigateTab('overview')}
                          className="flex-1 sm:flex-initial px-3.5 py-1.5 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-xs transition cursor-pointer flex items-center justify-center gap-1.5"
                        >
                          <Activity className="w-3.5 h-3.5" />
                          <span>Track Repair</span>
                        </button>
                      )}
                      {onOpenChat && (
                        <button
                          type="button"
                          onClick={onOpenChat}
                          className="flex-1 sm:flex-initial px-3 py-1.5 rounded-full bg-white hover:bg-amber-100/60 text-amber-900 border border-amber-300 text-xs font-semibold transition cursor-pointer flex items-center justify-center gap-1.5"
                        >
                          <MessageSquare className="w-3.5 h-3.5 text-amber-700" />
                          <span>Chat Shop</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* Inline new bike registration */
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/90 space-y-3">
                <div className="text-[11px] text-slate-500 font-medium">
                  Registering a new motorcycle. It will be saved automatically to your garage:
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1 relative" ref={dropdownRef}>
                    <label className="text-[11px] font-bold text-slate-700 block">
                      Motorcycle Model *
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        required
                        value={newBikeModel}
                        onChange={(e) => {
                          setNewBikeModel(e.target.value);
                          setIsDropdownOpen(true);
                        }}
                        onFocus={() => setIsDropdownOpen(true)}
                        placeholder="e.g. Honda Click 125i, Yamaha NMAX..."
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 pr-7 text-xs text-slate-800 focus:outline-none focus:border-orange-500"
                      />
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>

                    {isDropdownOpen && (filteredBikes.length > 0 || newBikeModel.trim().length > 0) && (
                      <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-lg z-30 max-h-48 overflow-y-auto divide-y divide-slate-100">
                        {filteredBikes.map((bike, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              setNewBikeModel(bike.name);
                              setIsDropdownOpen(false);
                              // A year outside an older model's years is cleared
                              if (newBikeYear && !yearOptionsFor(bike).includes(Number(newBikeYear))) setNewBikeYear('');
                            }}
                            className="w-full text-left px-3 py-2 text-xs hover:bg-orange-50 flex items-center justify-between"
                          >
                            <span className="font-semibold text-slate-800 min-w-0 truncate">{bike.name}</span>
                            <span className="text-[10px] text-slate-400 shrink-0 pl-2">{modelYearsLabel(bike) || bike.brand}</span>
                          </button>
                        ))}
                        {newBikeModel.trim().length > 0 && !filteredBikes.some((b) => b.name.toLowerCase() === newBikeModel.trim().toLowerCase()) && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsDropdownOpen(false);
                            }}
                            className="w-full text-left px-3 py-2.5 text-xs bg-orange-50/70 hover:bg-orange-100 text-orange-900 font-semibold flex items-center justify-between transition cursor-pointer"
                          >
                            <span className="truncate pr-2">+ Use &quot;{newBikeModel.trim()}&quot; as custom model</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-orange-200/80 text-orange-950 font-bold uppercase shrink-0">Custom</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="new-bike-year" className="text-[11px] font-bold text-slate-700 block">
                      Year model
                    </label>
                    <select
                      id="new-bike-year"
                      value={newBikeYear}
                      onChange={(e) => setNewBikeYear(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-base sm:text-xs text-slate-800 focus:outline-none focus:border-orange-500"
                    >
                      <option value="">Not sure</option>
                      {yearChoices.map((y) => (
                        <option key={y} value={String(y)}>
                          {y}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-700 block">
                      Plate / MV File Number *
                    </label>
                    <input
                      type="text"
                      required
                      value={newBikePlate}
                      onChange={(e) => setNewBikePlate(e.target.value.toUpperCase())}
                      placeholder="e.g. ND 45821 / TEMP"
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 uppercase text-xs text-slate-800 focus:outline-none focus:border-orange-500 font-semibold"
                    />
                  </div>
                </div>

                {/* Real-time alert if typed plate already has an active ticket */}
                {activeTicketForSelectedBike && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-900 animate-in fade-in duration-200">
                    <div className="flex items-center gap-2.5">
                      <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>
                        Plate <strong>{newBikePlate}</strong> already has open Ticket #{activeTicketForSelectedBike.ticket_code} ({activeTicketForSelectedBike.service_type}).
                      </span>
                    </div>
                    {onRequestCancelTicket && activeTicketForSelectedBike.stage === 1 && (
                      <button
                        type="button"
                        onClick={() => onRequestCancelTicket(activeTicketForSelectedBike)}
                        className="px-3 py-1 rounded-full bg-white hover:bg-rose-50 text-rose-700 border border-rose-300 text-[11px] font-semibold transition cursor-pointer flex items-center justify-center gap-1 shrink-0 self-start sm:self-auto"
                      >
                        <XCircle className="w-3 h-3 text-rose-500" />
                        <span>Cancel Booking</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Special Request Checklist (Quick Symptoms) */}
            <div className="space-y-2 pt-2">
              <label className="text-xs font-bold text-slate-800 block">
                What do you notice? (optional)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {COMMON_SYMPTOMS.map((symptom, idx) => {
                  const isChecked = selectedSymptoms.includes(symptom);
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => toggleSymptom(symptom)}
                      className={`p-2.5 rounded-xl border text-left text-xs transition flex items-center gap-2.5 cursor-pointer ${
                        isChecked
                          ? 'border-orange-500 bg-orange-50/50 text-orange-950 font-semibold'
                          : 'border-slate-200 hover:border-slate-300 text-slate-600 bg-white'
                      }`}
                    >
                      <div
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                          isChecked ? 'border-orange-500 bg-orange-500 text-white' : 'border-slate-300 bg-white'
                        }`}
                      >
                        {isChecked && <Check className="w-3 h-3" />}
                      </div>
                      <span>{symptom}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Notes */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-800 block">
                Other problems or notes for the mechanic (optional)
              </label>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Other problems? Tell us here so the mechanic checks them too (e.g. noise when braking, hard to start)."
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-base sm:text-xs text-slate-800 focus:outline-none focus:border-orange-500 transition resize-none leading-relaxed"
              />
            </div>

          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 1 (second part): SERVICES                                            */}
      {/* ========================================================================= */}
      {currentStep === 1 && (
        <div className="space-y-4 pb-16 sm:pb-8">
          <div id="tour-booking-packages" className="bg-white border border-slate-200/80 rounded-[1.75rem] sm:rounded-[2rem] p-4 sm:p-7 card-elevated space-y-4">
            {/* Header Title & Subtitle */}
            <div className="pb-3 sm:pb-4 border-b border-slate-100">
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-[-0.02em] leading-snug">
                Choose a service
              </h2>
              <p className="text-sm text-slate-500 mt-1">
                Pick one or more. Not sure what's wrong? Pick{' '}
                <strong className="font-semibold text-slate-700">Check-up / Diagnose</strong>.
                Prices are estimates; the shop confirms after checking your motorcycle.
              </p>
            </div>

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

            {/* Service list: name + one line; "What's included" only where the shop lists it */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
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
                    className={`p-3.5 sm:p-4 rounded-2xl border transition ${
                      isSelected
                        ? 'border-orange-500 bg-orange-50/40 ring-2 ring-orange-500/15 cursor-pointer'
                        : blockedReason
                        ? 'border-slate-200 bg-slate-50 opacity-60 cursor-not-allowed'
                        : 'border-slate-200 hover:border-slate-300 bg-white hover:bg-slate-50/60 cursor-pointer'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className={`mt-0.5 w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition ${
                          isSelected ? 'border-orange-500 bg-orange-500 text-white' : 'border-slate-300 bg-white'
                        }`}
                        aria-hidden="true"
                      >
                        {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="font-semibold text-sm text-slate-900 leading-snug">{pkg.title}</h3>
                          <span className={`shrink-0 text-xs sm:text-sm font-semibold whitespace-nowrap ${pkg.priceMin != null ? 'text-slate-900' : 'text-slate-400'}`}>
                            {pkg.estimatedCost}
                          </span>
                        </div>
                        <p className="text-xs sm:text-[13px] text-slate-500 leading-relaxed mt-0.5">{pkg.description}</p>
                        {pkg.priceDetails && pkg.priceDetails.length > 0 && (
                          <ul className="mt-1 text-xs text-slate-500 space-y-0.5">
                            {pkg.priceDetails.map((line) => (
                              <li key={line}>{line}</li>
                            ))}
                          </ul>
                        )}
                        {blockedReason && <p className="mt-1 text-xs font-medium text-slate-600">{blockedReason}</p>}

                        {hasList && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedPackageId(isExpanded ? null : pkg.id);
                            }}
                            aria-expanded={isExpanded}
                            className="mt-1.5 text-xs font-semibold text-orange-600 hover:text-orange-700 flex items-center gap-0.5 cursor-pointer py-1 -my-1"
                          >
                            <span>{isExpanded ? 'Hide' : "What's included"}</span>
                            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </button>
                        )}

                        {hasList && isExpanded && (
                          <ul className="mt-2 pt-2 border-t border-slate-100 space-y-1 text-xs text-slate-600 list-disc pl-4 marker:text-slate-300">
                            {pkg.inclusions.map((inc, i) => (
                              <li key={i}>{inc}</li>
                            ))}
                          </ul>
                        )}

                        {pkg.isDiagnostic && isSelected && selectedPackages.length >= 1 && (
                          <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                            Tell us what you notice (sounds, leaks, hard to start) in the next step.
                          </p>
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

            <p className="text-xs text-slate-500">
              {PRICE_NOTE} {FREE_WITH_SERVICE}
            </p>

            {/* Step 1 Footer Action */}
            <div className="flex flex-col sm:flex-row items-center justify-between pt-5 border-t border-slate-100 gap-3">
              <div className="text-xs text-slate-500 text-center sm:text-left min-w-0">
                {selectedPackages.length > 0 ? (
                  <>
                    {selectedPackages.length} picked:{' '}
                    <strong className="text-slate-900">{selectedPackages.map((p) => p.title).join(SERVICE_JOIN)}</strong>
                    <span className="block mt-0.5">
                      Estimate: <strong className="text-slate-900">{estimateText}</strong>
                    </span>
                  </>
                ) : (
                  <span className="text-slate-400 font-medium">Tap the services you need</span>
                )}
              </div>

              <button
                type="button"
                disabled={!serviceType || Boolean(activeTicketForSelectedBike)}
                onClick={handleNextStep}
                className={`w-full sm:w-auto font-semibold text-xs py-2.5 px-6 rounded-full flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  serviceType && !activeTicketForSelectedBike
                    ? 'bg-orange-500 hover:bg-orange-600 text-white shadow-sm shadow-orange-500/20 active:scale-95'
                    : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed opacity-80'
                }`}
              >
                <span>
                  {activeTicketForSelectedBike
                    ? 'This motorcycle already has a booking'
                    : serviceType
                    ? 'Next: day & time'
                    : 'Choose a service'}
                </span>
                {serviceType && !activeTicketForSelectedBike && <ChevronRight className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 2: DATE & ARRIVAL WINDOW                                             */}
      {/* ========================================================================= */}
      {currentStep === 2 && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200/80 rounded-[1.75rem] sm:rounded-[2rem] p-4 sm:p-7 card-elevated space-y-6">
            {/* Header / Intro */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-slate-100 gap-2">
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-[-0.02em] leading-snug">
                  Pick a drop-off day and time
                </h2>
                <p className="text-sm text-slate-500 mt-1">
                  Choose a day on the calendar, then the time you will arrive.
                </p>
              </div>

              {dropoffDate && (
                /* Plain coloured text: no badge, no dot */
                <p
                  className={`text-sm font-semibold sm:text-right ${
                    currentCapacity.status === 'CLOSED' || currentCapacity.isSunday
                      ? 'text-slate-500'
                      : currentCapacity.status === 'FULL'
                      ? 'text-rose-600'
                      : currentCapacity.status === 'LIMITED'
                      ? 'text-amber-600'
                      : 'text-emerald-600'
                  }`}
                >
                  {currentCapacity.status === 'CLOSED' || currentCapacity.isSunday
                    ? 'Closed on Sundays'
                    : currentCapacity.status === 'FULL'
                    ? 'Fully booked on this day'
                    : currentCapacity.status === 'LIMITED'
                    ? `Almost full: ${currentCapacity.remainingSlots} slot${currentCapacity.remainingSlots === 1 ? '' : 's'} left`
                    : `${currentCapacity.remainingSlots} of ${dailyCapacity} slots open`}
                </p>
              )}
            </div>

            {/* STEP 1: MONTHLY CALENDAR GRID VIEW */}
            <div className="space-y-3">
              {/* Stacks on phones: title first, then the month navigator full width */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div>
                  <label className="text-xs font-bold text-slate-800 block">
                    Pick a day
                  </label>
                  <p className="text-[11px] text-slate-400">
                    Monday to Saturday, up to {dailyCapacity} bikes a day. Closed on Sundays.
                  </p>
                </div>

                {/* Month Navigator Controls */}
                <div className="flex items-center gap-1 sm:gap-2">
                  {!isCurrentMonth && (
                    <button
                      type="button"
                      onClick={handleJumpToToday}
                      className="text-[11px] font-semibold text-orange-600 hover:text-orange-700 bg-orange-50 hover:bg-orange-100 px-2 sm:px-2.5 py-1 rounded-lg transition cursor-pointer"
                    >
                      Today
                    </button>
                  )}
                  <div className="flex-1 sm:flex-none flex items-center justify-between border border-slate-200 rounded-xl bg-white shadow-2xs overflow-hidden">
                    <button
                      type="button"
                      disabled={isCurrentMonth}
                      onClick={handlePrevMonth}
                      className="p-1.5 sm:px-2 text-slate-600 hover:text-slate-900 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer"
                      title="Previous Month"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="px-2.5 sm:px-3 text-xs font-bold text-slate-800 whitespace-nowrap min-w-[110px] text-center select-none">
                      {calendarData.monthLabel}
                    </span>
                    <button
                      type="button"
                      onClick={handleNextMonth}
                      className="p-1.5 sm:px-2 text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition cursor-pointer"
                      title="Next Month"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {/* 7-Day Matrix */}
              <div className="border border-slate-200 rounded-2xl bg-white p-2.5 sm:p-4 card-elevated space-y-2">
                {/* Weekday Names Header */}
                <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center pb-2 border-b border-slate-100 text-[10px] sm:text-[11px] font-bold text-slate-400 uppercase sm:tracking-wider">
                  <div className="text-rose-500/80">Sun</div>
                  <div>Mon</div>
                  <div>Tue</div>
                  <div>Wed</div>
                  <div>Thu</div>
                  <div>Fri</div>
                  <div>Sat</div>
                </div>

                {/* Day Grid Cells */}
                <div className="grid grid-cols-7 gap-1 sm:gap-2">
                  {calendarData.cells.map((cell) => {
                    if (cell.empty) {
                      return <div key={cell.key} className="h-11 sm:h-16 rounded-xl bg-transparent" />;
                    }

                    const { dayNum, dateKey, isPast, isToday, capacity, isSunday } = cell;
                    const isSelected = dropoffDate === dateKey;
                    const isFull = capacity?.status === 'FULL';
                    const isLimited = capacity?.status === 'LIMITED';
                    // Today closes once every arrival window has ended
                    const isTodayClosed = Boolean(
                      isToday && dateKey && openWindows.every((w) => isArrivalWindowOver(dateKey, w.id))
                    );
                    const isDisabled = isPast || isTodayClosed || isFull || Boolean(isSunday);

                    return (
                      <button
                        key={cell.key}
                        type="button"
                        disabled={isDisabled}
                        title={
                          isSunday
                            ? 'MotoCare is closed on Sundays (Shop rest day)'
                            : isTodayClosed
                            ? 'All arrival windows for today have ended'
                            : undefined
                        }
                        onClick={() => {
                          if (!isDisabled && dateKey) {
                            setDropoffDate(dateKey);
                            if (isArrivalWindowOver(dateKey, selectedTimeWindow)) {
                              const firstOpen = openWindows.find((w) => !isArrivalWindowOver(dateKey, w.id));
                              if (firstOpen) setSelectedTimeWindow(firstOpen.id);
                            }
                            if (errorMsg) setErrorMsg(null);
                          }
                        }}
                        className={`relative h-11 sm:h-16 rounded-lg sm:rounded-xl p-1 sm:p-1.5 flex flex-col justify-center sm:justify-between items-center gap-1 sm:gap-0 text-center transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-orange-500 text-white font-bold shadow-md shadow-orange-500/25 ring-2 ring-orange-500 ring-offset-2 z-10'
                            : isDisabled
                            ? isSunday
                              ? 'bg-slate-100/70 border border-slate-200/80 text-slate-400 cursor-not-allowed select-none opacity-80'
                              : isPast || isTodayClosed
                              ? 'bg-slate-50/60 border border-slate-100 text-slate-300 cursor-not-allowed opacity-40 select-none'
                              : 'bg-rose-50/40 border border-rose-200/60 text-rose-800 cursor-not-allowed opacity-80'
                            : isLimited
                            ? 'bg-amber-50/50 hover:bg-amber-100/60 border border-amber-200 text-slate-800 hover:scale-[1.02]'
                            : 'bg-white hover:bg-orange-50/25 border border-slate-200 hover:border-orange-300 text-slate-800 hover:scale-[1.02]'
                        }`}
                      >
                        <div className="w-full flex items-center justify-center sm:justify-between text-xs">
                          <span className={`font-semibold ${isSelected ? 'text-white' : isSunday ? 'text-slate-400 font-normal' : isToday ? 'text-orange-600 font-bold' : ''}`}>
                            {dayNum}
                          </span>
                          {isToday && !isSelected && !isSunday && (
                            <span className="hidden sm:block w-1.5 h-1.5 rounded-full bg-orange-500" title="Today" />
                          )}
                        </div>

                        {/* Phones: a colored dot instead of the tiny label (see the legend) */}
                        {!isSunday && !isPast && (
                          <span
                            aria-hidden="true"
                            className={`sm:hidden w-1.5 h-1.5 rounded-full ${
                              isSelected ? 'bg-white' : isFull ? 'bg-rose-500' : isLimited ? 'bg-amber-500' : 'bg-emerald-500'
                            }`}
                          />
                        )}

                        {/* Status Label */}
                        <div className="w-full hidden sm:block">
                          {isSunday ? (
                            <span className="text-[8.5px] sm:text-[9.5px] font-bold px-1 py-0.5 rounded block uppercase leading-none bg-slate-200/70 text-slate-500 border border-slate-300/60">
                              Closed
                            </span>
                          ) : isPast ? (
                            <span className="text-[9px] text-slate-300">--</span>
                          ) : isFull ? (
                            <span
                              className={`text-[8.5px] sm:text-[9.5px] font-bold px-1 py-0.5 rounded block uppercase leading-none ${
                                isSelected ? 'bg-white/25 text-white' : 'bg-rose-100 text-rose-700'
                              }`}
                            >
                              Full
                            </span>
                          ) : isLimited ? (
                            <span
                              className={`text-[8.5px] sm:text-[9.5px] font-bold px-1 py-0.5 rounded block leading-none ${
                                isSelected ? 'bg-white/25 text-white' : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              {capacity?.remainingSlots} left
                            </span>
                          ) : (
                            <span
                              className={`text-[8.5px] sm:text-[9.5px] font-bold px-1 py-0.5 rounded block leading-none ${
                                isSelected ? 'bg-white/25 text-white' : 'bg-emerald-50 text-emerald-700 border border-emerald-200/60'
                              }`}
                            >
                              Open
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Calendar Legend */}
                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-emerald-500" />
                      <span>Open</span>
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-amber-500" />
                      <span>Almost full</span>
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-rose-500" />
                      <span>Full</span>
                    </span>
                  </div>
                  <span className="text-slate-400">Sundays and past dates are closed</span>
                </div>
              </div>
            </div>

            {/* STEP 2: TIME SLOT SELECTION (CONDITIONAL) */}
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                    Pick your arrival time
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {dropoffDate
                      ? 'Select your arrival window for technician hand-over.'
                      : 'Locked: Please pick an available date above to unlock arrival windows.'}
                  </p>
                </div>
              </div>

              {!dropoffDate ? (
                <div className="p-4 rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 flex items-center gap-3 animate-in fade-in">
                  <div className="w-9 h-9 rounded-full bg-slate-200/90 text-slate-500 flex items-center justify-center shrink-0">
                    <Lock className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-slate-700">Time Slots Locked</h4>
                    <p className="text-[11px] text-slate-500">
                      Please select an available date on the calendar above to activate and choose your drop-off window.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="p-3 sm:p-3.5 rounded-2xl bg-orange-50/70 border border-orange-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 animate-in fade-in">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-orange-600 shrink-0" />
                    <span className="text-xs font-bold text-slate-900">
                      Drop-off:{' '}
                      {new Date(`${dropoffDate}T00:00:00`).toLocaleDateString('en-US', {
                        weekday: 'long',
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </span>
                  </div>
                  <span className="text-xs font-semibold text-orange-700">
                    {currentCapacity.remainingSlots} of {currentCapacity.totalSlots} slots open
                  </span>
                </div>
              )}

              {/* Time Window Cards */}
              {morningOnly && (
                <p className="text-sm font-medium text-orange-700">
                  Overhauls take most of the day, so they start in the morning (8:00 – 10:00 AM).
                </p>
              )}
              <div
                className={`grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3 transition-all duration-200 ${
                  !dropoffDate ? 'opacity-30 pointer-events-none select-none' : 'opacity-100'
                }`}
              >
                {TIME_SLOTS.map((w) => {
                  const isSelected = selectedTimeWindow === w.id;
                  const isOver = Boolean(dropoffDate) && isArrivalWindowOver(dropoffDate, w.id);
                  // Not for an overhaul (morning only)
                  const notForThisJob = morningOnly && w.id !== TIME_SLOTS[0].id;
                  return (
                    <div
                      key={w.id}
                      onClick={() => {
                        if (dropoffDate && !isOver && !notForThisJob) setSelectedTimeWindow(w.id);
                      }}
                      className={`p-3.5 rounded-2xl border transition-all ${
                        isOver || notForThisJob
                          ? 'border-slate-200 bg-slate-50 opacity-50 cursor-not-allowed'
                          : isSelected && dropoffDate
                          ? 'border-orange-500 bg-orange-50/30 ring-2 ring-orange-500/20 cursor-pointer'
                          : 'border-slate-200 hover:border-slate-300 bg-white cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-bold text-xs text-slate-900">{w.label}</span>
                        <div
                          className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                            isSelected && dropoffDate
                              ? 'border-orange-500 bg-orange-500 text-white'
                              : 'border-slate-300 bg-white'
                          }`}
                        >
                          {isSelected && dropoffDate && <Check className="w-3 h-3" />}
                        </div>
                      </div>
                      <p className="text-xs text-orange-600 font-semibold">{formatSlotTime(w.id)}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                        {isOver ? 'Closed for today' : notForThisJob ? 'Not for overhauls' : w.hint}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Step 2 Actions */}
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between pt-5 border-t border-slate-100 gap-3">
              <button
                type="button"
                onClick={() => setCurrentStep(1)}
                className="w-full sm:w-auto text-slate-600 hover:text-slate-900 font-semibold text-xs py-2.5 px-4 rounded-full border border-slate-200 hover:bg-slate-50 flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back</span>
              </button>

              <button
                type="button"
                disabled={!dropoffDate || isDateFullyBooked}
                onClick={handleNextStep}
                className="w-full sm:w-auto bg-orange-500 hover:bg-orange-600 text-white font-semibold text-xs py-2.5 px-6 rounded-full flex items-center justify-center gap-1.5 shadow-sm shadow-orange-500/20 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span>Next: check your booking</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 3: REVIEW & CONFIRM BOOKING                                          */}
      {/* ========================================================================= */}
      {currentStep === 3 && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200/80 rounded-[1.75rem] sm:rounded-[2rem] p-4 sm:p-7 card-elevated space-y-6">
            <div className="pb-4 border-b border-slate-100">
              <span className="text-xs font-semibold text-orange-600 block">Last step</span>
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-[-0.02em] leading-snug mt-0.5">
                Check your booking
              </h2>
              <p className="text-sm text-slate-500 mt-1">Make sure everything is right before you confirm.</p>
            </div>

            {/* One summary list; "Change" jumps back to that step */}
            <dl className="rounded-2xl border border-slate-200 divide-y divide-slate-100 text-sm">
              {[
                {
                  label: 'Service',
                  value: selectedPackages.length ? selectedPackages.map((p) => p.title).join(SERVICE_JOIN) : '—',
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
                      : newBikeModel || 'Not set',
                  sub:
                    bikeMode === 'existing' && selectedExistingBike
                      ? selectedExistingBike.plate_number
                      : newBikePlate || 'No plate',
                  step: 1 as const,
                },
                {
                  label: 'Drop-off',
                  value: dropoffDate
                    ? new Date(`${dropoffDate}T00:00:00`).toLocaleDateString('en-US', {
                        weekday: 'short',
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })
                    : 'Not set',
                  sub: selectedTimeWindow.replace(/\b0(\d:)/g, '$1').replace(/\s*-\s*/, ' – '),
                  step: 2 as const,
                },
              ].map((row) => (
                <div key={row.label} className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
                  <dt className="w-24 sm:w-32 shrink-0 text-slate-500 pt-px">{row.label}</dt>
                  <dd className="min-w-0 flex-1">
                    <span className="block font-semibold text-slate-900 break-words">{row.value}</span>
                    {row.sub && <span className="block text-xs text-slate-500 mt-0.5">{row.sub}</span>}
                  </dd>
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
                </div>
              ))}
            </dl>

            {/* What happens next + payment, as plain text */}
            <div className="space-y-2 text-sm text-slate-600 leading-relaxed">
              <p>
                <strong className="font-semibold text-slate-900">What happens next:</strong> the shop checks your booking
                and lets you know once it is accepted. You will be slot {currentCapacity.occupiedCount + 1} of{' '}
                {currentCapacity.totalSlots} that day.
              </p>
              <p>
                <strong className="font-semibold text-slate-900">Can't make it?</strong> Message the shop (Messages ›
                &quot;Change my booking&quot;) before your drop-off. {MISSED_POLICY_TEXT}
              </p>
              <p>
                <strong className="font-semibold text-slate-900">Payment:</strong> the estimate above is for labor only.
                The shop confirms the price after checking your motorcycle and asks you first before adding any parts. You
                pay in cash at the counter when you pick it up.
              </p>
            </div>

            {/* Step 3 Actions */}
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between pt-5 border-t border-slate-100 gap-3">
              <button
                type="button"
                onClick={() => setCurrentStep(2)}
                className="w-full sm:w-auto text-slate-600 hover:text-slate-900 font-semibold text-xs py-2.5 px-4 rounded-full border border-slate-200 hover:bg-slate-50 flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back</span>
              </button>

              <button
                type="button"
                disabled={loading || isDateFullyBooked || Boolean(activeDuplicate)}
                onClick={() => handleSubmit()}
                className={`w-full sm:w-auto font-semibold text-sm py-3 px-8 rounded-full transition flex items-center justify-center gap-2 shadow-sm cursor-pointer ${
                  activeDuplicate
                    ? 'bg-amber-100 text-amber-800 border border-amber-300 cursor-not-allowed'
                    : isDateFullyBooked
                    ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                    : 'bg-orange-500 hover:bg-orange-600 text-white shadow-orange-500/20'
                }`}
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Sending your booking…</span>
                  </>
                ) : activeDuplicate ? (
                  <>
                    <AlertCircle className="w-4 h-4 text-amber-700" />
                    <span>This motorcycle already has a booking</span>
                  </>
                ) : (
                  <span>{activeReschedule ? 'Confirm new schedule' : 'Confirm booking'}</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
