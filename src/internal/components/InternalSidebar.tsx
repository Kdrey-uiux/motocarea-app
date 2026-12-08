import {
  BarChart,
  LayoutGrid,
  Inbox,
  Wrench,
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
  LucideIcon,
} from '../../components/icons';
import { InternalTab, UserRole } from '../types/internal';
import { canAccessTab } from '../utils/permissions';
import { useBayCount } from '../../utils/workshopBays';
import MotoCareLogo from '../../components/brand/MotoCareLogo';
import { useLockBodyScroll } from '../../hooks/useLockBodyScroll';

interface InternalSidebarProps {
  activeTab: InternalTab;
  setActiveTab: (tab: InternalTab) => void;
  queueCount: number;
  occupiedBaysCount: number;
  /** Conversations waiting for a reply from the shop */
  messagesCount: number;
  /** Reviews waiting for approval */
  pendingReviewsCount?: number;
  currentRole: UserRole;
  onLogout?: () => void;
  isMobileOpen: boolean;
  onCloseMobile: () => void;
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

function NavButton({
  item,
  isActive,
  onSelect,
}: {
  item: NavItem;
  isActive: boolean;
  onSelect: (tab: InternalTab) => void;
}) {
  const Icon = item.icon;

  return (
    <button
      type="button"
      onClick={() => onSelect(item.id)}
      aria-current={isActive ? 'page' : undefined}
      className={`group relative w-full h-10 pl-1.5 pr-2.5 rounded-xl flex items-center justify-between gap-2 transition-colors duration-150 cursor-pointer ${
        isActive ? 'bg-orange-50 text-orange-700' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-500/[0.07]'
      }`}
    >
      {/* iOS Settings style: the filled icon sits in a small rounded tile (orange when active) */}
      <span className="flex items-center gap-3 min-w-0">
        <span
          className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 transition-colors ${
            isActive
              ? 'bg-orange-500 text-white shadow-sm shadow-orange-500/30'
              : 'bg-slate-100 text-slate-500 group-hover:bg-orange-50 group-hover:text-orange-500'
          }`}
        >
          <Icon className="w-[18px] h-[18px]" />
        </span>
        <span className={`text-sm truncate ${isActive ? 'font-semibold' : 'font-medium'}`}>{item.label}</span>
      </span>
      <Badge item={item} />
    </button>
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
  occupiedBaysCount,
  messagesCount,
  pendingReviewsCount = 0,
  currentRole,
  onLogout,
  isMobileOpen,
  onCloseMobile,
}: InternalSidebarProps) {
  const bayCount = useBayCount();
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
        {
          id: 'bays',
          label: 'Workstations',
          icon: Wrench,
          badge: `${occupiedBaysCount}/${bayCount}`,
          badgeTone: 'info',
        },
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
    {
      title: 'Account',
      items: [{ id: 'settings', label: 'Settings', icon: Settings }],
    },
  ];
  const groups = allGroups
    .map((group) => ({ ...group, items: group.items.filter((item) => canAccessTab(currentRole, item.id)) }))
    .filter((group) => group.items.length > 0);

  const homeTab: InternalTab = 'dashboard';

  // On desktop, Settings sits at the bottom with Sign out, leaving the top for daily work
  const settingsItem: NavItem = { id: 'settings', label: 'Settings', icon: Settings };
  const desktopGroups = groups.filter((group) => group.title !== 'Account');

  const renderNav = (onSelect: (tab: InternalTab) => void) => (
    <nav className="flex flex-col gap-1.5 [@media(min-height:780px)]:gap-3 [@media(min-height:860px)]:gap-5 w-full">
      {desktopGroups.map((group) => (
        <div key={group.title} className="space-y-0.5">
          <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{group.title}</p>
          {group.items.map((item) => (
            <NavButton key={item.id} item={item} isActive={activeTab === item.id} onSelect={onSelect} />
          ))}
        </div>
      ))}
    </nav>
  );

  const brand = (onClick: () => void) => (
    <button type="button" onClick={onClick} className="flex items-center gap-3 cursor-pointer text-left">
      <div>
        <MotoCareLogo className="h-9 [@media(min-height:780px)]:h-12 w-auto text-slate-900" />
        <span className="mt-1.5 inline-block px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 text-[11px] font-semibold">
          {currentRole === 'admin' ? 'Owner console' : 'Staff console'}
        </span>
      </div>
    </button>
  );

  const selectFromDrawer = (tab: InternalTab) => {
    setActiveTab(tab);
    onCloseMobile();
  };

  return (
    <>
      {/* 1. DESKTOP SIDEBAR */}
        <aside className="hidden lg:flex fixed left-4 top-4 bottom-4 w-60 p-4 bg-white border border-slate-200/70 rounded-[1.75rem] card-elevated flex-col z-40">
          <div className="flex flex-col gap-4 w-full min-h-0">
            <div className="px-1 pt-1 pb-2 [@media(min-height:780px)]:pb-3 border-b border-slate-100">{brand(() => setActiveTab(homeTab))}</div>
            <div className="overflow-y-auto no-scrollbar min-h-0">{renderNav(setActiveTab)}</div>
          </div>
          {onLogout && (
            <div className="mt-auto pt-3 border-t border-slate-100 shrink-0 space-y-0.5">
              <NavButton item={settingsItem} isActive={activeTab === 'settings'} onSelect={setActiveTab} />
              <button
                type="button"
                onClick={onLogout}
                className="group w-full h-10 pl-1.5 pr-2.5 rounded-xl flex items-center gap-3 text-sm font-medium text-slate-600 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
              >
                <span className="w-8 h-8 rounded-[10px] bg-slate-100 text-slate-500 group-hover:bg-rose-100 group-hover:text-rose-600 flex items-center justify-center shrink-0 transition-colors">
                  <SignOutIcon className="w-[18px] h-[18px]" />
                </span>
                Sign out
              </button>
            </div>
          )}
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
          {/* Brand + close */}
          <div className="flex items-center justify-between shrink-0">
            {brand(() => selectFromDrawer(homeTab))}
            <button
              type="button"
              onClick={onCloseMobile}
              className="w-9 h-9 rounded-full bg-white border border-slate-200/70 text-slate-500 hover:text-slate-800 flex items-center justify-center transition cursor-pointer"
              aria-label="Close navigation"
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

        {onLogout && (
          <div className="relative shrink-0 p-4 pt-3 border-t border-slate-200/70">
            <button
              type="button"
              onClick={onLogout}
              className="w-full h-11 rounded-full border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <SignOutIcon className="w-4 h-4 shrink-0" />
              Sign out
            </button>
          </div>
        )}
      </div>
    </>
  );
}
