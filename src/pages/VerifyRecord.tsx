import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Loader2, ShieldCheck } from 'lucide-react';
import MotoCareLogo from '../components/brand/MotoCareLogo';
import { BTN_PRIMARY } from '../components/ui/buttonStyles';
import {
  fetchMaintenanceRecord,
  normalizeRecordNo,
  recordDate,
  recordSummary,
  RECORD_DISCLAIMER,
  VERIFIED_SHOP_NAME,
  type MaintenanceRecord,
} from '../lib/maintenanceRecord';

type Result = { recordNo: string; record: MaintenanceRecord | null; failed?: boolean };

/** Public page the QR code on a maintenance record opens: a buyer compares it with the paper */
export default function VerifyRecord() {
  const { recordNo: param } = useParams<{ recordNo?: string }>();
  const navigate = useNavigate();
  const recordNo = normalizeRecordNo(param || '');
  const [typed, setTyped] = useState('');
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Maintenance record | MotoCare';
    // A record shows a plate number: keep it out of search engines
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex';
    document.head.appendChild(robots);
    return () => {
      document.title = previousTitle;
      robots.remove();
    };
  }, []);

  useEffect(() => {
    if (!recordNo) return;
    let active = true;
    fetchMaintenanceRecord(recordNo)
      .then((record) => active && setResult({ recordNo, record }))
      .catch(() => active && setResult({ recordNo, record: null, failed: true }));
    return () => {
      active = false;
    };
  }, [recordNo]);

  // A result for an earlier number doesn't count
  const current = recordNo && result?.recordNo === recordNo ? result : null;
  const record = current?.record ?? null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = normalizeRecordNo(typed);
    if (next) navigate(`/verify/${next}`);
  };

  return (
    <div className="min-h-screen bg-white text-slate-800 font-sans">
      <header className="max-w-2xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-3">
        <Link to="/" aria-label="MotoCare home">
          <MotoCareLogo className="h-11 w-auto text-slate-900" />
        </Link>
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 transition"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Home
        </Link>
      </header>

      <main className="max-w-2xl mx-auto px-4 sm:px-6 pt-4 pb-16 space-y-5">
        {record ? (
          <RecordView record={record} />
        ) : recordNo && !current ? (
          <p className="py-16 flex items-center justify-center gap-2 text-sm text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin text-orange-500" />
            Checking the record…
          </p>
        ) : (
          <>
            <div>
              <h1 className="font-display text-3xl font-extrabold tracking-[-0.03em] text-slate-900">
                Check a maintenance record
              </h1>
              <p className="mt-2 text-sm text-slate-500">Scan the QR code on the paper, or type its record number.</p>
            </div>
            {current && (
              <p role="alert" className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                {current.failed
                  ? "We couldn't check this record. Please check your connection and try again."
                  : `No record found for ${recordNo}. Check the number on the paper. If it is the same, the paper did not come from the shop.`}
              </p>
            )}
            <form onSubmit={submit} className="flex flex-col sm:flex-row gap-2.5">
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="MR-7F3A9C21D0"
                aria-label="Record number"
                autoCapitalize="characters"
                className="flex-1 h-11 rounded-xl border border-slate-300 bg-white px-3.5 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/15"
              />
              <button type="submit" disabled={!normalizeRecordNo(typed)} className={`${BTN_PRIMARY} !h-11`}>
                Check
              </button>
            </form>
          </>
        )}
      </main>
    </div>
  );
}

function RecordView({ record }: { record: MaintenanceRecord }) {
  const summary = recordSummary(record);
  const facts = [
    { label: 'Plate', value: record.plate_number },
    { label: 'Year', value: record.year_model || '—' },
    // Records printed before migration 48 have an odometer; newer ones don't
    ...(record.odometer_km != null
      ? [{ label: `Odometer on ${recordDate(record.issued_at)}`, value: `${record.odometer_km.toLocaleString('en-US')} km` }]
      : []),
    { label: 'Visits', value: String(summary.visits) },
    { label: 'First service', value: summary.first },
    { label: 'Last service', value: summary.last },
  ];

  return (
    <>
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3.5 flex items-start gap-3">
        <ShieldCheck className="w-6 h-6 text-emerald-600 shrink-0" />
        <div>
          <p className="text-base font-bold text-emerald-900">Verified by {VERIFIED_SHOP_NAME}</p>
          <p className="text-sm text-emerald-800">
            This page and the paper should match. If anything is different, the paper was changed.
          </p>
        </div>
      </div>

      <div>
        <h1 className="font-display text-3xl font-extrabold tracking-[-0.03em] text-slate-900 break-words">{record.model}</h1>
        <p className="mt-1 text-sm text-slate-500">
          Record {record.record_no} · issued {recordDate(record.issued_at)}
        </p>
      </div>

      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {facts.map((f) => (
          <div key={f.label} className="rounded-2xl border border-slate-200 px-4 py-3">
            <dt className="text-xs text-slate-500">{f.label}</dt>
            <dd className="mt-0.5 text-sm font-bold text-slate-900 break-words">{f.value}</dd>
          </div>
        ))}
      </dl>

      <section>
        <h2 className="text-base font-bold text-slate-900">Services done at the shop</h2>
        <ul className="mt-2 rounded-2xl border border-slate-200 divide-y divide-slate-100">
          {record.services.map((s, i) => (
            <li key={i} className="px-4 py-3 flex flex-col sm:flex-row sm:gap-4 text-sm">
              <span className="text-slate-500 sm:w-28 shrink-0">{recordDate(s.date)}</span>
              <span className="font-semibold text-slate-900 min-w-0 break-words">{s.service}</span>
            </li>
          ))}
        </ul>
      </section>

      <p className="text-sm text-slate-500">{RECORD_DISCLAIMER}</p>
    </>
  );
}
