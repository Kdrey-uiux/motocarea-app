import { useEffect, useMemo, useRef, useState } from 'react';
import FieldNote from '../../components/ui/FieldNote';
import { Search, ChevronDown, Check } from '../../components/icons';
import {
  getCompleteMotorcycleCatalog,
  searchMotorcycleModels,
  popularMotorcycleModels,
  modelYearsLabel,
  yearOptionsFor,
  OfficialBikeModel,
} from '../../utils/motorcycleCatalog';
import { MotorcycleInput } from '../../lib/riderMotorcycles';
import FloatingPanel from '../../components/ui/FloatingPanel';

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
  /** Messages from the parent (e.g. a plate that is already saved); shown under the field */
  errors?: { model?: string; plate?: string };
  /** After Save/Next was tapped: show every missing field, even ones not visited yet */
  showMissing?: boolean;
}

/**
 * Model (with suggestions from the catalog), year and plate. Used by the
 * Add your motorcycle popup, Profile › My motorcycles, and Book Service.
 */
export default function MotorcycleFields({ value, onChange, idPrefix = 'bike', errors, showMissing = false }: MotorcycleFieldsProps) {
  const catalog = useMotorcycleCatalog();
  const [isOpen, setIsOpen] = useState(false);
  const [isYearOpen, setIsYearOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const yearRef = useRef<HTMLDivElement>(null);
  // The lists float above the popup (FloatingPanel), so they are checked separately
  const modelInputRef = useRef<HTMLDivElement>(null);
  const modelListRef = useRef<HTMLDivElement>(null);
  const yearButtonRef = useRef<HTMLButtonElement>(null);
  const yearListRef = useRef<HTMLDivElement>(null);
  // Required fields: a field left empty turns red with its own message once the rider leaves it
  const [touched, setTouched] = useState({ model: false, plate: false });
  const modelError =
    errors?.model || ((touched.model || showMissing) && !value.model.trim() ? 'Motorcycle model is required.' : undefined);
  const plateError =
    errors?.plate || ((touched.plate || showMissing) && !value.plate.trim() ? 'Plate number is required. No plate yet? Type TEMP.' : undefined);

  // Close the lists when tapping outside or pressing Escape
  useEffect(() => {
    const close = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!boxRef.current?.contains(target) && !modelListRef.current?.contains(target)) setIsOpen(false);
      if (!yearRef.current?.contains(target) && !yearListRef.current?.contains(target)) setIsYearOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
        setIsYearOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, []);

  const query = value.model.trim();
  // Nothing typed: popular models in the Philippines first, then every model A to Z
  const popular = useMemo(() => popularMotorcycleModels(catalog), [catalog]);
  const others = useMemo(() => {
    const top = new Set(popular.map((m) => m.name));
    return [...catalog].filter((m) => !top.has(m.name)).sort((a, b) => a.name.localeCompare(b.name));
  }, [catalog, popular]);
  // Typing: matches, popular ones first
  const suggestions = useMemo(() => (query ? searchMotorcycleModels(catalog, query, 40) : []), [catalog, query]);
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
  const labelNote = 'font-normal text-slate-500';
  // Clear "you can type here" boxes: visible border, dark typed text, plain (not italic) hint text
  const input =
    'w-full bg-white border border-slate-300 hover:border-slate-400 rounded-xl px-3.5 py-2.5 text-base sm:text-sm font-medium text-slate-900 placeholder:font-normal placeholder:not-italic placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/15 transition';

  const bad = '!border-rose-500 ring-4 ring-rose-500/15';
  const sectionLabel = 'px-3 pt-1.5 pb-1 text-xs font-semibold text-slate-400';

  const modelRow = (bike: OfficialBikeModel) => {
    const isPicked = picked?.name === bike.name;
    return (
      <button
        key={bike.name}
        type="button"
        onClick={() => pickModel(bike)}
        className={`w-full text-left px-3 py-2.5 rounded-xl text-sm flex items-center justify-between gap-3 cursor-pointer transition ${
          isPicked ? 'bg-orange-50' : 'hover:bg-slate-50'
        }`}
      >
        <span className={`min-w-0 truncate ${isPicked ? 'font-semibold text-orange-700' : 'font-medium text-slate-800'}`}>
          {bike.name}
        </span>
        {isPicked ? (
          <Check className="w-4 h-4 text-orange-600 shrink-0" />
        ) : (
          bike.yearFrom && <span className="text-xs text-slate-400 shrink-0">{modelYearsLabel(bike)}</span>
        )}
      </button>
    );
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1 relative sm:col-span-2" ref={boxRef}>
          <label htmlFor={`${idPrefix}-model`} className={label}>
            Motorcycle model <span className="text-rose-500">*</span>
          </label>
          <div className="relative" ref={modelInputRef}>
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
              onBlur={() => setTouched((t) => ({ ...t, model: true }))}
              placeholder="Type to search, e.g. Click, NMAX, Raider"
              aria-invalid={Boolean(modelError)}
              aria-describedby={modelError ? `${idPrefix}-model-error` : undefined}
              className={`${input} pr-8 ${modelError ? bad : ''}`}
            />
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
          {modelError && !isOpen && <FieldError id={`${idPrefix}-model-error`}>{modelError}</FieldError>}

          {isOpen && (query ? true : catalog.length > 0) && (
            <FloatingPanel anchorRef={modelInputRef} panelRef={modelListRef} className="p-1.5">
              {!query && (
                <>
                  <p className={sectionLabel}>Popular in the Philippines</p>
                  {popular.map((bike) => modelRow(bike))}
                  <p className={`${sectionLabel} mt-1 border-t border-slate-100 pt-2.5`}>All models</p>
                  {others.map((bike) => modelRow(bike))}
                </>
              )}
              {query && suggestions.map((bike) => modelRow(bike))}
              {query && !suggestions.some((b) => b.name.toLowerCase() === query.toLowerCase()) && (
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="w-full text-left px-3 py-2.5 rounded-xl text-sm text-slate-700 hover:bg-orange-50 cursor-pointer"
                >
                  {suggestions.length === 0 ? 'Not on the list? ' : 'Not here? '}
                  <span className="font-semibold text-orange-600">Use &quot;{query}&quot;</span>
                </button>
              )}
            </FloatingPanel>
          )}
        </div>

        <div className="space-y-1">
          <label htmlFor={`${idPrefix}-plate`} className={label}>
            Plate number <span className="text-rose-500">*</span> <span className={labelNote}>(TEMP if none)</span>
          </label>
          <input
            id={`${idPrefix}-plate`}
            type="text"
            autoComplete="off"
            value={value.plate}
            onChange={(e) => onChange({ ...value, plate: e.target.value.toUpperCase() })}
            onBlur={() => setTouched((t) => ({ ...t, plate: true }))}
            placeholder="e.g. ND 45821"
            aria-invalid={Boolean(plateError)}
            aria-describedby={plateError ? `${idPrefix}-plate-error` : undefined}
            className={`${input} uppercase placeholder:normal-case ${plateError ? bad : ''}`}
          />
          {plateError && <FieldError id={`${idPrefix}-plate-error`}>{plateError}</FieldError>}
        </div>

        {/* Year: a small grid of years instead of the browser's long list */}
        <div className="space-y-1 relative" ref={yearRef}>
          <label htmlFor={`${idPrefix}-year`} className={label}>
            Year <span className={labelNote}>(optional)</span>
          </label>
          <button
            ref={yearButtonRef}
            id={`${idPrefix}-year`}
            type="button"
            onClick={() => setIsYearOpen((v) => !v)}
            aria-haspopup="listbox"
            aria-expanded={isYearOpen}
            className={`${input} flex items-center justify-between gap-2 text-left cursor-pointer ${isYearOpen ? 'border-orange-500 ring-4 ring-orange-500/15' : ''}`}
          >
            <span className={value.year ? 'text-slate-900' : 'font-normal text-slate-400'}>{value.year || 'Not sure'}</span>
            <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${isYearOpen ? 'rotate-180' : ''}`} />
          </button>

          {isYearOpen && (
            <FloatingPanel anchorRef={yearButtonRef} panelRef={yearListRef} maxHeight={240} role="listbox" ariaLabel="Year model" className="p-2">
              {/* Older models only list the years they were sold, so say why the list is short */}
              {picked?.yearFrom && (
                <p className="px-2 pt-1 pb-2 text-xs text-slate-500">
                  {value.model} was sold {picked.yearTo && picked.yearTo !== picked.yearFrom ? `${picked.yearFrom} to ${picked.yearTo}` : `in ${picked.yearFrom}`}.
                </p>
              )}
              <div className="grid grid-cols-4 gap-1.5">
                {[{ id: '', text: 'Not sure' }, ...years.map((y) => ({ id: String(y), text: String(y) }))].map((opt) => {
                  const isOn = value.year === opt.id;
                  return (
                    <button
                      key={opt.id || 'none'}
                      type="button"
                      role="option"
                      aria-selected={isOn}
                      onClick={() => {
                        onChange({ ...value, year: opt.id });
                        setIsYearOpen(false);
                      }}
                      className={`h-10 rounded-xl text-sm font-medium transition cursor-pointer ${opt.id === '' ? 'col-span-4' : ''} ${
                        isOn ? 'bg-orange-500 text-white' : 'text-slate-700 hover:bg-orange-50 hover:text-orange-700'
                      }`}
                    >
                      {opt.text}
                    </button>
                  );
                })}
              </div>
            </FloatingPanel>
          )}
        </div>
      </div>
    </div>
  );
}

/** Red message under a field that needs fixing */
function FieldError({ id, children }: { id: string; children: string }) {
  return (
    <FieldNote tone="error" id={id} className="!mt-0">
      {children}
    </FieldNote>
  );
}
