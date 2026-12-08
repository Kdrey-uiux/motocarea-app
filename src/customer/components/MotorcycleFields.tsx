import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from '../../components/icons';
import {
  getCompleteMotorcycleCatalog,
  searchMotorcycleModels,
  modelYearsLabel,
  yearOptionsFor,
  OfficialBikeModel,
} from '../../utils/motorcycleCatalog';
import { MotorcycleInput } from '../../lib/riderMotorcycles';

/** The shop's motorcycle list (refreshes when the owner adds a model) */
function useMotorcycleCatalog(): OfficialBikeModel[] {
  const [catalog, setCatalog] = useState<OfficialBikeModel[]>([]);
  useEffect(() => {
    let isMounted = true;
    const load = () => {
      getCompleteMotorcycleCatalog()
        .then((list) => {
          if (isMounted) setCatalog(list);
        })
        .catch((err) => console.error('Catalog fetch error:', err));
    };
    load();
    window.addEventListener('motocare_catalog_updated', load);
    return () => {
      isMounted = false;
      window.removeEventListener('motocare_catalog_updated', load);
    };
  }, []);
  return catalog;
}

interface MotorcycleFieldsProps {
  value: MotorcycleInput;
  onChange: (next: MotorcycleInput) => void;
  /** Keeps the input ids unique when two forms are on the page */
  idPrefix?: string;
  /** Fields that need fixing get a red border (the message itself shows in a popup) */
  errors?: { model?: string; plate?: string };
}

/**
 * Model (with suggestions from the catalog), year and plate. Used by the
 * Add your motorcycle popup, Profile › My motorcycles, and Book Service.
 */
export default function MotorcycleFields({ value, onChange, idPrefix = 'bike', errors }: MotorcycleFieldsProps) {
  const catalog = useMotorcycleCatalog();
  const [isOpen, setIsOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  // Close the suggestions when tapping outside
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setIsOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const suggestions = useMemo(() => searchMotorcycleModels(catalog, value.model, 12), [catalog, value.model]);
  const picked = useMemo(
    () => catalog.find((b) => b.name.toLowerCase() === value.model.trim().toLowerCase()),
    [catalog, value.model]
  );
  const years = useMemo(() => yearOptionsFor(picked), [picked]);

  const pickModel = (model: OfficialBikeModel) => {
    // A year outside an older model's years is cleared
    const year = value.year && !yearOptionsFor(model).includes(Number(value.year)) ? '' : value.year;
    onChange({ ...value, model: model.name, year });
    setIsOpen(false);
  };

  const label = 'text-sm font-semibold text-slate-800 block';
  // Clear "you can type here" boxes: visible border, dark typed text, plain (not italic) hint text
  const input =
    'w-full bg-white border border-slate-300 hover:border-slate-400 rounded-xl px-3.5 py-2.5 text-base sm:text-sm font-medium text-slate-900 placeholder:font-normal placeholder:not-italic placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/15 transition';

  const bad = '!border-rose-500 ring-4 ring-rose-500/15';

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1 relative sm:col-span-2" ref={boxRef}>
          <label htmlFor={`${idPrefix}-model`} className={label}>
            Motorcycle model *
          </label>
          <div className="relative">
            <input
              id={`${idPrefix}-model`}
              type="text"
              autoComplete="off"
              value={value.model}
              onChange={(e) => {
                onChange({ ...value, model: e.target.value });
                setIsOpen(true);
              }}
              onFocus={() => setIsOpen(true)}
              placeholder="Type to search, e.g. Click, NMAX, Raider"
              aria-invalid={Boolean(errors?.model)}
              className={`${input} pr-8 ${errors?.model ? bad : ''}`}
            />
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          {isOpen && (suggestions.length > 0 || value.model.trim().length > 0) && (
            <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-lg z-30 max-h-56 overflow-y-auto divide-y divide-slate-100">
              {suggestions.map((bike) => (
                <button
                  key={bike.name}
                  type="button"
                  onClick={() => pickModel(bike)}
                  className="w-full text-left px-3 py-2.5 text-sm hover:bg-orange-50 flex items-center justify-between cursor-pointer"
                >
                  <span className="font-semibold text-slate-800 min-w-0 truncate">{bike.name}</span>
                  <span className="text-xs text-slate-400 shrink-0 pl-2">{modelYearsLabel(bike) || bike.brand}</span>
                </button>
              ))}
              {value.model.trim().length > 0 &&
                !suggestions.some((b) => b.name.toLowerCase() === value.model.trim().toLowerCase()) && (
                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    className="w-full text-left px-3 py-2.5 text-sm bg-orange-50/70 hover:bg-orange-100 text-orange-900 font-semibold cursor-pointer"
                  >
                    Not on the list? Use &quot;{value.model.trim()}&quot;
                  </button>
                )}
            </div>
          )}
        </div>

        <div className="space-y-1">
          <label htmlFor={`${idPrefix}-plate`} className={label}>
            Plate / MV file number *
          </label>
          <input
            id={`${idPrefix}-plate`}
            type="text"
            autoComplete="off"
            value={value.plate}
            onChange={(e) => onChange({ ...value, plate: e.target.value.toUpperCase() })}
            placeholder="e.g. ND 45821 (or TEMP if none yet)"
            aria-invalid={Boolean(errors?.plate)}
            className={`${input} uppercase placeholder:normal-case ${errors?.plate ? bad : ''}`}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor={`${idPrefix}-year`} className={label}>
            Year model
          </label>
          <select
            id={`${idPrefix}-year`}
            value={value.year}
            onChange={(e) => onChange({ ...value, year: e.target.value })}
            className={`${input} cursor-pointer`}
          >
            <option value="">Not sure</option>
            {years.map((y) => (
              <option key={y} value={String(y)}>
                {y}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
}
