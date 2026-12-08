/** Filters for the Vehicles › Model catalog list (search + Brand, Category and Engine dropdowns) */

export const ALL = 'All';

export const ENGINE_RANGES = [
  { id: ALL, label: 'All engines' },
  { id: 'small', label: 'Up to 125 cc', min: 0, max: 125 },
  { id: 'mid', label: '126–400 cc', min: 126, max: 400 },
  { id: 'big', label: 'Over 400 cc', min: 401, max: Infinity },
] as const;

export type EngineRangeId = (typeof ENGINE_RANGES)[number]['id'];

export interface CatalogModelLike {
  name: string;
  brand: string;
  category?: string | null;
  cc_displacement?: number | null;
}

export interface CatalogFilters {
  search: string;
  brand: string;
  category: string;
  engine: EngineRangeId;
}

export const NO_FILTERS: CatalogFilters = { search: '', brand: ALL, category: ALL, engine: ALL };

/** Category shown in the table ("Standard" when the model has none); the dropdown uses the same word */
export function categoryOf(model: CatalogModelLike): string {
  return model.category?.trim() || 'Standard';
}

/** Sorted unique values for a dropdown, with "All" first */
export function dropdownValues(models: CatalogModelLike[], pick: (m: CatalogModelLike) => string): string[] {
  const values = new Set<string>();
  for (const m of models) {
    const v = pick(m).trim();
    if (v) values.add(v);
  }
  return [ALL, ...[...values].sort((a, b) => a.localeCompare(b))];
}

export function matchesCatalogFilters(model: CatalogModelLike, f: CatalogFilters): boolean {
  if (f.brand !== ALL && model.brand.toLowerCase() !== f.brand.toLowerCase()) return false;
  if (f.category !== ALL && categoryOf(model).toLowerCase() !== f.category.toLowerCase()) return false;
  if (f.engine !== ALL) {
    const range = ENGINE_RANGES.find((r) => r.id === f.engine);
    const cc = model.cc_displacement;
    if (!range || !('min' in range) || !cc || cc < range.min || cc > range.max) return false;
  }
  const q = f.search.trim().toLowerCase();
  if (q) {
    const haystack = `${model.name} ${model.brand} ${categoryOf(model)}`.toLowerCase();
    if (!haystack.includes(q)) return false;
  }
  return true;
}

export function hasActiveFilters(f: CatalogFilters): boolean {
  return f.search.trim() !== '' || f.brand !== ALL || f.category !== ALL || f.engine !== ALL;
}
