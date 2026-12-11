import { db } from './supabase';

/**
 * Workshop-wide settings stored in the Supabase `app_settings` table.
 * Each value is mirrored into localStorage and announced with a window event,
 * so screens that read the cache synchronously keep working, and every device
 * receives changes through realtime.
 */
export interface SharedSettingDef {
  key: string;
  storageKey: string;
  event: string;
}

export const SHARED_SETTINGS = {
  serviceCatalog: {
    key: 'service_catalog',
    storageKey: 'motocare_shared_services_catalog_v3',
    event: 'motocare_services_updated',
  },
  bayMaintenance: {
    key: 'bay_maintenance',
    storageKey: 'motocare_bay_maintenance_flags',
    event: 'motocare_bay_maintenance_updated',
  },
  resolvedConversations: {
    key: 'resolved_conversations',
    storageKey: 'motocare_resolved_conversations',
    event: 'motocare_resolved_conversations_updated',
  },
  dismissedActions: {
    key: 'dismissed_actions',
    storageKey: 'motocare_dismissed_actions',
    event: 'motocare_dismissed_actions_updated',
  },
  mechanics: {
    key: 'workshop_mechanics',
    storageKey: 'motocare_workshop_mechanics',
    event: 'motocare_mechanics_updated',
  },
  /** { count } service bays (workstations) on the floor (owner only, migration 15) */
  workshopBays: {
    key: 'workshop_bays',
    storageKey: 'motocare_workshop_bays',
    event: 'motocare_workshop_bays_updated',
  },
  /** { mechanics, workHours } on a normal day: how much work online bookings can fill (owner only, migration 39) */
  bookingCapacity: {
    key: 'booking_capacity',
    storageKey: 'motocare_booking_capacity',
    event: 'motocare_booking_capacity_updated',
  },
  /** { days: [{ date, reason }] } days the owner closed the shop (owner only, migration 43) */
  shopClosures: {
    key: 'shop_closures',
    storageKey: 'motocare_shop_closures',
    event: 'motocare_shop_closures_updated',
  },
  /** Website text the owner can edit (owner only, migration 22) */
  siteContent: {
    key: 'site_content',
    storageKey: 'motocare_site_content',
    event: 'motocare_site_content_updated',
  },
} satisfies Record<string, SharedSettingDef>;

const SETTINGS_BY_KEY: Record<string, SharedSettingDef> = Object.fromEntries(
  Object.values(SHARED_SETTINGS).map((s) => [s.key, s])
);

function applyToCache(setting: SharedSettingDef, value: unknown): void {
  try {
    localStorage.setItem(setting.storageKey, JSON.stringify(value));
  } catch {
    // ignore (private mode / storage full) — the event still refreshes in-memory state
  }
  window.dispatchEvent(new Event(setting.event));
}

/**
 * Reads the cached value of a shared setting (synchronous), or the fallback.
 */
export function readSharedSetting<T>(setting: SharedSettingDef, fallback: T): T {
  try {
    const raw = localStorage.getItem(setting.storageKey);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Puts a value back on this device only, e.g. after a save was refused (null clears it) */
export function setSharedSettingCache(setting: SharedSettingDef, value: unknown): void {
  if (value !== null) {
    applyToCache(setting, value);
    return;
  }
  try {
    localStorage.removeItem(setting.storageKey);
  } catch {
    // ignore (private mode)
  }
  window.dispatchEvent(new Event(setting.event));
}

/**
 * Saves a shared setting: updates this screen instantly, then persists to Supabase
 * so all other devices receive it.
 */
export async function saveSharedSetting(
  setting: SharedSettingDef,
  value: unknown,
  updatedBy?: string
): Promise<{ success: boolean; error?: string }> {
  applyToCache(setting, value);
  try {
    const { data, error } = await db()
      .from('app_settings')
      .upsert({ key: setting.key, value, updated_by: updatedBy ?? null })
      .select('key');
    if (error) return { success: false, error: error.message };
    if (!data || data.length === 0) {
      return { success: false, error: "This setting could not be saved. Your account may not be allowed to change it. Refresh and try again." };
    }
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to save shared setting.' };
  }
}

/**
 * Re-reads one shared setting from Supabase (e.g. after a save was refused,
 * so this screen shows the stored value again instead of the rejected one).
 */
export async function reloadSharedSetting(setting: SharedSettingDef): Promise<void> {
  const { data } = await db().from('app_settings').select('value').eq('key', setting.key).maybeSingle();
  if (data && data.value !== undefined) applyToCache(setting, data.value);
}

const applyRow = (row: { key?: string; value?: unknown } | null | undefined) => {
  const setting = row?.key ? SETTINGS_BY_KEY[row.key] : undefined;
  if (setting && row?.value !== undefined) applyToCache(setting, row.value);
};

/** Reads every setting this login may see, then keeps them live on the same client */
function loadAndListen(channelName: string): void {
  const client = db();
  client
    .from('app_settings')
    .select('key, value')
    .then(({ data, error }) => {
      if (error) {
        console.warn('Shared settings load failed; using cached values:', error.message);
        return;
      }
      data?.forEach(applyRow);
    });

  client
    .channel(channelName)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'app_settings' }, (payload) => {
      applyRow(payload.new as { key?: string; value?: unknown });
    })
    .subscribe();
}

let syncStarted = false;

/**
 * Loads the shared settings from Supabase once and keeps them live via realtime.
 * Signed-out visitors and riders only get the public ones (site content, services, bays).
 * Safe to call multiple times; only the first call starts the sync.
 */
export function startSharedSettingsSync(): void {
  if (syncStarted || typeof window === 'undefined') return;
  syncStarted = true;
  loadAndListen('motocare_app_settings_sync');
}

let workshopSyncStarted = false;

/**
 * Call once a staff/admin login is active in the console: loads the workshop-only settings
 * (resolved chats, dismissed actions, mechanics, bay maintenance) with the staff login,
 * which the app-wide sync may have missed if it started before signing in (migration 25).
 */
export function startWorkshopSettingsSync(): void {
  if (workshopSyncStarted || typeof window === 'undefined') return;
  workshopSyncStarted = true;
  loadAndListen('motocare_app_settings_sync_workshop');
}
