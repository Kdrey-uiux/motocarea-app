import type { ReactNode } from 'react';
import { TabType, UserProfile } from '../../types/dashboard';
import { SignOutIcon, X, ChevronRight, MapPin, Navigation, PanelLeft } from '../../components/icons';
import { useShopInfo } from '../../utils/shopInfo';
import MotoCareLogo from '../../components/brand/MotoCareLogo';
import { useLockBodyScroll } from '../../hooks/useLockBodyScroll';
import { RIDER_PAGES, RIDER_SETTINGS_PAGE, riderName, riderContactLine, riderInitial } from '../navigation';
import RiderAvatar from './RiderAvatar';

interface DashboardSidebarProps {
  activeTab: TabType;
  setActiveTab: (tab: TabType) => void;
  userProfile: UserProfile | null;
  onLogout: () => void;
  isMobileMenuOpen: boolean;
  setIsMobileMenuOpen: (open: boolean) => void;
  /** Desktop sidebar closed to icons only */
  isCollapsed: boolean;
  onToggleCollapsed: () => void;
  /** Pages to leave out of the menu (a blocked rider has no Messages) */
  hiddenPages?: TabType[];
}

/**
 * The rider's only navigation: a slim rail on tablets and desktops, a slide-over
 * menu on phones. Both read the same lists (../navigation.ts).
 */
export default function DashboardSidebar({
  activeTab,
  setActiveTab,
  userProfile,
  onLogout,
  isMobileMenuOpen,
  setIsMobileMenuOpen,
  isCollapsed,
  onToggleCollapsed,
  hiddenPages = [],
}: DashboardSidebarProps) {
  const pages = RIDER_PAGES.filter((page) => !hiddenPages.includes(page.id));
  const shop = useShopInfo();
  // The page behind the phone menu stays still (desktop never opens it)
  useLockBodyScroll(isMobileMenuOpen);

  // Phone menu: go to the page and close the menu
  const goFromMenu = (tab: TabType) => {
    setActiveTab(tab);
    setIsMobileMenuOpen(false);
  };
  const SettingsIcon = RIDER_SETTINGS_PAGE.icon;

  return (
    <>
      {/* PHONES: slide-over menu */}
      {isMobileMenuOpen && (
        <div onClick={() => setIsMobileMenuOpen(false)} className="fixed inset-0 bg-slate-900/60 z-50 md:hidden transition-opacity duration-300" />
      )}

      <div
        className={`fixed inset-y-0 left-0 z-50 w-72 sm:w-80 max-w-[85vw] h-[100dvh] bg-page rounded-r-[1.75rem] shadow-2xl flex flex-col overflow-hidden transition-transform duration-300 ease-in-out md:hidden overscroll-contain ${
          isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Soft orange fade, same as the landing page menu */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-32 -right-32 w-[24rem] h-[24rem] rounded-full bg-[radial-gradient(circle,rgba(249,115,22,0.13)_0%,rgba(249,115,22,0)_65%)]"
        />

        <div className="relative flex-1 flex flex-col gap-4 p-4 overflow-y-auto no-scrollbar">
          <div className="flex items-center justify-between shrink-0">
            <button type="button" onClick={() => goFromMenu('overview')} className="text-left cursor-pointer">
              <MotoCareLogo className="h-12 w-auto text-slate-900" />
              <span className="text-[11px] text-slate-400 block leading-tight mt-0.5">Rider portal</span>
            </button>
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(false)}
              className="w-9 h-9 rounded-full bg-white border border-slate-200/70 text-slate-500 hover:text-slate-800 flex items-center justify-center transition cursor-pointer"
              aria-label="Close menu"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="bg-white rounded-2xl border border-slate-200/70 p-1.5 shrink-0" aria-label="Pages">
            {pages.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  id={`tour-drawer-${item.id}`}
                  type="button"
                  onClick={() => goFromMenu(item.id)}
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
                </button>
              );
            })}
          </nav>

          <a
            href={shop.directionsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-start gap-3 bg-white rounded-2xl border border-slate-200/70 px-3.5 py-3 hover:border-orange-200 transition shrink-0"
          >
            <MapPin className="w-[18px] h-[18px] text-orange-500 shrink-0 mt-0.5" />
            <span className="flex-1 min-w-0">
              <span className="block text-sm text-slate-700 leading-snug">{shop.address}</span>
              <span className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-orange-600">
                Get directions
                <Navigation className="w-3 h-3" />
              </span>
            </span>
          </a>
        </div>

        {/* Profile, settings & sign out */}
        <div className="relative shrink-0 p-4 pt-3 border-t border-slate-200/70 space-y-2">
          <button
            type="button"
            onClick={() => goFromMenu('profile')}
            aria-current={activeTab === 'profile' ? 'page' : undefined}
            className={`w-full p-3 rounded-2xl bg-white border card-elevated transition cursor-pointer flex items-center gap-3 text-left ${
              activeTab === 'profile' ? 'border-orange-300' : 'border-slate-200/70 hover:border-orange-200'
            }`}
          >
            <RiderAvatar profile={userProfile} size="lg" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold text-slate-900 truncate">{riderName(userProfile)}</span>
              <span className="block text-xs text-slate-500 truncate">{riderContactLine(userProfile)}</span>
            </span>
            <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => goFromMenu(RIDER_SETTINGS_PAGE.id)}
              aria-current={activeTab === RIDER_SETTINGS_PAGE.id ? 'page' : undefined}
              className={`h-11 rounded-full border text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
                activeTab === RIDER_SETTINGS_PAGE.id
                  ? 'bg-orange-50 border-orange-200 text-orange-700'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <SettingsIcon className="w-4 h-4 shrink-0" />
              {RIDER_SETTINGS_PAGE.label}
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="h-11 rounded-full border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <SignOutIcon className="w-4 h-4 shrink-0" />
              Sign out
            </button>
          </div>
        </div>
      </div>

      {/* TABLETS & DESKTOPS: same sidebar as the owner/staff console; can be closed to icons only */}
      <aside
        className={`hidden md:flex fixed left-4 top-4 bottom-4 z-40 p-3 bg-white border border-slate-200/70 rounded-[1.75rem] card-elevated flex-col transition-[width] duration-200 print:hidden ${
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
              <button type="button" onClick={() => setActiveTab('overview')} className="text-left cursor-pointer min-w-0">
                <MotoCareLogo className="h-10 [@media(min-height:780px)]:h-12 w-auto text-slate-900" />
                <span className="mt-1.5 inline-block px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 text-[11px] font-semibold">
                  Rider portal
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
            id="tour-side-nav"
            className={`space-y-0.5 w-full min-h-0 ${isCollapsed ? '' : 'overflow-y-auto no-scrollbar'}`}
            aria-label="Pages"
          >
            {!isCollapsed && <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Menu</p>}
            {pages.map((item) => {
              const Icon = item.icon;
              return (
                <SideButton
                  key={item.id}
                  id={`tour-nav-${item.id}`}
                  label={item.label}
                  isActive={activeTab === item.id}
                  collapsed={isCollapsed}
                  onClick={() => setActiveTab(item.id)}
                >
                  <Icon className="w-[18px] h-[18px]" />
                </SideButton>
              );
            })}
          </nav>
        </div>

        {/* Profile, settings & sign out at the bottom, like the console */}
        <div className="mt-auto pt-3 border-t border-slate-100 shrink-0 space-y-0.5">
          <SideButton
            label={riderName(userProfile)}
            tooltip={`${riderName(userProfile)} · Profile`}
            isActive={activeTab === 'profile'}
            collapsed={isCollapsed}
            onClick={() => setActiveTab('profile')}
          >
            {/* The rider's initial in the same tile as the other menu icons */}
            <span className="text-sm font-bold">{riderInitial(userProfile)}</span>
          </SideButton>
          <SideButton
            label={RIDER_SETTINGS_PAGE.label}
            isActive={activeTab === RIDER_SETTINGS_PAGE.id}
            collapsed={isCollapsed}
            onClick={() => setActiveTab(RIDER_SETTINGS_PAGE.id)}
          >
            <SettingsIcon className="w-[18px] h-[18px]" />
          </SideButton>
          <SideButton label="Sign out" danger collapsed={isCollapsed} onClick={onLogout}>
            <SignOutIcon className="w-[18px] h-[18px]" />
          </SideButton>
        </div>
      </aside>
    </>
  );
}

/** Name shown beside an icon when the sidebar is closed */
function Tooltip({ label }: { label: string }) {
  return (
    <span className="hidden group-hover:block absolute left-full ml-3 px-2.5 py-1 bg-slate-900 text-white text-[11px] font-medium rounded-lg whitespace-nowrap shadow-md z-50 pointer-events-none">
      {label}
    </span>
  );
}

/** One sidebar row (same look as the console): icon tile + label, or icon only when closed */
function SideButton({
  id,
  label,
  tooltip,
  isActive = false,
  danger = false,
  collapsed,
  plainIcon = false,
  onClick,
  children,
}: {
  /** For the guide (spotlight) to find this button */
  id?: string;
  label: string;
  tooltip?: string;
  isActive?: boolean;
  danger?: boolean;
  collapsed: boolean;
  /** The avatar brings its own circle, so no icon tile around it */
  plainIcon?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const tile = plainIcon
    ? ''
    : isActive
    ? 'bg-orange-500 text-white shadow-sm shadow-orange-500/30'
    : danger
    ? 'bg-slate-100 text-slate-500 group-hover:bg-rose-100 group-hover:text-rose-600'
    : 'bg-slate-100 text-slate-500 group-hover:bg-orange-50 group-hover:text-orange-500';
  const row = isActive
    ? 'bg-orange-50 text-orange-700'
    : danger
    ? 'text-slate-600 hover:text-rose-600 hover:bg-rose-50'
    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-500/[0.07]';

  return (
    <button
      id={id}
      type="button"
      onClick={onClick}
      aria-label={collapsed ? tooltip ?? label : undefined}
      aria-current={isActive ? 'page' : undefined}
      className={`group relative w-full h-10 rounded-xl flex items-center gap-3 transition-colors duration-150 cursor-pointer ${
        collapsed ? 'justify-center' : 'pl-1.5 pr-2.5'
      } ${row}`}
    >
      <span className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 transition-colors ${tile}`}>{children}</span>
      {!collapsed && <span className={`text-sm truncate ${isActive ? 'font-semibold' : 'font-medium'}`}>{label}</span>}
      {collapsed && <Tooltip label={tooltip ?? label} />}
    </button>
  );
}
