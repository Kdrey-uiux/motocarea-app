import { useEffect, useMemo, useState } from 'react';
import { HardcopyRequest, updateHardcopyStatus } from '../../lib/hardcopyService';
import {
  fetchPrintedRequestKeys,
  fetchRecordForRequest,
  findRequestMotorcycle,
  issueMaintenanceRecord,
  VERIFIED_SHOP_NAME,
  type MaintenanceRecord,
} from '../../lib/maintenanceRecord';
import { BTN_PRIMARY, BTN_SECONDARY } from '../../components/ui/buttonStyles';
import { PrintPreviewModal } from '../../components/print/PrintTemplate';
import { MaintenanceRecordDocument } from '../../components/print/MotoCareDocuments';
import { toast } from '../utils/toast';
import { recordAuditLog } from '../utils/databaseAuditLogger';
import { CheckCircle2, Clock, FileText, Loader2, Printer, Search, X } from '../../components/icons';

type RecordsView = 'PENDING' | 'READY_FOR_PICKUP' | 'CLAIMED';

const VIEWS: { id: RecordsView; label: string; hint: string; icon: typeof Clock }[] = [
  { id: 'PENDING', label: 'Requested', hint: 'Print these', icon: Printer },
  { id: 'READY_FOR_PICKUP', label: 'Ready', hint: 'Waiting for the rider', icon: Clock },
  { id: 'CLAIMED', label: 'Claimed', hint: 'Already picked up', icon: CheckCircle2 },
];

const STATUS_TEXT: Record<RecordsView, { text: string; tone: string }> = {
  PENDING: { text: 'Requested', tone: 'text-amber-700' },
  READY_FOR_PICKUP: { text: 'Ready for pickup', tone: 'text-emerald-700' },
  CLAIMED: { text: 'Claimed', tone: 'text-slate-500' },
};

const keyOf = (req: HardcopyRequest) => `${req.userId}:${req.id}`;

const shortDate = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleString('en-US', {
        timeZone: 'Asia/Manila',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '';

/**
 * Maintenance records (migration 42, simpler since 48): riders ask for one from their Service history.
 * Requested → Print (the rider is told it is ready, by chat and email) → Claimed when they pick it up.
 */
export default function InternalRecordsTab({
  requests,
  onRefresh,
  currentStaffName,
}: {
  requests: HardcopyRequest[];
  onRefresh: () => void;
  currentStaffName: string;
}) {
  // Open on the list that has work in it
  const [view, setView] = useState<RecordsView>(() =>
    requests.some((r) => r.status === 'PENDING')
      ? 'PENDING'
      : requests.some((r) => r.status === 'READY_FOR_PICKUP')
      ? 'READY_FOR_PICKUP'
      : 'PENDING'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [printRecord, setPrintRecord] = useState<MaintenanceRecord | null>(null);

  // Requests that already have a printed record: only those can be marked claimed
  const [printed, setPrinted] = useState<Set<string>>(new Set());
  const openKeys = requests
    .filter((r) => r.status !== 'PENDING')
    .map(keyOf)
    .join(',');
  useEffect(() => {
    if (!openKeys) return;
    let cancelled = false;
    const list = openKeys.split(',').map((key) => {
      const [userId, id] = key.split(':');
      return { userId, id };
    });
    fetchPrintedRequestKeys(list)
      .then((keys) => {
        if (!cancelled) setPrinted(keys);
      })
      .catch(() => {
        /* the buttons fall back to Print first */
      });
    return () => {
      cancelled = true;
    };
  }, [openKeys]);

  const counts = useMemo(
    () => ({
      PENDING: requests.filter((r) => r.status === 'PENDING').length,
      READY_FOR_PICKUP: requests.filter((r) => r.status === 'READY_FOR_PICKUP').length,
      CLAIMED: requests.filter((r) => r.status === 'CLAIMED').length,
    }),
    [requests]
  );

  const query = searchQuery.trim().toLowerCase();
  const shown = useMemo(() => {
    const list = query
      ? requests.filter((r) =>
          [r.id, r.customerName, r.customerPhone || '', r.bikeModel, r.plateNumber, r.purpose].some((v) =>
            v.toLowerCase().includes(query)
          )
        )
      : requests.filter((r) => r.status === view);
    return [...list].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }, [requests, view, query]);

  /** Print (or print again). The first print tells the rider it is ready. */
  const handlePrint = async (req: HardcopyRequest) => {
    setBusyId(req.id);
    try {
      const bike = await findRequestMotorcycle(req).catch(() => null);
      if (!bike) {
        toast.error('This motorcycle is no longer in the rider’s account. Ask the rider to request again.');
        return;
      }
      const res = await issueMaintenanceRecord({ ownerId: req.userId, requestId: req.id, motorcycleId: bike.id });
      if (!res.record) {
        toast.error(
          res.error?.includes('no released service')
            ? 'Nothing to print: this motorcycle has no released service at the shop yet.'
            : res.error || 'Could not make the record. Please try again.'
        );
        return;
      }
      setPrinted((prev) => new Set(prev).add(keyOf(req)));
      setPrintRecord(res.record);
      await recordAuditLog({
        ticketCode: req.id,
        action: 'MAINTENANCE_RECORD_PRINTED',
        actor: currentStaffName,
        details: `Maintenance record ${res.record.record_no} for ${res.record.model} (${res.record.plate_number}), ${res.record.services.length} service(s).`,
      });
      if (req.status === 'PENDING') {
        const ok = await updateHardcopyStatus({
          requestId: req.id,
          userId: req.userId,
          bikeModel: req.bikeModel,
          status: 'READY_FOR_PICKUP',
        });
        if (ok) onRefresh();
      }
    } finally {
      setBusyId(null);
    }
  };

  /** A claimed record only prints again as it was */
  const handleReprintClaimed = async (req: HardcopyRequest) => {
    const record = await fetchRecordForRequest(req.userId, req.id).catch(() => null);
    if (record) setPrintRecord(record);
    else handlePrint(req);
  };

  const handleClaim = async (req: HardcopyRequest) => {
    setBusyId(req.id);
    try {
      const ok = await updateHardcopyStatus({
        requestId: req.id,
        userId: req.userId,
        bikeModel: req.bikeModel,
        status: 'CLAIMED',
      });
      if (ok) onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const emptyText: Record<RecordsView, [string, string]> = {
    PENDING: ['No new requests', 'Riders ask for a record from their Service history. New requests show up here.'],
    READY_FOR_PICKUP: ['Nothing waiting for pickup', 'Printed records show up here until the rider picks them up.'],
    CLAIMED: ['No claimed records yet', 'Records the rider already picked up show up here.'],
  };

  return (
    <div className="space-y-5">
      {/* Toolbar: search and the three lists, same look as the Queue */}
      <div className="bg-white border border-slate-200/70 rounded-2xl sm:rounded-[1.75rem] card-elevated p-3 sm:p-4">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search name, plate or request ID"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full h-10 bg-white border border-slate-200 rounded-full pl-10 pr-9 text-base sm:text-sm not-italic placeholder:not-italic text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10 transition"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        {!query && (
          <div className="mt-3 grid grid-cols-3 gap-1.5 p-1.5 rounded-2xl bg-slate-100/80" role="tablist" aria-label="Maintenance records">
            {VIEWS.map((tab) => {
              const isActive = tab.id === view;
              const count = counts[tab.id];
              const TabIcon = tab.icon;
              const alert = tab.id === 'PENDING' && count > 0;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setView(tab.id)}
                  className={`flex items-center justify-center gap-1.5 sm:gap-2 px-1.5 sm:px-2 py-2.5 rounded-xl text-sm font-semibold transition cursor-pointer ${
                    isActive ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/80' : 'text-slate-500 hover:text-slate-900 hover:bg-white/60'
                  }`}
                >
                  <TabIcon className={`hidden sm:block w-4 h-4 shrink-0 ${isActive || count > 0 ? 'text-orange-500' : 'text-slate-400'}`} />
                  <span className="min-w-0 text-left leading-tight">
                    <span className="block">{tab.label}</span>
                    <span className="hidden sm:block mt-0.5 text-xs font-normal text-slate-500">{tab.hint}</span>
                  </span>
                  <span
                    className={`min-w-[24px] h-6 px-2 inline-flex items-center justify-center rounded-full text-xs font-bold tabular-nums shrink-0 ${
                      alert ? 'bg-orange-500 text-white' : count > 0 ? 'bg-slate-200 text-slate-700' : 'bg-slate-200 text-slate-400'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {shown.length === 0 ? (
        <div className="bg-white border border-slate-200/70 rounded-2xl sm:rounded-[1.75rem] card-elevated py-14 px-6 text-center">
          <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mx-auto">
            <FileText className="w-6 h-6 text-slate-400" />
          </div>
          <p className="font-semibold text-slate-900 text-sm mt-4">{query ? 'No requests match your search' : emptyText[view][0]}</p>
          <p className="text-sm text-slate-500 mt-1 max-w-sm mx-auto">
            {query ? 'Try a different name, plate or request ID.' : emptyText[view][1]}
          </p>
        </div>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {shown.map((req) => {
            const busy = busyId === req.id;
            const isPrinted = printed.has(keyOf(req));
            const status = STATUS_TEXT[req.status];
            const when =
              req.status === 'CLAIMED' && req.claimedAt
                ? `Claimed ${shortDate(req.claimedAt)}`
                : req.status === 'READY_FOR_PICKUP' && req.readyAt
                ? `${isPrinted ? 'Printed' : 'Marked ready'} ${shortDate(req.readyAt)}`
                : `Requested ${shortDate(req.createdAt)}`;
            return (
              <li key={keyOf(req)} className="bg-white border border-slate-200/70 rounded-2xl card-elevated p-4 sm:p-5 flex flex-col gap-4">
                {/* Motorcycle, request and status */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[15px] font-bold text-slate-900 leading-snug break-words">{req.bikeModel}</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {req.plateNumber}
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span className="font-mono">{req.id}</span>
                    </p>
                  </div>
                  <span className={`text-xs font-semibold text-right shrink-0 ${status.tone}`}>{status.text}</span>
                </div>

                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div className="min-w-0">
                    <dt className="text-xs text-slate-500">Rider</dt>
                    <dd className="font-semibold text-slate-900 truncate">{req.customerName}</dd>
                    {req.customerPhone && <dd className="text-xs text-slate-500">{req.customerPhone}</dd>}
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs text-slate-500">For</dt>
                    <dd className="font-semibold text-slate-900 break-words">{req.purpose || 'Maintenance record'}</dd>
                    <dd className="text-xs text-slate-500">{when}</dd>
                  </div>
                </dl>

                {req.notes && (
                  <p className="text-sm text-slate-600 bg-slate-50 px-3 py-2.5 rounded-xl break-words">
                    <span className="font-semibold text-slate-800">Note from rider:</span> {req.notes}
                  </p>
                )}

                {/* One main button per step: Print → Mark as claimed */}
                <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-3 border-t border-slate-100 mt-auto">
                  {req.status === 'PENDING' || (req.status === 'READY_FOR_PICKUP' && !isPrinted) ? (
                    <button type="button" disabled={busy} onClick={() => handlePrint(req)} className={BTN_PRIMARY}>
                      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
                      {busy ? 'Preparing…' : 'Print record'}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => (req.status === 'CLAIMED' ? handleReprintClaimed(req) : handlePrint(req))}
                        className={BTN_SECONDARY}
                      >
                        <Printer className="w-4 h-4 text-slate-500" />
                        Print again
                      </button>
                      {req.status === 'READY_FOR_PICKUP' && (
                        <button type="button" disabled={busy} onClick={() => handleClaim(req)} className={BTN_PRIMARY}>
                          <CheckCircle2 className="w-4 h-4" />
                          {busy ? 'Saving…' : 'Mark as claimed'}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <p className="px-1 text-xs text-slate-500">
        Printed as “Verified by {VERIFIED_SHOP_NAME}”. Sign and stamp it before handing it to the rider.
      </p>

      {printRecord && (
        <PrintPreviewModal
          title="Maintenance record"
          description={`${printRecord.record_no} · ${printRecord.model} · ${printRecord.plate_number}`}
          printLabel="Print"
          onClose={() => setPrintRecord(null)}
        >
          <MaintenanceRecordDocument record={printRecord} />
        </PrintPreviewModal>
      )}
    </div>
  );
}
