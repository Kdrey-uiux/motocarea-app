import { useEffect, useState } from 'react';
import { db } from '../../lib/supabase';
import { toast } from '../utils/toast';
import { Loader2 } from '../../components/icons';
import StatusStrip from '../../components/ui/StatusStrip';
import { BTN_PRIMARY, BTN_SECONDARY } from '../../components/ui/buttonStyles';
import {
  approvePhoneChange,
  declinePhoneChange,
  fetchPendingPhoneRequests,
  formatPhoneForDisplay,
  type PhoneChangeRequest,
} from '../../lib/phoneChangeService';

function timeAgo(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days > 1 ? 's' : ''} ago`;
}

/**
 * Owner only: riders asking to change their mobile number. The owner checks it's really
 * them, then Approve (the database changes the number, tells the rider, logs it) or Decline.
 * Hidden when there's nothing waiting.
 */
export default function PhoneRequestsCard() {
  const [requests, setRequests] = useState<PhoneChangeRequest[]>([]);
  // Which request is asking "are you sure?" and in which way
  const [confirming, setConfirming] = useState<{ id: string; action: 'approve' | 'decline' } | null>(null);
  const [declineReason, setDeclineReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = () =>
      fetchPendingPhoneRequests().then((rows) => {
        if (active) setRequests(rows);
      });
    load();
    // New requests and cancellations show up live (only the owner receives these rows)
    const channel = db()
      .channel('owner-phone-requests')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'phone_change_requests' }, load)
      .subscribe();
    return () => {
      active = false;
      db().removeChannel(channel);
    };
  }, []);

  if (requests.length === 0) return null;

  const decide = async (req: PhoneChangeRequest, action: 'approve' | 'decline') => {
    if (action === 'decline' && declineReason.trim().length < 3) {
      toast.error('Please give the rider a reason.');
      return;
    }
    setBusyId(req.id);
    const result =
      action === 'approve' ? await approvePhoneChange(req.id) : await declinePhoneChange(req.id, declineReason);
    setBusyId(null);
    if (!result.success) {
      toast.error(result.error || 'Something went wrong.');
      return;
    }
    toast.success(
      action === 'approve'
        ? `${req.rider_name}'s number is now ${formatPhoneForDisplay(req.new_phone)}.`
        : `Declined. ${req.rider_name} has been told why.`
    );
    setConfirming(null);
    setDeclineReason('');
    setRequests((prev) => prev.filter((r) => r.id !== req.id));
  };

  // One at a time (oldest first), in the same slim card as the booking requests
  const req = requests[0];
  const isConfirming = confirming?.id === req.id;
  const busy = busyId === req.id;

  return (
    <StatusStrip
      status="Number change request"
      title={
        <>
          {req.rider_name}:{' '}
          <span className="font-normal text-slate-500 tabular-nums whitespace-nowrap">{formatPhoneForDisplay(req.old_phone)}</span>
          {' → '}
          <span className="tabular-nums whitespace-nowrap">{formatPhoneForDisplay(req.new_phone)}</span>
        </>
      }
      detail={`“${req.reason}” · ${timeAgo(req.requested_at)}${requests.length > 1 ? ` · 1 of ${requests.length}` : ''}`}
      actions={
        !isConfirming && (
          <>
            <button type="button" onClick={() => setConfirming({ id: req.id, action: 'decline' })} className={BTN_SECONDARY}>
              Decline
            </button>
            <button type="button" onClick={() => setConfirming({ id: req.id, action: 'approve' })} className={BTN_PRIMARY}>
              Approve
            </button>
          </>
        )
      }
    >
      {/* Step 2: confirm (approve) or give a reason (decline) */}
      {isConfirming && confirming.action === 'approve' && (
        <div className="mt-3 pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center gap-3">
          <p className="flex-1 text-sm text-slate-600 leading-relaxed">
            Did you confirm it’s {req.rider_name}? For example, call {formatPhoneForDisplay(req.old_phone)}, ask in chat, or
            check in person. The number changes right away.
          </p>
          <div className="flex gap-2 shrink-0">
            <button type="button" onClick={() => setConfirming(null)} disabled={busy} className={BTN_SECONDARY}>
              Back
            </button>
            <button type="button" onClick={() => decide(req, 'approve')} disabled={busy} className={BTN_PRIMARY}>
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              Yes, change it
            </button>
          </div>
        </div>
      )}

      {isConfirming && confirming.action === 'decline' && (
        <div className="mt-3 pt-3 border-t border-slate-100 space-y-2.5">
          <label htmlFor={`decline-${req.id}`} className="block text-sm font-semibold text-slate-700">
            Reason for the rider
          </label>
          <textarea
            id={`decline-${req.id}`}
            rows={2}
            maxLength={300}
            value={declineReason}
            onChange={(e) => setDeclineReason(e.target.value)}
            placeholder="e.g. We couldn't confirm it's you. Please visit the shop with a valid ID."
            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10 transition resize-none"
          />
          <div className="flex gap-2 justify-end">
            <button
              type="button"
              onClick={() => {
                setConfirming(null);
                setDeclineReason('');
              }}
              disabled={busy}
              className={BTN_SECONDARY}
            >
              Back
            </button>
            <button
              type="button"
              onClick={() => decide(req, 'decline')}
              disabled={busy}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold transition active:scale-95 cursor-pointer disabled:opacity-50"
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              Decline request
            </button>
          </div>
        </div>
      )}
    </StatusStrip>
  );
}
