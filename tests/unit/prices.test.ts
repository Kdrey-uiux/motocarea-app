// Service estimate prices (Garahe Motoworks price board): labor only, shown to riders as estimates
import { describe, expect, it } from 'vitest';
import {
  BASE_MOTORCYCLE_SERVICES,
  formatEstimateTotal,
  formatServicePrice,
} from '../../src/utils/serviceCatalog';

const byName = (name: string) => {
  const s = BASE_MOTORCYCLE_SERVICES.find((x) => x.name === name);
  if (!s) throw new Error(`missing service ${name}`);
  return s;
};

describe('service prices', () => {
  it('formats one price, a range, a starting price, and no price', () => {
    expect(formatServicePrice({ priceMin: 250 })).toBe('₱250');
    expect(formatServicePrice({ priceMin: 1200, priceMax: 1900 })).toBe('₱1,200 – ₱1,900');
    expect(formatServicePrice({ priceMin: 100, priceFrom: true })).toBe('From ₱100');
    expect(formatServicePrice({})).toBe('Quoted at the shop');
    expect(formatServicePrice({ priceMin: null })).toBe('Quoted at the shop');
  });

  it('matches the price board', () => {
    expect(byName('CVT Cleaning').estimatedCost).toBe('₱250');
    expect(byName('Throttle Body Cleaning').estimatedCost).toBe('₱500');
    expect(byName('Engine Overhaul').estimatedCost).toBe('₱2,200 – ₱3,200');
    expect(byName('Wiring Repair').estimatedCost).toBe('From ₱100');
    expect(byName('Check-up / Diagnose').estimatedCost).toBe('Quoted at the shop');
  });

  it('adds up several services', () => {
    expect(formatEstimateTotal([byName('CVT Cleaning'), byName('Magneto Clean / Paint')])).toBe('₱600');
    expect(formatEstimateTotal([byName('CVT Cleaning'), byName('Change Oil')])).toBe('₱300 – ₱320');
    expect(formatEstimateTotal([byName('Wiring Repair'), byName('CVT Cleaning')])).toBe('From ₱350');
    expect(formatEstimateTotal([byName('Check-up / Diagnose'), byName('CVT Cleaning')])).toBe(
      '₱250 + the rest quoted at the shop'
    );
    expect(formatEstimateTotal([byName('Check-up / Diagnose')])).toBe('Quoted at the shop');
  });
});
