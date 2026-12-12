import { useCallback, useEffect, useState } from 'react';
import { Motorcycle, UserProfile } from '../../types/dashboard';
import { Bike, Loader2, Plus, Edit3 } from '../../components/icons';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_SECONDARY_SM } from '../../components/ui/buttonStyles';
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
import { isPhoneVerificationRequired } from '../../utils/riderProfile';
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
  // No SMS code yet (migration 30 switch OFF): the rider changes the number right away (migration 51)
  const [directPhoneChange, setDirectPhoneChange] = useState(false);

  useEffect(() => {
    let active = true;
    isPhoneVerificationRequired().then((required) => {
      if (active) setDirectPhoneChange(!required);
    });
    return () => {
      active = false;
    };
  }, []);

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

  const phoneHelper = pendingRequest
    ? null
    : directPhoneChange
      ? 'The shop calls or texts this number about your bookings.'
      : nextChangeDate
        ? `Changed recently. You can ask again on ${nextChangeDate.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })}.`
        : latestDecided?.status === 'DECLINED'
          ? `Your last request was declined${latestDecided.decline_reason ? `: ${latestDecided.decline_reason}` : '.'}`
          : 'To change it, send a request. The shop checks it’s you first.';
  const phoneLocked = !directPhoneChange && Boolean(nextChangeDate);

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      {/* 1. Account: who you are, then the two things you can change */}
      <section className={`${CARD} overflow-hidden`}>
        <div className="relative px-5 sm:px-7 py-6 sm:py-7 bg-gradient-to-br from-orange-100/70 via-orange-50/40 to-white border-b border-slate-100">
          <div className="flex items-center gap-4 sm:gap-5 min-w-0">
            <RiderAvatar profile={userProfile} size="xl" rounded="2xl" />
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-orange-600">My profile</p>
              <h2 className="mt-0.5 text-xl sm:text-2xl font-extrabold text-slate-900 tracking-[-0.02em] leading-snug break-words">
                {riderName(userProfile)}
              </h2>
            </div>
          </div>
        </div>

        <ul className="divide-y divide-slate-100">
          {/* Email: the sign-in email, where booking emails go */}
          <li className="px-5 sm:px-7 py-4 sm:py-5 grid grid-cols-[1fr_auto] sm:grid-cols-[11rem_1fr_auto] items-center gap-x-4 gap-y-1">
            <p className="text-sm font-semibold text-slate-700 col-span-2 sm:col-span-1">Email</p>
            <div className="min-w-0 col-span-2 sm:col-span-2">
              <p className="text-[15px] text-slate-900 truncate">{userProfile?.email || 'No email'}</p>
              <p className="text-xs text-slate-400">Booking updates and reminders go here.</p>
            </div>
          </li>

          {/* Mobile number: changes right away while there's no SMS code; otherwise the shop approves it */}
          <li className="px-5 sm:px-7 py-4 sm:py-5 grid grid-cols-[1fr_auto] sm:grid-cols-[11rem_1fr_auto] items-center gap-x-4 gap-y-1">
            <p className="text-sm font-semibold text-slate-700 col-span-2 sm:col-span-1">Mobile number</p>
            <div className="min-w-0">
              <p className="text-[15px] text-slate-900 tabular-nums truncate">{formatPhoneForDisplay(userProfile?.phone_number)}</p>
              {phoneHelper && (
                <p className={`text-xs ${!directPhoneChange && latestDecided?.status === 'DECLINED' && !nextChangeDate ? 'text-rose-600' : 'text-slate-400'}`}>
                  {phoneHelper}
                </p>
              )}
              {phoneNotice && <p className="text-xs font-medium text-slate-600">{phoneNotice}</p>}
            </div>
            {userId && !pendingRequest ? (
              <button
                type="button"
                onClick={() => {
                  setPhoneNotice(null);
                  setIsPhoneModalOpen(true);
                }}
                disabled={phoneLocked}
                title={phoneLocked ? 'You can change your number once every 30 days' : undefined}
                className={`${BTN_SECONDARY_SM} disabled:opacity-50 disabled:cursor-not-allowed`}
              >
                Change
              </button>
            ) : (
              <span />
            )}

            {pendingRequest && (
              <div className="col-span-2 sm:col-start-2 sm:col-span-2 mt-2 rounded-2xl bg-orange-50/60 border border-orange-200/80 px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3">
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
            )}
          </li>

          {/* Password (riders who sign in with Google have none) */}
          <li className="px-5 sm:px-7 py-4 sm:py-5 grid grid-cols-[1fr_auto] sm:grid-cols-[11rem_1fr_auto] items-center gap-x-4 gap-y-1">
            <p className="text-sm font-semibold text-slate-700 col-span-2 sm:col-span-1">Password</p>
            <div className="min-w-0">
              <p className="text-[15px] text-slate-900">{canChangePassword ? '••••••••' : 'You sign in with Google'}</p>
              <p className="text-xs text-slate-400">
                {canChangePassword ? 'Used with your email or number to sign in.' : 'No MotoCare password needed.'}
              </p>
            </div>
            {canChangePassword ? (
              <button type="button" onClick={onOpenPasswordModal} className={BTN_SECONDARY_SM}>
                Change
              </button>
            ) : (
              <span />
            )}
          </li>
        </ul>
      </section>

      {/* 2. My motorcycles */}
      <section className={`${CARD} p-5 sm:p-7 space-y-4`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              My motorcycles
              {motorcycles.length > 0 && <span className="ml-1.5 text-slate-400 font-semibold">{motorcycles.length}</span>}
            </h3>
            <p className="text-sm text-slate-500">Saved here so booking a service is quicker.</p>
          </div>
          {userId && motorcycles.length > 0 && (
            <button type="button" onClick={() => setBikeForm('new')} className={`${BTN_PRIMARY} self-start sm:self-auto`}>
              <Plus className="w-4 h-4" />
              Add motorcycle
            </button>
          )}
        </div>

        {motorcycles.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-5 py-8 text-center">
            <span className="mx-auto w-12 h-12 rounded-2xl bg-orange-50 text-orange-500 flex items-center justify-center">
              <Bike className="w-6 h-6" />
            </span>
            <p className="mt-3 text-sm font-semibold text-slate-900">No motorcycle yet</p>
            <p className="mt-1 text-sm text-slate-500">Add one so you can book a service in a few taps.</p>
            {userId && (
              <button type="button" onClick={() => setBikeForm('new')} className={`${BTN_PRIMARY} mt-4`}>
                <Plus className="w-4 h-4" />
                Add motorcycle
              </button>
            )}
          </div>
        ) : (
          <ul className={`grid gap-3 ${motorcycles.length > 1 ? 'sm:grid-cols-2' : ''}`}>
            {motorcycles.map((bike) => {
              const busy = busyBikeIds.includes(bike.id);
              // A missing plate (TEMP) can still be filled in
              const locked = servicedBikeIds.includes(bike.id) && isRealPlate(bike.plate_number);
              const realPlate = isRealPlate(bike.plate_number);
              return (
                <li
                  key={bike.id}
                  className="group rounded-2xl border border-slate-200/80 bg-white p-4 transition-all duration-300 hover:-translate-y-0.5 hover:border-orange-200 hover:shadow-[0_12px_28px_-14px_rgba(234,88,12,0.35)]"
                >
                  <div className="flex items-start gap-3.5">
                    <span className="shrink-0 w-12 h-12 rounded-2xl bg-gradient-to-br from-orange-50 to-amber-50 border border-orange-100 text-orange-500 flex items-center justify-center" aria-hidden="true">
                      <Bike className="w-6 h-6" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-bold text-slate-900 leading-snug break-words">{bike.model}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold tracking-[0.12em] uppercase ${
                            realPlate ? 'border-slate-300 bg-slate-50 text-slate-800' : 'border-dashed border-slate-300 text-slate-400'
                          }`}
                        >
                          {realPlate ? bike.plate_number : 'No plate yet'}
                        </span>
                        {bike.year_model && <span className="text-xs text-slate-500">{bike.year_model}</span>}
                      </div>
                    </div>
                    {!busy && !locked && (
                      <button
                        type="button"
                        onClick={() => setBikeForm(bike)}
                        className={`${BTN_SECONDARY_SM} shrink-0`}
                        aria-label={`Edit ${bike.model}`}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                    )}
                  </div>
                  {(busy || locked) && (
                    <p
                      className={`mt-3 pt-3 border-t border-slate-100 text-xs ${busy ? 'text-amber-700' : 'text-slate-500'}`}
                      title={locked && !busy ? 'Already serviced here, so its records stay true. Message the shop to fix a mistake.' : undefined}
                    >
                      {busy ? 'Has an open booking. You can edit it after the service.' : 'Serviced here. To fix a detail, message the shop.'}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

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
          direct={directPhoneChange}
          onSent={(newPhone) => {
            if (newPhone) {
              onPhoneUpdated?.(newPhone);
              setPhoneNotice('Number saved.');
              return;
            }
            setPhoneNotice('Request sent. The shop will check it is you, then change your number.');
            loadPhoneRequests();
          }}
        />
      )}
    </div>
  );
}
