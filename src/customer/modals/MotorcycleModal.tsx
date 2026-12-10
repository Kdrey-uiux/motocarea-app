import { useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Loader2, AlertCircle } from '../../components/icons';
import { ScrollLock } from '../../hooks/useLockBodyScroll';
import { Motorcycle } from '../../types/dashboard';
import MotorcycleFields from '../components/MotorcycleFields';
import { addRiderMotorcycle, updateRiderMotorcycle, MotorcycleInput } from '../../lib/riderMotorcycles';

interface MotorcycleModalProps {
  isOpen: boolean;
  userId: string;
  /** The rider's motorcycles (to catch a plate they already have) */
  motorcycles: Motorcycle[];
  /** Motorcycle to edit; leave out to add a new one */
  editing?: Motorcycle | null;
  /**
   * The rider has no motorcycle yet: one is needed before booking, so the popup can't be
   * closed or skipped. Sign out is the only other way out.
   */
  required?: boolean;
  onClose: () => void;
  onSignOut?: () => void;
  onSaved: (bike: Motorcycle | null) => void;
}

/**
 * Add or edit a motorcycle. Kept outside the open state so the form starts fresh each time.
 */
export default function MotorcycleModal(props: MotorcycleModalProps) {
  if (!props.isOpen) return null;
  return createPortal(<MotorcycleModalBody {...props} key={props.editing?.id ?? 'new'} />, document.body);
}

function MotorcycleModalBody({ userId, motorcycles, editing, required, onClose, onSignOut, onSaved }: MotorcycleModalProps) {
  const [value, setValue] = useState<MotorcycleInput>({
    model: editing?.model ?? '',
    plate: editing?.plate_number ?? '',
    year: editing?.year_model ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showMissing, setShowMissing] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    // Required fields first: mark every missing one red, put the cursor in the first, save nothing
    const missing = !value.model.trim() ? 'bike-modal-model' : !value.plate.trim() ? 'bike-modal-plate' : null;
    if (missing) {
      setShowMissing(true);
      document.getElementById(missing)?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    if (editing) {
      const res = await updateRiderMotorcycle(editing.id, value, motorcycles);
      setSaving(false);
      if (res.error) return setError(res.error);
      onSaved({ ...editing, model: value.model.trim(), plate_number: value.plate.trim().toUpperCase(), year_model: value.year });
    } else {
      const res = await addRiderMotorcycle(userId, value, motorcycles);
      setSaving(false);
      if (res.error) return setError(res.error);
      onSaved(res.bike ?? null);
    }
  };

  const title = editing ? 'Edit motorcycle' : required ? 'Add your motorcycle' : 'Add a motorcycle';
  const subtitle = editing
    ? 'Fix the model, plate or year.'
    : required
    ? 'You need one to book a service. You only do this once.'
    : 'It will be saved to your account for your next booking.';

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="bike-modal-title">
      <ScrollLock />
      <form
        id="tour-bike-form"
        onSubmit={save}
        noValidate
        className="modal-surface bg-white border border-slate-200/90 rounded-3xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-xl animate-in fade-in zoom-in-95 duration-200"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="bike-modal-title" className="text-lg font-bold text-slate-900">
              {title}
            </h3>
            <p className="text-sm text-slate-500 mt-0.5">{subtitle}</p>
          </div>
          {!required && (
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer disabled:opacity-50"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <MotorcycleFields value={value} onChange={setValue} idPrefix="bike-modal" showMissing={showMissing} />

        {error && (
          <p role="alert" className="flex items-start gap-2 text-sm text-rose-700">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            {error}
          </p>
        )}

        <div className="pt-1">
          <button
            type="submit"
            disabled={saving}
            className="w-full h-10 px-6 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition cursor-pointer disabled:opacity-60 inline-flex items-center justify-center gap-2"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {editing ? 'Save changes' : 'Save motorcycle'}
          </button>
        </div>

        {required && onSignOut && (
          <p className="text-center text-xs text-slate-500">
            Not now?{' '}
            <button type="button" onClick={onSignOut} className="font-semibold text-slate-700 hover:text-slate-900 underline underline-offset-2 cursor-pointer">
              Sign out
            </button>
          </p>
        )}
      </form>
    </div>
  );
}
