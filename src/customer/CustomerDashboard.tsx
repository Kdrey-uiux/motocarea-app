import { useState, useEffect, useCallback, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { supabase } from '../lib/supabase';
import { TabType, Motorcycle, ServiceTicket, UserProfile, customerTabFromSlug, customerTabPath } from '../types/dashboard';

// Modular Components
import DashboardSidebar from './components/DashboardSidebar';
import DashboardHeader from './components/DashboardHeader';
import TopToast from './components/TopToast';
import OverviewTab from './tabs/OverviewTab';
import ServiceHistoryTab from './tabs/ServiceHistoryTab';
import BookServiceTab from './tabs/BookServiceTab';
import ProfileTab from './tabs/ProfileTab';
import SettingsTab from './tabs/SettingsTab';

// Modals
import ChangePasswordModal from './modals/ChangePasswordModal';
import { hasPasswordSignIn } from '../lib/passwordChange';
import { readBookingDraft, clearAllBookingDrafts } from '../utils/bookingDraft';
import MessagesModal from './modals/MessagesModal';
import ConfirmLogoutModal from '../components/auth/ConfirmLogoutModal';
import CancelBookingModal from './modals/CancelBookingModal';
import MotorcycleModal from './modals/MotorcycleModal';
import { hasSkippedAddBike, rememberSkipAddBike } from '../lib/riderMotorcycles';
import SpotlightTour from '../components/tutorial/SpotlightTour';
import { fetchMissedSummary, formatPauseDate, MISSED_POLICY, MissedSummary } from '../lib/missedPolicy';

import { MessageSquare } from '../components/icons';
import { HardcopyRequest, fetchHardcopyRequests } from '../lib/hardcopyService';
import { runMissedBookingScanInBackground, checkAndSendBookingReminders } from '../utils/bookingLifecycle';
import { TICKET_SYNC_CHANNEL, TICKET_SYNC_EVENT, broadcastTicketSync, debounce } from '../lib/realtimeSync';
import { useThemePreference } from '../utils/theme';
import { fetchRiderProfile, isRiderBlocked, isRiderProfileComplete } from '../utils/riderProfile';
import LoadingScreen from '../components/brand/LoadingScreen';
import { suggestBikeToBook } from '../utils/serviceSchedule';
import { CARD } from './ui';
import { riderStageName } from '../utils/serviceStages';

/** localStorage key: '1' when the rider closed the desktop sidebar */
const SIDEBAR_COLLAPSED_KEY = 'motocare_rider_sidebar_collapsed';

export default function CustomerDashboard() {
  const navigate = useNavigate();

  // Light / dark appearance (saved on this device) and the iOS look, same as the staff console
  const [themePreference, setThemePreference, isDarkTheme] = useThemePreference('rider');
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('ios-ui');
    return () => root.classList.remove('ios-ui');
  }, []);
  // The page comes from the URL (/dashboard, /dashboard/book, ...) so refresh and Back work
  const location = useLocation();
  const urlTab = customerTabFromSlug(location.pathname.replace(/^\/dashboard\/?/, '').split('/')[0]);
  const activeTab: TabType = urlTab ?? 'overview';
  const setActiveTab = useCallback((tab: TabType) => navigate(customerTabPath(tab)), [navigate]);

  // Unknown pages (e.g. /dashboard/xyz) go back to the overview
  useEffect(() => {
    if (!urlTab) navigate('/dashboard', { replace: true });
  }, [urlTab, navigate]);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  // Desktop sidebar open/closed, remembered on this device
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const toggleSidebar = () => {
    setIsSidebarCollapsed((closed) => {
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, closed ? '0' : '1');
      } catch {
        /* private mode: just not remembered */
      }
      return !closed;
    });
  };

  // User States
  const [userId, setUserId] = useState<string | null>(null);
  // Google-only riders have no MotoCare password, so they get no Change password
  const [canChangePassword, setCanChangePassword] = useState(true);
  // Set (possibly '') when the owner blocked this rider; null otherwise
  const [blockedReason, setBlockedReason] = useState<string | null>(null);
  // Missed booking policy (migration 35): count and online-booking pause
  const [missedSummary, setMissedSummary] = useState<MissedSummary | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  // The owner approved a new mobile number (Profile tab hears it live)
  const handlePhoneUpdated = useCallback((phone: string) => {
    setUserProfile((prev) => (prev ? { ...prev, phone_number: phone } : prev));
  }, []);

  // Database States
  const [motorcycles, setMotorcycles] = useState<Motorcycle[]>([]);
  // Latest garage for callbacks that must stay stable (reschedule pre-selection)
  const motorcyclesRef = useRef<Motorcycle[]>([]);
  // New riders are asked for their motorcycle once the garage has loaded (unless they skipped it)
  const [bikesLoaded, setBikesLoaded] = useState(false);
  const [skippedAddBike, setSkippedAddBike] = useState(false);
  // "Add your motorcycle" from the Overview (same popup, without the welcome wording)
  const [isAddBikeOpen, setIsAddBikeOpen] = useState(false);
  const [activeTickets, setActiveTickets] = useState<ServiceTicket[]>([]);
  const [serviceHistory, setServiceHistory] = useState<ServiceTicket[]>([]);
  const [hardcopyRequests, setHardcopyRequests] = useState<HardcopyRequest[]>([]);

  // Modals & Actions
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  // Chat window from the chat button (the full chat is the Messages page)
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isLogoutModalOpen, setIsLogoutModalOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [cancellingTicket, setCancellingTicket] = useState<ServiceTicket | null>(null);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [isCancellingTicket, setIsCancellingTicket] = useState(false);
  const [cancelSuccessMsg, setCancelSuccessMsg] = useState<string | null>(null);
  const closeCancelToast = useCallback(() => setCancelSuccessMsg(null), []);
  const [selectedBikeId, setSelectedBikeId] = useState('');
  const [isTourOpen, setIsTourOpen] = useState(false);
  const [rescheduleTicket, setRescheduleTicket] = useState<ServiceTicket | null>(null);

  const handleOpenReschedule = useCallback((ticket: ServiceTicket) => {
    setRescheduleTicket(ticket);
    // Pre-select the rescheduled motorcycle (by id, or by plate for older tickets)
    const bikes = motorcyclesRef.current;
    const plate = ticket.motorcycles?.plate_number?.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const match =
      bikes.find((b) => b.id === ticket.motorcycle_id) ||
      (plate ? bikes.find((b) => b.plate_number.replace(/[^A-Za-z0-9]/g, '').toUpperCase() === plate) : undefined);
    if (match) setSelectedBikeId(match.id);
    setActiveTab('book');
  }, [setActiveTab]);

  // After a page refresh the reschedule in progress comes back from the saved booking draft
  // (utils/bookingDraft.ts), once the rider's tickets have loaded
  const draftRescheduleId = !rescheduleTicket && activeTab === 'book' ? readBookingDraft(userId)?.rescheduleId : null;
  const bookingReschedule =
    rescheduleTicket ??
    (draftRescheduleId
      ? serviceHistory.find((t) => t.id === draftRescheduleId) || activeTickets.find((t) => t.id === draftRescheduleId) || null
      : null);

  // "Reschedule" button on a missed-booking message in Messages
  const openRescheduleByCode = (code: string) => {
    const match =
      serviceHistory.find((t) => t.ticket_code === code) ||
      activeTickets.find((t) => t.ticket_code === code);
    if (match) handleOpenReschedule(match);
    else setActiveTab('book');
  };

  const loadDashboardData = useCallback(async (uid: string) => {
    try {
      // Non-blocking background health checks
      runMissedBookingScanInBackground();
      checkAndSendBookingReminders(uid).catch(() => {});

      // Parallelize customer dashboard queries
      const [bikesRes, ongoingRes, historyRes, hardcopies, missed] = await Promise.all([
        supabase
          .from('motorcycles')
          .select('*')
          .eq('user_id', uid)
          .order('created_at', { ascending: false }),
        supabase
          .from('service_tickets')
          .select(`*, motorcycles (model, plate_number)`)
          .eq('user_id', uid)
          .in('status', ['PENDING_CONFIRMATION', 'PENDING_DROPOFF', 'CONFIRMED_APPOINTMENT', 'IN_PROGRESS', 'READY_FOR_PICKUP'])
          .order('created_at', { ascending: false }),
        supabase
          .from('service_tickets')
          .select(`*, motorcycles (model, plate_number)`)
          .eq('user_id', uid)
          .in('status', ['COMPLETED', 'MISSED', 'NO_SHOW', 'CANCELLED_BY_ADMIN', 'CANCELLED'])
          .order('created_at', { ascending: false }),
        fetchHardcopyRequests(uid),
        fetchMissedSummary(uid),
      ]);

      const loadedBikes = bikesRes.data || [];
      motorcyclesRef.current = loadedBikes;
      setMotorcycles(loadedBikes);
      if (!bikesRes.error) setBikesLoaded(true);
      if (loadedBikes.length > 0) {
        // After login, Book Service starts on the suggested motorcycle (not in the shop, due soonest)
        const busy = new Set(
          (ongoingRes.data || []).map((t) => t.motorcycle_id).filter((id): id is string => Boolean(id))
        );
        const suggested = suggestBikeToBook(loadedBikes, historyRes.data || [], busy) ?? loadedBikes[0];
        setSelectedBikeId((current) => (loadedBikes.some((b) => b.id === current) ? current : suggested.id));
      }

      setActiveTickets(ongoingRes.data || []);
      setServiceHistory(historyRes.data || []);
      setHardcopyRequests(hardcopies || []);
      setMissedSummary(missed);
      return { active: ongoingRes.data || [], history: historyRes.data || [] };
    } catch (err) {
      console.error('Error loading Supabase dashboard data:', err);
      return null;
    }
  }, []);

  useEffect(() => {
    let isMounted = true;

    const checkSession = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) {
          navigate('/login', { replace: true });
          return;
        }

        const user = session.user;
        if (isMounted) {
          setUserId(user.id);
          setCanChangePassword(hasPasswordSignIn(user));
          setSkippedAddBike(hasSkippedAddBike(user.id));
          // Brand new account: launch the guided walkthrough once
          try {
            if (!localStorage.getItem(`motocare_tour_seen_${user.id}`)) setIsTourOpen(true);
          } catch {
            // ignore
          }
          const profile = await fetchRiderProfile(user.id);

          // Missing a mobile number, its SMS check or Terms consent: finish the profile first
          if (!isRiderProfileComplete(profile)) {
            navigate('/complete-profile', { replace: true });
            return;
          }
          // Blocked by the owner: the dashboard still opens (history), but booking and chat are refused
          setBlockedReason(isRiderBlocked(profile) ? profile?.blocked_reason || '' : null);

          setUserProfile({
            full_name: profile?.full_name || user.user_metadata?.full_name || 'Rider Member',
            email: user.email || '',
            phone_number: profile?.phone_number || user.user_metadata?.phone_number || 'N/A',
          });

          const loaded = await loadDashboardData(user.id);
          setIsCheckingAuth(false);

          // Links like /dashboard/book?reschedule=MC-7KQ4P9 (missed-booking notice) open the reschedule form
          const rescheduleCode = new URLSearchParams(window.location.search).get('reschedule');
          const toReschedule =
            rescheduleCode && loaded
              ? [...loaded.history, ...loaded.active].find((t) => t.ticket_code === rescheduleCode)
              : undefined;
          if (toReschedule) handleOpenReschedule(toReschedule);
        }
      } catch (err) {
        console.error('Auth verification error:', err);
        navigate('/login', { replace: true });
      }
    };

    checkSession();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || !session) {
        navigate('/login', { replace: true });
      }
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [navigate, loadDashboardData, handleOpenReschedule]);

  // Realtime subscription for ticket stage/dispatch updates and hardcopy status
  useEffect(() => {
    if (!userId) return;

    const debouncedReload = debounce(() => {
      loadDashboardData(userId);
    }, 400);

    // 1. Service tickets broadcast (stage changes, bay moves, confirmations from Admin/Staff)
    const dispatchChannel = supabase
      .channel(TICKET_SYNC_CHANNEL)
      .on('broadcast', { event: TICKET_SYNC_EVENT }, () => {
        debouncedReload();
      })
      .subscribe();

    // 2. Direct database level changes for current user
    const dbChangesChannel = supabase
      .channel(`customer_db_sync_${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'service_tickets',
          filter: `user_id=eq.${userId}`,
        },
        () => {
          debouncedReload();
        }
      )
      .subscribe();

    // 3. Hardcopy certified requests realtime
    const hardcopyChannel = supabase
      .channel(`customer_hardcopy_realtime_${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'messages',
          filter: `user_id=eq.${userId}`,
        },
        () => {
          fetchHardcopyRequests(userId).then(setHardcopyRequests);
        }
      )
      .on(
        'broadcast',
        { event: 'HARDCOPY_STATUS_CHANGED' },
        () => {
          fetchHardcopyRequests(userId).then(setHardcopyRequests);
        }
      )
      .subscribe();

    return () => {
      debouncedReload.cancel();
      supabase.removeChannel(dispatchChannel);
      supabase.removeChannel(dbChangesChannel);
      supabase.removeChannel(hardcopyChannel);
    };
  }, [userId, loadDashboardData]);

  // BFCache Interceptor: Disallows viewing dashboard via browser Back button after logout
  useEffect(() => {
    const handlePageShow = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) {
          window.location.replace('/login');
        }
      } catch {
        window.location.replace('/login');
      }
    };

    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, []);

  const handleLogout = () => {
    setIsLogoutModalOpen(true);
  };

  const executeLogout = async () => {
    setIsLoggingOut(true);
    // Half-filled bookings stay on this device only while signed in
    clearAllBookingDrafts();
    await supabase.auth.signOut();
    // Hard cache flush: burns the browser history snapshot so Back button cannot return
    window.location.replace('/login');
  };

  const handleRequestCancelTicket = (ticket: ServiceTicket) => {
    if (ticket.stage > 1) {
      alert(
        `Ticket ${ticket.ticket_code} is already at the shop (${riderStageName(ticket.stage)}), so it can no longer be cancelled here. Please message the shop if you need to change it.`
      );
      setActiveTab('messages');
      return;
    }
    setCancellingTicket(ticket);
    setIsCancelModalOpen(true);
  };

  const executeCancelTicket = async (reason: string) => {
    if (!cancellingTicket) return;
    setIsCancellingTicket(true);
    try {
      // Soft cancel only (history stays). cancelled_by stays empty so the shop sees it as a customer cancellation.
      const { data: cancelledRows, error: updateErr } = await supabase
        .from('service_tickets')
        .update({
          status: 'CANCELLED',
          cancelled_at: new Date().toISOString(),
          // Starts with "Cancelled by customer" so screens can tell it apart from a shop cancel
          cancellation_reason: `Cancelled by customer: ${reason.slice(0, 200)}`,
        })
        .eq('id', cancellingTicket.id)
        .eq('user_id', userId)
        .eq('stage', 1)
        .select('id');

      if (updateErr) throw updateErr;
      if (!cancelledRows || cancelledRows.length === 0) {
        throw new Error('This booking can no longer be cancelled online.');
      }

      // Broadcast real-time cancellation to Admin and Staff consoles live
      broadcastTicketSync({ action: 'CANCELLED', id: cancellingTicket.id, ticket_code: cancellingTicket.ticket_code });

      if (userId) await loadDashboardData(userId);
      setIsCancelModalOpen(false);
      const code = cancellingTicket.ticket_code;
      setCancellingTicket(null);
      setCancelSuccessMsg(`Ticket ${code}. The slot is open for other riders.`);
    } catch (err: unknown) {
      console.error('Error cancelling ticket:', err);
      alert('Failed to cancel service ticket. Please try again or contact shop support.');
    } finally {
      setIsCancellingTicket(false);
    }
  };

  if (isCheckingAuth) {
    return (
      <LoadingScreen />
    );
  }

  return (
    <div className="rider-ui theme-page isolate min-h-screen bg-page print:bg-white text-slate-800 flex font-sans antialiased selection:bg-orange-500 selection:text-white relative">
      {/* Soft color fades, same as the staff console (isolate keeps them above the page color).
          Dark mode uses its own background instead (theme.css .theme-page) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -z-10 -top-40 -right-40 w-[42rem] h-[42rem] rounded-full bg-[radial-gradient(circle,rgba(249,115,22,0.10)_0%,rgba(249,115,22,0)_65%)] print:hidden dark:hidden"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -z-10 -bottom-48 left-0 md:left-24 w-[40rem] h-[40rem] rounded-full bg-[radial-gradient(circle,rgba(251,191,36,0.10)_0%,rgba(251,191,36,0)_65%)] print:hidden dark:hidden"
      />
      <DashboardSidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        userProfile={userProfile}
        onLogout={handleLogout}
        isMobileMenuOpen={isMobileMenuOpen}
        setIsMobileMenuOpen={setIsMobileMenuOpen}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapsed={toggleSidebar}
        hiddenPages={blockedReason !== null ? ['messages'] : []}
      />

      <div
        className={`flex-1 flex flex-col min-w-0 transition-[padding] duration-200 print:!pl-0 ${
          isSidebarCollapsed ? 'md:pl-[5.5rem]' : 'md:pl-[16rem]'
        }`}
      >
        <DashboardHeader
          userId={userId}
          setActiveTab={setActiveTab}
          activeTickets={activeTickets}
          serviceHistory={serviceHistory}
          hardcopyRequests={hardcopyRequests}
          onToggleMobileMenu={() => setIsMobileMenuOpen(true)}
          onOpenTutorial={() => setIsTourOpen(true)}
          themePreference={themePreference}
          isDarkTheme={isDarkTheme}
          onChangeTheme={setThemePreference}
          isSidebarCollapsed={isSidebarCollapsed}
        />

        <main className={`p-3 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6 ${activeTab === 'messages' ? '' : 'pb-36 sm:pb-32'} md:pt-24 lg:pt-24 print:!p-0 print:max-w-none`}>
          {blockedReason !== null && (
            <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 print:hidden">
              <p className="font-semibold">Your account is blocked by the shop.</p>
              <p className="mt-0.5">
                You can still see your service history, but you can&apos;t book or send messages.
                {blockedReason ? ` Reason: ${blockedReason}` : ''} Please visit or call the shop.
              </p>
            </div>
          )}
          {/* Each page fades in when you switch tabs. Opacity only: a transform or filter here
              would trap the pages' full-screen modals inside this box. */}
          <motion.div
            key={activeTab}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.4, ease: 'easeOut' }}
            className="space-y-6"
          >
          {activeTab === 'overview' && (
            <OverviewTab
              missedSummary={missedSummary}
              userProfile={userProfile}
              activeTickets={activeTickets}
              motorcycles={motorcycles}
              serviceHistory={serviceHistory}
              onBookClick={(bikeId) => {
                if (bikeId) setSelectedBikeId(bikeId);
                setRescheduleTicket(null);
                setActiveTab('book');
              }}
              onAddMotorcycle={() => setIsAddBikeOpen(true)}
              onViewHistoryClick={() => setActiveTab('history')}
              onRequestCancelTicket={handleRequestCancelTicket}
              onRescheduleClick={handleOpenReschedule}
              onRefreshData={() => {
                if (userId) loadDashboardData(userId);
              }}
            />
          )}

          {/* A blocked rider can't book or reschedule (the database refuses it too) */}
          {activeTab === 'book' && blockedReason !== null && (
            <div className={`${CARD} p-6 sm:p-10 text-center space-y-2`}>
              <p className="text-lg font-bold text-slate-900">Booking is not available</p>
              <p className="text-sm text-slate-500 max-w-md mx-auto">
                Your account is blocked by the shop, so you can't book or change a booking. Please visit or call the shop.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('overview')}
                className="mt-2 h-10 px-5 rounded-full bg-white border border-slate-300 text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.08),0_2px_6px_-2px_rgba(15,23,42,0.12)] hover:border-slate-400 hover:shadow-[0_2px_4px_rgba(15,23,42,0.08),0_6px_14px_-4px_rgba(15,23,42,0.18)] text-sm font-semibold cursor-pointer"
              >
                Back to dashboard
              </button>
            </div>
          )}

          {activeTab === 'book' && blockedReason === null && missedSummary?.pausedUntil && (
            <div className={`${CARD} p-6 sm:p-10 text-center space-y-2`}>
              <p className="text-lg font-bold text-slate-900">
                Online booking is paused until {formatPauseDate(missedSummary.pausedUntil)}
              </p>
              <p className="text-sm text-slate-500 max-w-md mx-auto">
                You missed {missedSummary.missedCount} bookings within {MISSED_POLICY.windowDays} days. You can still walk in
                during shop hours. If you had a reason, please call or message the shop.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('overview')}
                className="mt-2 h-10 px-5 rounded-full bg-white border border-slate-300 text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.08),0_2px_6px_-2px_rgba(15,23,42,0.12)] hover:border-slate-400 hover:shadow-[0_2px_4px_rgba(15,23,42,0.08),0_6px_14px_-4px_rgba(15,23,42,0.18)] text-sm font-semibold cursor-pointer"
              >
                Back to dashboard
              </button>
            </div>
          )}

          {activeTab === 'book' && blockedReason === null && !missedSummary?.pausedUntil && (
            <BookServiceTab
              key={bookingReschedule?.id ?? 'new-booking'}
              userId={userId}
              userProfile={userProfile}
              motorcycles={motorcycles}
              selectedBikeId={selectedBikeId}
              setSelectedBikeId={setSelectedBikeId}
              activeTickets={activeTickets}
              rescheduleTicket={bookingReschedule}
              onCancelReschedule={() => setRescheduleTicket(null)}
              onBookingComplete={async () => {
                setRescheduleTicket(null);
                if (userId) await loadDashboardData(userId);
                setActiveTab('overview');
              }}
              onNavigateTab={(tab) => setActiveTab(tab)}
              onOpenChat={() => setActiveTab('messages')}
              onRequestCancelTicket={handleRequestCancelTicket}
            />
          )}

          {activeTab === 'history' && (
            <ServiceHistoryTab 
              serviceHistory={serviceHistory} 
              userProfile={userProfile} 
              userId={userId}
              hardcopyRequests={hardcopyRequests}
              onRefreshHardcopy={() => {
                if (userId) fetchHardcopyRequests(userId).then(setHardcopyRequests);
              }}
              onNavigateTab={(tab) => setActiveTab(tab)}
              onOpenHelpdesk={() => setActiveTab('messages')}
              onRescheduleTicket={handleOpenReschedule}
              onRefreshData={() => {
                if (userId) loadDashboardData(userId);
              }}
            />
          )}

          {activeTab === 'messages' &&
            (blockedReason === null ? (
              <MessagesModal
                variant="page"
                userId={userId}
                userProfile={userProfile}
                activeTickets={activeTickets}
                serviceHistory={serviceHistory}
                onRescheduleTicket={openRescheduleByCode}
              />
            ) : (
              <div className={`${CARD} p-6 sm:p-10 text-center space-y-2`}>
                <p className="text-lg font-bold text-slate-900">Messages are not available</p>
                <button
                  type="button"
                  onClick={() => setActiveTab('overview')}
                  className="mt-2 h-10 px-5 rounded-full bg-white border border-slate-300 text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.08),0_2px_6px_-2px_rgba(15,23,42,0.12)] hover:border-slate-400 hover:shadow-[0_2px_4px_rgba(15,23,42,0.08),0_6px_14px_-4px_rgba(15,23,42,0.18)] text-sm font-semibold cursor-pointer"
                >
                  Back to dashboard
                </button>
              </div>
            ))}

          {activeTab === 'profile' && (
            <ProfileTab
              userProfile={userProfile}
              onOpenPasswordModal={() => setIsPasswordModalOpen(true)}
              userId={userId}
              onPhoneUpdated={handlePhoneUpdated}
              motorcycles={motorcycles}
              busyBikeIds={activeTickets.map((t) => t.motorcycle_id).filter((id): id is string => Boolean(id))}
              onMotorcyclesChanged={() => {
                if (userId) loadDashboardData(userId);
              }}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsTab
              onOpenPasswordModal={() => setIsPasswordModalOpen(true)}
              canChangePassword={canChangePassword}
              onOpenHelpdesk={() => setActiveTab('messages')}
              onNavigateTab={(tab) => setActiveTab(tab)}
              themePreference={themePreference}
              onChangeTheme={setThemePreference}
            />
          )}
          </motion.div>
        </main>
      </div>

      {/* Workshop Chat button: on the Dashboard only. Opens the chat as a popup right here.
          Hidden for a blocked rider (they can't send messages). */}
      {blockedReason === null && activeTab === 'overview' && !isChatOpen && (
        <button
          id="tour-helpdesk-chat"
          type="button"
          onClick={() => setIsChatOpen(true)}
          className={`fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-40 h-14 w-14 sm:w-auto sm:pl-4 sm:pr-5 bg-orange-500 hover:bg-orange-600 text-white rounded-full shadow-xl shadow-orange-500/30 items-center justify-center gap-2 transition active:scale-95 hover:-translate-y-0.5 ${
            isMobileMenuOpen ? 'hidden' : 'flex'
          }`}
          aria-label="Chat with the shop"
        >
          <MessageSquare className="w-6 h-6 sm:w-5 sm:h-5" />
          <span className="hidden sm:inline text-sm font-semibold">Chat with the shop</span>
        </button>
      )}

      {/* Cancellation Success Feedback Toast */}
      <TopToast
        toast={cancelSuccessMsg ? { key: 1, tone: 'success', title: 'Booking cancelled', message: cancelSuccessMsg } : null}
        onClose={closeCancelToast}
      />

      {/* Modals */}
      {/* Chat window at the bottom right (like Facebook): stays open while the rider moves
          between pages; hidden on the Messages page, which already shows the full chat */}
      <MessagesModal
        variant="dock"
        isOpen={isChatOpen && blockedReason === null && activeTab !== 'messages'}
        onClose={() => setIsChatOpen(false)}
        userId={userId}
        userProfile={userProfile}
        activeTickets={activeTickets}
        serviceHistory={serviceHistory}
        onRescheduleTicket={openRescheduleByCode}
      />
      <ChangePasswordModal
        isOpen={isPasswordModalOpen}
        onClose={() => setIsPasswordModalOpen(false)}
      />

      <ConfirmLogoutModal
        isOpen={isLogoutModalOpen}
        onClose={() => setIsLogoutModalOpen(false)}
        onConfirm={executeLogout}
        loading={isLoggingOut}
      />

      <CancelBookingModal
        isOpen={isCancelModalOpen}
        onClose={() => {
          setIsCancelModalOpen(false);
          setCancellingTicket(null);
        }}
        onConfirm={executeCancelTicket}
        ticket={cancellingTicket}
        loading={isCancellingTicket}
      />

      {/* New rider: "What do you ride?" (after the walkthrough, only while they have no motorcycle) */}
      {userId && (
        <MotorcycleModal
          isOpen={isAddBikeOpen || (bikesLoaded && motorcycles.length === 0 && !skippedAddBike && !isTourOpen)}
          welcome={!isAddBikeOpen}
          userId={userId}
          motorcycles={motorcycles}
          onClose={() => {
            if (isAddBikeOpen) return setIsAddBikeOpen(false);
            rememberSkipAddBike(userId);
            setSkippedAddBike(true);
          }}
          onSkip={() => {
            rememberSkipAddBike(userId);
            setSkippedAddBike(true);
          }}
          onSaved={(bike) => {
            // Close right away (the garage reloads in the background)
            setSkippedAddBike(true);
            setIsAddBikeOpen(false);
            if (bike) setSelectedBikeId(bike.id);
            loadDashboardData(userId);
          }}
        />
      )}

      {/* Streamlined Interactive Guided Tab Walkthrough */}
      <SpotlightTour
        isOpen={isTourOpen}
        onClose={() => {
          setIsTourOpen(false);
          setActiveTab('overview');
        }}
        userId={userId}
        activeTab={activeTab}
        onTabChange={(tab) => setActiveTab(tab)}
      />
    </div>
  );
}
