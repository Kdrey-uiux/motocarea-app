import { useState, useEffect, useCallback, useMemo } from 'react';
import { useSidebarCollapsed } from '../hooks/useSidebarCollapsed';
import PageGlow from '../components/ui/PageGlow';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { db, workshopSupabase } from '../lib/supabase';
import { getMfaState } from '../lib/mfa';
import { 
  InternalTab, 
  InternalTicket, 
  UserRole, 
  InternalStaffMember, 
  NotificationAlert 
} from './types/internal';
import { getInternalSession, clearInternalSession } from './utils/internalAuth';

import { canAccessTab } from './utils/permissions';
import { INTERNAL_TAB_INFO, internalTabFromSlug, internalTabPath } from './utils/tabTitles';
import { fetchDatabaseStaffMembers } from './utils/databaseStaffManager';
import { runMissedBookingScanInBackground } from '../utils/bookingLifecycle';
import { parseTicketNotes } from '../utils/ticketNotesParser';
import { TICKET_SYNC_CHANNEL, TICKET_SYNC_EVENT, debounce } from '../lib/realtimeSync';
import { AlertCircle } from '../components/icons';
import { summarizeMessage } from '../utils/systemMessages';
import { useThemePreference, rememberConsoleScope } from '../utils/theme';

// Components
import InternalHeader from './components/InternalHeader';
import { isPendingOnlineBooking } from './utils/ticketActions';
import InternalSidebar from './components/InternalSidebar';
import ConfirmLogoutModal from '../components/auth/ConfirmLogoutModal';
import ToastViewport from './components/ToastViewport';

// Modals
import DispatchTicketModal from './modals/DispatchTicketModal';
import Stage5BillingModal from './modals/Stage5BillingModal';
import OfficialReceiptPrintModal from './modals/OfficialReceiptPrintModal';
import JobOrderPrintModal from './modals/JobOrderPrintModal';
import InternalRecordsTab from './tabs/InternalRecordsTab';
import InternalReviewsTab from './tabs/InternalReviewsTab';
import { HardcopyRequest, fetchHardcopyRequests, HARDCOPY_BROADCAST_CHANNEL } from '../lib/hardcopyService';

// Tabs
import { useActionCenterData } from './hooks/useActionCenterData';
import InternalDashboardTab from './tabs/InternalDashboardTab';
import InternalQueueTab from './tabs/InternalQueueTab';
import InternalStaffTab from './tabs/InternalStaffTab';
import InternalAuditTab from './tabs/InternalAuditTab';
import { needsNewDate, useShopClosures } from '../utils/shopClosures';
import InternalCalendarTab from './tabs/InternalCalendarTab';
import InternalReportsTab from './tabs/InternalReportsTab';
import InternalMessagesTab from './tabs/InternalMessagesTab';
import InternalFleetTab from './tabs/InternalFleetTab';
import InternalHistoryTab from './tabs/InternalHistoryTab';
import InternalSettingsTab from './tabs/InternalSettingsTab';
import InternalServicesTab from './tabs/InternalServicesTab';
import { startWorkshopSettingsSync } from '../lib/sharedSettings';
import ConsolePageSkeleton from './components/ConsolePageSkeleton';
import { playChatSound } from '../lib/chatSound';

/**
 * Every ticket with its motorcycle and the customer's name/phone.
 * Also kicks off the (throttled) missed-booking scan.
 */
// Postgres error code for a column that does not exist yet
const COLUMN_NOT_FOUND = '42703';

async function queryWorkshopTickets(): Promise<InternalTicket[]> {
  runMissedBookingScanInBackground();

  // backjob_of_ticket_id arrives with migration 26; without it the console still loads
  const selectTickets = (withBackjob: boolean) => {
    const columns: string = `
      id,${withBackjob ? ' backjob_of_ticket_id,' : ''}
      ticket_code,
      service_type,
      stage,
      assigned_bay,
      assigned_mechanic,
      estimated_pickup,
      total_estimate,
      status,
      notes,
      dropoff_date,
      dropoff_window,
      created_at,
      updated_at,
      user_id,
      parts_cost,
      labor_cost,
      total_amount,
      billing_breakdown,
      payment_method,
      payment_status,
      paid_at,
      released_by,
      cancellation_reason,
      cancelled_by,
      cancelled_at,
      discount_amount,
      discount_type,
      is_walk_in,
      motorcycles (
        id,
        model,
        plate_number,
        year_model,
        odometer
      )
    `;
    return db().from('service_tickets').select(columns).order('created_at', { ascending: false });
  };

  let { data: ticketData, error } = await selectTickets(true);
  if (error?.code === COLUMN_NOT_FOUND) {
    ({ data: ticketData, error } = await selectTickets(false));
  }

  if (error) throw error;

  // The column list is built at run time, so Supabase can't type the rows; they are workshop tickets
  const rawTickets = (ticketData || []) as unknown as InternalTicket[];

  // Resolve profile names using staff client if available (to bypass RLS restriction on profiles)
  const userIds = Array.from(new Set(rawTickets.map((t) => t.user_id).filter(Boolean)));
  const profileMap = new Map<
    string,
    { full_name: string; phone_number: string; phone_verified: boolean | null; blocked: boolean }
  >();

  if (userIds.length > 0) {
    try {
      // phone_verified_at arrives with migration 29; without it the badge just doesn't show
      type ProfileRow = { id: string; full_name: string | null; phone_number: string | null; phone_verified_at?: string | null; is_active?: boolean | null };
      const withVerification = await db()
        .from('profiles')
        .select('id, full_name, phone_number, phone_verified_at, is_active')
        .in('id', userIds);
      const hasVerification = withVerification.error?.code !== COLUMN_NOT_FOUND;
      let profs = withVerification.data as ProfileRow[] | null;
      if (!hasVerification) {
        const basic = await db().from('profiles').select('id, full_name, phone_number, is_active').in('id', userIds);
        profs = basic.data as ProfileRow[] | null;
      }

      profs?.forEach((p) => {
        profileMap.set(p.id, {
          full_name: p.full_name || 'Rider Customer',
          phone_number: p.phone_number || 'N/A',
          phone_verified: hasVerification ? Boolean(p.phone_verified_at) : null,
          blocked: p.is_active === false,
        });
      });
    } catch {
      // ignore
    }
  }

  // Supabase returns the joined motorcycle as a single object here (many-to-one)
  const populated: InternalTicket[] = (rawTickets as unknown as InternalTicket[]).map((t) => {
    const prof = t.user_id ? profileMap.get(t.user_id) : undefined;
    const parsed = parseTicketNotes(t.notes);

    const resolvedName = prof?.full_name || parsed.customerName || 'Rider Customer';
    const resolvedPhone = (prof?.phone_number && prof.phone_number !== 'N/A') ? prof.phone_number : (parsed.phone || 'N/A');

    return {
      ...t,
      customer_name: resolvedName,
      customer_phone: resolvedPhone,
      customer_phone_verified: prof ? prof.phone_verified : null,
      customer_blocked: prof?.blocked ?? false,
      dropoff_window: t.dropoff_window || parsed.arrivalWindow || undefined,
      profiles: {
        full_name: resolvedName,
        phone_number: resolvedPhone,
      },
    };
  });

  return populated;
}

export default function InternalConsole() {
  // Auth Session
  const session = getInternalSession();
  const currentRole: UserRole = session?.role || 'staff';

  // Light / dark appearance (saved on this device; dark only applies inside the console)
  // Owner and staff each keep their own light/dark choice
  const themeScope = currentRole === 'admin' ? 'admin' : 'staff';
  const [themePreference, setThemePreference, isDarkTheme] = useThemePreference(themeScope);
  useEffect(() => rememberConsoleScope(themeScope), [themeScope]);

  // iOS look (system font, softer cards) for the console and its pop-ups, which render outside it
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('ios-ui');
    return () => root.classList.remove('ios-ui');
  }, []);

  const displayName = (rawName?: string | null) =>
    rawName?.trim() || (currentRole === 'admin' ? 'Shop Owner' : 'Staff Member');

  const [currentUserName, setCurrentUserName] = useState<string>(() => displayName(session?.fullName));

  // Keep the shown name in sync with the live profile (e.g. after the admin renames a staff member)
  const sessionUserId = session?.userId;

  // Workshop-only settings need the staff login to load (migration 25)
  useEffect(() => {
    if (sessionUserId) startWorkshopSettingsSync();
  }, [sessionUserId]);

  useEffect(() => {
    if (!sessionUserId) return;

    let isMounted = true;
    db()
      .from('profiles')
      .select('full_name')
      .eq('id', sessionUserId)
      .maybeSingle()
      .then(({ data: profile }) => {
        if (profile?.full_name && isMounted) setCurrentUserName(profile.full_name.trim());
      });
    return () => {
      isMounted = false;
    };
  }, [sessionUserId]);

  // Home tab: owner and staff both land on the Dashboard
  const homeTab: InternalTab = 'dashboard';
  // The page comes from the URL (/internal/queue, /internal/team, ...) so refresh and Back work
  const location = useLocation();
  const navigate = useNavigate();
  const urlTab = internalTabFromSlug(location.pathname.replace(/^\/internal\/?/, '').split('/')[0]);
  const requestedTab: InternalTab = urlTab ?? homeTab;
  const setRequestedTab = useCallback((tab: InternalTab) => navigate(internalTabPath(tab)), [navigate]);
  // Tab Guard: staff asking for an admin-only tab see the queue instead
  // The old Workshop page (/internal/bays) is now Queue › In the shop
  const activeTab: InternalTab =
    requestedTab === 'bays' ? 'queue' : canAccessTab(currentRole, requestedTab) ? requestedTab : 'queue';

  // Bare /internal, unknown pages and blocked pages get the URL of the page actually shown
  useEffect(() => {
    if (urlTab === 'bays') navigate(`${internalTabPath('queue')}?view=inshop`, { replace: true });
    else if (urlTab !== activeTab) navigate(internalTabPath(activeTab), { replace: true });
  }, [urlTab, activeTab, navigate]);
  // One-shot focus targets used when the Dashboard deep-links into another tab
  const [messagesFocusUserId, setMessagesFocusUserId] = useState<string | undefined>(undefined);

  // Regular navigation (sidebar/header) always opens tabs in their default state
  const navigateToTab = useCallback((tab: InternalTab) => {
    setMessagesFocusUserId(undefined);
    setRequestedTab(tab);
  }, [setRequestedTab]);
  const [tickets, setTickets] = useState<InternalTicket[]>([]);
  const [staffList, setStaffList] = useState<InternalStaffMember[]>([]);
  const [loading, setLoading] = useState(true);
  // False until the first ticket load finishes; ticket pages show a skeleton until then
  const [ticketsLoaded, setTicketsLoaded] = useState(false);
  const showPageSkeleton = !ticketsLoaded && ['dashboard', 'queue', 'bays', 'history'].includes(activeTab);
  const [ticketsError, setTicketsError] = useState<string | null>(null);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  // Desktop sidebar open/closed to icons only, like the rider portal (remembered on this device)
  const [isSidebarCollapsed, toggleSidebar] = useSidebarCollapsed('motocare_console_sidebar_collapsed');
  // Sign out from the sidebar or the account menu asks first
  const [isLogoutConfirmOpen, setIsLogoutConfirmOpen] = useState(false);
  const closeLogoutConfirm = useCallback(() => setIsLogoutConfirmOpen(false), []);
  // Live notifications while the console is open (new tickets, rider messages, requests)
  const [notifications, setNotifications] = useState<NotificationAlert[]>([]);

  // Modals state
  const [dispatchTicket, setDispatchTicket] = useState<InternalTicket | null>(null);
  const [isDispatchOpen, setIsDispatchOpen] = useState(false);

  const [billingTicket, setBillingTicket] = useState<InternalTicket | null>(null);
  const [isBillingOpen, setIsBillingOpen] = useState(false);

  const [receiptTicket, setReceiptTicket] = useState<InternalTicket | null>(null);
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);

  const [jobOrderTicket, setJobOrderTicket] = useState<InternalTicket | null>(null);
  const [isJobOrderOpen, setIsJobOrderOpen] = useState(false);

  const [hardcopyRequests, setHardcopyRequests] = useState<HardcopyRequest[]>([]);

  // BFCache Interceptor: Disallows viewing console via browser Back button after logout
  useEffect(() => {
    const handlePageShow = () => {
      const activeSession = getInternalSession();
      if (!activeSession || activeSession.isActive === false) {
        window.location.replace('/internal/login');
      }
    };

    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, []);

  // 1. Session Guard & heartbeat: sign out at once if the owner deactivates this account
  useEffect(() => {
    if (!sessionUserId) {
      window.location.replace('/internal/login');
      return;
    }

    const checkDeactivated = async () => {
      try {
        const { data: prof, error } = await db()
          .from('profiles')
          .select('is_active, role')
          .eq('id', sessionUserId)
          .maybeSingle();

        // A network drop (error) never logs anyone out
        if (!error && prof && (prof.is_active === false || prof.role === 'customer')) {
          clearInternalSession();
          // The sign-in page explains why (no browser popup)
          window.location.replace('/internal/login?ended=1');
          return;
        }
        // Two-step sign-in was turned on for this account while this tab was open
        const mfa = await getMfaState(workshopSupabase);
        if (mfa === 'code' || mfa === 'setup') {
          clearInternalSession();
          window.location.replace('/internal/login?ended=code');
        }
      } catch {
        // Network drop or temporary timeout - do NOT logout
      }
    };

    checkDeactivated();
    const interval = setInterval(checkDeactivated, 15000);
    return () => clearInterval(interval);
  }, [sessionUserId]);


  // Load staff list
  const loadStaff = useCallback(() => {
    return fetchDatabaseStaffMembers().then(setStaffList);
  }, []);

  // Load tickets; the header Refresh / Retry buttons also show the spinner
  const loadTickets = useCallback(() => {
    return queryWorkshopTickets()
      .then((list) => {
        setTickets(list);
        setTicketsError(null);
      })
      .catch((err: unknown) => {
        console.error('Failed to load tickets:', err);
        const message = err && typeof err === 'object' && 'message' in err ? String(err.message) : '';
        setTicketsError(message || 'Failed to load tickets from workshop database.');
      })
      .finally(() => {
        setLoading(false);
        setTicketsLoaded(true);
      });
  }, []);
  const refreshTickets = useCallback(() => {
    setLoading(true);
    return loadTickets();
  }, [loadTickets]);

  const loadHardcopies = useCallback(() => {
    return fetchHardcopyRequests()
      .then(setHardcopyRequests)
      .catch(() => {});
  }, []);

  // Staff added/changed on the Team page also refresh the dashboard's staff list
  useEffect(() => {
    window.addEventListener('motocare_staff_updated', loadStaff);
    return () => window.removeEventListener('motocare_staff_updated', loadStaff);
  }, [loadStaff]);

  useEffect(() => {
    loadTickets();
    loadStaff();
    loadHardcopies();

    // Debounced silent ticket refresher for rapid broadcasts / postgres events
    const debouncedTicketRefresh = debounce(() => {
      loadTickets();
    }, 400);

    // Realtime channel subscriptions
    const realtimeClient = db();
    const ticketChannel = realtimeClient
      .channel('internal_tickets_realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'service_tickets' }, (payload) => {
        debouncedTicketRefresh();
        if (payload.eventType === 'INSERT') {
          const newCode = payload.new?.ticket_code || 'TICKET';
          setNotifications((prev) => [
            {
              id: `notif-${Date.now()}`,
              title: 'New ticket',
              message: `${newCode} was added to the Queue.`,
              timestamp: new Date().toISOString(),
              type: 'ticket',
              read: false,
              ticketCode: newCode,
              targetTab: 'queue',
            },
            ...prev,
          ]);
        }
      })
      .subscribe();

    const dispatchBroadcast = realtimeClient
      .channel(TICKET_SYNC_CHANNEL)
      .on('broadcast', { event: TICKET_SYNC_EVENT }, () => {
        debouncedTicketRefresh();
      })
      .subscribe();

    const messageChannel = realtimeClient
      .channel('internal_messages_notif')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (payload) => {
        if (payload.new?.sender_role === 'customer') {
          // A new message from a rider: a short ding (Settings › Sound for new messages)
          playChatSound();
          setNotifications((prev) => [
            {
              id: `notif-${Date.now()}`,
              title: 'New message',
              message: summarizeMessage(payload.new?.message) || 'A rider sent a message.',
              timestamp: new Date().toISOString(),
              type: 'chat',
              read: false,
              targetTab: 'messages',
            },
            ...prev,
          ]);
        }
      })
      .subscribe();

    const hardcopyChannel = realtimeClient
      .channel(HARDCOPY_BROADCAST_CHANNEL)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, () => {
        loadHardcopies();
      })
      .on('broadcast', { event: 'NEW_HARDCOPY_REQUEST' }, (message) => {
        loadHardcopies();
        // The broadcast carries only the request id; details load from the database
        const req = message.payload as { id?: string } | undefined;
        if (req?.id) {
          setNotifications((prev) => [
            {
              id: `notif-hc-${Date.now()}`,
              title: 'Maintenance record request',
              message: 'A rider asked for a maintenance record. Print it in Records.',
              timestamp: new Date().toISOString(),
              type: 'record',
              read: false,
              targetTab: 'records',
            },
            ...prev,
          ]);
        }
      })
      .on('broadcast', { event: 'HARDCOPY_STATUS_CHANGED' }, () => {
        loadHardcopies();
      })
      .subscribe();

    // Rider asked to change their mobile number (the database only sends these to the owner)
    const phoneRequestChannel = realtimeClient
      .channel('internal_phone_requests_notif')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'phone_change_requests' }, () => {
        setNotifications((prev) => [
          {
            id: `notif-phone-${Date.now()}`,
            title: 'Number change request',
            message: 'A rider wants to change their mobile number. Review it on the Dashboard.',
            timestamp: new Date().toISOString(),
            type: 'phone',
            read: false,
            targetTab: 'dashboard',
          },
          ...prev,
        ]);
      })
      .subscribe();

    // 30s Polling Fallback (silent background check)
    const pollInterval = setInterval(() => {
      loadTickets();
      loadHardcopies();
    }, 30000);

    return () => {
      debouncedTicketRefresh.cancel();
      realtimeClient.removeChannel(ticketChannel);
      realtimeClient.removeChannel(dispatchBroadcast);
      realtimeClient.removeChannel(messageChannel);
      realtimeClient.removeChannel(hardcopyChannel);
      realtimeClient.removeChannel(phoneRequestChannel);
      clearInterval(pollInterval);
    };
  }, [loadTickets, loadStaff, loadHardcopies]);

  // Derived counts for sidebar badges
  // Sidebar Queue badge: online booking requests to accept or decline, and bookings on a closed day
  const closures = useShopClosures();
  const queueCount = useMemo(() => {
    return tickets.filter(
      (t) =>
        (isPendingOnlineBooking(t) || needsNewDate(t, closures)) &&
        !['COMPLETED', 'CANCELLED', 'CANCELLED_BY_ADMIN', 'MISSED', 'NO_SHOW'].includes(t.status)
    ).length;
  }, [tickets, closures]);



  const pendingHardcopyCount = useMemo(() => {
    return hardcopyRequests.filter((r) => r.status === 'PENDING').length;
  }, [hardcopyRequests]);

  // Pending or ready-for-pickup requests; the header button only shows while some are open
  const openHardcopyCount = useMemo(() => {
    return hardcopyRequests.filter((r) => r.status !== 'CLAIMED').length;
  }, [hardcopyRequests]);

  // Everything customers did that needs a response (live sidebar badges)
  const actionData = useActionCenterData(tickets, hardcopyRequests);

  // Logout handler: Hard location replace burns the session and history snapshot
  const handleLogout = () => {
    clearInternalSession();
    window.location.replace('/internal/login');
  };

  // Modal open handlers
  const handleOpenDispatch = (ticket: InternalTicket) => {
    setDispatchTicket(ticket);
    setIsDispatchOpen(true);
  };

  const handleOpenStage5Billing = (ticket: InternalTicket) => {
    setBillingTicket(ticket);
    setIsBillingOpen(true);
  };

  const handleOpenReceiptPrint = (ticket: InternalTicket) => {
    setReceiptTicket(ticket);
    setIsReceiptOpen(true);
  };

  const handleOpenJobOrderPrint = (ticket: InternalTicket) => {
    setJobOrderTicket(ticket);
    setIsJobOrderOpen(true);
  };

  // Notification actions
  const handleMarkNotifRead = (id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read: true } : n))
    );
  };

  const handleClearNotifs = () => {
    setNotifications([]);
  };

  const handleMarkAllNotifsRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  };

  // Zero-render security gate: If no valid session, bounce immediately without rendering DOM
  if (!session || session.isActive === false) {
    return <Navigate to="/internal/login" replace />;
  }

  return (
    <div className="theme-page isolate min-h-screen bg-page text-slate-800 font-sans antialiased selection:bg-orange-500 selection:text-white relative">
      {/* Soft blurred glows behind every tab, same as the rider portal */}
      <PageGlow />

      {/* Slim Floating Left Dock (Fixed on Desktop) */}
      <InternalSidebar
        activeTab={activeTab}
        setActiveTab={navigateToTab}
        queueCount={queueCount}
        messagesCount={actionData.chatsToAnswer.length}
        pendingReviewsCount={actionData.pendingReviews.length}
        recordsCount={pendingHardcopyCount}
        currentRole={currentRole}
        onLogout={() => setIsLogoutConfirmOpen(true)}
        isMobileOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapsed={toggleSidebar}
      />

      {/* Main Content Area (offset for the fixed desktop sidebar) */}
      <div className={`${isSidebarCollapsed ? 'lg:pl-[5.5rem]' : 'lg:pl-[17rem]'} flex flex-col min-h-screen transition-[padding] duration-200`}>
        {/* Top bar, same as the rider portal (phones: menu + logo; desktops: small toolbar on the right) */}
        <InternalHeader
          onToggleMobileMenu={() => setIsMobileSidebarOpen(true)}
          setActiveTab={navigateToTab}
          notifications={notifications}
          onMarkNotificationRead={handleMarkNotifRead}
          onClearNotifications={handleClearNotifs}
          onMarkAllNotificationsRead={handleMarkAllNotifsRead}
          pendingHardcopyCount={pendingHardcopyCount}
          onOpenHardcopyModal={openHardcopyCount > 0 ? () => navigateToTab('records') : undefined}
          isDarkTheme={isDarkTheme}
          onChangeTheme={setThemePreference}
          isSidebarCollapsed={isSidebarCollapsed}
        />

        {/* Content View */}
        <main className="flex-1 max-w-7xl w-full mx-auto p-3 sm:p-6 lg:px-8 lg:pt-24 pb-12">
          {/* Page title, at the top of the page like the rider portal (the desktop toolbar floats above it).
              The Dashboard has its own greeting instead, like the rider's "Welcome back". */}
          {activeTab !== 'dashboard' && (
          <div className="mb-4 sm:mb-6 px-1">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-[-0.03em] leading-tight">
              {INTERNAL_TAB_INFO[activeTab].title}
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              {(currentRole !== 'admin' && INTERNAL_TAB_INFO[activeTab].staffSubtitle) || INTERNAL_TAB_INFO[activeTab].subtitle}
            </p>
          </div>
          )}
          {ticketsError && (
            <div className="mb-4 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 flex items-center justify-between gap-3 text-xs animate-in fade-in">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span className="truncate">Database Notice: {ticketsError}</span>
              </div>
              <button
                type="button"
                onClick={() => refreshTickets()}
                className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg cursor-pointer shrink-0 transition"
              >
                Retry
              </button>
            </div>
          )}

          {activeTab === 'reviews' && (
            <InternalReviewsTab
              tickets={tickets}
              currentStaffName={currentUserName}
              onChanged={actionData.reloadReviews}
            />
          )}

          {showPageSkeleton && <ConsolePageSkeleton label="Loading tickets" />}

          {!showPageSkeleton && activeTab === 'dashboard' && canAccessTab(currentRole, 'dashboard') && (
            <InternalDashboardTab
              tickets={tickets}
              loading={loading}
              onRefresh={refreshTickets}
              setActiveTab={navigateToTab}
              currentRole={currentRole}
              currentUserName={currentUserName}
              attention={{
                chats: actionData.chatsToAnswer.length,
                records: pendingHardcopyCount,
                reviews: actionData.pendingReviews.length,
              }}
            />
          )}

          {!showPageSkeleton && activeTab === 'queue' && (
            <InternalQueueTab
              tickets={tickets}
              loading={loading}
              onRefresh={refreshTickets}
              onOpenDispatch={handleOpenDispatch}
              onOpenStage5Billing={handleOpenStage5Billing}
              onOpenJobOrderPrint={handleOpenJobOrderPrint}
              currentRole={currentRole}
              currentStaffName={currentUserName}
              onOpenChat={(userId) => {
                setMessagesFocusUserId(userId);
                setRequestedTab('messages');
              }}
              staffList={staffList}
            />
          )}



          {activeTab === 'records' && (
            <InternalRecordsTab
              requests={hardcopyRequests}
              onRefresh={loadHardcopies}
              currentStaffName={currentUserName}
            />
          )}

          {!showPageSkeleton && activeTab === 'calendar' && (
            <InternalCalendarTab
              tickets={tickets}
              currentRole={currentRole}
              currentUserName={currentUserName}
              onOpenNeedsNewDate={() => navigateToTab('queue')}
            />
          )}

          {activeTab === 'staff' && canAccessTab(currentRole, 'staff') && (
            <InternalStaffTab
              currentRole={currentRole}
              currentStaffName={currentUserName}
              tickets={tickets}
            />
          )}

          {!showPageSkeleton && activeTab === 'reports' && canAccessTab(currentRole, 'reports') && (
            <InternalReportsTab tickets={tickets} />
          )}

          {activeTab === 'audit' && canAccessTab(currentRole, 'audit') && (
            <InternalAuditTab
              currentRole={currentRole}
            />
          )}

          {activeTab === 'messages' && (
            <InternalMessagesTab
              tickets={tickets}
              currentStaffName={currentUserName}
              currentRole={currentRole}
              initialUserId={messagesFocusUserId}
            />
          )}

          {activeTab === 'settings' && (
            <InternalSettingsTab
              currentRole={currentRole}
              currentUserName={currentUserName}
              email={session.email}
              themePreference={themePreference}
              onChangeTheme={setThemePreference}
            />
          )}

          {!showPageSkeleton && activeTab === 'history' && (
            <InternalHistoryTab
              tickets={tickets}
              currentStaffName={currentUserName}
              onRefresh={refreshTickets}
              onOpenDispatch={handleOpenDispatch}
              onOpenJobOrderPrint={handleOpenJobOrderPrint}
              onOpenReceiptPrint={handleOpenReceiptPrint}
            />
          )}

          {activeTab === 'fleet' && (
            <InternalFleetTab
              tickets={tickets}
            />
          )}

          {activeTab === 'services' && (
            <InternalServicesTab
              currentRole={currentRole}
            />
          )}
        </main>
      </div>

      {/* Modals */}
      <DispatchTicketModal
        ticket={dispatchTicket}
        isOpen={isDispatchOpen}
        onClose={() => setIsDispatchOpen(false)}
        onSaved={() => { loadTickets(); }}
        allTickets={tickets}
        staffList={staffList}
        onOpenStage5Billing={handleOpenStage5Billing}
        currentStaffName={currentUserName}
      />

      <Stage5BillingModal
        ticket={billingTicket}
        isOpen={isBillingOpen}
        onClose={() => setIsBillingOpen(false)}
        onPaymentConfirmed={() => { loadTickets(); }}
        onOpenReceiptPrint={handleOpenReceiptPrint}
        currentStaffName={currentUserName}
      />

      <OfficialReceiptPrintModal
        ticket={receiptTicket}
        isOpen={isReceiptOpen}
        onClose={() => setIsReceiptOpen(false)}
      />

      <JobOrderPrintModal
        ticket={jobOrderTicket}
        isOpen={isJobOrderOpen}
        onClose={() => setIsJobOrderOpen(false)}
      />

      <ConfirmLogoutModal isOpen={isLogoutConfirmOpen} onClose={closeLogoutConfirm} onConfirm={handleLogout} />

      <ToastViewport />
    </div>
  );
}
