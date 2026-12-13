import { useState, useRef, useEffect } from 'react';
import { Menu, Bell, Stamp, Sun, Moon, CalendarClock, MessageSquare, Phone } from '../../components/icons';
import { NotificationAlert, InternalTab } from '../types/internal';
import MotoCareLogo from '../../components/brand/MotoCareLogo';

interface InternalHeaderProps {
  onToggleMobileMenu: () => void;
  setActiveTab?: (tab: InternalTab) => void;
  notifications?: NotificationAlert[];
  onMarkNotificationRead?: (id: string) => void;
  onClearNotifications?: () => void;
  onMarkAllNotificationsRead?: () => void;
  pendingHardcopyCount?: number;
  onOpenHardcopyModal?: () => void;
  /** Whether dark is showing right now (for the quick moon/sun toggle) */
  isDarkTheme?: boolean;
  onChangeTheme?: (preference: 'light' | 'dark') => void;
  /** Desktop sidebar closed: the toolbar area starts further left */
  isSidebarCollapsed?: boolean;
}

/**
 * The console's top bar, same as the rider portal: on phones a full bar with the menu and logo;
 * on desktops a small floating toolbar on the right. Pages, Settings and Sign out live in the
 * sidebar, and the page title sits at the top of the page itself.
 */
export default function InternalHeader({
  onToggleMobileMenu,
  setActiveTab,
  notifications = [],
  onMarkNotificationRead,
  onClearNotifications,
  onMarkAllNotificationsRead,
  pendingHardcopyCount = 0,
  onOpenHardcopyModal,
  isDarkTheme = false,
  onChangeTheme,
  isSidebarCollapsed = false,
}: InternalHeaderProps) {
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;

  // Tapping one marks it read and opens where it points
  const openNotification = (notif: NotificationAlert) => {
    if (!notif.read) onMarkNotificationRead?.(notif.id);
    if (notif.targetTab) {
      setActiveTab?.(notif.targetTab);
      setIsNotifOpen(false);
    }
  };

  // Close the notifications on an outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent | TouchEvent) {
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) {
        setIsNotifOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, []);

  return (
    <header
      className={`z-30 bg-gradient-to-b from-page from-75% to-page/0 dark:from-page/50 sticky top-0 lg:fixed lg:top-0 lg:right-0 lg:bg-none lg:pointer-events-none transition-[left] duration-200 print:hidden ${
        isSidebarCollapsed ? 'lg:left-[5.5rem]' : 'lg:left-[17rem]'
      }`}
    >
      <div className="max-w-7xl mx-auto w-full pt-2.5 pb-2 px-3 sm:pt-4 sm:pb-3 sm:px-6 lg:px-8">
        {/* Phones: full bar with menu and logo. Desktops: a small floating toolbar on the right */}
        <div className="bg-white border border-slate-200/70 rounded-[2rem] px-3.5 sm:px-6 py-2 sm:py-2.5 lg:p-1.5 lg:w-fit lg:ml-auto lg:pointer-events-auto card-elevated flex items-center justify-between gap-2 sm:gap-4 relative">
          {/* Left (phones and tablets): menu button and logo; on desktops both live in the sidebar */}
          <div className="flex items-center gap-3 lg:hidden">
            <button
              type="button"
              onClick={onToggleMobileMenu}
              className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition cursor-pointer"
              aria-label="Open menu"
              title="Menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button type="button" onClick={() => setActiveTab?.('dashboard')} className="cursor-pointer" aria-label="Go to Dashboard">
              <MotoCareLogo className="h-10 sm:h-12 w-auto text-slate-900" />
            </button>
          </div>

          {/* Right: hardcopies, theme, notifications */}
          <div className="flex items-center gap-1.5 sm:gap-3">
          {/* Hardcopy Certified Requests Quick Pill */}
          {typeof onOpenHardcopyModal === 'function' && (
            <button
              type="button"
              onClick={onOpenHardcopyModal}
              className={`relative h-9 w-9 sm:w-auto sm:px-3 rounded-full border text-sm font-medium transition flex items-center justify-center gap-1.5 cursor-pointer ${
                pendingHardcopyCount > 0
                  ? 'bg-orange-50 hover:bg-orange-100 border-orange-200 text-orange-800'
                  : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
              }`}
              title="Riders asking for a verified maintenance record"
            >
              <Stamp className="w-4 h-4 text-orange-500" />
              <span className="hidden sm:inline">Records</span>
              {/* Count: a corner badge on phones, inline from tablet up */}
              {pendingHardcopyCount > 0 && (
                <span className="absolute -top-1 -right-1 sm:static min-w-[18px] sm:min-w-[20px] h-[18px] sm:h-5 px-1 sm:px-1.5 rounded-full bg-orange-500 border-2 border-white sm:border-0 text-white text-[10px] sm:text-[11px] font-semibold leading-[14px] sm:leading-5 text-center">
                  {pendingHardcopyCount}
                </span>
              )}
            </button>
          )}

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

          {/* Quick light / dark toggle; System lives in Settings */}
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

          {/* Notification Bell */}
          <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={() => {
                setIsNotifOpen((prev) => !prev);
              }}
              className="w-9 h-9 rounded-full bg-slate-50 hover:bg-slate-100 border border-slate-200/80 text-slate-600 hover:text-slate-900 flex items-center justify-center transition cursor-pointer relative"
              title="Notifications"
              aria-label="View notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-orange-500 border-2 border-white text-white text-[10px] font-semibold flex items-center justify-center">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            {/* Notifications: same look as the rider portal */}
            {isNotifOpen && (
              <div className="absolute right-0 mt-2 w-[22rem] max-w-[calc(100vw-1.5rem)] bg-white border border-slate-200/90 rounded-2xl sm:rounded-[1.5rem] shadow-xl z-50 overflow-hidden animate-in fade-in zoom-in-95">
                <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-3 border-b border-slate-100">
                  <h4 className="text-base font-bold text-slate-900">Notifications</h4>
                  <div className="flex items-center gap-1">
                    {unreadCount > 0 && onMarkAllNotificationsRead && (
                      <button
                        type="button"
                        onClick={onMarkAllNotificationsRead}
                        className="text-sm font-semibold text-orange-600 hover:text-orange-700 px-2 py-1 rounded-lg cursor-pointer"
                      >
                        Mark all as read
                      </button>
                    )}
                    {unreadCount === 0 && notifications.length > 0 && onClearNotifications && (
                      <button
                        type="button"
                        onClick={onClearNotifications}
                        className="text-sm font-semibold text-slate-500 hover:text-slate-800 px-2 py-1 rounded-lg cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <div className="max-h-[22rem] overflow-y-auto p-2">
                  {notifications.length === 0 ? (
                    <div className="py-10 px-4 text-center space-y-1">
                      <p className="text-sm font-semibold text-slate-700">No notifications yet</p>
                      <p className="text-sm text-slate-500">New tickets, rider messages and requests show up here while the console is open.</p>
                    </div>
                  ) : (
                    <ul className="space-y-0.5">
                      {notifications.map((notif) => {
                        const Icon =
                          notif.type === 'chat'
                            ? MessageSquare
                            : notif.type === 'record'
                            ? Stamp
                            : notif.type === 'phone'
                            ? Phone
                            : notif.type === 'ticket'
                            ? CalendarClock
                            : Bell;
                        const unread = !notif.read;
                        return (
                          <li key={notif.id}>
                            <button
                              type="button"
                              onClick={() => openNotification(notif)}
                              className={`w-full text-left flex items-center gap-3 px-2.5 py-2.5 rounded-xl transition cursor-pointer ${
                                unread ? 'bg-orange-50/70 hover:bg-orange-50' : 'hover:bg-slate-50'
                              }`}
                            >
                              <span
                                className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                                  unread ? 'text-orange-600 bg-orange-100' : 'text-slate-500 bg-slate-100'
                                }`}
                              >
                                <Icon className="w-[18px] h-[18px]" />
                              </span>
                              <span className="flex-1 min-w-0">
                                <span className="block text-sm leading-snug text-slate-700 line-clamp-2">
                                  <span className={unread ? 'font-bold text-slate-900' : 'font-semibold text-slate-900'}>{notif.title}</span>
                                  {' · '}
                                  {notif.message}
                                </span>
                                <span className={`block text-xs mt-0.5 ${unread ? 'text-orange-600 font-semibold' : 'text-slate-400'}`}>
                                  {new Date(notif.timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                                </span>
                              </span>
                              {unread && <span className="w-2.5 h-2.5 rounded-full bg-orange-500 shrink-0" aria-label="New" />}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
          </div>
        </div>
      </div>
    </header>
  );
}
