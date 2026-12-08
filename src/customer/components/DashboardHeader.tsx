import { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Menu,
  Bell,
  ChevronRight,
  Wrench,
  ShieldCheck,
  CheckCircle2,
  Clock,
  Stamp,
  FileText,
  BookOpen,
  Moon,
  Sun,
  CalendarClock,
  X,
} from '../../components/icons';
import type { ThemePreference } from '../../utils/theme';
import { TabType, ServiceTicket } from '../../types/dashboard';
import { HardcopyRequest } from '../../lib/hardcopyService';
import MotoCareLogo from '../../components/brand/MotoCareLogo';
import { buildRiderNotifications, RiderNotification, RiderNotificationKind } from '../riderNotifications';

/** Icon and color per kind of update */
const NOTIFICATION_LOOK: Record<RiderNotificationKind, { icon: typeof Bell; color: string }> = {
  // Orange = something for the rider to do or see now; grey = for the record
  waiting: { icon: Clock, color: 'text-slate-500 bg-slate-100' },
  booked: { icon: CalendarClock, color: 'text-orange-600 bg-orange-100' },
  in_shop: { icon: Wrench, color: 'text-orange-600 bg-orange-100' },
  ready: { icon: CheckCircle2, color: 'text-orange-600 bg-orange-100' },
  hardcopy: { icon: FileText, color: 'text-slate-500 bg-slate-100' },
  hardcopy_ready: { icon: Stamp, color: 'text-orange-600 bg-orange-100' },
  done: { icon: ShieldCheck, color: 'text-slate-500 bg-slate-100' },
};

/**
 * Which updates pop up at the top of the screen.
 * On sign-in only the most important unread one shows (in this order); a booking the rider
 * just sent ("waiting") never pops up, since they already saw it go through.
 */
const POPUP_ON_SIGN_IN: RiderNotificationKind[] = ['ready', 'hardcopy_ready', 'booked', 'in_shop'];
const POPUP_WHEN_NEW: RiderNotificationKind[] = ['ready', 'hardcopy_ready', 'booked', 'in_shop', 'hardcopy', 'done'];
const POPUP_SECONDS = 7;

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
  /** Desktop sidebar closed: the toolbar area starts further left */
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
  // Phones: where the bell is, so the list drops down right under it (with a small pointer to the bell)
  const [bellSpot, setBellSpot] = useState<{ top: number; pointerRight: number } | null>(null);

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
  // Phones: the list is a bottom sheet outside the header, so taps inside it count as inside too
  const sheetRef = useRef<HTMLDivElement>(null);

  // Updates already shown as a popup in this browser tab (so a refresh does not repeat them)
  const popupKey = `motocare_popup_seen_${userId ?? 'guest'}`;
  const [popupSeen, setPopupSeen] = useState<string[] | null>(() => {
    try {
      const saved = sessionStorage.getItem(popupKey);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [popup, setPopup] = useState<{ id: string; more: number } | null>(null);

  // Close dropdowns on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent | TouchEvent) {
      const target = event.target as Node;
      if (notifRef.current && !notifRef.current.contains(target) && !sheetRef.current?.contains(target)) {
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
  const newList = notificationsList.filter((n) => !readNotifIds.includes(n.id));
  const earlierList = notificationsList.filter((n) => readNotifIds.includes(n.id));

  // Pop up new updates at the top of the screen (worked out while rendering, like the read state above)
  const unseen = notificationsList.filter((n) => !popupSeen?.includes(n.id));
  if (unseen.length > 0) {
    const firstBatch = popupSeen === null; // the rider just signed in or opened the app
    const candidates = unseen
      .filter((n) => !readNotifIds.includes(n.id))
      .filter((n) => (firstBatch ? POPUP_ON_SIGN_IN : POPUP_WHEN_NEW).includes(n.kind));
    if (firstBatch) {
      candidates.sort((x, y) => POPUP_ON_SIGN_IN.indexOf(x.kind) - POPUP_ON_SIGN_IN.indexOf(y.kind));
    }
    setPopupSeen([...(popupSeen ?? []), ...unseen.map((n) => n.id)]);
    if (candidates.length > 0) setPopup({ id: candidates[0].id, more: firstBatch ? 0 : candidates.length - 1 });
  }
  const popupNotif = popup ? notificationsList.find((n) => n.id === popup.id) ?? null : null;

  useEffect(() => {
    if (!popupSeen) return;
    try {
      sessionStorage.setItem(popupKey, JSON.stringify(popupSeen.slice(-100)));
    } catch {
      // ignore
    }
  }, [popupKey, popupSeen]);

  // The popup closes by itself after a few seconds
  useEffect(() => {
    if (!popup) return;
    const timer = setTimeout(() => setPopup(null), POPUP_SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [popup]);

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

  const handleNotificationClick = (notif: RiderNotification) => {
    setPopup(null);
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

  // Title, Mark all as read, and the list (shared by the phone sheet and the desktop dropdown)
  const notificationsPanel = (
    <>
      <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-3 border-b border-slate-100 shrink-0">
        <div className="flex items-center gap-1 min-w-0">
          <h4 className="text-base font-bold text-slate-900">Notifications</h4>
        </div>
        <div className="flex items-center gap-1">
          {hasUnreadNotifications && (
            <button
              type="button"
              onClick={handleMarkAllAsRead}
              className="text-sm font-semibold text-orange-600 hover:text-orange-700 px-2 py-1 rounded-lg cursor-pointer"
            >
              Mark all as read
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        {notificationsList.length === 0 && (
          <div className="py-10 text-center space-y-1">
            <p className="text-sm font-semibold text-slate-700">No updates yet</p>
            <p className="text-sm text-slate-500">Updates about your bookings will show here.</p>
          </div>
        )}
        {newList.length > 0 && <NotificationGroup label="New" items={newList} unread onPick={handleNotificationClick} />}
        {earlierList.length > 0 && (
          <NotificationGroup label="Earlier" items={earlierList} unread={false} onPick={handleNotificationClick} />
        )}
      </div>
    </>
  );

  return (
    <header
      className={`z-30 bg-gradient-to-b from-page from-75% to-page/0 dark:from-page/50 sticky top-0 md:fixed md:top-0 md:right-0 md:bg-none md:pointer-events-none transition-[left] duration-200 print:hidden ${
        isSidebarCollapsed ? 'md:left-[5.5rem]' : 'md:left-[16rem]'
      }`}
    >
      <div className="max-w-7xl mx-auto w-full pt-2.5 pb-2 px-3 sm:pt-4 sm:pb-3 sm:px-6 lg:px-8">
        {/* Phones: full bar with menu and logo. Tablets & desktops: a small floating toolbar on the right */}
        <div
          id="tour-header-bar"
          className="bg-white border border-slate-200/70 rounded-[2rem] px-3.5 sm:px-6 py-2 sm:py-2.5 md:p-1.5 md:w-fit md:ml-auto md:pointer-events-auto card-elevated flex items-center justify-between gap-2 sm:gap-4 relative"
        >
        {/* Left (phones only): menu button and logo; on bigger screens both live in the sidebar */}
        <div className="flex items-center gap-3 md:hidden">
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

          <button type="button" onClick={() => setActiveTab?.('overview')} className="cursor-pointer" aria-label="Go to Dashboard">
            <MotoCareLogo className="h-10 sm:h-12 w-auto text-slate-900" />
          </button>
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

          {/* Notifications: the bell and its list */}
          <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setBellSpot({ top: rect.bottom + 10, pointerRight: window.innerWidth - rect.right + rect.width / 2 - 7 });
                setIsNotificationsOpen((prev) => !prev);
              }}
              className="w-9 h-9 rounded-full bg-slate-50 hover:bg-slate-100 border border-slate-200/80 text-slate-600 hover:text-slate-900 flex items-center justify-center transition cursor-pointer relative"
              title="Notifications"
              aria-label={hasUnreadNotifications ? `Notifications, ${unreadCount} new` : 'Notifications'}
            >
              <Bell className="w-4 h-4" />
              {hasUnreadNotifications && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 inline-flex items-center justify-center rounded-full bg-orange-500 text-white text-[10px] font-bold leading-none tabular-nums ring-2 ring-white pointer-events-none">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            {isNotificationsOpen && (
              <>
                {/* Bigger screens: a dropdown under the bell */}
                <div className="hidden sm:flex absolute right-0 top-full mt-2 w-[400px] max-h-[85dvh] flex-col bg-white border border-slate-200/90 rounded-3xl shadow-2xl z-50 overflow-hidden animate-in fade-in slide-in-from-top-2 duration-150">
                  {notificationsPanel}
                </div>
                {/* Phones: drops down from the bell; the page behind is blurred. Tap outside to close. */}
                {createPortal(
                  // The whole layer counts as "inside", so a tap on the blurred page closes it once
                  // (and doesn't fall through to the bell and open it again)
                  <div ref={sheetRef} className="sm:hidden fixed inset-0 z-50">
                    <div
                      className="absolute inset-0 bg-black/15 backdrop-blur-[1.5px] animate-in fade-in duration-150"
                      onClick={() => setIsNotificationsOpen(false)}
                      aria-hidden="true"
                    />
                    <div
                      style={{ top: bellSpot?.top ?? 72 }}
                      className="absolute inset-x-3 origin-top-right animate-in fade-in zoom-in-95 slide-in-from-top-2 duration-150"
                      role="dialog"
                      aria-label="Notifications"
                    >
                      {/* Small pointer up to the bell */}
                      <span
                        aria-hidden="true"
                        style={{ right: Math.max(12, (bellSpot?.pointerRight ?? 24) - 12) }}
                        className="absolute -top-1.5 w-3.5 h-3.5 rotate-45 bg-white border-l border-t border-slate-200/90"
                      />
                      <div
                        style={{ maxHeight: `calc(100dvh - ${(bellSpot?.top ?? 72) + 16}px)` }}
                        className="relative flex flex-col bg-white border border-slate-200/90 rounded-3xl shadow-[0_12px_40px_-8px_rgba(0,0,0,0.25)] overflow-hidden"
                      >
                        {notificationsPanel}
                      </div>
                    </div>
                  </div>,
                  document.body
                )}
              </>
            )}
          </div>

        </div>
      </div>
      </div>

      {createPortal(
        <NotificationPopup
          notif={popupNotif}
          more={popup?.more ?? 0}
          onOpen={handleNotificationClick}
          onShowAll={() => {
            setPopup(null);
            setIsNotificationsOpen(true);
          }}
          onClose={() => setPopup(null)}
        />,
        document.body
      )}
    </header>
  );
}

/** One section of the list ("New" or "Earlier") */
function NotificationGroup({
  label,
  items,
  unread,
  onPick,
}: {
  label: string;
  items: RiderNotification[];
  unread: boolean;
  onPick: (notif: RiderNotification) => void;
}) {
  return (
    <div className="pb-1">
      <p className="px-2.5 pt-2 pb-1.5 text-base sm:text-sm font-bold text-slate-900">{label}</p>
      <ul className="space-y-0.5">
        {items.map((notif) => {
          const { icon: Icon, color } = NOTIFICATION_LOOK[notif.kind];
          return (
            <li key={notif.id}>
              <button
                type="button"
                onClick={() => onPick(notif)}
                className={`w-full text-left flex items-center gap-3 px-2.5 py-2.5 rounded-xl transition cursor-pointer ${
                  unread ? 'bg-orange-50/70 hover:bg-orange-50' : 'hover:bg-slate-50'
                }`}
              >
                <span className={`w-12 h-12 rounded-full ${color} flex items-center justify-center shrink-0`}>
                  <Icon className="w-5 h-5" />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[15px] sm:text-sm leading-snug text-slate-700">
                    <span className={unread ? 'font-bold text-slate-900' : 'font-semibold text-slate-900'}>{notif.title}</span>
                    {' · '}
                    {notif.desc}
                  </span>
                  <span className={`block text-xs mt-1 ${unread ? 'text-orange-600 font-semibold' : 'text-slate-400'}`}>
                    {notif.meta}
                  </span>
                </span>
                {unread && <span className="w-3 h-3 rounded-full bg-orange-500 shrink-0" aria-label="New" />}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** A new update slides down from the top, like a phone notification. Swipe it up or tap X to close. */
function NotificationPopup({
  notif,
  more,
  onOpen,
  onShowAll,
  onClose,
}: {
  notif: RiderNotification | null;
  more: number;
  onOpen: (notif: RiderNotification) => void;
  onShowAll: () => void;
  onClose: () => void;
}) {
  return (
    <AnimatePresence>
      {notif && (
        <motion.div
          key={notif.id}
          role="status"
          aria-live="polite"
          initial={{ y: -120, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -120, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
          drag="y"
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0.6, bottom: 0.1 }}
          onDragEnd={(_, info) => {
            if (info.offset.y < -40 || info.velocity.y < -400) onClose();
          }}
          className="fixed z-[60] top-3 inset-x-3 sm:inset-x-auto sm:right-6 sm:top-5 sm:w-[380px] print:hidden"
        >
          <div className="bg-white border border-slate-200/90 rounded-2xl shadow-2xl p-3.5 flex items-start gap-3">
            <button
              type="button"
              onClick={() => onOpen(notif)}
              className="flex-1 min-w-0 flex items-start gap-3 text-left cursor-pointer"
            >
              <span className={`w-10 h-10 rounded-xl ${NOTIFICATION_LOOK[notif.kind].color} flex items-center justify-center shrink-0`}>
                {(() => {
                  const Icon = NOTIFICATION_LOOK[notif.kind].icon;
                  return <Icon className="w-5 h-5" />;
                })()}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-bold text-slate-900 leading-snug">{notif.title}</span>
                <span className="block text-[13px] text-slate-600 leading-snug mt-0.5 line-clamp-2">{notif.desc}</span>
                <span className="mt-2 inline-flex items-center gap-0.5 text-xs font-semibold text-orange-600 hover:text-orange-700">
                  {notif.targetTab === 'history' ? 'Open Service History' : 'Open Dashboard'}
                  <ChevronRight className="w-3.5 h-3.5" />
                </span>
              </span>
            </button>
            <div className="flex flex-col items-end gap-2 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="w-7 h-7 -mt-1 -mr-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
              {more > 0 && (
                <button
                  type="button"
                  onClick={onShowAll}
                  className="text-xs font-semibold text-slate-500 hover:text-orange-600 cursor-pointer whitespace-nowrap"
                >
                  +{more} more
                </button>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
