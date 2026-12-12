import { InternalTab } from '../types/internal';

/** Page title + one-line description shown at the top of each console page (and the browser tab) */
export const INTERNAL_TAB_INFO: Record<InternalTab, { title: string; subtitle: string; staffSubtitle?: string }> = {
  queue: { title: 'Queue', subtitle: 'Every booking and motorcycle in one place: needs action, in service, ready for pickup, and upcoming.' },
  bays: { title: 'Queue', subtitle: 'Every booking and motorcycle in one place: needs action, in service, ready for pickup, and upcoming.' },
  calendar: {
    title: 'Calendar',
    subtitle: 'Bookings per day. Tap a day to see its bookings, or to set it as open, half day or closed.',
    staffSubtitle: 'Bookings per day and the days the shop is closed. Only the owner can change a day.',
  },
  messages: { title: 'Messages', subtitle: 'Chat with riders about their bookings and repairs.' },
  reviews: { title: 'Reviews', subtitle: 'Choose which reviews show on the website, and reply as MotoCare.' },
  history: { title: 'History', subtitle: 'Released motorcycles and closed bookings.' },
  records: {
    title: 'Maintenance records',
    subtitle: 'Riders ask for these from their Service history. Print it, sign and stamp it, then mark it claimed when the rider picks it up.',
  },
  fleet: { title: 'Vehicles', subtitle: 'Customer motorcycles and the motorcycle model catalog.' },
  services: {
    title: 'Services',
    subtitle: 'Service packages customers can book.',
    staffSubtitle: 'What riders can book. Only the owner can change these.',
  },
  dashboard: { title: 'Dashboard', subtitle: 'Overview of today’s workshop activity.' },
  settings: { title: 'Settings', subtitle: 'Your account, appearance and shop settings.' },
  staff: { title: 'Team', subtitle: 'Owner and staff accounts.' },
  audit: { title: 'Activity Logs', subtitle: 'Who did what, and when.' },
  reports: { title: 'Reports', subtitle: 'Bookings, walk-ins, missed drop-offs and maintenance due. Counts only, no sales.' },
};

export const INTERNAL_TAB_TITLES: Record<InternalTab, string> = Object.fromEntries(
  Object.entries(INTERNAL_TAB_INFO).map(([tab, info]) => [tab, info.title])
) as Record<InternalTab, string>;

/** URL path for each console page, e.g. /internal/queue */
export const INTERNAL_TAB_SLUGS: Record<InternalTab, string> = {
  dashboard: 'dashboard',
  queue: 'queue',
  bays: 'bays',
  calendar: 'calendar',
  messages: 'messages',
  reviews: 'reviews',
  history: 'history',
  records: 'maintenance-records',
  fleet: 'vehicles',
  services: 'services',
  settings: 'settings',
  staff: 'team',
  audit: 'activity-logs',
  reports: 'reports',
};

export function internalTabPath(tab: InternalTab): string {
  return `/internal/${INTERNAL_TAB_SLUGS[tab]}`;
}

/** The console page for a URL slug, or null when the slug is unknown */
export function internalTabFromSlug(slug: string): InternalTab | null {
  const match = (Object.keys(INTERNAL_TAB_SLUGS) as InternalTab[]).find((tab) => INTERNAL_TAB_SLUGS[tab] === slug);
  return match ?? null;
}
