import { useCallback, useEffect, useState } from 'react';
import { Motorcycle, UserProfile } from '../../types/dashboard';
import { Loader2, Plus, Edit3 } from '../../components/icons';
import { BTN_PRIMARY, BTN_SECONDARY } from '../../components/ui/buttonStyles';
import MotorcycleModal from '../modals/MotorcycleModal';
import RiderAvatar from '../components/RiderAvatar';
import { riderName } from '../navigation';
import { supabase } from '../../lib/supabase';
import {
  cancelPhoneRequest,
  fetchMyPhoneRequests,
  formatPhoneForDisplay,
  nextPhoneChangeDate,
  type PhoneChangeRequest,
} from '../../lib/phoneChangeService';
import { isRealPlate } from '../../lib/riderMotorcycles';
import ChangePhoneModal from '../modals/ChangePhoneModal';
import { CARD } from '../ui';

interface ProfileTabProps {
  userProfile: UserProfile | null;
  onOpenPasswordModal: () => void;
  /** False for riders who only sign in with Google (they have no MotoCare password) */
  canChangePassword?: boolean;
  userId?: string | null;
  /** The owner approved a new number: show it right away */
  onPhoneUpdated?: (phone: string) => void;
  /** The rider's motorcycles (My motorcycles) */
  motorcycles?: Motorcycle[];
  /** Motorcycles with an open booking or in the shop: not editable until done */
  busyBikeIds?: string[];
  /** Motorcycles the shop already serviced: only the shop can change them (migration 42) */
  servicedBikeIds?: string[];
  /** A motorcycle was added or edited: reload the garage */
  onMotorcyclesChanged?: () => void;
}

export default function ProfileTab({
  userProfile,
  onOpenPasswordModal,
  canChangePassword = true,
  userId,
  onPhoneUpdated,
  motorcycles = [],
  busyBikeIds = [],
  servicedBikeIds = [],
  onMotorcyclesChanged,
}: ProfileTabProps) {
  // My motorcycles: add, or edit one (null = closed, 'new' = add)
  const [bikeForm, setBikeForm] = useState<Motorcycle | 'new' | null>(null);
  // Mobile number changes go through the shop (migration 20)
  const [phoneRequests, setPhoneRequests] = useState<PhoneChangeRequest[]>([]);
  const [isPhoneModalOpen, setIsPhoneModalOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [phoneNotice, setPhoneNotice] = useState<string | null>(null);

  const loadPhoneRequests = useCallback(async () => {
    if (!userId) return;
    setPhoneRequests(await fetchMyPhoneRequests(userId));
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    fetchMyPhoneRequests(userId).then((rows) => {
      if (active) setPhoneRequests(rows);
    });
    // The owner's decision shows up live
    const channel = supabase
      .channel(`phone-requests-${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'phone_change_requests', filter: `user_id=eq.${userId}` },
        (payload) => {
          const row = payload.new as Partial<PhoneChangeRequest> | undefined;
          if (row?.status === 'APPROVED' && row.new_phone) onPhoneUpdated?.(row.new_phone);
          fetchMyPhoneRequests(userId).then((rows) => {
            if (active) setPhoneRequests(rows);
          });
        }
      )
      .subscribe();
    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [userId, onPhoneUpdated]);

  const pendingRequest = phoneRequests.find((r) => r.status === 'PENDING');
  const latestDecided = phoneRequests.find((r) => r.status === 'APPROVED' || r.status === 'DECLINED');
  const nextChangeDate = nextPhoneChangeDate(phoneRequests);

  const handleCancelRequest = async () => {
    if (!pendingRequest) return;
    setCancelling(true);
    const result = await cancelPhoneRequest(pendingRequest.id);
    setCancelling(false);
    setPhoneNotice(result.success ? 'Request cancelled.' : result.error || 'Could not cancel the request.');
    loadPhoneRequests();
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      {/* 1. Personal & Account Information Card (Bento Style) */}
      <div className={`${CARD} p-4 sm:p-7 space-y-6`}>
        {/* Header with Integrated Identity */}
        <div className="pb-5 border-b border-slate-100">
          <div className="flex items-center gap-3.5 min-w-0">
            <RiderAvatar profile={userProfile} size="xl" rounded="2xl" />
            <div className="min-w-0">
              <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-[-0.02em] leading-snug break-words">
                {riderName(userProfile)}
              </h2>
              <p className="text-xs text-slate-500 font-medium truncate">
                {userProfile?.email || 'N/A'}
              </p>
            </div>
          </div>
        </div>

        {/* Name and email are at the top of the card; the mobile number can be changed (through the shop) */}
        <div className="space-y-4">
          <div className="text-xs">
            <div className="space-y-1.5">
              <span className="block text-sm font-semibold text-slate-800">Mobile number</span>
              {/* Number + Change: only the shop changes it, after the rider asks */}
              <div className="flex items-center gap-2">
                <div className="flex-1 min-w-0 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-800 text-base sm:text-sm font-medium tabular-nums truncate">
                  {formatPhoneForDisplay(userProfile?.phone_number)}
                </div>
                {userId && !pendingRequest && (
                  <button
                    type="button"
                    onClick={() => {
                      setPhoneNotice(null);
                      setIsPhoneModalOpen(true);
                    }}
                    disabled={Boolean(nextChangeDate)}
                    title={nextChangeDate ? 'You can change your number once every 30 days' : undefined}
                    className={BTN_SECONDARY}
                  >
                    Change
                  </button>
                )}
              </div>

              {pendingRequest ? (
                <div className="mt-2 rounded-2xl bg-orange-50/50 border border-orange-200/80 px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3">
                  <div className="min-w-0 flex-1 text-sm leading-relaxed">
                    <p className="font-semibold text-slate-900">Waiting for the shop to approve</p>
                    <p className="text-[13px] text-slate-600 tabular-nums break-words">
                      {formatPhoneForDisplay(pendingRequest.old_phone)} → {formatPhoneForDisplay(pendingRequest.new_phone)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleCancelRequest}
                    disabled={cancelling}
                    className={`${BTN_SECONDARY} w-full sm:w-auto`}
                  >
                    {cancelling && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Cancel request
                  </button>
                </div>
              ) : nextChangeDate ? (
                <p className="text-[11px] text-slate-500">
                  Number changed recently. You can request another change on{' '}
                  {nextChangeDate.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })}.
                </p>
              ) : latestDecided?.status === 'DECLINED' ? (
                <p className="text-[11px] text-rose-600">
                  Your last request was declined{latestDecided.decline_reason ? `: ${latestDecided.decline_reason}` : '.'}
                </p>
              ) : (
                <p className="text-[11px] text-slate-400">To change it, send a request. The shop checks it’s you first.</p>
              )}
              {phoneNotice && <p className="text-[11px] text-slate-500">{phoneNotice}</p>}
            </div>
          </div>
        </div>
      </div>

      {/* 2. Password (riders who sign in with Google have none to change) */}
      {canChangePassword && (
        <div className={`${CARD} p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Password</h3>
            <p className="text-xs text-slate-500 mt-0.5">Change the password you use to sign in.</p>
          </div>
          <button type="button" onClick={onOpenPasswordModal} className={`${BTN_SECONDARY} w-full sm:w-auto`}>
            Change password
          </button>
        </div>
      )}

      {/* My motorcycles */}
      <div className={`${CARD} p-5 sm:p-6 space-y-4`}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">My motorcycles</h3>
            <p className="text-xs text-slate-500 mt-0.5">Saved here so booking a service is quicker.</p>
          </div>
          {userId && (
            <button type="button" onClick={() => setBikeForm('new')} className={BTN_PRIMARY}>
              <Plus className="w-4 h-4" />
              Add motorcycle
            </button>
          )}
        </div>

        {motorcycles.length === 0 ? (
          <p className="text-sm text-slate-500">No motorcycle yet. Add one to book faster.</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200">
            {motorcycles.map((bike) => {
              const busy = busyBikeIds.includes(bike.id);
              // A missing plate (TEMP) can still be filled in
              const locked = servicedBikeIds.includes(bike.id) && isRealPlate(bike.plate_number);
              return (
                <li key={bike.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">{bike.model}</p>
                    <p className="text-xs text-slate-500">
                      {bike.plate_number || 'No plate'}
                      {bike.year_model ? ` · ${bike.year_model}` : ''}
                    </p>
                  </div>
                  {busy ? (
                    <span className="text-xs text-slate-400 shrink-0">Has an open booking</span>
                  ) : locked ? (
                    <span
                      className="text-xs text-slate-400 shrink-0 text-right"
                      title="Already serviced here, so its records stay true. Message the shop to fix a mistake."
                    >
                      Ask the shop to edit
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setBikeForm(bike)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-600 hover:text-orange-700 cursor-pointer shrink-0"
                      aria-label={`Edit ${bike.model}`}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Edit
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {userId && (
        <MotorcycleModal
          isOpen={bikeForm !== null}
          userId={userId}
          motorcycles={motorcycles}
          editing={bikeForm === 'new' ? null : bikeForm}
          onClose={() => setBikeForm(null)}
          onSaved={() => {
            setBikeForm(null);
            onMotorcyclesChanged?.();
          }}
        />
      )}

      {/* Mounted only while open, so every visit starts with an empty form */}
      {userId && isPhoneModalOpen && (
        <ChangePhoneModal
          isOpen={isPhoneModalOpen}
          onClose={() => setIsPhoneModalOpen(false)}
          userId={userId}
          currentPhone={userProfile?.phone_number}
          onSent={() => {
            setPhoneNotice('Request sent. The shop will check it is you, then change your number.');
            loadPhoneRequests();
          }}
        />
      )}
    </div>
  );
}
