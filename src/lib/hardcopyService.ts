import { db } from './supabase';
import { newHardcopyId } from '../utils/ticketCode';

export interface HardcopyRequest {
  id: string; // e.g. "HR-7KQ4P9"
  userId: string;
  customerName: string;
  customerPhone?: string;
  /** Missing on requests made before migration 42 */
  motorcycleId?: string;
  bikeModel: string;
  plateNumber: string;
  purpose: string;
  notes?: string;
  status: 'PENDING' | 'READY_FOR_PICKUP' | 'CLAIMED';
  createdAt: string;
  readyAt?: string;
  claimedAt?: string;
}

/** A motorcycle the rider can ask a maintenance record for */
export interface RecordBike {
  id: string;
  model: string;
  plate_number: string;
}

/** Motorcycles with at least one Released service (newest first, as in the history) */
export function recordEligibleBikes(
  history: {
    status: string;
    motorcycle_id?: string | null;
    motorcycles?: { model?: string | null; plate_number?: string | null } | null;
  }[]
): RecordBike[] {
  const bikes = new Map<string, RecordBike>();
  for (const t of history) {
    if (t.status !== 'COMPLETED' || !t.motorcycle_id || bikes.has(t.motorcycle_id)) continue;
    bikes.set(t.motorcycle_id, {
      id: t.motorcycle_id,
      model: t.motorcycles?.model || 'Motorcycle',
      plate_number: t.motorcycles?.plate_number || '',
    });
  }
  return [...bikes.values()];
}

/** The rider already asked for this motorcycle and hasn't claimed it yet */
export function hasOpenRecordRequest(
  bike: RecordBike,
  requests: Pick<HardcopyRequest, 'motorcycleId' | 'plateNumber' | 'status'>[]
): boolean {
  return requests.some(
    (r) =>
      r.status !== 'CLAIMED' && (r.motorcycleId ? r.motorcycleId === bike.id : r.plateNumber === bike.plate_number)
  );
}

export const HARDCOPY_BROADCAST_CHANNEL = 'motocare_hardcopy_realtime';
const BROADCAST_CHANNEL = HARDCOPY_BROADCAST_CHANNEL;

/**
 * Extract structured hardcopy requests from messages table
 */
export async function fetchHardcopyRequests(userId?: string): Promise<HardcopyRequest[]> {
  try {
    let query = db()
      .from('messages')
      .select('*')
      .order('created_at', { ascending: true });

    if (userId) {
      query = query.eq('user_id', userId);
    }

    const { data, error } = await query;
    if (error || !data) return [];

    // Request ids are only unique per customer, so key by owner + id
    const requestMap = new Map<string, HardcopyRequest>();
    const keyOf = (ownerId: string, requestId: string) => `${ownerId}:${requestId}`;

    data.forEach((msg) => {
      const text: string = msg.message || '';
      if (text.startsWith('[HARDCOPY_REQUEST]')) {
        try {
          const jsonStr = text.replace('[HARDCOPY_REQUEST]', '').trim();
          const req = JSON.parse(jsonStr) as HardcopyRequest;
          if (req.id) {
            requestMap.set(keyOf(msg.user_id, req.id), {
              ...req,
              // Always the conversation's real owner, never an id written inside the request
              userId: msg.user_id,
              createdAt: req.createdAt || msg.created_at,
            });
          }
        } catch {
          // ignore corrupted message
        }
      } else if (
        text.startsWith('[HARDCOPY_STATUS_UPDATE]') &&
        // Ready / claimed only counts when the shop sent it (migration 18 also blocks riders)
        (msg.sender_role === 'admin' || msg.sender_role === 'staff')
      ) {
        try {
          const jsonStr = text.replace('[HARDCOPY_STATUS_UPDATE]', '').trim();
          const update = JSON.parse(jsonStr);
          const key = update.requestId ? keyOf(msg.user_id, update.requestId) : '';
          if (key && requestMap.has(key)) {
            const existing = requestMap.get(key)!;
            requestMap.set(key, {
              ...existing,
              status: update.status || existing.status,
              readyAt: update.readyAt || existing.readyAt,
              claimedAt: update.claimedAt || existing.claimedAt,
            });
          }
        } catch {
          // ignore
        }
      }
    });

    return Array.from(requestMap.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch (err) {
    console.error('Error fetching hardcopy requests:', err);
    return [];
  }
}

/**
 * Rider submits a request for certified hardcopy
 */
export async function createHardcopyRequest(params: {
  userId: string;
  customerName: string;
  customerPhone?: string;
  motorcycleId: string;
  bikeModel: string;
  plateNumber: string;
  purpose: string;
  notes?: string;
}): Promise<HardcopyRequest | null> {
  try {
    const requestId = newHardcopyId();
    const newReq: HardcopyRequest = {
      id: requestId,
      userId: params.userId,
      customerName: params.customerName,
      customerPhone: params.customerPhone || 'N/A',
      motorcycleId: params.motorcycleId,
      bikeModel: params.bikeModel,
      plateNumber: params.plateNumber,
      purpose: params.purpose,
      notes: params.notes || '',
      status: 'PENDING',
      createdAt: new Date().toISOString(),
    };

    // 1. Insert into messages table
    const { error } = await db().from('messages').insert({
      user_id: params.userId,
      sender_role: 'customer',
      message: `[HARDCOPY_REQUEST] ${JSON.stringify(newReq)}`,
    });

    if (error) {
      console.error('Failed to insert hardcopy request:', error);
      return null;
    }

    // 2. Broadcast realtime event to Admin
    try {
      const channel = db().channel(BROADCAST_CHANNEL);
      await channel.send({
        type: 'broadcast',
        event: 'NEW_HARDCOPY_REQUEST',
        // Signal only: broadcasts skip the database rules, so no names, numbers or plates
        payload: { id: newReq.id },
      });
    } catch {
      // Broadcast fallback
    }

    return newReq;
  } catch (err) {
    console.error('Error creating hardcopy request:', err);
    return null;
  }
}

/**
 * Admin updates hardcopy status (e.g. READY_FOR_PICKUP or CLAIMED)
 */
export async function updateHardcopyStatus(params: {
  requestId: string;
  userId: string;
  bikeModel: string;
  status: 'READY_FOR_PICKUP' | 'CLAIMED';
}): Promise<boolean> {
  try {
    const updatePayload = {
      requestId: params.requestId,
      bikeModel: params.bikeModel,
      status: params.status,
      readyAt: params.status === 'READY_FOR_PICKUP' ? new Date().toISOString() : undefined,
      claimedAt: params.status === 'CLAIMED' ? new Date().toISOString() : undefined,
    };

    const friendlyMsg =
      params.status === 'READY_FOR_PICKUP'
        ? `Your maintenance record for ${params.bikeModel} is ready. Bring your motorcycle and its OR/CR to the shop so we can check them, then we print, sign and stamp it.`
        : `You got your maintenance record for ${params.bikeModel}. Thank you!`;

    // 1. Insert update message
    const { error } = await db().from('messages').insert({
      user_id: params.userId,
      sender_role: 'admin',
      message: `[HARDCOPY_STATUS_UPDATE] ${JSON.stringify(updatePayload)}`,
    });

    if (error) {
      console.error('Failed to update hardcopy status:', error);
      return false;
    }

    // Also send friendly text chat so customer sees the update in their regular chat feed
    await db().from('messages').insert({
      user_id: params.userId,
      sender_role: 'admin',
      message: friendlyMsg,
    });

    // 2. Broadcast realtime update
    try {
      const channel = db().channel(BROADCAST_CHANNEL);
      await channel.send({
        type: 'broadcast',
        event: 'HARDCOPY_STATUS_CHANGED',
        // Signal only (listeners reload from the database)
        payload: {},
      });
    } catch {
      // broadcast fallback
    }

    return true;
  } catch (err) {
    console.error('Error updating hardcopy status:', err);
    return false;
  }
}
