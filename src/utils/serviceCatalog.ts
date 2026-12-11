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
  // Id stays 'quick' (saved on services); called Maintenance so it isn't mixed up with the Quick level
  { id: 'quick', label: 'Maintenance', shortLabel: 'Maintenance' },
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
  /** Estimate in pesos (labor). Missing = "Quoted at the shop"; null = the owner removed the price */
  priceMin?: number | null;
  /** Upper end when the price depends on the motorcycle (e.g. 110-125cc vs 150cc) */
  priceMax?: number | null;
  /** "From ₱100": the final price depends on the work needed */
  priceFrom?: boolean;
  /** Breakdown lines shown under the price, e.g. "Scooter 150cc and up: ₱1,600" */
  priceDetails?: string[];
  /** Price for small motorcycles (up to 125cc), when it differs (overhauls) */
  priceSmallCc?: number;
  recommendedBay: string;
  description: string;
  checklist: string[];
  inclusions: string[];
  isDiagnostic?: boolean;
  /** Minutes of work to plan for (fills the day's work time). Missing = the shop's usual time below */
  durationMins?: number;
  /** Needs a workstation (lift) while being worked on */
  needsWorkstation?: boolean;
  /** Online bookings are accepted right away. Missing = yes, except SHOP_REVIEW_SERVICES */
  autoAccept?: boolean;
}

/**
 * How long each service usually takes (from the shop's mechanics, Dec 2026).
 *   text: shown to riders and staff
 *   mins: what a booking fills in the day (the longer end of the usual time)
 *   workstation: needs a workstation (lift) while being worked on
 * The owner can change these in Services. The database has the same list
 * (service_default_work, migration 39); a test checks that they match.
 */
export const DEFAULT_WORK_TIME: Record<string, { text: string; mins: number; workstation: boolean }> = {
  'Check-up / Diagnose': { text: '15–30 mins', mins: 30, workstation: false },
  'CVT Cleaning': { text: '45 mins – 1.5 hrs', mins: 90, workstation: false },
  'Throttle Body Cleaning': { text: '30 mins – 1 hr', mins: 60, workstation: false },
  'Fuel Injector Cleaning': { text: '30–45 mins', mins: 45, workstation: false },
  'Carb Cleaning / Tuning': { text: '45 mins – 1 hr', mins: 60, workstation: false },
  'Magneto Clean / Paint': { text: '2–4 hrs (the paint has to dry)', mins: 240, workstation: true },
  'Top Overhaul / Refresh': { text: '4–8 hrs, often the whole day', mins: 480, workstation: true },
  'Engine Overhaul': { text: '1–3 days, longer if waiting for parts', mins: 480, workstation: true },
  'Change Oil': { text: '10–20 mins', mins: 20, workstation: false },
  'Tune Up / Adjust Valve Clearance': { text: '30 mins – 1 hr', mins: 60, workstation: false },
  'Change Chain Set / Adjust Chain': { text: '10–45 mins', mins: 45, workstation: false },
  'Change Clutch Lining (Wet Clutch)': { text: '1–1.5 hrs', mins: 90, workstation: true },
  'Change Brake Pad & Shoe': { text: '15–45 mins', mins: 45, workstation: false },
  'Change Mags Bearing': { text: '30 mins – 1 hr', mins: 60, workstation: true },
  'Change Ball Race / Knuckle Bearing': { text: '1.5–3 hrs', mins: 180, workstation: true },
  'Front Shock Repack': { text: '1–2 hrs', mins: 120, workstation: true },
  'Wiring Repair': { text: '30 mins to half a day', mins: 240, workstation: false },
  'MDL Installation': { text: '1–2 hrs', mins: 120, workstation: false },
  'Loud Horn Installation': { text: '30 mins – 1 hr', mins: 60, workstation: false },
};

/** A service (or a rider's own request) with no time set: plan for one hour */
export const UNKNOWN_WORK_MINS = 60;
/** Work time a service can fill, in minutes (5 mins to 12 hrs) */
export const WORK_MINS_MIN = 5;
export const WORK_MINS_MAX = 720;

/** Shown next to prices: they are estimates, paid in cash at the counter */
export const PRICE_NOTE =
  "Estimates for labor only. Parts and oil are extra. The shop confirms the price after checking your motorcycle and asks you first before adding parts. You pay in cash at the counter.";

const peso = (n: number) => `₱${n.toLocaleString('en-PH')}`;

type PriceFields = Pick<UnifiedServicePackage, 'priceMin' | 'priceMax' | 'priceFrom'>;

/** Engine size up to which the small-motorcycle price applies (scooter or underbone 110–125cc) */
export const SMALL_CC_MAX = 125;

/**
 * The price for the rider's motorcycle: a 110–125cc motorcycle gets the small-motorcycle price.
 * Bigger or unknown engines keep the full range (the app can't tell a scooter from an underbone).
 */
export function priceForBike(
  s: PriceFields & Pick<UnifiedServicePackage, 'priceSmallCc'>,
  cc: number | null
): PriceFields {
  if (cc != null && cc <= SMALL_CC_MAX && s.priceSmallCc != null) {
    return { priceMin: s.priceSmallCc, priceMax: null, priceFrom: false };
  }
  return { priceMin: s.priceMin, priceMax: s.priceMax, priceFrom: s.priceFrom };
}

/** "₱250", "₱1,200 – ₱1,900", "From ₱100", or "Quoted at the shop" */
export function formatServicePrice(s: PriceFields): string {
  if (s.priceMin == null) return 'Quoted at the shop';
  if (s.priceFrom) return `From ${peso(s.priceMin)}`;
  if (s.priceMax != null && s.priceMax > s.priceMin) return `${peso(s.priceMin)} – ${peso(s.priceMax)}`;
  return peso(s.priceMin);
}

/** Estimate for several services together (what the rider sees on Review and what is saved on the ticket) */
export function formatEstimateTotal(list: PriceFields[]): string {
  const priced = list.filter((s) => s.priceMin != null);
  if (priced.length === 0) return 'Quoted at the shop';
  const min = priced.reduce((sum, s) => sum + (s.priceMin as number), 0);
  const max = priced.reduce((sum, s) => sum + Math.max(s.priceMax ?? 0, s.priceMin as number), 0);
  const base = priced.some((s) => s.priceFrom)
    ? `From ${peso(min)}`
    : max > min
    ? `${peso(min)} – ${peso(max)}`
    : peso(min);
  return priced.length < list.length ? `${base} + the rest quoted at the shop` : base;
}

interface ServicePrice {
  min: number;
  max?: number;
  from?: boolean;
  details?: string[];
  /** Price for 110–125cc motorcycles */
  small?: number;
}

function service(
  name: string,
  category: ServiceCategoryKey,
  description: string,
  included: string[] = [],
  price?: ServicePrice
): UnifiedServicePackage {
  return {
    id: name,
    name,
    title: name,
    category,
    estimatedTime: DEFAULT_WORK_TIME[name]?.text ?? '',
    estimatedDuration: DEFAULT_WORK_TIME[name]?.text ?? '',
    durationMins: DEFAULT_WORK_TIME[name]?.mins,
    needsWorkstation: DEFAULT_WORK_TIME[name]?.workstation,
    priceRange: '',
    estimatedCost: price ? formatServicePrice({ priceMin: price.min, priceMax: price.max, priceFrom: price.from }) : 'Quoted at the shop',
    ...(price && {
      priceMin: price.min,
      priceMax: price.max ?? null,
      priceFrom: price.from || undefined,
      priceDetails: price.details,
      priceSmallCc: price.small,
    }),
    recommendedBay: '',
    description,
    checklist: included,
    inclusions: included,
    isDiagnostic: category === 'diagnostic' || undefined,
  };
}

/** The shop's real services and prices (Garahe Motoworks price board, Dec 2026) */
export const BASE_MOTORCYCLE_SERVICES: UnifiedServicePackage[] = [
  service("Check-up / Diagnose", 'diagnostic', "Not sure what's wrong? We check your motorcycle and tell you what it needs before any work is done."),
  service(
    "CVT Cleaning",
    'cleaning',
    "Cleans and re-greases the CVT so your scooter runs smoothly again.",
    ["Pulley and drive face cleaning", "Clutch bell cleaning", "Clutch assembly cleaning", "Torque drive re-greasing", "Oil seal check", "Air filter check"],
    { min: 250 }
  ),
  service(
    "Throttle Body Cleaning",
    'cleaning',
    "Cleans the throttle body and sets the idle again on fuel-injected motorcycles.",
    ["Throttle body", "Manifold", "Air screw", "ECU reset (Honda)", "ISC tuning (Aerox, NMAX, etc.)", "Setting the correct values", "Checked with diagnostic tools", "Ultrasonic cleaner and degreaser"],
    { min: 500 }
  ),
  service("Fuel Injector Cleaning", 'cleaning', "Cleans the fuel injector so fuel sprays properly.", [], { min: 200 }),
  service("Carb Cleaning / Tuning", 'cleaning', "Cleans and tunes the carburetor.", [], { min: 250 }),
  service("Magneto Clean / Paint", 'cleaning', "Cleans and repaints the magneto.", [], { min: 350 }),
  service("Top Overhaul / Refresh", 'overhaul', "Opens and refreshes the upper part of the engine.", [], {
    min: 1200,
    max: 1900,
    small: 1200,
    details: ['Scooter or underbone 110–125cc: ₱1,200', 'Scooter 150cc and up: ₱1,600', 'Underbone 150cc and up: ₱1,900'],
  }),
  service("Engine Overhaul", 'overhaul', "Full engine teardown and rebuild.", [], {
    min: 2200,
    max: 3200,
    small: 2200,
    details: ['Scooter or underbone 110–125cc: ₱2,200', 'Scooter 150cc and up: ₱2,900', 'Underbone 150cc and up: ₱3,200'],
  }),
  service("Change Oil", 'quick', "Engine oil change. Gear oil change is also available.", [], {
    min: 50,
    max: 70,
    details: ['Engine oil: ₱50', 'With gear oil: ₱70'],
  }),
  service("Tune Up / Adjust Valve Clearance", 'quick', "Basic tune-up and valve clearance adjustment.", [], { min: 150, max: 200 }),
  service("Change Chain Set / Adjust Chain", 'quick', "Replaces or adjusts the drive chain.", [], {
    min: 70,
    max: 150,
    details: ['Adjust chain: ₱70', 'Change chain set: ₱150'],
  }),
  service("Change Clutch Lining (Wet Clutch)", 'quick', "Replaces worn clutch lining on wet-clutch motorcycles.", [], { min: 350 }),
  service("Change Brake Pad & Shoe", 'brakes', "Replaces brake pads or brake shoes, front or rear.", [], {
    min: 100,
    max: 150,
    details: ['One wheel: ₱100', 'Front and rear: ₱150'],
  }),
  service("Change Mags Bearing", 'brakes', "Replaces the wheel bearings.", [], { min: 200 }),
  service("Change Ball Race / Knuckle Bearing", 'brakes', "Replaces the steering bearings.", [], { min: 400 }),
  service("Front Shock Repack", 'brakes', "Opens and repacks the front shocks.", [], { min: 400 }),
  service("Wiring Repair", 'electrical', "Fixes wiring problems.", [], {
    min: 100,
    from: true,
    details: ['The final price depends on the work needed.'],
  }),
  service("MDL Installation", 'electrical', "Installs mini driving lights.", [], { min: 350 }),
  service("Loud Horn Installation", 'electrical', "Installs a louder horn.", [], { min: 350 }),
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

/**
 * Select all (Book Service): adds the given services to the picked ones, one by one, with the
 * same rules as tapping them: a bigger job replaces the smaller ones it covers, and a service
 * that can't go with the picked ones is left out.
 */
export function pickAllServices(ids: string[], picked: string[]): { picked: string[]; leftOut: string[] } {
  let next = [...picked];
  for (const id of ids) {
    if (next.includes(id) || serviceBlockReason(id, next)) continue;
    const covered = servicesIncludedBy(id);
    next = [...next.filter((n) => !covered.includes(n)), id];
  }
  return { picked: next, leftOut: ids.filter((id) => !next.includes(id)) };
}

/**
 * "Something else": for a request that is not on the list (e.g. air filter only).
 * The rider writes what they need; the shop gives the price at the shop.
 * Saved on the ticket as "Something else: Air filter cleaning".
 */
export const OTHER_SERVICE_ID = 'Something else';
export const OTHER_REQUEST_MAX = 120;

/** What goes on the ticket for the rider's own request (no commas: they separate services) */
export function otherServiceText(request: string): string {
  const clean = request.replace(/[,[\]|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, OTHER_REQUEST_MAX);
  return clean ? `${OTHER_SERVICE_ID}: ${clean}` : OTHER_SERVICE_ID;
}

/** Reads back "Something else: …" from a ticket's service list (null for a normal service) */
export function otherRequestOf(entry: string): string | null {
  if (entry === OTHER_SERVICE_ID) return '';
  return entry.startsWith(`${OTHER_SERVICE_ID}: `) ? entry.slice(OTHER_SERVICE_ID.length + 2) : null;
}

/**
 * Service search: every typed word must be in the name, the description or one of the
 * jobs it includes. When only an included job matches, that job is returned so the
 * rider sees why the service showed up ("Includes Air filter check").
 */
export function matchServiceSearch(
  pkg: { title: string; description?: string; inclusions?: string[] },
  query: string
): { match: boolean; viaInclusion: string | null } {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { match: true, viaInclusion: null };
  const has = (text: string) => {
    const t = text.toLowerCase();
    return words.every((w) => t.includes(w));
  };
  if (has(`${pkg.title} ${pkg.description ?? ''}`)) return { match: true, viaInclusion: null };
  const job = (pkg.inclusions ?? []).find(has) ?? null;
  return { match: Boolean(job), viaInclusion: job };
}

/** Text saved on the ticket for several services: "CVT Cleaning, Magneto Clean / Paint" */
export const SERVICE_JOIN = ', ';

type WorkFields = {
  id?: string;
  name?: string;
  title?: string;
  durationMins?: number;
  needsWorkstation?: boolean;
  autoAccept?: boolean;
};

const findService = (name: string, catalog: WorkFields[]) =>
  catalog.find((s) => s.name === name || s.title === name || s.id === name);

/**
 * Services the shop checks before accepting a booking (long jobs that often turn into job orders).
 * The owner can change any service in Services. The database has the same list (migration 40).
 */
export const SHOP_REVIEW_SERVICES = ['Top Overhaul / Refresh', 'Engine Overhaul'];

/**
 * Does a booking with these services wait for the shop to accept it? Yes when one of them is
 * "Something else", a service the shop checks first, or a service the shop doesn't know.
 * Same rule as booking_needs_review in the database (migration 40).
 */
export function needsShopReview(serviceType: string | null | undefined, catalog: WorkFields[]): boolean {
  const names = String(serviceType ?? '')
    .split(SERVICE_JOIN)
    .map((name) => name.trim())
    .filter(Boolean);
  if (names.length === 0) return true;
  return names.some((name) => {
    if (otherRequestOf(name) !== null) return true;
    const entry = findService(name, catalog);
    if (typeof entry?.autoAccept === 'boolean') return !entry.autoAccept;
    if (SHOP_REVIEW_SERVICES.includes(name)) return true;
    return !(entry || DEFAULT_WORK_TIME[name]);
  });
}

/**
 * Work time and workstation need of one service name, the same way the database counts it
 * (ticket_work_load, migration 39): the catalog's own value, else the usual time, else one hour.
 */
export function serviceWork(name: string, catalog: WorkFields[]): { mins: number; workstation: boolean } {
  const entry = findService(name, catalog);
  const saved = entry?.durationMins;
  const base = DEFAULT_WORK_TIME[name];
  const mins = typeof saved === 'number' && Number.isInteger(saved) && saved >= 0 ? saved : base?.mins ?? UNKNOWN_WORK_MINS;
  const flag = entry?.needsWorkstation;
  return {
    mins: Math.min(WORK_MINS_MAX, Math.max(WORK_MINS_MIN, mins)),
    workstation: typeof flag === 'boolean' ? flag : base?.workstation ?? false,
  };
}

/** Work a ticket's services fill in its day: all minutes, and the minutes that need a workstation */
export function ticketWork(serviceType: string | null | undefined, catalog: WorkFields[]): { work: number; workstation: number } {
  return String(serviceType ?? '')
    .split(SERVICE_JOIN)
    .map((name) => name.trim())
    .filter(Boolean)
    .reduce(
      (sum, name) => {
        const one = serviceWork(name, catalog);
        return { work: sum.work + one.mins, workstation: sum.workstation + (one.workstation ? one.mins : 0) };
      },
      { work: 0, workstation: 0 }
    );
}

/** A quick job takes at most this many minutes in all (and needs no workstation) */
export const QUICK_JOB_MAX_MINS = 60;

/**
 * Quick job: every service is one the shop knows, none needs a workstation (lift), and all
 * together take an hour or less (Change Oil, Brake Pads, Adjust Chain...). It skips Inspection
 * and Testing and is done off the workstations. "Something else" is never quick (unknown work).
 */
export function isQuickService(serviceType: string | null | undefined, catalog: WorkFields[]): boolean {
  const names = String(serviceType ?? '')
    .split(SERVICE_JOIN)
    .map((name) => name.trim())
    .filter(Boolean);
  if (names.length === 0) return false;
  if (names.some((name) => otherRequestOf(name) !== null || !(findService(name, catalog) || DEFAULT_WORK_TIME[name]))) return false;
  const work = ticketWork(serviceType, catalog);
  return work.workstation === 0 && work.work <= QUICK_JOB_MAX_MINS;
}

/**
 * How big a job one service is, from easy to hard. It comes from two things the shop's
 * mechanics gave for every service: how long the work takes, and whether it needs a
 * workstation (lift). The owner can change both in Services; the level follows.
 *   Quick:    1 hour or less, and no lift (the same rule as a quick job on the floor)
 *   Standard: more than 1 hour, or needs a lift; up to 4 hours
 *   Major:    more than 4 hours (half of an 8-hour work day), like an overhaul
 */
export type ServiceLevel = 'quick' | 'standard' | 'major';
/** Easy to hard */
export const SERVICE_LEVEL_ORDER: ServiceLevel[] = ['quick', 'standard', 'major'];
/** A job longer than this (half of an 8-hour work day) is Major */
export const MAJOR_JOB_MIN_MINS = 240;
/** Shown to riders: the level's name and what it means */
export const SERVICE_LEVELS: Record<ServiceLevel, { label: string; rule: string }> = {
  quick: { label: 'Quick', rule: '1 hour or less, and no lift needed.' },
  standard: { label: 'Standard', rule: 'More than 1 hour, or needs a lift. Up to 4 hours.' },
  major: { label: 'Major', rule: 'More than 4 hours, like an overhaul.' },
};

export function serviceLevel(name: string, catalog: WorkFields[]): ServiceLevel {
  const work = serviceWork(name, catalog);
  if (!work.workstation && work.mins <= QUICK_JOB_MAX_MINS) return 'quick';
  if (work.mins > MAJOR_JOB_MIN_MINS) return 'major';
  return 'standard';
}

/**
 * Services from easy to hard: Quick, then Standard, then Major, and shorter jobs first within
 * each. "Something else" stays last; services that tie keep the shop's order.
 */
export function sortServicesByLevel<T extends WorkFields>(list: T[]): T[] {
  const rank = (s: T): [number, number] => {
    const name = s.name || s.title || s.id || '';
    if (name === OTHER_SERVICE_ID) return [SERVICE_LEVEL_ORDER.length, 0];
    return [SERVICE_LEVEL_ORDER.indexOf(serviceLevel(name, list)), serviceWork(name, list).mins];
  };
  return list
    .map((s, i) => ({ s, i, r: rank(s) }))
    .sort((a, b) => a.r[0] - b.r[0] || a.r[1] - b.r[1] || a.i - b.i)
    .map((x) => x.s);
}

/** "20 mins", "1 hr", "1 hr 30 mins" */
export function formatWorkMins(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const hrs = h === 0 ? '' : `${h} hr${h === 1 ? '' : 's'}`;
  const rest = m === 0 ? '' : `${m} min${m === 1 ? '' : 's'}`;
  return [hrs, rest].filter(Boolean).join(' ') || '0 mins';
}

/**
 * Catalogs saved before prices were added have no price fields: take the price board's.
 * A price the owner removed is saved as null and stays removed.
 */
function withBoardTime(s: UnifiedServicePackage): UnifiedServicePackage {
  if ((s.estimatedTime || s.estimatedDuration || '').trim()) return s;
  const text = DEFAULT_WORK_TIME[s.name || s.title]?.text;
  return text ? { ...s, estimatedTime: text, estimatedDuration: text } : s;
}

function withBoardPrice(s: UnifiedServicePackage): UnifiedServicePackage {
  if ('priceMin' in s) return s;
  const board = BASE_MOTORCYCLE_SERVICES.find((b) => b.id === s.id || b.name === (s.name || s.title));
  if (!board || board.priceMin == null) return s;
  return {
    ...s,
    priceMin: board.priceMin,
    priceMax: board.priceMax,
    priceFrom: board.priceFrom,
    priceDetails: board.priceDetails,
    priceSmallCc: board.priceSmallCc,
    estimatedCost: board.estimatedCost,
  };
}

/**
 * Current service catalog. Reads the local cache of the Supabase `app_settings`
 * row (kept in sync by startSharedSettingsSync), falling back to the base catalog.
 */
export function getSharedServiceCatalog(): UnifiedServicePackage[] {
  const saved = readSharedSetting<unknown>(SHARED_SETTINGS.serviceCatalog, null);
  if (Array.isArray(saved) && saved.length > 0) {
    return (saved as UnifiedServicePackage[]).map((s) => withBoardTime(withBoardPrice({ ...s, category: normalizeServiceCategory(s.category) })));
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
