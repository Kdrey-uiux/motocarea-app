import { supabase } from './supabase';
import { Motorcycle } from '../types/dashboard';

/** Plate without spaces or dashes, upper case: "nd 4582-1" -> "ND45821" (for comparing) */
export const cleanPlate = (str: string) => str.replace(/[^A-Za-z0-9]/g, '').toUpperCase();

/** Common motorcycles at the shop: one tap fills the model (names as in the catalog) */
export const POPULAR_MODELS = [
  'Honda Click 125',
  'Honda BeAT',
  'Yamaha Mio i 125',
  'Yamaha NMAX',
  'Yamaha Aerox',
  'Honda TMX125 Alpha',
  'Honda XRM125 DS',
  'Suzuki Raider R150 Fi',
];

export interface MotorcycleInput {
  model: string;
  plate: string;
  /** "" when the rider is not sure */
  year: string;
}

/**
 * What is wrong with the typed motorcycle, or null when it can be saved.
 * `exceptId` is the motorcycle being edited (its own plate is not a duplicate).
 */
export function motorcycleInputError(input: MotorcycleInput, own: Motorcycle[], exceptId?: string): string | null {
  if (input.model.trim().length < 2) return 'Please enter your motorcycle model.';
  if (cleanPlate(input.plate).length < 2) return 'Please enter the plate or MV file number (TEMP if none yet).';
  const plate = cleanPlate(input.plate);
  if (plate !== 'TEMP' && own.some((b) => b.id !== exceptId && cleanPlate(b.plate_number) === plate)) {
    return 'You already have a motorcycle with this plate.';
  }
  return null;
}

/** Saves a new motorcycle to the rider's garage. A plate the rider already has returns that motorcycle. */
export async function addRiderMotorcycle(
  userId: string,
  input: MotorcycleInput,
  own: Motorcycle[]
): Promise<{ bike?: Motorcycle; error?: string }> {
  const plate = cleanPlate(input.plate);
  const existing = plate !== 'TEMP' ? own.find((b) => cleanPlate(b.plate_number) === plate) : undefined;
  if (existing) return { bike: existing };

  const problem = motorcycleInputError(input, own);
  if (problem) return { error: problem };

  const { data, error } = await supabase
    .from('motorcycles')
    .insert({
      user_id: userId,
      model: input.model.trim(),
      plate_number: input.plate.trim().toUpperCase(),
      year_model: input.year || '',
      odometer: '0 km',
      status: 'Active',
      next_service: 'Due in 3,000 km',
    })
    .select()
    .single();
  if (error || !data) return { error: error?.message || 'Could not save your motorcycle. Please try again.' };
  return { bike: data as Motorcycle };
}

/** Fixes the model, plate or year of one of the rider's motorcycles */
export async function updateRiderMotorcycle(
  bikeId: string,
  input: MotorcycleInput,
  own: Motorcycle[]
): Promise<{ error?: string }> {
  const problem = motorcycleInputError(input, own, bikeId);
  if (problem) return { error: problem };
  const { error } = await supabase
    .from('motorcycles')
    .update({
      model: input.model.trim(),
      plate_number: input.plate.trim().toUpperCase(),
      year_model: input.year || '',
    })
    .eq('id', bikeId);
  return error ? { error: error.message || 'Could not save your changes. Please try again.' } : {};
}

/** "Skip for now" on the Add your motorcycle popup, remembered on this device */
const skipKey = (userId: string) => `motocare_add_bike_skipped_${userId}`;

export function hasSkippedAddBike(userId: string): boolean {
  try {
    return localStorage.getItem(skipKey(userId)) === '1';
  } catch {
    return false;
  }
}

export function rememberSkipAddBike(userId: string): void {
  try {
    localStorage.setItem(skipKey(userId), '1');
  } catch {
    // ignore (private mode)
  }
}
