import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from '../../components/icons';
import {
  getCompleteMotorcycleCatalog,
  searchMotorcycleModels,
  modelYearsLabel,
  yearOptionsFor,
  OfficialBikeModel,
} from '../../utils/motorcycleCatalog';
import { MotorcycleInput, POPULAR_MODELS } from '../../lib/riderMotorcycles';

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
  /** Show the one-tap common models above the search box */
  showPopular?: boolean;
  /** Keeps the input ids unique when two forms are on the page */
  idPrefix?: string;
}

/**
 * Model (with suggestions from the catalog), year and plate. Used by the
 * Add your motorcycle popup, Profile › My motorcycles, and Book Service.
 */
export default function MotorcycleFields({ value, onChange, showPopular = false, idPrefix = 'bike' }: MotorcycleFieldsProps) {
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
  const popular = useMemo(
    () => (catalog.length ? POPULAR_MODELS.filter((name) => catalog.some((b) => b.name === name)) : POPULAR_MODELS),
    [catalog]
  );

  const pickModel = (model: OfficialBikeModel | string) => {
    const name = typeof model === 'string' ? model : model.name;
    const found = typeof model === 'string' ? catalog.find((b) => b.name === model) : model;
    // A year outside an older model's years is cleared
    const year = value.year && !yearOptionsFor(found).includes(Number(value.year)) ? '' : value.year;
    onChange({ ...value, model: name, year });
    setIsOpen(false);
  };

  const label = 'text-xs font-semibold text-slate-700 block';
  const input =
    'w-full bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-base sm:text-sm text-slate-800 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10';

  return (
    <div className="space-y-3">
      {showPopular && (
        <div className="space-y-1.5">
          <span className={label}>Common at the shop</span>
          <div className="flex flex-wrap gap-1.5">
            {popular.map((name) => {
              const isPicked = value.model === name;
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => pickModel(name)}
                  aria-pressed={isPicked}
                  className={`px-3 py-1.5 rounded-full border text-xs font-semibold transition cursor-pointer ${
                    isPicked
                      ? 'bg-orange-500 border-orange-500 text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-orange-300 hover:text-orange-700'
                  }`}
                >
                  {name}
                </button>
              );
            })}
          </div>
        </div>
      )}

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
              className={`${input} pr-8`}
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
            placeholder="e.g. ND 45821, or TEMP"
            className={`${input} uppercase font-semibold`}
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
            className={input}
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
