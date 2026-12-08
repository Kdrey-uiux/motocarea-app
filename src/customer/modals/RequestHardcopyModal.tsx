import { createPortal } from 'react-dom';
import { useRef, useState } from 'react';
import { Loader2 } from '../../components/icons';
import { UserProfile } from '../../types/dashboard';
import { createHardcopyRequest, HardcopyRequest } from '../../lib/hardcopyService';
import { ScrollLock } from '../../hooks/useLockBodyScroll';
import { BTN_SECONDARY } from '../../components/ui/buttonStyles';
import TopToast, { TopToastMessage } from '../components/TopToast';

interface RequestHardcopyModalProps {
  isOpen: boolean;
  onClose: () => void;
  userId: string | null;
  userProfile: UserProfile | null;
  uniqueBikes: Array<{ model: string; plate_number: string }>;
  /** Kept for callers; the rider always picks on purpose (nothing is pre-selected) */
  initialBikePlate?: string;
  onSuccess: (newReq: HardcopyRequest) => void;
}

/** What the copy is for (saved as the request's purpose, read by the shop) */
const PURPOSES = ['Selling the motorcycle', 'Warranty or insurance', 'Bank or loan', 'For my own records'];
const ALL = 'all';
const NOTES_MAX = 200;

/** Chip look shared by the motorcycle and purpose choices (same as the Cancel booking popup) */
const chip = (isOn: boolean) =>
  `min-h-9 px-3.5 py-1.5 rounded-full text-sm font-medium text-left transition cursor-pointer ${
    isOn ? 'bg-orange-500 text-white' : 'bg-white border border-slate-200 text-slate-700 hover:border-orange-300'
  }`;

/** Ask the shop for a stamped, signed copy of the service history. Nothing is picked until the rider picks. */
export default function RequestHardcopyModal({
  isOpen,
  onClose,
  userId,
  userProfile,
  uniqueBikes,
  onSuccess,
}: RequestHardcopyModalProps) {
  const onlyBike = uniqueBikes.length === 1 ? uniqueBikes[0].plate_number : null;
  const [plate, setPlate] = useState<string | null>(null);
  const [purpose, setPurpose] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<TopToastMessage | null>(null);
  const toastSeq = useRef(0);

  // A fresh form every time the popup opens
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setPlate(null);
      setPurpose(null);
      setNotes('');
      setToast(null);
    }
  }

  if (!isOpen) return null;

  // One motorcycle: nothing to choose
  const chosenPlate = onlyBike ?? plate;
  const targetBike = uniqueBikes.find((b) => b.plate_number.toLowerCase() === (chosenPlate || '').toLowerCase());
  const canSend = Boolean(chosenPlate && purpose) && !loading;

  const showProblem = (message: string) => {
    toastSeq.current += 1;
    setToast({ key: toastSeq.current, tone: 'problem', title: "Couldn't send your request", message });
  };

  const handleSubmit = async () => {
    if (!chosenPlate || !purpose || loading) return;
    if (!userId) {
      showProblem('Please sign in again, then try once more.');
      return;
    }
    setLoading(true);
    try {
      const res = await createHardcopyRequest({
        userId,
        customerName: userProfile?.full_name || 'Rider',
        customerPhone: userProfile?.phone_number || 'N/A',
        bikeModel: targetBike ? targetBike.model : 'All my motorcycles',
        plateNumber: targetBike ? targetBike.plate_number : 'All',
        purpose,
        notes: notes.trim(),
      });
      if (!res) throw new Error('Please check your connection and try again.');
      onSuccess(res);
      onClose();
    } catch (err: unknown) {
      showProblem((err instanceof Error && err.message) || 'Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // Phones: a sheet from the bottom; bigger screens: a box in the middle
  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center sm:p-4"
      onClick={() => !loading && onClose()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="hardcopy-title"
    >
      <ScrollLock />
      <TopToast toast={toast} onClose={() => setToast(null)} />
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white w-full sm:max-w-md max-h-[92dvh] flex flex-col rounded-t-[2rem] sm:rounded-[2rem] shadow-2xl text-left animate-in fade-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200"
      >
        <div className="flex-1 overflow-y-auto px-5 pt-3 sm:px-7 sm:pt-7 pb-2">
          {/* Phones: grab handle, like other bottom sheets */}
          <div className="sm:hidden mx-auto mb-4 h-1.5 w-10 rounded-full bg-slate-200" aria-hidden="true" />

          <h3 id="hardcopy-title" className="text-lg sm:text-xl font-bold text-slate-900 tracking-[-0.01em]">
            Request a signed copy
          </h3>
          <p className="mt-1 text-sm text-slate-500 leading-relaxed">
            The shop prints and signs your service history. Pick it up at the shop.
          </p>

          {/* Which motorcycle (only asked when there is more than one) */}
          {onlyBike ? (
            <div className="mt-4 rounded-2xl border border-slate-200 px-4 py-3">
              <span className="text-sm font-semibold text-slate-900">{uniqueBikes[0].model}</span>
              <span className="text-sm text-slate-500"> · {uniqueBikes[0].plate_number}</span>
            </div>
          ) : (
            <fieldset className="mt-5">
              <legend className="text-sm font-semibold text-slate-800">Which motorcycle?</legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {uniqueBikes.map((bike) => (
                  <button
                    key={bike.plate_number}
                    type="button"
                    onClick={() => setPlate(bike.plate_number)}
                    aria-pressed={plate === bike.plate_number}
                    className={chip(plate === bike.plate_number)}
                  >
                    {bike.model} · {bike.plate_number}
                  </button>
                ))}
                <button type="button" onClick={() => setPlate(ALL)} aria-pressed={plate === ALL} className={chip(plate === ALL)}>
                  All my motorcycles
                </button>
              </div>
            </fieldset>
          )}

          {/* What it's for */}
          <fieldset className="mt-5">
            <legend className="text-sm font-semibold text-slate-800">What is it for?</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {PURPOSES.map((p) => (
                <button key={p} type="button" onClick={() => setPurpose(p)} aria-pressed={purpose === p} className={chip(purpose === p)}>
                  {p}
                </button>
              ))}
            </div>
          </fieldset>

          {/* Notes */}
          <label className="mt-5 block">
            <span className="text-sm font-semibold text-slate-800">
              Notes <span className="font-normal text-slate-400">(optional)</span>
            </span>
            <textarea
              rows={2}
              maxLength={NOTES_MAX}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Anything the shop should know"
              className="mt-2 w-full min-h-[64px] [field-sizing:content] max-h-32 resize-none rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/15"
            />
          </label>

          <p className="mt-3 text-sm text-slate-500 leading-relaxed">We'll message you when it's ready.</p>
        </div>

        <div className="px-5 sm:px-7 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-7 grid grid-cols-2 gap-2.5">
          <button type="button" disabled={loading} onClick={onClose} className={`${BTN_SECONDARY} w-full h-11`}>
            Cancel
          </button>
          <button
            type="button"
            disabled={!canSend}
            onClick={handleSubmit}
            className="inline-flex items-center justify-center gap-1.5 h-11 px-4 w-full rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold whitespace-nowrap shadow-md shadow-orange-500/20 transition active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {loading ? 'Sending…' : 'Send request'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
