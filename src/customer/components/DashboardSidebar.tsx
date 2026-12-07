import type { ReactNode } from 'react';
import { TabType, UserProfile } from '../../types/dashboard';
import { SignOutIcon, X, ChevronRight, MapPin, Navigation } from '../../components/icons';
import { useShopInfo } from '../../utils/shopInfo';
import MotoCareLogo from '../../components/brand/MotoCareLogo';
import { useLockBodyScroll } from '../../hooks/useLockBodyScroll';
import { RIDER_PAGES, RIDER_SETTINGS_PAGE, riderName, riderContactLine } from '../navigation';
import RiderAvatar from './RiderAvatar';

interface DashboardSidebarProps {
  activeTab: TabType;
  setActiveTab: (tab: TabType) => void;
  userProfile: UserProfile | null;
  onLogout: () => void;
  isMobileMenuOpen: boolean;
  setIsMobileMenuOpen: (open: boolean) => void;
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
}: DashboardSidebarProps) {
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
            {RIDER_PAGES.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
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

      {/* TABLETS & DESKTOPS: slim rail (the logo is in the top bar) */}
      <aside className="hidden md:flex fixed top-0 bottom-0 left-0 z-40 w-24 py-6 pl-5 h-screen print:hidden">
        <div className="bg-white border border-slate-200/80 rounded-[2rem] shadow-xs flex flex-col justify-between items-center py-6 px-3 h-full w-full">
          <nav id="tour-side-nav" className="flex flex-col items-center gap-2.5 w-full" aria-label="Pages">
            {RIDER_PAGES.map((item) => {
              const Icon = item.icon;
              return (
                <RailButton key={item.id} label={item.label} isActive={activeTab === item.id} onClick={() => setActiveTab(item.id)}>
                  <Icon className="w-5 h-5 shrink-0" />
                </RailButton>
              );
            })}
          </nav>

          <div className="flex flex-col items-center gap-2.5 w-full pt-4 border-t border-slate-100">
            <RailButton label={`${riderName(userProfile)} · Profile`} isActive={activeTab === 'profile'} onClick={() => setActiveTab('profile')}>
              <RiderAvatar profile={userProfile} size="sm" rounded="2xl" />
            </RailButton>
            <RailButton
              label={RIDER_SETTINGS_PAGE.label}
              isActive={activeTab === RIDER_SETTINGS_PAGE.id}
              onClick={() => setActiveTab(RIDER_SETTINGS_PAGE.id)}
            >
              <SettingsIcon className="w-5 h-5 shrink-0" />
            </RailButton>
            <RailButton label="Sign out" danger onClick={onLogout}>
              <SignOutIcon className="w-5 h-5 shrink-0" />
            </RailButton>
          </div>
        </div>
      </aside>
    </>
  );
}

/** One icon button on the rail, with its name shown on hover */
function RailButton({
  label,
  isActive = false,
  danger = false,
  onClick,
  children,
}: {
  label: string;
  isActive?: boolean;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-current={isActive ? 'page' : undefined}
      className={`w-11 h-11 rounded-2xl flex items-center justify-center transition-all duration-200 cursor-pointer group relative ${
        isActive
          ? 'bg-orange-500 text-white shadow-md shadow-orange-500/25'
          : danger
          ? 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
          : 'text-slate-400 hover:text-slate-900 hover:bg-slate-100'
      }`}
    >
      {children}
      <span className="hidden group-hover:block absolute left-full ml-3 px-2.5 py-1 bg-slate-900 text-white text-[11px] font-medium rounded-lg whitespace-nowrap shadow-md z-50 pointer-events-none">
        {label}
      </span>
    </button>
  );
}
