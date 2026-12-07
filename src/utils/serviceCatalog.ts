import { readSharedSetting, saveSharedSetting, SHARED_SETTINGS } from '../lib/sharedSettings';

export type ServiceCategoryKey =
  | 'all'
  | 'diagnostic'
  | 'cleaning'
  | 'overhaul'
  | 'quick'
  | 'brakes'
  | 'electrical';

export interface ServiceCategoryOption {
  id: ServiceCategoryKey;
  label: string;
  /** Shorter label for the booking filter pills, so they fit on one line */
  shortLabel: string;
  badge?: string;
}

export const SERVICE_CATEGORIES: ServiceCategoryOption[] = [
  { id: 'all', label: 'All services', shortLabel: 'All' },
  { id: 'diagnostic', label: 'Not sure? Check-up', shortLabel: 'Not sure?' },
  { id: 'cleaning', label: 'Cleaning', shortLabel: 'Cleaning' },
  { id: 'overhaul', label: 'Overhaul', shortLabel: 'Overhaul' },
  { id: 'quick', label: 'Quick services', shortLabel: 'Quick services' },
  { id: 'brakes', label: 'Brakes & wheels', shortLabel: 'Brakes & wheels' },
  { id: 'electrical', label: 'Electrical', shortLabel: 'Electrical' },
];

/** Categories saved by older versions of the app, mapped to the current ones */
const LEGACY_CATEGORY: Record<string, ServiceCategoryKey> = {
  maintenance: 'quick',
  transmission: 'cleaning',
  engine: 'overhaul',
  custom: 'electrical',
};

/** A saved service's category, valid for the current list */
export function normalizeServiceCategory(category: string | undefined): ServiceCategoryKey {
  if (category && SERVICE_CATEGORIES.some((c) => c.id === category)) return category as ServiceCategoryKey;
  return (category && LEGACY_CATEGORY[category]) || 'quick';
}

/** Shown once above the service list (from the shop's price board) */
export const FREE_WITH_SERVICE = 'Rags, high-temp grease, degreaser, cleaner solution and high-temp paint are free.';

export interface UnifiedServicePackage {
  id: string;
  name: string;
  title: string;
  category: ServiceCategoryKey;
  tag?: string;
  estimatedTime: string;
  estimatedDuration: string;
  priceRange: string;
  estimatedCost: string;
  basePrice?: number;
  recommendedBay: string;
  description: string;
  checklist: string[];
  inclusions: string[];
  isDiagnostic?: boolean;
}

/** Prices are not shown: the shop gives the amount after checking the motorcycle */
function service(
  name: string,
  category: ServiceCategoryKey,
  description: string,
  included: string[] = []
): UnifiedServicePackage {
  return {
    id: name,
    name,
    title: name,
    category,
    estimatedTime: '',
    estimatedDuration: '',
    priceRange: '',
    estimatedCost: 'Quoted at the shop',
    recommendedBay: '',
    description,
    checklist: included,
    inclusions: included,
    isDiagnostic: category === 'diagnostic' || undefined,
  };
}

/** The shop's real services (Garahe Motoworks price board) */
export const BASE_MOTORCYCLE_SERVICES: UnifiedServicePackage[] = [
  service("Check-up / Diagnose", 'diagnostic', "Not sure what's wrong? We check your motorcycle and tell you what it needs before any work is done."),
  service(
    "CVT Cleaning",
    'cleaning',
    "Cleans and re-greases the CVT so your scooter runs smoothly again.",
    ["Pulley and drive face cleaning", "Clutch bell cleaning", "Clutch assembly cleaning", "Torque drive re-greasing", "Oil seal check", "Air filter check"]
  ),
  service(
    "Throttle Body Cleaning",
    'cleaning',
    "Cleans the throttle body and sets the idle again on fuel-injected motorcycles.",
    ["Throttle body", "Manifold", "Air screw", "ECU reset (Honda)", "ISC tuning (Aerox, NMAX, etc.)", "Setting the correct values", "Checked with diagnostic tools", "Ultrasonic cleaner and degreaser"]
  ),
  service("Fuel Injector Cleaning", 'cleaning', "Cleans the fuel injector so fuel sprays properly."),
  service("Carb Cleaning / Tuning", 'cleaning', "Cleans and tunes the carburetor."),
  service("Magneto Clean / Paint", 'cleaning', "Cleans and repaints the magneto."),
  service("Top Overhaul / Refresh", 'overhaul', "Opens and refreshes the upper part of the engine."),
  service("Engine Overhaul", 'overhaul', "Full engine teardown and rebuild."),
  service("Change Oil", 'quick', "Engine oil change. Gear oil change is also available."),
  service("Tune Up / Adjust Valve Clearance", 'quick', "Basic tune-up and valve clearance adjustment."),
  service("Change Chain Set / Adjust Chain", 'quick', "Replaces or adjusts the drive chain."),
  service("Change Clutch Lining (Wet Clutch)", 'quick', "Replaces worn clutch lining on wet-clutch motorcycles."),
  service("Change Brake Pad & Shoe", 'brakes', "Replaces brake pads or brake shoes, front or rear."),
  service("Change Mags Bearing", 'brakes', "Replaces the wheel bearings."),
  service("Change Ball Race / Knuckle Bearing", 'brakes', "Replaces the steering bearings."),
  service("Front Shock Repack", 'brakes', "Opens and repacks the front shocks."),
  service("Wiring Repair", 'electrical', "Fixes wiring problems."),
  service("MDL Installation", 'electrical', "Installs mini driving lights."),
  service("Loud Horn Installation", 'electrical', "Installs a louder horn."),
];

/**
 * Which services go together. Keys and names are the service names above.
 *   includes: picking this one already covers these (they can't be picked too)
 *   excludes: can't be picked with these (with the reason shown to the rider)
 * PLEASE CONFIRM WITH THE SHOP / MECHANIC: these are first suggestions, easy to change here.
 */
export const SERVICE_RULES: Record<string, { includes?: string[]; excludes?: { names: string[]; reason: string }[] }> = {
  'Engine Overhaul': {
    includes: ['Top Overhaul / Refresh', 'Tune Up / Adjust Valve Clearance', 'Change Oil'],
  },
  'Top Overhaul / Refresh': {
    includes: ['Tune Up / Adjust Valve Clearance'],
  },
  'Throttle Body Cleaning': {
    excludes: [{ names: ['Carb Cleaning / Tuning'], reason: 'A motorcycle is either fuel-injected or has a carburetor.' }],
  },
  'Fuel Injector Cleaning': {
    excludes: [{ names: ['Carb Cleaning / Tuning'], reason: 'A motorcycle is either fuel-injected or has a carburetor.' }],
  },
  'Carb Cleaning / Tuning': {
    excludes: [
      { names: ['Throttle Body Cleaning', 'Fuel Injector Cleaning'], reason: 'A motorcycle is either fuel-injected or has a carburetor.' },
    ],
  },
  'CVT Cleaning': {
    excludes: [{ names: ['Change Clutch Lining (Wet Clutch)'], reason: 'CVT is for scooters; a wet clutch is for manual motorcycles.' }],
  },
  'Change Clutch Lining (Wet Clutch)': {
    excludes: [{ names: ['CVT Cleaning'], reason: 'CVT is for scooters; a wet clutch is for manual motorcycles.' }],
  },
};

/** Long jobs that can only be booked in the morning window (they take most of the day) */
export const MORNING_ONLY_SERVICES = ['Top Overhaul / Refresh', 'Engine Overhaul'];

/** Why a service can't be picked next to the ones already picked, or null when it can */
export function serviceBlockReason(name: string, picked: string[]): string | null {
  for (const other of picked) {
    if (other === name) continue;
    if (SERVICE_RULES[other]?.includes?.includes(name)) return `Included in ${other}`;
    const clash = SERVICE_RULES[other]?.excludes?.find((e) => e.names.includes(name));
    if (clash) return `Can't be added with ${other}. ${clash.reason}`;
  }
  return null;
}

/** Services the given one already covers (picked ones it makes unnecessary) */
export function servicesIncludedBy(name: string): string[] {
  return SERVICE_RULES[name]?.includes ?? [];
}

/** Text saved on the ticket for several services: "CVT Cleaning, Magneto Clean / Paint" */
export const SERVICE_JOIN = ', ';

/**
 * Current service catalog. Reads the local cache of the Supabase `app_settings`
 * row (kept in sync by startSharedSettingsSync), falling back to the base catalog.
 */
export function getSharedServiceCatalog(): UnifiedServicePackage[] {
  const saved = readSharedSetting<unknown>(SHARED_SETTINGS.serviceCatalog, null);
  if (Array.isArray(saved) && saved.length > 0) {
    return (saved as UnifiedServicePackage[]).map((s) => ({ ...s, category: normalizeServiceCategory(s.category) }));
  }
  return BASE_MOTORCYCLE_SERVICES;
}

/**
 * Saves the catalog to Supabase so every customer and staff screen receives it.
 */
export function saveSharedServiceCatalog(
  updated: UnifiedServicePackage[],
  updatedBy?: string
): Promise<{ success: boolean; error?: string }> {
  return saveSharedSetting(SHARED_SETTINGS.serviceCatalog, updated, updatedBy);
}
