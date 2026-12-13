import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { db } from '../../lib/supabase';
import { acceptOnlineBooking, isAwaitingArrival, isPendingOnlineBooking } from '../utils/ticketActions';
import { toast } from '../utils/toast';
import { useNow } from '../hooks/useNow';
import { InternalTicket, UserRole, InternalTab } from '../types/internal';
import { Plus, ChevronRight } from '../../components/icons';
import { bookedWorkOn, dayLimits, useBookingCapacity } from '../../utils/workshopCapacity';
import { isShopClosedOn, needsNewDate, useShopClosures } from '../../utils/shopClosures';
import { getSharedServiceCatalog } from '../../utils/serviceCatalog';
import NewWalkInTicketModal from '../modals/NewWalkInTicketModal';
import CancelTicketModal from '../modals/CancelTicketModal';
import PhoneRequestsCard from '../components/PhoneRequestsCard';
import { normalizeBayNumber, occupiesBay } from '../utils/bays';
import { useBayCount, bayList, bayDisplay, isQuickJobTicket } from '../../utils/workshopBays';
import { stageName } from '../../utils/serviceStages';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_SECONDARY_SM } from '../../components/ui/buttonStyles';
import StatusStrip from '../../components/ui/StatusStrip';

// ============================================================================
// TypeScript Interfaces (Strict Mode)
// ============================================================================

export interface DashboardKPIs {
  activeBikesOnFloor: number;
  completedToday: number;
  readyForRelease: number;
  bayUtilizationText: string;
  bayUtilizationPct: number;
  periodLabel?: string;
  periodSubtext?: string;
}

const BAY_MAINTENANCE_KEY = 'motocare_bay_maintenance_flags';


export interface ActiveFloorTicket {
  id: string;
  ticket_code: string;
  model: string;
  plate_number: string;
  bay: string;
  assigned_mechanic: string;
  elapsed_time: string;
  stage: number;
  statusText: string;
  isOverdue?: boolean;
}

export interface MechanicOnFloor {
  name: string;
  bays: string[]; // bays of the motorcycles they are working on now
  completedJobsToday: number;
}

export interface BayStatus {
  id: string;
  bayNumber: number;
  name: string;
  status: 'AVAILABLE' | 'OCCUPIED' | 'MAINTENANCE';
  bikeModel?: string | null;
  plateNumber?: string | null;
  stage?: number;
  mechanic?: string | null;
}

export type DatePeriod = 'TODAY' | 'YESTERDAY' | 'THIS_WEEK';

export interface WorkshopDashboardProps {
  tickets?: InternalTicket[];
  loading?: boolean;
  onRefresh?: () => void;
  setActiveTab?: (tab: InternalTab) => void;
  currentRole?: UserRole;
  currentUserName?: string;
  /** Other things waiting for the shop (same counts as the sidebar badges) */
  attention?: { chats: number; records: number; reviews: number };
}

/** Does a date fall inside the selected dashboard period (Today / Yesterday / This Week)? */
function matchesPeriod(dateStr: string | null | undefined, period: DatePeriod): boolean {
  if (!dateStr) return false;
  const ticketDate = new Date(dateStr);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  if (period === 'TODAY') {
    return ticketDate >= today;
  }
  if (period === 'YESTERDAY') {
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    return ticketDate >= yesterday && ticketDate < today;
  }
  if (period === 'THIS_WEEK') {
    const startOfWeek = new Date(today);
    const day = startOfWeek.getDay() || 7;
    startOfWeek.setDate(startOfWeek.getDate() - day + 1);
    return ticketDate >= startOfWeek;
  }
  return true;
}

export function WorkshopDashboard({
  tickets = [],
  loading: _loading,
  onRefresh,
  setActiveTab,
  currentRole,
  currentUserName = 'Admin',
  attention = { chats: 0, records: 0, reviews: 0 },
}: WorkshopDashboardProps) {
  // Bays set by the owner (updates live)
  const bayCount = useBayCount();
  const navigate = useNavigate();
  const now = useNow();
  // Team management links are for the shop owner only
  const isOwner = currentRole === 'admin';
  // The dashboard is about today; the chart below covers the week and month
  const selectedPeriod: DatePeriod = 'TODAY';
  const [volumeView, setVolumeView] = useState<'WEEKLY' | 'MONTHLY'>('WEEKLY');
  const [isWalkInModalOpen, setIsWalkInModalOpen] = useState(false);
  const [updatingTicketId, setUpdatingTicketId] = useState<string | null>(null);
  const [declineTarget, setDeclineTarget] = useState<InternalTicket | null>(null);

  // Today's work time: how much of what the day can take online is booked (or closed today)
  const bookingCapacity = useBookingCapacity();
  const todayDateStr = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);
  const closures = useShopClosures();
  const isClosedToday = isShopClosedOn(todayDateStr, closures);
  const closesAtToday = closures.early?.get(todayDateStr)?.closesAt;
  const todayWorkPct = useMemo(() => {
    const limit = dayLimits(bookingCapacity, bayCount, closesAtToday).work;
    const booked = bookedWorkOn(tickets, todayDateStr, getSharedServiceCatalog()).work;
    return limit > 0 ? Math.round((booked / limit) * 100) : 0;
  }, [tickets, todayDateStr, bookingCapacity, bayCount, closesAtToday]);

  // Dynamic Workshop Bay Maintenance Sync
  const [maintenanceBays, setMaintenanceBays] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem(BAY_MAINTENANCE_KEY);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    const handleMaintenanceChange = () => {
      try {
        const saved = localStorage.getItem(BAY_MAINTENANCE_KEY);
        setMaintenanceBays(saved ? JSON.parse(saved) : {});
      } catch {
        setMaintenanceBays({});
      }
    };
    window.addEventListener('storage', handleMaintenanceChange);
    window.addEventListener('motocare_bay_maintenance_updated', handleMaintenanceChange);
    return () => {
      window.removeEventListener('storage', handleMaintenanceChange);
      window.removeEventListener('motocare_bay_maintenance_updated', handleMaintenanceChange);
    };
  }, []);

  // Helper: check if date is today
  const isToday = (dateStr?: string | null) => {
    if (!dateStr) return false;
    const d = new Date(dateStr);
    const now = new Date();
    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  };


  // Safe navigation helper (supports internal tab switching or router navigation)
  const handleNavigate = (pathOrTab: InternalTab | string) => {
    if (setActiveTab && ['dashboard', 'queue', 'bays', 'staff', 'services', 'messages', 'fleet', 'history', 'records', 'reviews'].includes(pathOrTab)) {
      setActiveTab(pathOrTab as InternalTab);
    } else {
      navigate(pathOrTab.startsWith('/') ? pathOrTab : `/${pathOrTab}`);
    }
  };

  // 1. Live Active Floor Tickets
  // Motorcycles physically in the shop (bookings that haven't arrived yet are left out)
  const activeFloorTickets = useMemo(() => {
    return tickets.filter(
      (t) =>
        t.status !== 'COMPLETED' &&
        t.status !== 'CANCELLED' &&
        t.status !== 'CANCELLED_BY_ADMIN' &&
        t.status !== 'MISSED' &&
        t.status !== 'NO_SHOW' &&
        !isAwaitingArrival(t)
    );
  }, [tickets]);

  // 2. Header Status Counter: In Queue
  // Only motorcycles really at the shop (not bookings that haven't arrived, not missed ones)
  const inQueueCount = useMemo(() => activeFloorTickets.filter((t) => t.stage === 1).length, [activeFloorTickets]);

  // 3. Bay status for the workshop's bays
  const bayStatusList: BayStatus[] = useMemo(() => {
    return bayList(bayCount).map(({ num, name }) => ({ id: `bay-${num}`, bayNumber: num, name })).map((bay) => {
      const isMaint = !!maintenanceBays[bay.id];
      if (isMaint) {
        return {
          id: bay.id,
          bayNumber: bay.bayNumber,
          name: bay.name,
          status: 'MAINTENANCE' as const,
          bikeModel: null,
          plateNumber: 'Under Maintenance',
          stage: undefined,
          mechanic: null,
        };
      }

      const ticket = activeFloorTickets.find((t) => {
        return occupiesBay(t) && normalizeBayNumber(t.assigned_bay) === bay.bayNumber;
      });

      if (ticket) {
        return {
          id: bay.id,
          bayNumber: bay.bayNumber,
          name: bay.name,
          status: 'OCCUPIED' as const,
          bikeModel: ticket.motorcycles?.model || 'Motorcycle Unit',
          plateNumber: ticket.motorcycles?.plate_number || 'NO PLATE',
          stage: ticket.stage,
          mechanic: ticket.assigned_mechanic || 'Assigned Tech',
        };
      }

      return {
        id: bay.id,
        bayNumber: bay.bayNumber,
        name: bay.name,
        status: 'AVAILABLE' as const,
        bikeModel: null,
        plateNumber: null,
        stage: undefined,
        mechanic: null,
      };
    });
  }, [activeFloorTickets, maintenanceBays, bayCount]);

  const occupiedBaysCount = bayStatusList.filter((b) => b.status === 'OCCUPIED').length;
  const maintenanceBaysCount = bayStatusList.filter((b) => b.status === 'MAINTENANCE').length;
  const activeLiftsCount = Math.max(1, bayStatusList.length - maintenanceBaysCount);
  const bayUtilizationPct = Math.min(100, Math.round((occupiedBaysCount / activeLiftsCount) * 100));

  // 4. Top KPI Metrics
  const kpis: DashboardKPIs = useMemo(() => {
    const bikesInBays = tickets.filter(
      (t) => t.stage >= 2 && t.stage <= 4 && t.status === 'IN_PROGRESS'
    ).length;

    const completedInPeriod = tickets.filter(
      (t) => t.status === 'COMPLETED' && matchesPeriod(t.paid_at || t.updated_at || t.created_at, selectedPeriod)
    ).length;

    // Units completed and awaiting customer pickup at counter
    const readyForReleaseCount = tickets.filter(
      (t) =>
        (t.stage === 5 || t.status === 'READY_FOR_PICKUP') &&
        t.status !== 'COMPLETED' &&
        t.status !== 'CANCELLED' &&
        t.status !== 'CANCELLED_BY_ADMIN'
    ).length;

    const periodLabel =
      selectedPeriod === 'TODAY'
        ? 'Completed today'
        : selectedPeriod === 'YESTERDAY'
        ? 'Completed yesterday'
        : 'Completed this week';

    const periodSubtext =
      selectedPeriod === 'TODAY'
        ? 'Released to the owner today'
        : selectedPeriod === 'YESTERDAY'
        ? 'Released to the owner yesterday'
        : 'Released to the owner this week';

    const bayUtilizationText = maintenanceBaysCount > 0
      ? `${occupiedBaysCount}/${activeLiftsCount} Active (${maintenanceBaysCount} Maint)`
      : `${occupiedBaysCount}/${activeLiftsCount} Lifts Active (${bayUtilizationPct}%)`;

    return {
      activeBikesOnFloor: bikesInBays,
      completedToday: completedInPeriod,
      readyForRelease: readyForReleaseCount,
      bayUtilizationText,
      bayUtilizationPct,
      periodLabel,
      periodSubtext,
    };
  }, [tickets, selectedPeriod, occupiedBaysCount, activeLiftsCount, maintenanceBaysCount, bayUtilizationPct]);

  // Online booking requests, oldest first (they can be answered right here)
  const pendingRequests = useMemo(() => {
    return tickets
      .filter((t) => isPendingOnlineBooking(t) && !['CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW', 'COMPLETED'].includes(t.status))
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  }, [tickets]);
  const pendingRequestsCount = pendingRequests.length;
  // Shown one at a time: the oldest first
  const nextRequest = pendingRequests[0];

  const handleAcceptRequest = async (ticket: InternalTicket) => {
    setUpdatingTicketId(ticket.id);
    const result = await acceptOnlineBooking(ticket, currentUserName);
    setUpdatingTicketId(null);
    if (!result.success) {
      toast.error('Error: ' + (result.error || 'Failed to accept the booking.'));
      return;
    }
    toast.success(`#${ticket.ticket_code} accepted. Check it in when the rider arrives.`);
    onRefresh?.();
  };

  // Customer rating: same published numbers the public sees on the landing page
  const [reviewStats, setReviewStats] = useState<{ count: number; avg: string }>({ count: 0, avg: '0.0' });
  useEffect(() => {
    db()
      .from('customer_review_stats')
      .select('review_count, average_rating')
      .maybeSingle()
      .then(({ data }) => {
        if (data) {
          setReviewStats({ count: Number(data.review_count) || 0, avg: (Number(data.average_rating) || 0).toFixed(1) });
        }
      });
  }, [tickets]);


  // 6. Elapsed Time Helper
  const getElapsedTimeBadge = (createdStr?: string) => {
    if (!createdStr) return '15m';
    const diffMs = now - new Date(createdStr).getTime();
    const diffMins = Math.max(1, Math.floor(diffMs / 60000));
    if (diffMins < 60) return `${diffMins}m elapsed`;
    const hours = Math.floor(diffMins / 60);
    const mins = diffMins % 60;
    return `${hours}h ${mins > 0 ? `${mins}m` : ''} elapsed`;
  };

  // 7. Dynamic Service Volume Chart Data (Weekly or Monthly)
  const volumeData = useMemo(() => {
    if (volumeView === 'MONTHLY') {
      const now = new Date();
      const currentYear = now.getFullYear();
      const currentMonth = now.getMonth();
      const monthLabel = now.toLocaleDateString('en-US', { month: 'short' });

      const weeks = [
        { label: 'Wk 1 (1-7)', count: 0 },
        { label: 'Wk 2 (8-14)', count: 0 },
        { label: 'Wk 3 (15-21)', count: 0 },
        { label: 'Wk 4 (22+)', count: 0 },
      ];

      tickets.forEach((t) => {
        if (t.status === 'COMPLETED') {
          const d = new Date(t.paid_at || t.updated_at || t.created_at);
          if (d.getFullYear() === currentYear && d.getMonth() === currentMonth) {
            const dateNum = d.getDate();
            if (dateNum <= 7) weeks[0].count += 1;
            else if (dateNum <= 14) weeks[1].count += 1;
            else if (dateNum <= 21) weeks[2].count += 1;
            else weeks[3].count += 1;
          }
        }
      });

      const totalMonthly = weeks.reduce((sum, w) => sum + w.count, 0);
      const maxVal = Math.max(...weeks.map((w) => w.count));
      const peakIdx = maxVal > 0 ? weeks.findIndex((w) => w.count === maxVal) : -1;

      return {
        view: 'MONTHLY' as const,
        title: 'Completed repairs',
        subtitle: `Per week, ${monthLabel} ${currentYear}`,
        totalSummary: `${totalMonthly} completed this month`,
        peakLabel: peakIdx !== -1 ? `${weeks[peakIdx].label} (${maxVal})` : null,
        emptyBadge: '0 This Month',
        bars: weeks.map((w, idx) => ({
          label: w.label,
          count: w.count,
          heightPct: maxVal > 0 ? Math.round((w.count / maxVal) * 100) : 0,
          isPeak: maxVal > 0 && idx === peakIdx,
        })),
      };
    }

    // Default: WEEKLY
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const liveCounts = [0, 0, 0, 0, 0, 0, 0];

    const today = new Date();
    const currentDay = today.getDay();
    const mondayOffset = currentDay === 0 ? -6 : 1 - currentDay;
    const monday = new Date(today);
    monday.setDate(today.getDate() + mondayOffset);
    monday.setHours(0, 0, 0, 0);

    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    sunday.setHours(23, 59, 59, 999);

    tickets.forEach((t) => {
      if (t.status === 'COMPLETED') {
        const ticketDate = new Date(t.paid_at || t.updated_at || t.created_at);
        if (ticketDate >= monday && ticketDate <= sunday) {
          const d = ticketDate.getDay();
          const adjustedIdx = d === 0 ? 6 : d - 1;
          liveCounts[adjustedIdx] += 1;
        }
      }
    });

    const totalThisWeek = liveCounts.reduce((sum, c) => sum + c, 0);
    const maxVal = Math.max(...liveCounts);
    const peakIdx = maxVal > 0 ? liveCounts.indexOf(maxVal) : -1;

    return {
      view: 'WEEKLY' as const,
      title: 'Completed repairs',
      subtitle: 'Per day, this week',
      totalSummary: `${totalThisWeek} completed this week`,
      peakLabel: peakIdx !== -1 ? `${days[peakIdx]} (${maxVal})` : null,
      emptyBadge: '0 This Week',
      bars: days.map((dayName, idx) => ({
        label: dayName,
        count: liveCounts[idx],
        heightPct: maxVal > 0 ? Math.round((liveCounts[idx] / maxVal) * 100) : 0,
        isPeak: maxVal > 0 && idx === peakIdx,
      })),
    };
  }, [tickets, volumeView]);

  // 8. Mechanics on the floor: the names typed on tickets (mechanics don't need an account)
  const mechanicsOnFloor: MechanicOnFloor[] = useMemo(() => {
    const byName = new Map<string, MechanicOnFloor>();
    const entryFor = (rawName: string | null | undefined) => {
      const name = rawName?.trim();
      if (!name || name === 'Queued for Assignment') return null;
      const key = name.toLowerCase();
      if (!byName.has(key)) byName.set(key, { name, bays: [], completedJobsToday: 0 });
      return byName.get(key)!;
    };

    // Only jobs still being worked on (a Ready motorcycle just waits for pickup)
    activeFloorTickets
      .filter((t) => t.stage < 5 && t.status !== 'READY_FOR_PICKUP')
      .forEach((t) => {
        const entry = entryFor(t.assigned_mechanic);
        if (entry) entry.bays.push(bayDisplay(t.assigned_bay) || 'No workstation yet');
      });
    tickets
      .filter((t) => t.status === 'COMPLETED' && isToday(t.paid_at || t.updated_at || t.created_at))
      .forEach((t) => {
        const entry = entryFor(t.assigned_mechanic);
        if (entry) entry.completedJobsToday += 1;
      });

    // Busy mechanics first, then by name
    return [...byName.values()].sort(
      (a, b) => b.bays.length - a.bays.length || a.name.localeCompare(b.name)
    );
  }, [activeFloorTickets, tickets]);

  const hour = new Date(now).getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const firstName = currentUserName.trim().split(/\s+/)[0] || 'there';

  // Today's numbers (all about now; each opens the matching Queue tab)
  const doneStatuses = ['COMPLETED', 'CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW'];
  const arrivingToday = tickets.filter(
    (t) =>
      !doneStatuses.includes(t.status) &&
      isAwaitingArrival(t) &&
      !isPendingOnlineBooking(t) &&
      t.dropoff_date === todayDateStr
  ).length;
  const needsNewDateCount = tickets.filter((t) => !doneStatuses.includes(t.status) && needsNewDate(t, closures)).length;
  const quickJobsInShop = activeFloorTickets.filter((t) => isQuickJobTicket(t) && t.stage < 5).length;
  // In the shop but not on a workstation: quick jobs, waiting at Check-in, ready for pickup
  const offStationTickets = activeFloorTickets.filter((t) => !occupiesBay(t));

  // Needs action: only what's waiting, nothing when it's all done
  const actionItems = [
    needsNewDateCount > 0 && {
      key: 'new-date',
      count: needsNewDateCount,
      label: needsNewDateCount === 1 ? 'booking needs a new date' : 'bookings need a new date',
      detail: 'The shop is closed that day. Ask the rider to pick another.',
      go: () => handleNavigate('queue'),
    },
    inQueueCount > 0 && {
      key: 'check-in',
      count: inQueueCount,
      label: inQueueCount === 1 ? 'motorcycle waiting for a workstation' : 'motorcycles waiting for a workstation',
      detail: 'At Check-in. Assign one when a workstation is free.',
      go: () => handleNavigate('/internal/queue?view=inshop'),
    },
    attention.chats > 0 && {
      key: 'chats',
      count: attention.chats,
      label: attention.chats === 1 ? 'chat to answer' : 'chats to answer',
      detail: 'Riders waiting for a reply in Messages.',
      go: () => handleNavigate('messages'),
    },
    attention.records > 0 && {
      key: 'records',
      count: attention.records,
      label: attention.records === 1 ? 'maintenance record to print' : 'maintenance records to print',
      detail: 'Requested by riders in Service history.',
      go: () => handleNavigate('records'),
    },
    attention.reviews > 0 && {
      key: 'reviews',
      count: attention.reviews,
      label: attention.reviews === 1 ? 'review to check' : 'reviews to check',
      detail: 'Publish or hide it before it shows on the website.',
      go: () => handleNavigate('reviews'),
    },
  ].filter(Boolean) as { key: string; count: number; label: string; detail: string; go: () => void }[];

  // Shared look (same as the customer dashboard): white cards with large rounded corners
  const card = 'bg-white border border-slate-200/70 rounded-2xl sm:rounded-[1.75rem] card-elevated';
  // Card header: title + short line on the left, one small action on the right (same on every card)
  const cardTitle = 'font-display text-lg font-bold tracking-tight text-slate-900';
  const cardSubtitle = 'text-xs sm:text-sm text-slate-500';

  return (
    <div className="space-y-5 pb-12">
      {/* 1. Greeting + quick status (same layout as the rider "Welcome back" header) */}
      {/* This greeting is the page's title (the console shows no "Dashboard" title above it) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-1.5 sm:px-1">
        <div className="min-w-0">
          <h2 className="font-display text-2xl sm:text-[1.75rem] font-extrabold text-slate-900 tracking-[-0.03em] leading-tight truncate">
            {greeting}, <span className="text-orange-500">{firstName}</span>
          </h2>
          <p className="mt-1 text-sm text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>{new Date(now).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</span>
            <span className="text-slate-300">·</span>
            <button
              type="button"
              onClick={() => handleNavigate('queue')}
              className="hover:text-slate-900 transition cursor-pointer"
              title={`Bookings and walk-ins for today. Online bookings stop at 100% (${bookingCapacity.mechanics} mechanics, ${bookingCapacity.workHours} hrs).`}
            >
              {isClosedToday ? (
                'Closed today'
              ) : (
                <>
                  <strong className="font-semibold text-slate-800">{todayWorkPct}%</strong> of today&apos;s work time booked
                </>
              )}
            </button>
          </p>
        </div>

        <button
          type="button"
          onClick={() => setIsWalkInModalOpen(true)}
          className={`${BTN_PRIMARY} self-start sm:self-auto`}
        >
          <Plus className="w-4 h-4" />
          New walk-in
        </button>
      </div>

      {/* 2. Today: four numbers about right now, each opens the matching Queue tab */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4" aria-label="Today">
        {[
          {
            label: 'Arriving today',
            value: arrivingToday,
            hint: isClosedToday ? 'The shop is closed today' : 'Booked, not here yet',
            onClick: () => handleNavigate('queue'),
          },
          {
            label: 'In the shop',
            value: activeFloorTickets.length,
            hint: `${occupiedBaysCount} at workstations${quickJobsInShop > 0 ? `, ${quickJobsInShop} quick` : ''}`,
            onClick: () => handleNavigate('/internal/queue?view=inshop'),
          },
          {
            label: 'Ready for pickup',
            value: kpis.readyForRelease,
            hint: 'Waiting for the rider',
            onClick: () => handleNavigate('/internal/queue?view=ready'),
          },
          {
            label: 'Released today',
            value: kpis.completedToday,
            hint: 'Picked up by the rider',
            onClick: () => handleNavigate('history'),
          },
        ].map((stat) => (
          <button
            key={stat.label}
            type="button"
            onClick={stat.onClick}
            className={`group ${card} card-lift p-4 sm:p-5 text-left flex flex-col justify-start hover:border-orange-200 cursor-pointer`}
          >
            <span className="flex items-center justify-between gap-2 text-xs sm:text-sm font-medium text-slate-500">
              <span className="truncate">{stat.label}</span>
              <ChevronRight className="w-4 h-4 shrink-0 text-slate-300 transition group-hover:text-orange-500 group-hover:translate-x-0.5" />
            </span>
            <span className="block font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 mt-2 tabular-nums">
              {stat.value}
            </span>
            <span className="block text-[11px] sm:text-xs text-slate-400 mt-1 leading-snug truncate">{stat.hint}</span>
          </button>
        ))}
      </section>

      {/* 3. Needs action: online booking requests first (answer right here), then everything else waiting */}
      <section className={`${card} p-5 sm:p-6`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className={cardTitle}>Needs action</h3>
            <p className={cardSubtitle}>
              {nextRequest || actionItems.length > 0 ? 'Oldest first. Tap one to open it.' : 'Nothing waiting right now.'}
            </p>
          </div>
        </div>

        {nextRequest && (
          <div className="mt-4">
            <StatusStrip
              status="Booking request"
              title={`${nextRequest.service_type || 'Service'} · ${nextRequest.motorcycles?.model || 'Motorcycle'}`}
              detail={[
                nextRequest.customer_name || 'Rider',
                nextRequest.dropoff_date &&
                  `drop-off ${new Date(`${nextRequest.dropoff_date}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}`,
              ]
                .filter(Boolean)
                .join(', ')}
              actions={
                <>
                  {pendingRequestsCount > 1 && (
                    <span className="px-1 text-sm text-slate-400 tabular-nums whitespace-nowrap">1 of {pendingRequestsCount}</span>
                  )}
                  <button
                    type="button"
                    disabled={updatingTicketId === nextRequest.id}
                    onClick={() => setDeclineTarget(nextRequest)}
                    className={BTN_SECONDARY}
                  >
                    Decline
                  </button>
                  <button
                    type="button"
                    disabled={updatingTicketId === nextRequest.id}
                    onClick={() => handleAcceptRequest(nextRequest)}
                    className={BTN_PRIMARY}
                  >
                    Accept
                  </button>
                </>
              }
            />
          </div>
        )}

        {actionItems.length > 0 && (
          <ul className="mt-4 divide-y divide-slate-100 border-t border-slate-100">
            {actionItems.map((item) => (
              <li key={item.key}>
                <button
                  type="button"
                  onClick={item.go}
                  className="group w-full py-3.5 flex items-center gap-3 text-left cursor-pointer"
                >
                  <span className="w-9 h-9 rounded-xl bg-orange-50 text-orange-700 font-display font-bold text-base flex items-center justify-center shrink-0 tabular-nums">
                    {item.count}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-slate-900 group-hover:text-orange-700 transition">
                      {item.count} {item.label}
                    </span>
                    <span className="block text-xs text-slate-500 truncate">{item.detail}</span>
                  </span>
                  <ChevronRight className="w-4 h-4 shrink-0 text-slate-300 group-hover:text-orange-500 transition" />
                </button>
              </li>
            ))}
          </ul>
        )}

        {/* Owner: riders asking to change their mobile number (hidden when none) */}
        {isOwner && (
          <div className="empty:hidden mt-4">
            <PhoneRequestsCard />
          </div>
        )}
      </section>

      {/* 4. In the shop (workstations + everything else at the shop) and Mechanics */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className={`${isOwner ? 'lg:col-span-8' : 'lg:col-span-12'} ${card} p-5 sm:p-6 space-y-4`}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className={cardTitle}>In the shop</h3>
              <p className={cardSubtitle}>
                {occupiedBaysCount} of {activeLiftsCount} workstations in use
                {maintenanceBaysCount > 0 ? ` · ${maintenanceBaysCount} under maintenance` : ''}
              </p>
            </div>
            <button type="button" onClick={() => handleNavigate('/internal/queue?view=inshop')} className={BTN_SECONDARY_SM}>
              Open
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Workstations: what's on each one */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2 sm:gap-2.5">
            {bayStatusList.map((bay) => {
              const isOccupied = bay.status === 'OCCUPIED';
              const isMaintenance = bay.status === 'MAINTENANCE';
              return (
                <button
                  key={bay.id}
                  type="button"
                  onClick={() => handleNavigate('/internal/queue?view=inshop')}
                  className={`card-lift rounded-2xl border p-3 sm:p-3.5 text-left cursor-pointer hover:border-orange-200 flex items-start gap-2.5 sm:gap-3 min-w-0 ${
                    isOccupied ? 'bg-orange-50/60 border-orange-200/80' : 'bg-white border-slate-200/80'
                  }`}
                >
                  <span
                    className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center font-display text-sm font-bold shrink-0 ${
                      isOccupied ? 'bg-white text-orange-700' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {bay.name.replace(/\D/g, '').padStart(2, '0')}
                  </span>
                  <span className="min-w-0 flex-1">
                    {isOccupied ? (
                      <>
                        <span className="block text-sm font-semibold text-slate-900 truncate">{bay.bikeModel}</span>
                        <span className="block text-xs text-orange-700 truncate">
                          {bay.stage ? stageName(bay.stage) : 'In use'}
                          {bay.mechanic ? ` · ${bay.mechanic}` : ''}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="block text-sm font-semibold text-slate-500">{isMaintenance ? 'Maintenance' : 'Free'}</span>
                        <span className="block text-xs text-slate-400 truncate">{bay.name}</span>
                      </>
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Not on a workstation: quick jobs, waiting at Check-in, ready for pickup */}
          {offStationTickets.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-slate-500 mb-1">Not on a workstation</p>
              <ul className="divide-y divide-slate-100">
                {offStationTickets.slice(0, 5).map((t) => (
                  <li key={t.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {t.motorcycles?.model || 'Motorcycle'}{' '}
                        <span className="ml-1 font-mono text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600">
                          {t.motorcycles?.plate_number || 'No plate'}
                        </span>
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        {t.stage >= 5
                          ? 'Ready for pickup'
                          : isQuickJobTicket(t)
                          ? `Quick job · ${stageName(t.stage)}`
                          : 'Waiting for a workstation'}
                        {t.assigned_mechanic ? ` · ${t.assigned_mechanic}` : ''}
                      </p>
                    </div>
                    {t.is_walk_in && (
                      <span className="text-xs text-slate-400 shrink-0 tabular-nums">
                        {getElapsedTimeBadge(t.created_at).replace(' elapsed', '')} here
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {offStationTickets.length > 5 && (
                <p className="pt-1 text-xs text-slate-400">and {offStationTickets.length - 5} more in the Queue</p>
              )}
            </div>
          )}
        </section>

        {/* Mechanics working today (shop owner only) */}
        {isOwner && (
          <section className={`lg:col-span-4 ${card} p-5 sm:p-6 flex flex-col gap-4`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className={cardTitle}>Mechanics</h3>
                <p className={cardSubtitle}>Working today, from the tickets</p>
              </div>
              <button type="button" onClick={() => handleNavigate('staff')} className={BTN_SECONDARY_SM}>
                Team
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {mechanicsOnFloor.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-400 rounded-2xl border border-dashed border-slate-200 bg-slate-50/50">
                No mechanic on a ticket yet today
              </p>
            ) : (
              <ul className="space-y-3">
                {mechanicsOnFloor.map((mech) => {
                  const isBusy = mech.bays.length > 0;
                  return (
                    <li key={mech.name.toLowerCase()} className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-9 h-9 rounded-full bg-orange-50 text-orange-600 flex items-center justify-center font-bold text-sm shrink-0">
                          {mech.name.charAt(0).toUpperCase()}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-slate-900 truncate">{mech.name}</span>
                          <span className={`block text-xs truncate ${isBusy ? 'text-orange-700' : 'text-slate-400'}`}>
                            {isBusy ? `On ${mech.bays.join(', ')}` : 'Free now'}
                          </span>
                        </span>
                      </div>
                      <span className="text-xs text-slate-500 tabular-nums shrink-0">{mech.completedJobsToday} done</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}
      </div>

      {/* 5. How it's going: completed repairs and the rating riders see on the website */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className={`lg:col-span-8 ${card} p-5 sm:p-6 flex flex-col gap-4`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className={cardTitle}>{volumeData.title}</h3>
              <p className={cardSubtitle}>{volumeData.subtitle}</p>
            </div>
            <div className="flex items-center p-1 bg-slate-100 rounded-full">
              {(['WEEKLY', 'MONTHLY'] as const).map((view) => (
                <button
                  key={view}
                  type="button"
                  onClick={() => setVolumeView(view)}
                  aria-pressed={volumeView === view}
                  className={`px-3 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
                    volumeView === view ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  {view === 'WEEKLY' ? 'Week' : 'Month'}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <div className="flex items-end justify-between gap-2 sm:gap-3 h-40 px-1">
              {volumeData.bars.map((d) => (
                <div key={d.label} className="flex-1 flex flex-col items-center justify-end h-full min-w-0">
                  {d.count > 0 && <span className="text-xs font-semibold text-slate-700 mb-1 tabular-nums">{d.count}</span>}
                  <div
                    style={{ height: d.count > 0 ? `${Math.max(d.heightPct, 12)}%` : '4px' }}
                    className={`w-full max-w-[36px] rounded-lg transition-all duration-300 ${
                      d.count > 0 ? (d.isPeak ? 'bg-orange-500' : 'bg-orange-300') : 'bg-slate-100'
                    }`}
                  />
                  <span
                    className={`text-[10px] sm:text-xs mt-2 text-center truncate max-w-full ${
                      d.isPeak ? 'text-orange-600 font-semibold' : 'text-slate-400'
                    }`}
                  >
                    {d.label}
                  </span>
                </div>
              ))}
            </div>
            {volumeData.bars.every((d) => d.count === 0) && (
              <div className="absolute inset-x-0 top-10 text-center text-sm text-slate-400">
                No completed repairs yet {volumeView === 'WEEKLY' ? 'this week' : 'this month'}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 text-xs sm:text-sm text-slate-500">
            <span className="font-medium text-slate-700">{volumeData.totalSummary}</span>
            {volumeData.peakLabel && <span className="text-slate-400 truncate">Busiest: {volumeData.peakLabel}</span>}
          </div>
        </section>

        <section className={`lg:col-span-4 ${card} p-5 sm:p-6 flex flex-col gap-4`}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className={cardTitle}>Rider rating</h3>
              <p className={cardSubtitle}>What riders see on the website</p>
            </div>
            <button type="button" onClick={() => handleNavigate('reviews')} className={BTN_SECONDARY_SM}>
              Reviews
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 flex flex-col justify-center py-2">
            {reviewStats.count > 0 ? (
              <>
                <p className="font-display text-5xl font-bold tracking-tight text-slate-900 tabular-nums">
                  {reviewStats.avg}
                  <span className="text-xl font-semibold text-slate-400"> / 5</span>
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  From {reviewStats.count} public review{reviewStats.count === 1 ? '' : 's'}
                </p>
              </>
            ) : (
              <p className="text-sm text-slate-400">No public reviews yet. Riders can rate a service after pickup.</p>
            )}
          </div>
        </section>
      </div>

      {declineTarget && (
        <CancelTicketModal
          ticket={declineTarget}
          currentStaffName={currentUserName}
          onClose={() => setDeclineTarget(null)}
          onDone={() => onRefresh?.()}
        />
      )}

      {/* New Walk-in Ticket Modal */}
      <NewWalkInTicketModal
        isOpen={isWalkInModalOpen}
        onClose={() => setIsWalkInModalOpen(false)}
        onTicketCreated={() => {
          if (onRefresh) onRefresh();
          // A walk-in goes straight into the shop
          handleNavigate('/internal/queue?view=inshop');
        }}
        currentStaffName={currentUserName}
      />

    </div>
  );
}

export default WorkshopDashboard;
