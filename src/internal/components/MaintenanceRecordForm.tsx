import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, X } from '../../components/icons';
import Checkbox from '../../components/ui/Checkbox';
import { BTN_PRIMARY, BTN_SECONDARY } from '../../components/ui/buttonStyles';
import type { HardcopyRequest } from '../../lib/hardcopyService';
import { cleanPlate } from '../../lib/riderMotorcycles';
import {
  fetchRecordForRequest,
  fetchRecordMotorcycles,
  issueMaintenanceRecord,
  parseOdometer,
  type MaintenanceRecord,
  type RecordMotorcycle,
} from '../../lib/maintenanceRecord';
import { recordAuditLog } from '../utils/databaseAuditLogger';

/**
 * Before printing a maintenance record: staff compare the motorcycle with its OR/CR at the counter
 * and write today's odometer. Printing the same request again keeps its record number.
 */
export default function MaintenanceRecordForm({
  request,
  staffName,
  onClose,
  onReady,
}: {
  request: HardcopyRequest;
  staffName: string;
  onClose: () => void;
  onReady: (record: MaintenanceRecord) => void;
}) {
  const [bikes, setBikes] = useState<RecordMotorcycle[] | null>(null);
  const [bikeId, setBikeId] = useState('');
  const [model, setModel] = useState('');
  const [plate, setPlate] = useState('');
  const [year, setYear] = useState('');
  const [odometer, setOdometer] = useState('');
  const [checked, setChecked] = useState(false);
  const [isReprint, setIsReprint] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const list = await fetchRecordMotorcycles(request.userId);
        const existing = await fetchRecordForRequest(request.userId, request.id).catch(() => null);
        if (!active) return;
        // Older requests have no motorcycle id: match the plate
        const bike =
          list.find((b) => b.id === request.motorcycleId) ??
          list.find((b) => cleanPlate(b.plate_number) === cleanPlate(request.plateNumber)) ??
          list[0];
        setBikes(list);
        setBikeId(bike?.id ?? '');
        setModel(bike?.model ?? '');
        setPlate(bike?.plate_number ?? '');
        setYear(bike?.year_model ?? '');
        if (existing) {
          setOdometer(String(existing.odometer_km));
          setIsReprint(true);
        }
      } catch {
        if (active) {
          setBikes([]);
          setError("Couldn't load the motorcycle. Please check your connection and try again.");
        }
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [request]);

  const pickBike = (id: string) => {
    const bike = bikes?.find((b) => b.id === id);
    if (!bike) return;
    setBikeId(id);
    setModel(bike.model);
    setPlate(bike.plate_number);
    setYear(bike.year_model ?? '');
    setChecked(false);
  };

  const km = parseOdometer(odometer);
  const canSave = Boolean(bikeId && model.trim() && plate.trim() && km && checked) && !saving;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSave || !km) return;
    setSaving(true);
    setError('');
    const res = await issueMaintenanceRecord({
      ownerId: request.userId,
      requestId: request.id,
      motorcycleId: bikeId,
      model,
      plate,
      year,
      odometerKm: km,
    });
    if (!res.record) {
      setSaving(false);
      setError(res.error || 'Could not make the record. Please try again.');
      return;
    }
    const old = bikes?.find((b) => b.id === bikeId);
    const corrected = old && (old.model !== res.record.model || old.plate_number !== res.record.plate_number);
    await recordAuditLog({
      ticketCode: request.id,
      action: 'MAINTENANCE_RECORD_PRINTED',
      actor: staffName,
      details: `Maintenance record ${res.record.record_no} for ${res.record.model} (${res.record.plate_number}), ${km.toLocaleString('en-US')} km, ${res.record.services.length} service(s).`,
      ...(corrected ? { previousValue: `${old.model} (${old.plate_number})` } : {}),
      newValue: `${res.record.model} (${res.record.plate_number})`,
    });
    setSaving(false);
    onReady(res.record);
  };

  const input =
    'mt-1.5 w-full h-10 rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/15';

  return createPortal(
    <div className="fixed inset-0 z-[55] bg-slate-900/60 flex items-center justify-center p-3 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="record-form-title">
      <form onSubmit={save} className="bg-white text-slate-800 w-full max-w-md rounded-3xl shadow-2xl p-5 sm:p-6 space-y-4 max-h-[92dvh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="record-form-title" className="font-display text-lg font-bold text-slate-900">
              {isReprint ? 'Print the record again' : 'Print maintenance record'}
            </h3>
            <p className="mt-0.5 text-sm text-slate-500">Compare the motorcycle with its OR/CR first.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center cursor-pointer shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>

        {bikes === null ? (
          <p className="py-8 flex items-center justify-center gap-2 text-sm text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading…
          </p>
        ) : bikes.length === 0 ? (
          <p className="text-sm text-slate-500">{error || 'This rider has no motorcycle in their account.'}</p>
        ) : (
          <>
            {bikes.length > 1 && (
              <label className="block text-sm font-semibold text-slate-800">
                Motorcycle
                <select value={bikeId} onChange={(e) => pickBike(e.target.value)} className={`${input} font-normal`}>
                  {bikes.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.model} · {b.plate_number}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block text-sm font-semibold text-slate-800">
              Model
              <input value={model} onChange={(e) => setModel(e.target.value)} className={`${input} font-normal`} maxLength={80} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm font-semibold text-slate-800">
                Plate or MV file no.
                <input value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} className={`${input} font-normal`} maxLength={20} />
              </label>
              <label className="block text-sm font-semibold text-slate-800">
                Year <span className="font-normal text-slate-400">(optional)</span>
                <input value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, ''))} inputMode="numeric" className={`${input} font-normal`} maxLength={4} />
              </label>
            </div>
            <label className="block text-sm font-semibold text-slate-800">
              Odometer today (km)
              <input value={odometer} onChange={(e) => setOdometer(e.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder="e.g. 12450" className={`${input} font-normal`} maxLength={6} />
            </label>
            <label className="flex items-start gap-3 text-sm text-slate-700 cursor-pointer">
              <Checkbox checked={checked} onChange={(e) => setChecked(e.target.checked)} />
              <span>I checked the motorcycle and its OR/CR. The details above are the same.</span>
            </label>
            {error && (
              <p role="alert" className="text-sm text-rose-700">
                {error}
              </p>
            )}
          </>
        )}

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button type="button" onClick={onClose} disabled={saving} className={`${BTN_SECONDARY} w-full`}>
            Cancel
          </button>
          <button type="submit" disabled={!canSave} className={`${BTN_PRIMARY} w-full`}>
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            Preview and print
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
}
