// Model picker: common Philippine models come first, but every model can still be found
import { describe, expect, it } from 'vitest';
import {
  BASE_MOTORCYCLE_MODELS,
  POPULAR_PH_MODELS,
  popularMotorcycleModels,
  searchMotorcycleModels,
} from '../../src/utils/motorcycleCatalog';

describe('popular models in the Philippines', () => {
  it('every popular name is a real model in the list (no typos)', () => {
    const names = new Set(BASE_MOTORCYCLE_MODELS.map((m) => m.name));
    expect(POPULAR_PH_MODELS.filter((n) => !names.has(n))).toEqual([]);
    expect(popularMotorcycleModels(BASE_MOTORCYCLE_MODELS).map((m) => m.name)).toEqual(POPULAR_PH_MODELS);
  });

  it('come first when searching', () => {
    expect(searchMotorcycleModels(BASE_MOTORCYCLE_MODELS, 'click')[0].name).toBe('Honda Click 125');
    expect(searchMotorcycleModels(BASE_MOTORCYCLE_MODELS, 'yamaha')[0].name).toBe('Yamaha Mio i 125');
  });

  it('other models can still be found', () => {
    expect(searchMotorcycleModels(BASE_MOTORCYCLE_MODELS, 'aprilia rs 660').map((m) => m.name)).toContain('Aprilia RS 660');
    expect(searchMotorcycleModels(BASE_MOTORCYCLE_MODELS, 'barako iii').map((m) => m.name)).toContain('Kawasaki Barako III');
  });
});
