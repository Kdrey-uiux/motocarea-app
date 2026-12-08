// Vehicles › Model catalog: Brand, Category and Engine dropdowns plus the search box
import { describe, expect, it } from 'vitest';
import {
  ALL,
  NO_FILTERS,
  dropdownValues,
  categoryOf,
  matchesCatalogFilters,
  hasActiveFilters,
} from '../../src/internal/utils/catalogFilters';

const models = [
  { name: 'Honda Click 125i', brand: 'Honda', category: 'Scooter', cc_displacement: 125 },
  { name: 'Yamaha NMAX 155', brand: 'Yamaha', category: 'Scooter', cc_displacement: 155 },
  { name: 'Kawasaki Ninja 650', brand: 'Kawasaki', category: 'Sport', cc_displacement: 650 },
  { name: 'Honda TMX 125', brand: 'Honda', category: null, cc_displacement: 125 },
  { name: 'Aprilia SR GT Standard', brand: 'Aprilia', category: 'Scooter', cc_displacement: null },
];

const names = (f: Partial<typeof NO_FILTERS>) =>
  models.filter((m) => matchesCatalogFilters(m, { ...NO_FILTERS, ...f })).map((m) => m.name);

describe('model catalog filters', () => {
  it('dropdowns list each brand and category once, "All" first', () => {
    expect(dropdownValues(models, (m) => m.brand)).toEqual([ALL, 'Aprilia', 'Honda', 'Kawasaki', 'Yamaha']);
    expect(dropdownValues(models, categoryOf)).toEqual([ALL, 'Scooter', 'Sport', 'Standard']);
  });

  it('no filters shows everything', () => {
    expect(names({})).toHaveLength(models.length);
    expect(hasActiveFilters(NO_FILTERS)).toBe(false);
  });

  it('filters by brand, category and engine together', () => {
    expect(names({ brand: 'Honda' })).toEqual(['Honda Click 125i', 'Honda TMX 125']);
    expect(names({ category: 'Standard' })).toEqual(['Honda TMX 125']);
    expect(names({ engine: 'small' })).toEqual(['Honda Click 125i', 'Honda TMX 125']);
    expect(names({ engine: 'mid' })).toEqual(['Yamaha NMAX 155']);
    expect(names({ engine: 'big' })).toEqual(['Kawasaki Ninja 650']);
    expect(names({ brand: 'Honda', category: 'Scooter', engine: 'small' })).toEqual(['Honda Click 125i']);
    expect(hasActiveFilters({ ...NO_FILTERS, engine: 'big' })).toBe(true);
  });

  it('a model without cc only shows under "All engines"', () => {
    expect(names({ brand: 'Aprilia' })).toEqual(['Aprilia SR GT Standard']);
    expect(names({ brand: 'Aprilia', engine: 'small' })).toEqual([]);
  });

  it('search still finds model, brand or category words', () => {
    expect(names({ search: 'nmax' })).toEqual(['Yamaha NMAX 155']);
    expect(names({ search: 'kawasaki' })).toEqual(['Kawasaki Ninja 650']);
    expect(names({ search: 'sport' })).toEqual(['Kawasaki Ninja 650']);
  });
});
