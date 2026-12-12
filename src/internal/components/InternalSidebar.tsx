import {
  BarChart,
  LayoutGrid,
  Inbox,
  MessageSquare,
  Bike,
  Layers,
  Users,
  ShieldCheck,
  Star,
  History,
  Settings,
  SignOutIcon,
  X,
  Calendar,
  Stamp,
  PanelLeft,
  LucideIcon,
} from '../../components/icons';
import { InternalTab, UserRole } from '../types/internal';
import { canAccessTab } from '../utils/permissions';
import MotoCareLogo from '../../components/brand/MotoCareLogo';
import { useLockBodyScroll } from '../../hooks/useLockBodyScroll';

interface InternalSidebarProps {
  activeTab: InternalTab;
  setActiveTab: (tab: InternalTab) => void;
  queueCount: number;
  /** Conversations waiting for a reply from the shop */
  messagesCount: number;
  /** Reviews waiting for approval */
  pendingReviewsCount?: number;
  /** Maintenance record requests not printed yet */
  recordsCount?: number;
  currentRole: UserRole;
  onLogout?: () => void;
  isMobileOpen: boolean;
  onCloseMobile: () => void;
  /** Desktop sidebar closed to icons only (same as the rider portal) */
  isCollapsed: boolean;
  onToggleCollapsed: () => void;
}

interface NavItem {
  id: InternalTab;
  label: string;
  icon: LucideIcon;
  badge?: number | string;
  /** 'alert' = needs attention (orange), 'info' = just a count (gray) */
  badgeTone?: 'alert' | 'info';
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const SETTINGS_ITEM: NavItem = { id: 'settings', label: 'Settings', icon: Settings };

/** Name shown beside an icon when the sidebar is closed (same as the rider portal) */
function Tooltip({ label }: { label: string }) {
  return (
    <span className="hidden group-hover:block absolute left-full ml-3 px-2.5 py-1 bg-slate-900 text-white text-[11px] font-medium rounded-lg whitespace-nowrap shadow-md z-50 pointer-events-none">
      {label}
    </span>
  );
}

function Badge({ item }: { item: NavItem }) {
  if (item.badge === undefined) return null;
  return (
    <span
      className={`min-w-[22px] px-1.5 rounded-full text-[11px] font-semibold leading-5 text-center tabular-nums shrink-0 ${
        item.badgeTone === 'alert' ? 'bg-orange-500 text-white' : 'bg-slate-100 text-slate-600'
      }`}
    >
      {item.badge}
    </span>
  );
}

/** One desktop row: icon tile + label + badge, or the icon only when the sidebar is closed */
function NavButton({
  item,
  isActive,
  collapsed,
  onSelect,
}: {
  item: NavItem;
  isActive: boolean;
  collapsed: boolean;
  onSelect: (tab: InternalTab) => void;
}) {
  const Icon = item.icon;
  // Closed: the count moves into the tooltip, and things that need attention keep a small number on the icon
  const tooltip = item.badge !== undefined ? `${item.label} · ${item.badge}` : item.label;

  return (
    <button
      type="button"
      onClick={() => onSelect(item.id)}
      aria-current={isActive ? 'page' : undefined}
      aria-label={collapsed ? tooltip : undefined}
      className={`group relative w-full h-10 rounded-xl flex items-center gap-2 transition-colors duration-150 cursor-pointer ${
        collapsed ? 'justify-center' : 'justify-between pl-1.5 pr-2.5'
      } ${isActive ? 'bg-orange-50 text-orange-700' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-500/[0.07]'}`}
    >
      <span className="flex items-center gap-3 min-w-0">
        <span
          className={`relative w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 transition-colors ${
            isActive
              ? 'bg-orange-500 text-white shadow-sm shadow-orange-500/30'
              : 'bg-slate-100 text-slate-500 group-hover:bg-orange-50 group-hover:text-orange-500'
          }`}
        >
          <Icon className="w-[18px] h-[18px]" />
          {collapsed && item.badgeTone === 'alert' && item.badge !== undefined && (
            <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-orange-500 text-white text-[10px] font-semibold leading-[18px] text-center tabular-nums ring-2 ring-white">
              {item.badge}
            </span>
          )}
        </span>
        {!collapsed && <span className={`text-sm truncate ${isActive ? 'font-semibold' : 'font-medium'}`}>{item.label}</span>}
      </span>
      {!collapsed && <Badge item={item} />}
      {collapsed && <Tooltip label={tooltip} />}
    </button>
  );
}

/** Phone drawer row, same look as the rider menu: icon tile and label */
function DrawerButton({ item, isActive, onSelect }: { item: NavItem; isActive: boolean; onSelect: (tab: InternalTab) => void }) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      onClick={() => onSelect(item.id)}
      aria-current={isActive ? 'page' : undefined}
      className={`w-full px-2.5 py-2 rounded-xl flex items-center gap-3 transition cursor-pointer text-left ${
        isActive ? 'bg-orange-50' : 'hover:bg-slate-50'
      }`}
    >
      <span
        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition ${
          isActive ? 'bg-orange-500 text-white shadow-md shadow-orange-500/25' : 'bg-slate-100 text-slate-500'
        }`}
      >
        <Icon className="w-[18px] h-[18px]" />
      </span>
      <span className={`min-w-0 flex-1 truncate text-sm font-semibold ${isActive ? 'text-orange-700' : 'text-slate-900'}`}>
        {item.label}
      </span>
      <Badge item={item} />
    </button>
  );
}

export default function InternalSidebar({
  activeTab,
  setActiveTab,
  queueCount,
  messagesCount,
  pendingReviewsCount = 0,
  recordsCount = 0,
  currentRole,
  onLogout,
  isMobileOpen,
  onCloseMobile,
  isCollapsed,
  onToggleCollapsed,
}: InternalSidebarProps) {
  // The page behind the phone drawer stays still
  useLockBodyScroll(isMobileOpen);
  // Badges only for things that need attention (or quick capacity info)
  const allGroups: NavGroup[] = [
    {
      title: 'Daily work',
      items: [
        // Home tab for owner and staff
        { id: 'dashboard', label: 'Dashboard', icon: LayoutGrid },
        {
          id: 'queue',
          label: 'Queue',
          icon: Inbox,
          badge: queueCount > 0 ? queueCount : undefined,
          badgeTone: 'alert',
        },
        { id: 'calendar', label: 'Calendar', icon: Calendar },
        {
          id: 'messages',
          label: 'Messages',
          icon: MessageSquare,
          badge: messagesCount > 0 ? messagesCount : undefined,
          badgeTone: 'alert',
        },
        {
          id: 'reviews',
          label: 'Reviews',
          icon: Star,
          badge: pendingReviewsCount > 0 ? pendingReviewsCount : undefined,
          badgeTone: 'alert',
        },
        // Same name as the Records button in the header
        {
          id: 'records',
          label: 'Records',
          icon: Stamp,
          badge: recordsCount > 0 ? recordsCount : undefined,
          badgeTone: 'alert',
        },
      ],
    },
    {
      title: 'Records',
      items: [
        { id: 'history', label: 'History', icon: History },
        { id: 'fleet', label: 'Vehicles', icon: Bike },
        { id: 'services', label: 'Services', icon: Layers },
      ],
    },
    {
      title: 'Owner',
      items: [
        { id: 'reports', label: 'Reports', icon: BarChart },
        { id: 'staff', label: 'Team', icon: Users },
        { id: 'audit', label: 'Activity Logs', icon: ShieldCheck },
      ],
    },
  ];
  const groups = allGroups
    .map((group) => ({ ...group, items: group.items.filter((item) => canAccessTab(currentRole, item.id)) }))
    .filter((group) => group.items.length > 0);
  const canOpenSettings = canAccessTab(currentRole, 'settings');

  const homeTab: InternalTab = 'dashboard';
  const consoleName = currentRole === 'admin' ? 'Owner console' : 'Staff console';

  const selectFromDrawer = (tab: InternalTab) => {
    setActiveTab(tab);
    onCloseMobile();
  };

  return (
    <>
      {/* 1. DESKTOP SIDEBAR: same as the rider portal; can be closed to icons only */}
      <aside
        className={`hidden lg:flex fixed left-4 top-4 bottom-4 z-40 p-3 bg-white border border-slate-200/70 rounded-[1.75rem] card-elevated flex-col transition-[width] duration-200 print:hidden ${
          isCollapsed ? 'w-[4.5rem]' : 'w-60'
        }`}
      >
        <div className="flex flex-col gap-4 w-full min-h-0">
          {/* Brand + close/open button */}
          <div
            className={`flex items-center pb-3 border-b border-slate-100 ${
              isCollapsed ? 'justify-center' : 'justify-between gap-2 px-1 pt-1'
            }`}
          >
            {!isCollapsed && (
              <button type="button" onClick={() => setActiveTab(homeTab)} className="text-left cursor-pointer min-w-0">
                <MotoCareLogo className="h-10 [@media(min-height:780px)]:h-12 w-auto text-slate-900" />
                <span className="mt-1.5 inline-block px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 text-[11px] font-semibold">
                  {consoleName}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={onToggleCollapsed}
              className="group relative w-9 h-9 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center shrink-0 transition cursor-pointer"
              aria-label={isCollapsed ? 'Open sidebar' : 'Close sidebar'}
              aria-expanded={!isCollapsed}
            >
              <PanelLeft className="w-5 h-5" />
              {isCollapsed && <Tooltip label="Open sidebar" />}
            </button>
          </div>

          <nav
            className={`flex flex-col gap-1.5 [@media(min-height:780px)]:gap-3 [@media(min-height:860px)]:gap-5 w-full min-h-0 ${
              isCollapsed ? '' : 'overflow-y-auto no-scrollbar'
            }`}
            aria-label="Pages"
          >
            {groups.map((group, i) => (
              <div key={group.title} className="space-y-0.5">
                {isCollapsed ? (
                  // Closed: a thin line between groups instead of the title
                  i > 0 && <div className="mx-2 mb-1.5 border-t border-slate-100" aria-hidden="true" />
                ) : (
                  <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{group.title}</p>
                )}
                {group.items.map((item) => (
                  <NavButton key={item.id} item={item} isActive={activeTab === item.id} collapsed={isCollapsed} onSelect={setActiveTab} />
                ))}
              </div>
            ))}
          </nav>
        </div>

        {/* Settings & sign out at the bottom, like the rider portal */}
        <div className="mt-auto pt-3 border-t border-slate-100 shrink-0 space-y-0.5">
          {canOpenSettings && (
            <NavButton item={SETTINGS_ITEM} isActive={activeTab === 'settings'} collapsed={isCollapsed} onSelect={setActiveTab} />
          )}
          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              aria-label={isCollapsed ? 'Sign out' : undefined}
              className={`group relative w-full h-10 rounded-xl flex items-center gap-3 text-sm font-medium text-slate-600 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer ${
                isCollapsed ? 'justify-center' : 'pl-1.5 pr-2.5'
              }`}
            >
              <span className="w-8 h-8 rounded-[10px] bg-slate-100 text-slate-500 group-hover:bg-rose-100 group-hover:text-rose-600 flex items-center justify-center shrink-0 transition-colors">
                <SignOutIcon className="w-[18px] h-[18px]" />
              </span>
              {!isCollapsed && 'Sign out'}
              {isCollapsed && <Tooltip label="Sign out" />}
            </button>
          )}
        </div>
      </aside>

      {/* 2. PHONE / TABLET DRAWER (same design as the rider menu) */}
      {isMobileOpen && (
        <div
          onClick={onCloseMobile}
          className="fixed inset-0 bg-slate-900/60 z-50 lg:hidden transition-opacity duration-300"
        />
      )}
      <div
        className={`fixed inset-y-0 left-0 z-50 w-72 sm:w-80 max-w-[85vw] h-[100dvh] bg-page rounded-r-[1.75rem] shadow-2xl flex flex-col overflow-hidden transition-transform duration-300 ease-in-out lg:hidden overscroll-contain ${
          isMobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        aria-hidden={!isMobileOpen}
        inert={!isMobileOpen}
      >
        {/* Soft orange fade, same as the rider menu */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-32 -right-32 w-[24rem] h-[24rem] rounded-full bg-[radial-gradient(circle,rgba(249,115,22,0.13)_0%,rgba(249,115,22,0)_65%)]"
        />

        <div className="relative flex-1 flex flex-col gap-4 p-4 overflow-y-auto no-scrollbar">
          {/* Brand + close (same as the rider menu) */}
          <div className="flex items-center justify-between shrink-0">
            <button type="button" onClick={() => selectFromDrawer(homeTab)} className="text-left cursor-pointer">
              <MotoCareLogo className="h-12 w-auto text-slate-900" />
              <span className="text-[11px] text-slate-400 block leading-tight mt-0.5">{consoleName}</span>
            </button>
            <button
              type="button"
              onClick={onCloseMobile}
              className="w-9 h-9 rounded-full bg-white border border-slate-200/70 text-slate-500 hover:text-slate-800 flex items-center justify-center transition cursor-pointer"
              aria-label="Close menu"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* One card per group */}
          {groups.map((group) => (
            <div key={group.title} className="shrink-0">
              <p className="px-3 pb-1.5 text-xs font-medium text-slate-400">{group.title}</p>
              <nav className="bg-white rounded-2xl border border-slate-200/70 p-1.5">
                {group.items.map((item) => (
                  <DrawerButton key={item.id} item={item} isActive={activeTab === item.id} onSelect={selectFromDrawer} />
                ))}
              </nav>
            </div>
          ))}
        </div>

        {/* Settings & sign out side by side, same as the rider menu */}
        {(canOpenSettings || onLogout) && (
          <div className={`relative shrink-0 p-4 pt-3 border-t border-slate-200/70 grid gap-2 ${canOpenSettings && onLogout ? 'grid-cols-2' : ''}`}>
            {canOpenSettings && (
              <button
                type="button"
                onClick={() => selectFromDrawer('settings')}
                aria-current={activeTab === 'settings' ? 'page' : undefined}
                className={`h-11 rounded-full border text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
                  activeTab === 'settings'
                    ? 'bg-orange-50 border-orange-200 text-orange-700'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Settings className="w-4 h-4 shrink-0" />
                Settings
              </button>
            )}
            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="h-11 rounded-full border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <SignOutIcon className="w-4 h-4 shrink-0" />
                Sign out
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}
