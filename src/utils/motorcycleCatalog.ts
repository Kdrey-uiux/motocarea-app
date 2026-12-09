import { BikeModel } from '../types/dashboard';
import { db } from '../lib/supabase';
import { MOTORCYCLE_MODEL_ROWS } from './motorcycleModelList';

export interface OfficialBikeModel extends BikeModel {
  id?: string;
  category?: string;
  cc_displacement?: number | null;
  is_active?: boolean;
  created_at?: string;
  /** Older models no longer sold: the years they were sold (for the year picker) */
  yearFrom?: number;
  yearTo?: number;
}

/** Engine size from the model name when it has one ("Click 125" -> 125) */
export function ccFromName(model: string): number | null {
  const m = model.match(/(\d{3,4})/);
  const cc = m ? Number(m[1]) : 0;
  return cc >= 50 && cc <= 2500 ? cc : null;
}

/**
 * The shop's list of motorcycle models (src/utils/motorcycleModelList.ts), current models
 * first. Works before migration 36 is run; the database copy adds admin-added models.
 */
export const BASE_MOTORCYCLE_MODELS: OfficialBikeModel[] = MOTORCYCLE_MODEL_ROWS.map(([brand, model, from, to]) => ({
  brand,
  name: `${brand} ${model}`,
  category: from ? 'Older model' : 'Current model',
  cc_displacement: ccFromName(model),
  ...(from ? { yearFrom: from, yearTo: to ?? from } : {}),
}));

const OFFICIAL_ADMIN_MODELS_KEY = 'motocare_official_admin_custom_models';

/**
 * Kunin ang mga opisyal na modelong idinagdag ng Admin mula sa local storage
 */
export function getLocalAdminAddedModels(): OfficialBikeModel[] {
  try {
    const raw = localStorage.getItem(OFFICIAL_ADMIN_MODELS_KEY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export function saveLocalAdminAddedModels(models: OfficialBikeModel[]): void {
  try {
    localStorage.setItem(OFFICIAL_ADMIN_MODELS_KEY, JSON.stringify(models));
  } catch {
    // ignore
  }
}

/**
 * Kunin ang kumpletong opisyal na catalog:
 * 1. Database table `motorcycle_models` (kung may internet at nakakabit ang Supabase)
 * 2. Merged sa comprehensive 230+ Base Models
 * 3. Merged sa Admin-added models
 */
export async function getCompleteMotorcycleCatalog(): Promise<OfficialBikeModel[]> {
  const modelMap = new Map<string, OfficialBikeModel>();

  // 1. I-load ang 230+ Base Models
  for (const m of BASE_MOTORCYCLE_MODELS) {
    modelMap.set(m.name.trim().toLowerCase(), m);
  }

  // 2. I-load ang local admin-added models
  const localAdminModels = getLocalAdminAddedModels();
  for (const m of localAdminModels) {
    if (m.is_active !== false) {
      modelMap.set(m.name.trim().toLowerCase(), m);
    }
  }

  // 3. I-query ang Supabase `motorcycle_models` table
  try {
    const { data, error } = await db()
      .from('motorcycle_models')
      .select('id, brand, name, category, cc_displacement, is_active')
      .order('name');

    if (!error && data && data.length > 0) {
      for (const row of data) {
        if (row.is_active !== false) {
          const key = row.name.trim().toLowerCase();
          const known = modelMap.get(key);
          modelMap.set(key, {
            ...known,
            id: row.id,
            brand: row.brand || known?.brand || 'Custom',
            name: row.name,
            category: row.category || known?.category || 'Standard',
            cc_displacement: row.cc_displacement ?? known?.cc_displacement ?? null,
            is_active: true,
          });
        }
      }
    }
  } catch (err) {
    console.warn('Could not load motorcycle_models from Supabase, using base catalog:', err);
  }

  // Current models first, then older ones; A to Z within each
  return Array.from(modelMap.values()).sort(
    (a, b) => Number(!!a.yearFrom) - Number(!!b.yearFrom) || a.name.localeCompare(b.name)
  );
}

/**
 * Models most riders in the Philippines have, shown first in the model picker
 * (only a shortcut: every model in the list can still be picked or searched).
 */
export const POPULAR_PH_MODELS = [
  'Honda Click 125',
  'Honda Click 160',
  'Honda BeAT',
  'Yamaha Mio i 125',
  'Yamaha Mio Gear',
  'Yamaha Mio Sporty',
  'Yamaha NMAX',
  'Yamaha Aerox',
  'Honda TMX125 Alpha',
  'Honda XRM125 DS',
  'Suzuki Raider R150 Fi',
  'Yamaha Sniper 155',
  'Kawasaki Barako II',
  'Suzuki Smash FI',
  'Honda ADV160',
  'Honda PCX160',
  'Suzuki Burgman Street',
  'Kawasaki CT100',
];

const popularRank = (m: OfficialBikeModel) => {
  const i = POPULAR_PH_MODELS.indexOf(m.name);
  return i === -1 ? POPULAR_PH_MODELS.length : i;
};

/** The popular models that are in this catalog, in the order above */
export function popularMotorcycleModels(catalog: OfficialBikeModel[]): OfficialBikeModel[] {
  return catalog.filter((m) => popularRank(m) < POPULAR_PH_MODELS.length).sort((a, b) => popularRank(a) - popularRank(b));
}

/**
 * Finds models for a search box: every typed word must appear ("mio gear", "click 125",
 * "barako"). Popular models in the Philippines come first, then current models, then names that
 * start with the search.
 */
export function searchMotorcycleModels(catalog: OfficialBikeModel[], query: string, limit = 12): OfficialBikeModel[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return catalog.slice(0, limit);
  const q = query.trim().toLowerCase();
  return catalog
    .filter((m) => {
      const hay = `${m.brand} ${m.name}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => {
      // Common models in the Philippines first ("click" -> Click 125 before Click125 Street)
      const popular = popularRank(a) - popularRank(b);
      if (popular !== 0) return popular;
      const older = Number(!!a.yearFrom) - Number(!!b.yearFrom);
      if (older !== 0) return older;
      const starts = (m: OfficialBikeModel) =>
        m.name.toLowerCase().startsWith(q) || m.name.toLowerCase().replace(`${m.brand.toLowerCase()} `, '').startsWith(q) ? 0 : 1;
      return starts(a) - starts(b) || a.name.localeCompare(b.name);
    })
    .slice(0, limit);
}

/** "Older model · 2014–2017", or "" for a current model */
export function modelYearsLabel(m: OfficialBikeModel): string {
  if (!m.yearFrom) return '';
  return m.yearTo && m.yearTo !== m.yearFrom ? `Older model · ${m.yearFrom}–${m.yearTo}` : `Older model · ${m.yearFrom}`;
}

/** Years a rider can pick for a motorcycle: the years an older model was sold, else this year back to 1990 */
export function yearOptionsFor(model: OfficialBikeModel | undefined): number[] {
  const thisYear = new Date().getFullYear();
  const from = model?.yearFrom ?? 1990;
  const to = Math.min(model?.yearTo ?? thisYear, thisYear);
  const years: number[] = [];
  for (let y = to; y >= from; y--) years.push(y);
  return years;
}

/**
 * SAFE CUSTOM UNLISTED HANDLER (Data Hygiene: Zero Global Pollution):
 * Hindi nag-aauto-insert sa global table ang customer-typed text upang maiwasan
 * ang typos, slang, at duplicate entries sa master table.
 */
export async function registerNewMotorcycleModel(name: string): Promise<BikeModel> {
  const cleanName = name.trim();
  const brand = cleanName.split(' ')[0] || 'Custom';
  return {
    brand,
    name: cleanName,
  };
}

/**
 * Supabase client signed in as the current workshop (admin/staff) user, or null.
 * Loaded lazily so the customer bundle never pulls in the workshop auth client.
 */
async function getWorkshopClient() {
  const { getInternalAuthedClient } = await import('../internal/utils/internalAuth');
  return getInternalAuthedClient();
}

/**
 * ADMIN-ONLY ACTION: Magdagdag ng bagong OPISYAL na modelo sa database catalog
 */
export async function addOfficialCatalogModel({
  brand,
  name,
  category = 'Standard',
  cc_displacement = 150,
}: {
  brand: string;
  name: string;
  category?: string;
  cc_displacement?: number;
}): Promise<{ success: boolean; model?: OfficialBikeModel; error?: string }> {
  const cleanBrand = brand.trim();
  const cleanName = name.trim();

  if (!cleanBrand || !cleanName) {
    return { success: false, error: 'Please provide both Brand and Model Name.' };
  }

  const newModel: OfficialBikeModel = {
    id: `model-${Date.now()}`,
    brand: cleanBrand,
    name: cleanName,
    category,
    cc_displacement,
    is_active: true,
    created_at: new Date().toISOString(),
  };

  // 1. I-insert sa Supabase `motorcycle_models` gamit ang workshop login (RLS requires admin/staff)
  const client = await getWorkshopClient();
  if (!client) {
    return { success: false, error: 'Your workshop session has expired. Please sign in again.' };
  }

  try {
    const { data, error } = await client
      .from('motorcycle_models')
      .insert({
        brand: cleanBrand,
        name: cleanName,
        category,
        cc_displacement,
        is_active: true,
      })
      .select()
      .maybeSingle();

    if (error || !data) {
      return { success: false, error: error?.message || 'Failed to save the model to the database.' };
    }
    newModel.id = data.id;
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to save the model to the database.' };
  }

  // 2. I-save sa local admin catalog para instant ang paglitaw
  const current = getLocalAdminAddedModels().filter(
    (m) => m.name.toLowerCase() !== cleanName.toLowerCase()
  );
  saveLocalAdminAddedModels([newModel, ...current]);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('motocare_catalog_updated'));
  }

  return { success: true, model: newModel };
}

/**
 * ADMIN-ONLY ACTION: I-toggle ang active status ng isang opisyal na modelo
 */
export async function toggleOfficialCatalogModelStatus(
  id: string,
  modelName: string,
  currentStatus: boolean
): Promise<{ success: boolean; error?: string }> {
  const nextStatus = !currentStatus;

  if (id && !id.startsWith('model-')) {
    const client = await getWorkshopClient();
    if (!client) {
      return { success: false, error: 'Your workshop session has expired. Please sign in again.' };
    }
    try {
      const { data, error } = await client
        .from('motorcycle_models')
        .update({ is_active: nextStatus })
        .eq('id', id)
        .select('id');
      if (error || !data || data.length === 0) {
        return { success: false, error: error?.message || 'Failed to update the model in the database.' };
      }
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : 'Failed to update the model in the database.' };
    }
  }

  // Update in local admin registry if present
  const current = getLocalAdminAddedModels();
  const updated = current.map((m) =>
    m.id === id || m.name.toLowerCase() === modelName.toLowerCase()
      ? { ...m, is_active: nextStatus }
      : m
  );
  saveLocalAdminAddedModels(updated);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('motocare_catalog_updated'));
  }

  return { success: true };
}
