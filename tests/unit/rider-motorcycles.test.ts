// New rider's motorcycle: the form check, the one-tap models, and the overhaul price by engine size
import { describe, expect, it } from 'vitest';
import { cleanPlate, motorcycleInputError, POPULAR_MODELS } from '../../src/lib/riderMotorcycles';
import { BASE_MOTORCYCLE_MODELS, ccFromName } from '../../src/utils/motorcycleCatalog';
import { BASE_MOTORCYCLE_SERVICES, formatServicePrice, formatEstimateTotal, priceForBike } from '../../src/utils/serviceCatalog';
import type { Motorcycle } from '../../src/types/dashboard';

const bike = (id: string, plate: string): Motorcycle => ({
  id,
  model: 'Honda Click 125',
  plate_number: plate,
  year_model: '',
  odometer: '0 km',
  status: 'Active',
  next_service: '',
});

describe('motorcycle form', () => {
  it('needs a model and a plate', () => {
    expect(motorcycleInputError({ model: '', plate: 'ND 45821', year: '' }, [])).toMatch(/model/);
    expect(motorcycleInputError({ model: 'Honda Click 125', plate: ' ', year: '' }, [])).toMatch(/plate/);
    expect(motorcycleInputError({ model: 'Honda Click 125', plate: 'ND 45821', year: '' }, [])).toBeNull();
  });

  it('catches a plate the rider already has, but not the one being edited, and allows several TEMP', () => {
    const own = [bike('a', 'ND 45821'), bike('b', 'TEMP')];
    expect(motorcycleInputError({ model: 'Yamaha NMAX', plate: 'nd-45821', year: '' }, own)).toMatch(/already/);
    expect(motorcycleInputError({ model: 'Yamaha NMAX', plate: 'ND45821', year: '' }, own, 'a')).toBeNull();
    expect(motorcycleInputError({ model: 'Yamaha NMAX', plate: 'temp', year: '' }, own)).toBeNull();
    expect(cleanPlate(' nd 4582-1 ')).toBe('ND45821');
  });

  it('one-tap models are all in the motorcycle list', () => {
    const names = BASE_MOTORCYCLE_MODELS.map((m) => m.name);
    for (const name of POPULAR_MODELS) expect(names).toContain(name);
  });
});

describe('overhaul price by engine size', () => {
  const top = BASE_MOTORCYCLE_SERVICES.find((s) => s.name === 'Top Overhaul / Refresh')!;
  const engine = BASE_MOTORCYCLE_SERVICES.find((s) => s.name === 'Engine Overhaul')!;
  const cvt = BASE_MOTORCYCLE_SERVICES.find((s) => s.name === 'CVT Cleaning')!;

  it('reads the engine size from the model name', () => {
    expect(ccFromName('Honda Click 125')).toBe(125);
    expect(ccFromName('Honda XRM125 DS')).toBe(125);
    expect(ccFromName('Yamaha NMAX')).toBeNull();
  });

  it('a 110–125cc motorcycle gets the small-motorcycle price', () => {
    expect(formatServicePrice(priceForBike(top, 125))).toBe('₱1,200');
    expect(formatServicePrice(priceForBike(engine, 110))).toBe('₱2,200');
    expect(formatEstimateTotal([priceForBike(top, 125), priceForBike(cvt, 125)])).toBe('₱1,450');
  });

  it('150cc and up, or an unknown size, keeps the range', () => {
    expect(formatServicePrice(priceForBike(top, 155))).toBe('₱1,200 – ₱1,900');
    expect(formatServicePrice(priceForBike(engine, null))).toBe('₱2,200 – ₱3,200');
    expect(formatServicePrice(priceForBike(cvt, 125))).toBe('₱250');
  });
});
