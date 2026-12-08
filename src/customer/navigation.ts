import { LayoutGrid, Calendar, History, MessageSquare, Settings } from '../components/icons';
import { TabType, UserProfile } from '../types/dashboard';

/**
 * The rider dashboard's navigation, written once. The desktop sidebar and the
 * phone menu both read these lists.
 */
export const RIDER_PAGES: { id: TabType; label: string; icon: typeof LayoutGrid }[] = [
  { id: 'overview', label: 'Dashboard', icon: LayoutGrid },
  { id: 'book', label: 'Book Service', icon: Calendar },
  { id: 'history', label: 'Service History', icon: History },
  { id: 'messages', label: 'Messages', icon: MessageSquare },
];

/** Account pages (bottom of the sidebar / phone menu); Profile is shown as the rider's avatar */
export const RIDER_SETTINGS_PAGE = { id: 'settings' as TabType, label: 'Settings', icon: Settings };

/** The rider's name, or a neutral word while the profile loads */
export function riderName(profile: UserProfile | null | undefined): string {
  return profile?.full_name?.trim() || 'Rider';
}

/** First letter of the rider's name for the avatar ("R" until the profile loads) */
export function riderInitial(profile: UserProfile | null | undefined): string {
  return riderName(profile).charAt(0).toUpperCase();
}

/** Second line under the name: mobile number, else email (Google sign-ups may have no number yet) */
export function riderContactLine(profile: UserProfile | null | undefined): string {
  const phone = profile?.phone_number;
  return (phone && phone !== 'N/A' ? phone : '') || profile?.email || 'View profile';
}
