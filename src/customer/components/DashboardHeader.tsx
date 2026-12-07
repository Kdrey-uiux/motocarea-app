import { useState, useRef, useEffect } from 'react';
import {
  Menu,
  Bell,
  Wrench,
  ShieldCheck,
  CheckCircle2,
  Clock,
  Stamp,
  FileText,
  BookOpen,
  CheckCheck,
  Moon,
  Sun,
  CalendarClock
} from '../../components/icons';
import type { ThemePreference } from '../../utils/theme';
import { TabType, ServiceTicket } from '../../types/dashboard';
import { HardcopyRequest } from '../../lib/hardcopyService';
import MotoCareLogo from '../../components/brand/MotoCareLogo';
import { useShopInfo } from '../../utils/shopInfo';
import { buildRiderNotifications, RiderNotificationKind } from '../riderNotifications';

/** Icon and color per kind of update; "highlight" marks the ones the rider should act on */
const NOTIFICATION_LOOK: Record<RiderNotificationKind, { icon: typeof Bell; color: string; highlight: boolean }> = {
  waiting: { icon: Clock, color: 'text-amber-700 bg-amber-100', highlight: false },
  booked: { icon: CalendarClock, color: 'text-orange-600 bg-orange-50', highlight: false },
  in_shop: { icon: Wrench, color: 'text-orange-600 bg-orange-50', highlight: false },
  ready: { icon: CheckCircle2, color: 'text-emerald-700 bg-emerald-100', highlight: true },
  hardcopy: { icon: FileText, color: 'text-amber-700 bg-amber-100', highlight: false },
  hardcopy_ready: { icon: Stamp, color: 'text-emerald-700 bg-emerald-100', highlight: true },
  done: { icon: ShieldCheck, color: 'text-blue-600 bg-blue-50', highlight: false },
};

interface DashboardHeaderProps {
  userId?: string | null;
  setActiveTab?: (tab: TabType) => void;
  activeTickets: ServiceTicket[];
  serviceHistory?: ServiceTicket[];
  hardcopyRequests?: HardcopyRequest[];
  /** Phones: opens the menu (pages, profile, settings, sign out) */
  onToggleMobileMenu: () => void;
  onOpenTutorial?: () => void;
  themePreference?: ThemePreference;
  /** Whether dark is showing right now (for the quick moon/sun toggle) */
  isDarkTheme?: boolean;
  onChangeTheme?: (preference: ThemePreference) => void;
  /** Desktop sidebar closed: the bar starts further left and shows the logo */
  isSidebarCollapsed?: boolean;
}

export default function DashboardHeader({
  userId,
  setActiveTab,
  activeTickets,
  serviceHistory = [],
  hardcopyRequests = [],
  onToggleMobileMenu,
  onOpenTutorial,
  isDarkTheme = false,
  onChangeTheme,
  isSidebarCollapsed = false,
}: DashboardHeaderProps) {
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const shop = useShopInfo();
  const today = new Date();
  // The shop is closed on Sundays (same rule as workshop capacity)
  const isClosedToday = today.getDay() === 0;

  // Persistent read tracking keyed by authenticated user ID
  const storageKey = userId ? `motocare_read_notifs_${userId}` : 'motocare_read_notifs_guest';
  const [readNotifIds, setReadNotifIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // Re-sync read state whenever account / userId changes (adjusted during render)
  const [loadedStorageKey, setLoadedStorageKey] = useState(storageKey);
  if (loadedStorageKey !== storageKey) {
    setLoadedStorageKey(storageKey);
    try {
      const saved = localStorage.getItem(storageKey);
      setReadNotifIds(saved ? JSON.parse(saved) : []);
    } catch {
      setReadNotifIds([]);
    }
  }

  const notifRef = useRef<HTMLDivElement>(null);

  // Close dropdowns on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent | TouchEvent) {
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) {
        setIsNotificationsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, []);

  // Only real updates from the rider's own bookings and requests (see riderNotifications.ts)
  const notificationsList = buildRiderNotifications(activeTickets, serviceHistory, hardcopyRequests);

  // Calculate unread count strictly based on persistent read notification IDs
  const unreadCount = notificationsList.filter((notif) => !readNotifIds.includes(notif.id)).length;
  const hasUnreadNotifications = unreadCount > 0;

  const handleMarkAllAsRead = () => {
    const allIds = notificationsList.map((n) => n.id);
    const merged = Array.from(new Set([...readNotifIds, ...allIds]));
    setReadNotifIds(merged);
    try {
      localStorage.setItem(storageKey, JSON.stringify(merged));
    } catch (e) {
      console.error('Failed to save read notifications:', e);
    }
  };

  const handleNotificationClick = (notif: typeof notificationsList[0]) => {
    if (!readNotifIds.includes(notif.id)) {
      const merged = Array.from(new Set([...readNotifIds, notif.id]));
      setReadNotifIds(merged);
      try {
        localStorage.setItem(storageKey, JSON.stringify(merged));
      } catch (e) {
        console.error('Failed to save read notification:', e);
      }
    }
    if (notif.targetTab && setActiveTab) {
      setActiveTab(notif.targetTab);
      setIsNotificationsOpen(false);
    }
  };

  return (
    <header
      className={`z-30 bg-gradient-to-b from-page from-75% to-page/0 dark:from-page/50 sticky top-0 md:fixed md:top-0 md:right-0 transition-[left] duration-200 print:hidden ${
        isSidebarCollapsed ? 'md:left-[5.5rem]' : 'md:left-[16rem]'
      }`}
    >
      <div className="max-w-7xl mx-auto w-full pt-2.5 pb-2 px-3 sm:pt-4 sm:pb-3 sm:px-6 lg:px-8">
        <div id="tour-header-bar" className="bg-white border border-slate-200/70 rounded-[2rem] px-3.5 sm:px-6 py-2 sm:py-2.5 card-elevated flex items-center justify-between gap-2 sm:gap-4 relative">
        {/* Left: menu button (phones) and logo */}
        <div className="flex items-center gap-3">
          <button
            id="tour-menu-button"
            type="button"
            onClick={onToggleMobileMenu}
            className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition cursor-pointer md:hidden"
            aria-label="Open menu"
            title="Menu"
          >
            <Menu className="w-5 h-5" />
          </button>

          {/* One logo on screen: here on phones and when the sidebar is closed, otherwise in the sidebar */}
          <button
            type="button"
            onClick={() => setActiveTab?.('overview')}
            className={`cursor-pointer ${isSidebarCollapsed ? '' : 'md:hidden'}`}
            aria-label="Go to Dashboard"
          >
            <MotoCareLogo className="h-10 sm:h-12 w-auto text-slate-900" />
          </button>

          {/* Desktop: today's date and whether the shop is open (fills the bar with something useful) */}
          <div className={`hidden md:flex items-center gap-3 min-w-0 ${isSidebarCollapsed ? 'pl-3 border-l border-slate-200/80' : 'pl-1'}`}>
            <span className="w-10 h-10 rounded-2xl bg-orange-50 text-orange-600 flex flex-col items-center justify-center shrink-0 leading-none">
              <span className="text-[9px] font-bold uppercase tracking-wide">{today.toLocaleDateString('en-US', { month: 'short' })}</span>
              <span className="text-base font-extrabold">{today.getDate()}</span>
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-slate-900 truncate">
                {today.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
              </span>
              <span className="flex items-center gap-1.5 text-xs text-slate-500 truncate">
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${isClosedToday ? 'bg-slate-400' : 'bg-emerald-500'}`} />
                {isClosedToday ? 'Shop closed today' : `Shop open today · ${shop.openHours}`}
              </span>
            </span>
          </div>
        </div>

        {/* Right: theme, guide, notifications (pages and account live in the sidebar / phone menu) */}
        <div className="flex items-center gap-1.5 sm:gap-3">
          {/* Phones: one round button that flips light / dark */}
          {onChangeTheme && (
            <button
              type="button"
              onClick={() => onChangeTheme(isDarkTheme ? 'light' : 'dark')}
              className="sm:hidden w-9 h-9 rounded-full bg-slate-50 hover:bg-slate-100 border border-slate-200/80 text-slate-600 flex items-center justify-center transition cursor-pointer"
              aria-label={isDarkTheme ? 'Switch to light mode' : 'Switch to dark mode'}
              title={isDarkTheme ? 'Light mode' : 'Dark mode'}
            >
              {isDarkTheme ? <Sun className="w-4 h-4 text-orange-500" /> : <Moon className="w-4 h-4" />}
            </button>
          )}

          {/* Quick light / dark toggle (System lives in Settings) */}
          {onChangeTheme && (
            <div className="hidden sm:flex items-center h-9 p-0.5 rounded-full bg-slate-100 border border-slate-200" role="radiogroup" aria-label="Appearance">
              {([
                { id: 'dark', label: 'Dark', icon: Moon, active: isDarkTheme },
                { id: 'light', label: 'Light', icon: Sun, active: !isDarkTheme },
              ] as const).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={option.active}
                  aria-label={option.label}
                  title={`${option.label} mode`}
                  onClick={() => onChangeTheme(option.id)}
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer ${
                    option.active ? 'bg-white text-orange-500 shadow-sm' : 'text-slate-400 hover:text-slate-700'
                  }`}
                >
                  <option.icon className="w-4 h-4" />
                </button>
              ))}
            </div>
          )}

          {/* Quick Tutorial Launch Button */}
          {onOpenTutorial && (
            <button
              id="tour-user-guide"
              type="button"
              onClick={onOpenTutorial}
              className="h-9 w-9 sm:w-auto sm:px-3.5 rounded-full bg-slate-50 hover:bg-slate-100 border border-slate-200/80 text-slate-700 hover:text-slate-900 text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer active:scale-95"
              title="User guide"
              aria-label="User guide"
            >
              <BookOpen className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Guide</span>
            </button>
          )}

          {/* Functional Notification Dropdown */}
          <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={() => setIsNotificationsOpen((prev) => !prev)}
              className="w-9 h-9 rounded-full bg-slate-50 hover:bg-slate-100 border border-slate-200/80 text-slate-600 hover:text-slate-900 flex items-center justify-center transition cursor-pointer relative"
              title="Notifications"
            >
              <Bell className="w-4 h-4" />
              {hasUnreadNotifications && (
                <span className="absolute top-0 right-0 w-2.5 h-2.5 rounded-full bg-orange-500 border-2 border-white animate-pulse" />
              )}
            </button>

            {/* Notification Popover Dropdown */}
            {isNotificationsOpen && (
              <>
                {/* Mobile Backdrop (Transparent click-catcher, does not darken top header) */}
                <div
                  className="fixed inset-0 z-40 sm:hidden"
                  onClick={() => setIsNotificationsOpen(false)}
                />
                <div className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 w-auto sm:w-96 max-h-[82vh] flex flex-col bg-white border border-slate-200/90 rounded-2xl sm:rounded-[1.75rem] shadow-2xl sm:shadow-xl z-50 p-4 space-y-3 animate-in fade-in zoom-in-95 duration-150">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                    <div className="flex items-center gap-1.5">
                      <h4 className="text-xs font-bold text-slate-900">Notifications</h4>
                      {hasUnreadNotifications ? (
                        <span className="px-1.5 py-0.5 rounded-full bg-orange-100 text-orange-700 text-[10px] font-bold">
                          {unreadCount} New
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-400 font-medium flex items-center gap-1">
                          <CheckCheck className="w-3 h-3 text-emerald-500" /> All caught up
                        </span>
                      )}
                    </div>
                    {hasUnreadNotifications && (
                      <button
                        type="button"
                        onClick={handleMarkAllAsRead}
                        className="text-xs font-semibold text-orange-600 hover:text-orange-700 cursor-pointer transition active:scale-95 py-1.5"
                      >
                        Mark all as read
                      </button>
                    )}
                  </div>

                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {notificationsList.length === 0 && (
                      <p className="py-6 text-center text-xs text-slate-500">No updates yet. Book a service to see it here.</p>
                    )}
                    {notificationsList.map((notif) => {
                      const { icon: Icon, color, highlight } = NOTIFICATION_LOOK[notif.kind];
                      const isUnread = !readNotifIds.includes(notif.id);
                      return (
                        <div
                          key={notif.id}
                          onClick={() => handleNotificationClick(notif)}
                          className={`p-3 rounded-2xl border transition text-xs space-y-1 cursor-pointer ${
                            isUnread
                              ? highlight
                                ? 'bg-emerald-50/70 border-emerald-300 shadow-2xs'
                                : 'bg-white border-orange-200 shadow-2xs hover:border-orange-300'
                              : 'bg-slate-50/50 border-slate-100/90 text-slate-500 opacity-75 hover:opacity-100 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <div className={`p-1.5 rounded-xl ${color} shrink-0 mt-0.5`}>
                              <Icon className="w-4 h-4" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <span className={`block truncate ${isUnread ? 'font-bold text-slate-900' : 'font-semibold text-slate-700'}`}>
                                  {notif.title}
                                </span>
                                {isUnread && (
                                  <span className="w-2 h-2 rounded-full bg-orange-500 shrink-0" title="Unread" />
                                )}
                              </div>
                              <p className="text-xs text-slate-600 leading-snug mt-0.5">
                                {notif.desc}
                              </p>
                              <span className="text-[11px] text-slate-400 block mt-1">
                                {notif.meta}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
              </div>
            </>
          )}
        </div>

        </div>
      </div>
      </div>
    </header>
  );
}
