import { createPortal } from 'react-dom';
import { useState, useMemo } from 'react';
import { broadcastTicketSync } from '../../lib/realtimeSync';
import { parseTicketReview, submitTicketReview, TicketReview } from '../../utils/ticketReviews';
import { ServiceTicket, UserProfile, TabType } from '../../types/dashboard';
import RequestHardcopyModal from '../modals/RequestHardcopyModal';
import { HardcopyRequest } from '../../lib/hardcopyService';
import {
  Inbox,
  CheckCircle2,
  Printer,
  Search,
  FileText,
  X,
  Wrench,
  Calendar,
  ShieldCheck,
  Stamp,
  MapPin,
  Star,
  Loader2
} from '../../components/icons';
import { getTicketDisplayDate } from '../../utils/ticketDates';
import { printDocument } from '../../utils/printDocument';
import { PrintPortal } from '../../components/print/PrintTemplate';
import { ServiceHistoryDocument, ServiceRecordDocument } from '../../components/print/MotoCareDocuments';
import { ScrollLock } from '../../hooks/useLockBodyScroll';
import MechanicAvatar from '../../components/MechanicAvatar';
import CopyTicketCode from '../../components/CopyTicketCode';
import { mechanicPhotoKey, useMyMechanicPhotos } from '../../lib/mechanicPhotos';
import Pagination from '../../components/ui/Pagination';
import { paginate } from '../../utils/pagination';

const HISTORY_PAGE_SIZE = 10;

type HistoryStatusKey = 'released' | 'missed' | 'cancelled';

/** One plain status per past ticket (used for the column, the filter and the colour) */
function historyStatusOf(item: ServiceTicket): { key: HistoryStatusKey; text: string; tone: string } {
  if (item.status === 'COMPLETED') return { key: 'released', text: 'Released', tone: 'text-emerald-600' };
  if (item.status === 'MISSED' || item.status === 'NO_SHOW') return { key: 'missed', text: 'Missed drop-off', tone: 'text-rose-600' };
  // The rider's own cancel is saved with this reason; any other reason came from the shop
  const byShop =
    item.status === 'CANCELLED_BY_ADMIN' ||
    Boolean(item.cancelled_by) ||
    Boolean(item.cancellation_reason && item.cancellation_reason !== 'Cancelled by customer');
  if (byShop) return { key: 'cancelled', text: 'Not accepted / cancelled by shop', tone: 'text-slate-500' };
  return { key: 'cancelled', text: 'Cancelled by you', tone: 'text-slate-500' };
}

const formatHistoryDate = (item: ServiceTicket) =>
  getTicketDisplayDate(item).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

const filterLabel = 'block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1 px-1';
const filterField =
  'w-full h-9 bg-white border border-slate-200/80 rounded-full px-3 text-xs text-slate-800 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10 transition cursor-pointer';

/** "2026-12-07" in the rider's own calendar, for the date filter */
const dateKeyOf = (item: ServiceTicket) => getTicketDisplayDate(item).toLocaleDateString('en-CA');

interface ServiceHistoryTabProps {
  serviceHistory: ServiceTicket[];
  userProfile: UserProfile | null;
  userId?: string | null;
  onNavigateTab?: (tab: TabType) => void;
  onOpenHelpdesk?: () => void;
  hardcopyRequests?: HardcopyRequest[];
  onRefreshHardcopy?: () => void;
  onRescheduleTicket?: (ticket: ServiceTicket) => void;
  onRefreshData?: () => void;
}

export default function ServiceHistoryTab({
  serviceHistory,
  userProfile,
  userId,
  onNavigateTab,
  onOpenHelpdesk,
  hardcopyRequests = [],
  onRefreshHardcopy,
  onRescheduleTicket,
  onRefreshData,
}: ServiceHistoryTabProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTicket, setSelectedTicket] = useState<ServiceTicket | null>(null);
  // Photos of the mechanics on the rider's own tickets (only those the owner added with consent)
  const mechanicPhotos = useMyMechanicPhotos(mechanicPhotoKey(serviceHistory));
  const [selectedBikePlate, setSelectedBikePlate] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | HistoryStatusKey>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [isRequestModalOpen, setIsRequestModalOpen] = useState(false);

  // Review & Rating Modal States
  const [ratingTargetTicket, setRatingTargetTicket] = useState<ServiceTicket | null>(null);
  const [reviewRating, setReviewRating] = useState<number>(5);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [reviewComment, setReviewComment] = useState<string>('');
  const [isSubmittingReview, setIsSubmittingReview] = useState<boolean>(false);

  const handleSubmitReview = async (ticket: ServiceTicket) => {
    if (reviewRating < 1) {
      alert('Please select a star rating between 1 and 5 stars.');
      return;
    }
    setIsSubmittingReview(true);
    try {
      const newReview: TicketReview = {
        rating: reviewRating,
        comment: reviewComment.trim(),
        reviewed_at: new Date().toISOString(),
        reviewer_name: userProfile?.full_name || 'Verified Rider',
        bike_model: ticket.motorcycles?.model || 'Motorcycle Unit',
      };
      const { updatedNotes } = await submitTicketReview(ticket, newReview);

      broadcastTicketSync({ ticketId: ticket.id, action: 'REVIEW_SUBMITTED' });

      setRatingTargetTicket(null);
      setReviewComment('');
      setReviewRating(5);

      if (onRefreshData) onRefreshData();
      if (selectedTicket && selectedTicket.id === ticket.id) {
        setSelectedTicket({
          ...selectedTicket,
          notes: updatedNotes,
        });
      }
    } catch (err) {
      console.error('Failed to submit review:', err);
      alert('Failed to submit review. Please check your network connection.');
    } finally {
      setIsSubmittingReview(false);
    }
  };

  const latestActiveHardcopy = useMemo(() => {
    if (!hardcopyRequests || hardcopyRequests.length === 0) return null;
    return (
      hardcopyRequests.find((r) => r.status === 'READY_FOR_PICKUP') ||
      hardcopyRequests.find((r) => r.status === 'PENDING') ||
      null
    );
  }, [hardcopyRequests]);

  // Extract all unique motorcycles from service history for vehicle filtering
  const uniqueBikes = useMemo(() => {
    const map = new Map<string, { model: string; plate_number: string }>();
    serviceHistory.forEach((item) => {
      if (item.motorcycles?.plate_number) {
        map.set(item.motorcycles.plate_number, {
          model: item.motorcycles.model || 'Motorcycle Unit',
          plate_number: item.motorcycles.plate_number,
        });
      }
    });
    return Array.from(map.values());
  }, [serviceHistory]);

  const activeSelectedBike = useMemo(() => {
    if (selectedBikePlate === 'all') return null;
    return uniqueBikes.find((b) => b.plate_number.toLowerCase() === selectedBikePlate.toLowerCase()) || null;
  }, [selectedBikePlate, uniqueBikes]);

  const filteredHistory = useMemo(() => {
    return serviceHistory.filter((item) => {
      const matchesBike =
        selectedBikePlate === 'all' ||
        item.motorcycles?.plate_number?.toLowerCase() === selectedBikePlate.toLowerCase();

      if (!matchesBike) return false;
      if (statusFilter !== 'all' && historyStatusOf(item).key !== statusFilter) return false;
      if (dateFrom || dateTo) {
        const day = dateKeyOf(item);
        if (dateFrom && day < dateFrom) return false;
        if (dateTo && day > dateTo) return false;
      }

      if (!searchQuery.trim()) return true;

      const q = searchQuery.toLowerCase();
      return (
        item.ticket_code.toLowerCase().includes(q) ||
        (item.motorcycles?.model && item.motorcycles.model.toLowerCase().includes(q)) ||
        (item.motorcycles?.plate_number && item.motorcycles.plate_number.toLowerCase().includes(q)) ||
        item.service_type.toLowerCase().includes(q) ||
        (item.assigned_mechanic && item.assigned_mechanic.toLowerCase().includes(q))
      );
    });
  }, [serviceHistory, selectedBikePlate, searchQuery, statusFilter, dateFrom, dateTo]);

  const hasFilters = selectedBikePlate !== 'all' || statusFilter !== 'all' || Boolean(dateFrom || dateTo || searchQuery.trim());
  const clearFilters = () => {
    setSelectedBikePlate('all');
    setStatusFilter('all');
    setDateFrom('');
    setDateTo('');
    setSearchQuery('');
    setPage(1);
  };
  const { pageItems, currentPage, totalPages, firstIndex } = paginate(filteredHistory, page, HISTORY_PAGE_SIZE);

  // Buttons for one row: Reschedule a missed booking, Rate a released service, View
  const renderActions = (item: ServiceTicket, stretch: boolean) => {
    const status = historyStatusOf(item);
    const review = status.key === 'released' ? parseTicketReview(item.notes) : null;
    const grow = stretch ? 'flex-1' : '';
    return (
      <>
        {status.key === 'missed' && (
          <button
            type="button"
            onClick={() => (onRescheduleTicket ? onRescheduleTicket(item) : onNavigateTab?.('book'))}
            className={`${grow} px-4 py-2 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-xs font-semibold whitespace-nowrap transition cursor-pointer`}
          >
            Reschedule
          </button>
        )}
        {status.key === 'released' &&
          (review ? (
            <span className={`${grow} text-center px-2 py-2 text-xs font-semibold text-amber-600 whitespace-nowrap`}>
              Rated {review.rating}/5
            </span>
          ) : (
            <button
              type="button"
              onClick={() => {
                setRatingTargetTicket(item);
                setReviewRating(5);
                setReviewComment('');
              }}
              className={`${grow} px-4 py-2 rounded-full border border-orange-200 text-orange-700 hover:bg-orange-50 text-xs font-semibold whitespace-nowrap transition cursor-pointer`}
            >
              Rate
            </button>
          ))}
        <button
          type="button"
          onClick={() => setSelectedTicket(item)}
          className={`${grow} px-4 py-2 rounded-full border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold whitespace-nowrap transition cursor-pointer`}
        >
          {status.key === 'released' ? 'View slip' : 'View details'}
        </button>
      </>
    );
  };

  // Prints the document in the PrintPortal below (service history list, or the open slip)
  const handlePrint = printDocument;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* =========================================================================
          SCREEN UI (Hidden when printing to ensure a 100% clean paper document)
         ========================================================================= */}
      <div className="print:hidden space-y-3.5 sm:space-y-5 pb-24 sm:pb-8">
        {/* 1. Header Hero Card */}
        <div id="tour-records-header" className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4 px-1.5 sm:px-1">
          <div className="min-w-0">
            <span className="inline-flex items-center px-3 py-1 rounded-full text-[11px] sm:text-xs font-medium bg-orange-100/70 text-orange-700">
              Your motorcycles
            </span>
            <h2 className="mt-2 text-3xl sm:text-4xl lg:text-5xl font-extrabold text-slate-900 tracking-[-0.035em] leading-[1.05]">
              Service <span className="text-orange-500">history</span>
            </h2>
            <p className="mt-2 text-sm text-slate-500">
              Every visit the workshop has completed for your motorcycles, ready to view or print.
            </p>
          </div>

          {serviceHistory.length > 0 && (
            <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 shrink-0 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setIsRequestModalOpen(true)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2 rounded-full bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold shadow-2xs transition cursor-pointer active:scale-95"
                title="Request official certified hardcopy with workshop dry seal and Lead Tech sign-off"
              >
                <Stamp className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                <span className="sm:hidden">Request Copy</span>
                <span className="hidden sm:inline">Request Certified Hardcopy</span>
              </button>

              <button
                type="button"
                onClick={handlePrint}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-xs font-semibold shadow-sm shadow-orange-500/20 transition cursor-pointer active:scale-95"
                title={
                  activeSelectedBike
                    ? `Print official history for ${activeSelectedBike.model}`
                    : 'Print complete fleet service history'
                }
              >
                <Printer className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {activeSelectedBike
                    ? `Print (${activeSelectedBike.plate_number})`
                    : 'Print / PDF'}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Live Hardcopy Request Status Banner (Matches MotoCare White & Neutral Design System) */}
        {latestActiveHardcopy && (
          <div className="bg-white border border-slate-200/80 rounded-2xl p-3.5 sm:p-4 card-elevated space-y-2.5">
            {/* Top Header: Title & ID on Left, Status Badge Pinned on Right */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                    latestActiveHardcopy.status === 'READY_FOR_PICKUP'
                      ? 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                      : 'bg-orange-50 text-orange-600 border border-orange-200/80'
                  }`}
                >
                  {latestActiveHardcopy.status === 'READY_FOR_PICKUP' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <FileText className="w-4 h-4 text-orange-600" />
                  )}
                </div>
                <div className="min-w-0">
                  <h4 className="text-xs font-bold text-slate-900 truncate">Certified Hardcopy</h4>
                  <span className="font-mono text-[10px] font-bold text-orange-600 bg-orange-50 px-1.5 py-0.5 rounded border border-orange-200/80 inline-block mt-0.5">
                    #{latestActiveHardcopy.id}
                  </span>
                </div>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 text-[10px] sm:text-[11px] font-semibold px-2.5 py-1 rounded-full shrink-0 ${
                  latestActiveHardcopy.status === 'READY_FOR_PICKUP'
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-slate-100 text-slate-700 border border-slate-200/80'
                }`}
              >
                {latestActiveHardcopy.status === 'READY_FOR_PICKUP' ? (
                  <>
                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                    <span>Ready for Pickup</span>
                  </>
                ) : (
                  <>
                    <span className="w-1.5 h-1.5 rounded-full bg-orange-500 animate-pulse" />
                    <span>Preparing Copy</span>
                  </>
                )}
              </span>
            </div>

            {/* Structured 2-Column Unit & Purpose Box */}
            <div className="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-slate-50/70 border border-slate-100">
              <div className="min-w-0">
                <span className="text-[9.5px] font-bold text-slate-400 uppercase tracking-wider block">
                  Motorcycle Unit
                </span>
                <div className="text-xs font-bold text-slate-900 truncate mt-0.5">
                  {latestActiveHardcopy.bikeModel}
                </div>
                <span className="text-[10px] font-mono font-medium text-slate-500 block truncate">
                  {latestActiveHardcopy.plateNumber}
                </span>
              </div>

              <div className="min-w-0 border-l border-slate-200/70 pl-2.5">
                <span className="text-[9.5px] font-bold text-slate-400 uppercase tracking-wider block">
                  Request Purpose
                </span>
                <div className="text-[11px] font-semibold text-slate-800 leading-tight line-clamp-2 mt-0.5">
                  {latestActiveHardcopy.purpose}
                </div>
              </div>
            </div>

            {/* Bottom Status / Claim Notice */}
            {latestActiveHardcopy.status === 'READY_FOR_PICKUP' ? (
              <div className="pt-0.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 font-medium">
                  <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Stamped & signed. Available at Santa Maria Front Desk.</span>
                </div>
                {onOpenHelpdesk && (
                  <button
                    type="button"
                    onClick={onOpenHelpdesk}
                    className="w-full sm:w-auto px-3.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-full text-xs font-semibold flex items-center justify-center gap-1 transition cursor-pointer"
                  >
                    <span>Contact Desk</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 pt-0.5">
                <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>Lead Technician is certifying your document. You will be notified once ready.</span>
              </div>
            )}
          </div>
        )}

        {/* 2. Filters: motorcycle, status, dates and search, with one button to clear them */}
        {serviceHistory.length > 0 && (
          <div className="bg-white border border-slate-200/80 rounded-2xl sm:rounded-[1.75rem] p-3 sm:p-4 card-elevated space-y-2.5">
            <div className="grid grid-cols-2 lg:grid-cols-[1.3fr_1fr_1fr_1fr] gap-2">
              <label className="col-span-2 lg:col-span-1 min-w-0">
                <span className={filterLabel}>Motorcycle</span>
                <select
                  value={selectedBikePlate}
                  onChange={(e) => {
                    setSelectedBikePlate(e.target.value);
                    setPage(1);
                  }}
                  className={filterField}
                >
                  <option value="all">All motorcycles ({serviceHistory.length})</option>
                  {uniqueBikes.map((bike) => (
                    <option key={bike.plate_number} value={bike.plate_number}>
                      {bike.model} · {bike.plate_number}
                    </option>
                  ))}
                </select>
              </label>
              <label className="col-span-2 sm:col-span-1 min-w-0">
                <span className={filterLabel}>Status</span>
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value as 'all' | HistoryStatusKey);
                    setPage(1);
                  }}
                  className={filterField}
                >
                  <option value="all">All statuses</option>
                  <option value="released">Released</option>
                  <option value="missed">Missed drop-off</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </label>
              <label className="min-w-0">
                <span className={filterLabel}>From</span>
                <input
                  type="date"
                  value={dateFrom}
                  max={dateTo || undefined}
                  onChange={(e) => {
                    setDateFrom(e.target.value);
                    setPage(1);
                  }}
                  className={filterField}
                />
              </label>
              <label className="min-w-0">
                <span className={filterLabel}>To</span>
                <input
                  type="date"
                  value={dateTo}
                  min={dateFrom || undefined}
                  onChange={(e) => {
                    setDateTo(e.target.value);
                    setPage(1);
                  }}
                  className={filterField}
                />
              </label>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search ticket code, plate, service or mechanic"
                  aria-label="Search service history"
                  className="w-full bg-white border border-slate-200/80 rounded-full pl-9 sm:pl-10 pr-4 py-2 sm:py-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10 transition"
                />
                <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-400 absolute left-3 sm:left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
              {hasFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="px-4 py-2 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer inline-flex items-center justify-center gap-1.5"
                >
                  <X className="w-3.5 h-3.5" />
                  Clear filters
                </button>
              )}
            </div>
          </div>
        )}

        {/* 5. Data Records View (Empty State or Records Table) */}
        {serviceHistory.length === 0 ? (
          <div className="space-y-3 sm:space-y-4">
            <div className="bg-white border border-slate-200/80 rounded-2xl sm:rounded-[2rem] p-5 sm:p-10 text-center space-y-3.5 sm:space-y-4 card-elevated">
              <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-orange-50 border border-orange-200/60 flex items-center justify-center mx-auto text-orange-600 shadow-2xs">
                <Inbox className="w-6 h-6 sm:w-7 sm:h-7" />
              </div>
              <div className="space-y-1">
                <div className="font-display text-lg sm:text-xl font-bold tracking-tight text-slate-900">No services yet</div>
                <p className="text-[11px] sm:text-xs text-slate-500 max-w-sm sm:max-w-md mx-auto leading-relaxed">
                  Once your ongoing service ticket is marked as completed by the mechanic, official logs and downloadable receipts will appear here automatically.
                </p>
              </div>

              {onNavigateTab && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => onNavigateTab('book')}
                    className="w-full sm:w-auto bg-orange-500 hover:bg-orange-600 text-white rounded-full py-2.5 px-6 font-semibold text-xs inline-flex items-center justify-center gap-2 shadow-sm shadow-orange-500/20 transition cursor-pointer active:scale-95"
                  >
                    <Calendar className="w-4 h-4 shrink-0" />
                    <span>Book Service</span>
                  </button>
                </div>
              )}
            </div>

            {/* Mobile View (<sm): Consolidated Single Card with 3 Clean Rows */}
            <div className="sm:hidden bg-white border border-slate-200/80 rounded-2xl p-3.5 card-elevated divide-y divide-slate-100">
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider px-0.5 pb-2.5 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-orange-500" />
                <span>About your service history</span>
              </div>

              <div className="flex items-start gap-3 py-2.5">
                <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0 mt-0.5">
                  <ShieldCheck className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-xs font-bold text-slate-900">Saved by the shop</h4>
                  <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                    Added by the shop when your motorcycle is released.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 py-2.5">
                <div className="w-7 h-7 rounded-lg bg-orange-50 text-orange-600 flex items-center justify-center shrink-0 mt-0.5">
                  <FileText className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-xs font-bold text-slate-900">Printable service slips</h4>
                  <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                    Print the slip of any finished service, for example when selling your motorcycle.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 pt-2.5">
                <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0 mt-0.5">
                  <Wrench className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-xs font-bold text-slate-900">Signed hardcopy</h4>
                  <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                    Ask for a stamped and signed copy, then pick it up at the shop.
                  </p>
                </div>
              </div>
            </div>

            {/* Desktop View (>=sm): 3-Column Bento Grid */}
            <div className="hidden sm:grid sm:grid-cols-3 gap-3">
              <div className="bg-white border border-slate-200/80 rounded-2xl p-4 space-y-1.5 card-elevated">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <h4 className="text-xs font-bold text-slate-900">Saved by the shop</h4>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Added by the shop when your motorcycle is released.
                </p>
              </div>

              <div className="bg-white border border-slate-200/80 rounded-2xl p-4 space-y-1.5 card-elevated">
                <div className="w-8 h-8 rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center">
                  <FileText className="w-4 h-4" />
                </div>
                <h4 className="text-xs font-bold text-slate-900">Printable service slips</h4>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Print the slip of any finished service, for example when selling your motorcycle.
                </p>
              </div>

              <div className="bg-white border border-slate-200/80 rounded-2xl p-4 space-y-1.5 card-elevated">
                <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                  <Wrench className="w-4 h-4" />
                </div>
                <h4 className="text-xs font-bold text-slate-900">Need help?</h4>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Questions about a record? Chat with the shop from your dashboard.
                </p>
              </div>
            </div>
          </div>
        ) : filteredHistory.length === 0 ? (
          <div className="bg-white border border-slate-200/80 rounded-2xl sm:rounded-[2rem] p-6 sm:p-8 text-center text-xs text-slate-500 card-elevated">
            No services match your search or motorcycle filter.
          </div>
        ) : (
          <>
            {/* Phones: one card per service (no sideways scrolling) */}
            <ul className="sm:hidden bg-white border border-slate-200/80 rounded-2xl card-elevated divide-y divide-slate-100 overflow-hidden">
              {pageItems.map((item) => {
                const status = historyStatusOf(item);
                return (
                  <li key={item.id} className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <h4 className="font-semibold text-sm text-slate-900 leading-snug break-words">{item.service_type}</h4>
                      <span className={`text-xs font-semibold shrink-0 ${status.tone}`}>{status.text}</span>
                    </div>
                    <p className="text-xs text-slate-500 break-words">
                      {item.motorcycles?.model || 'Motorcycle'}
                      {item.motorcycles?.plate_number ? (
                        <span className="font-semibold text-slate-700"> · {item.motorcycles.plate_number}</span>
                      ) : null}
                    </p>
                    <p className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span>{formatHistoryDate(item)}</span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <CopyTicketCode code={item.ticket_code} />
                      {item.assigned_mechanic && (
                        <>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span>{item.assigned_mechanic}</span>
                        </>
                      )}
                    </p>
                    <div className="flex items-center gap-2 pt-1">{renderActions(item, true)}</div>
                  </li>
                );
              })}
            </ul>

            {/* Tablets and computers: a table */}
            <div className="hidden sm:block bg-white border border-slate-200/80 rounded-[1.75rem] card-elevated overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th scope="col" className="px-5 py-3 font-semibold">Date</th>
                    <th scope="col" className="px-3 py-3 font-semibold">Ticket code</th>
                    <th scope="col" className="px-3 py-3 font-semibold">Motorcycle</th>
                    <th scope="col" className="px-3 py-3 font-semibold">Services</th>
                    <th scope="col" className="px-3 py-3 font-semibold hidden lg:table-cell">Mechanic</th>
                    <th scope="col" className="px-3 py-3 font-semibold">Status</th>
                    <th scope="col" className="px-5 py-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pageItems.map((item) => {
                    const status = historyStatusOf(item);
                    return (
                      <tr key={item.id} className="align-top hover:bg-slate-50/60">
                        <td className="px-5 py-3.5 whitespace-nowrap text-slate-700">{formatHistoryDate(item)}</td>
                        <td className="px-3 py-3.5 whitespace-nowrap">
                          <CopyTicketCode code={item.ticket_code} />
                        </td>
                        <td className="px-3 py-3.5 min-w-[8rem]">
                          <span className="block font-semibold text-slate-800">{item.motorcycles?.plate_number || '—'}</span>
                          <span className="block text-slate-500">{item.motorcycles?.model || 'Motorcycle'}</span>
                        </td>
                        <td className="px-3 py-3.5 text-slate-800 min-w-[9rem] break-words">{item.service_type}</td>
                        <td className="px-3 py-3.5 hidden lg:table-cell text-slate-700">
                          {item.assigned_mechanic ? (
                            <span className="inline-flex items-center gap-1.5">
                              {mechanicPhotos.get(item.id) && (
                                <MechanicAvatar name={item.assigned_mechanic} photoUrl={mechanicPhotos.get(item.id)} size={20} />
                              )}
                              {item.assigned_mechanic}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className={`px-3 py-3.5 whitespace-nowrap font-semibold ${status.tone}`}>{status.text}</td>
                        <td className="px-5 py-3">
                          <div className="flex items-center justify-end gap-2">{renderActions(item, false)}</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <Pagination
              className="px-1"
              firstIndex={firstIndex}
              shown={pageItems.length}
              total={filteredHistory.length}
              currentPage={currentPage}
              totalPages={totalPages}
              onPage={setPage}
              noun="services"
            />
          </>
        )}
      </div>


      {/* What goes on paper (shared print template): the open service slip, or else the
          service history list for the selected motorcycle / all motorcycles */}
      <PrintPortal>
        {selectedTicket ? (
          <ServiceRecordDocument
            ticket={selectedTicket}
            customer={{ name: userProfile?.full_name, phone: userProfile?.phone_number, email: userProfile?.email }}
          />
        ) : (
          <ServiceHistoryDocument
            rows={filteredHistory}
            customer={{ name: userProfile?.full_name, phone: userProfile?.phone_number, email: userProfile?.email }}
            coverage={
              activeSelectedBike
                ? `${activeSelectedBike.model} (${activeSelectedBike.plate_number})`
                : `All motorcycles (${uniqueBikes.length})`
            }
            referenceNo={`SH-${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }).replace(/-/g, '')}`}
          />
        )}
      </PrintPortal>

      {/* =========================================================================
          SLIP MODAL (Prints cleanly as a receipt if opened)
         ========================================================================= */}
      {selectedTicket && (
        createPortal(
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => setSelectedTicket(null)}
        >
          <ScrollLock />
          {/* Phones: sheet from the bottom. Larger screens: centred box. */}
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ticket-details-title"
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col max-h-[92dvh] sm:max-h-[88vh]"
          >
            {(() => {
              const st = selectedTicket.status;
              const done = st === 'COMPLETED';
              const missed = st === 'MISSED' || st === 'NO_SHOW';
              const cancelled = st === 'CANCELLED' || st === 'CANCELLED_BY_ADMIN';
              const review = parseTicketReview(selectedTicket.notes);
              const when = getTicketDisplayDate(selectedTicket).toLocaleDateString('en-US', {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              });
              const rows: { label: string; value: React.ReactNode }[] = [
                { label: done ? 'Service done' : 'Service booked', value: selectedTicket.service_type },
                { label: 'Motorcycle', value: selectedTicket.motorcycles?.model || 'Motorcycle' },
                { label: 'Plate', value: selectedTicket.motorcycles?.plate_number || '—' },
              ];
              if (done) {
                rows.push(
                  { label: 'Bay', value: selectedTicket.assigned_bay || '—' },
                  {
                    label: 'Mechanic',
                    value: (
                      <span className="inline-flex items-center gap-2 min-w-0">
                        {selectedTicket.assigned_mechanic && mechanicPhotos.get(selectedTicket.id) && (
                          <MechanicAvatar
                            name={selectedTicket.assigned_mechanic}
                            photoUrl={mechanicPhotos.get(selectedTicket.id)}
                            size={28}
                          />
                        )}
                        <span className="truncate">{selectedTicket.assigned_mechanic || '—'}</span>
                      </span>
                    ),
                  },
                  { label: 'Payment', value: 'Paid in cash at the counter' }
                );
              }

              return (
                <>
                  {/* Header */}
                  <div className="flex items-start justify-between gap-3 px-5 pt-4 sm:pt-5 pb-3">
                    <div className="min-w-0">
                      {/* Grab handle hint on phones */}
                      <div className="sm:hidden mx-auto mb-3 h-1 w-10 rounded-full bg-slate-200" aria-hidden="true" />
                      <h3 id="ticket-details-title" className="text-lg font-bold text-slate-900">
                        {done ? 'Service record' : 'Booking details'}
                      </h3>
                      <p
                        className={`text-sm font-semibold ${
                          missed ? 'text-rose-600' : cancelled ? 'text-slate-500' : 'text-emerald-600'
                        }`}
                      >
                        {missed
                          ? 'Missed drop-off'
                          : st === 'CANCELLED_BY_ADMIN'
                          ? 'Cancelled by the shop'
                          : cancelled
                          ? 'Cancelled'
                          : 'Done'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedTicket(null)}
                      className="w-10 h-10 -mr-2 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                      aria-label="Close"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  {/* Body (scrolls on small screens) */}
                  <div className="flex-1 overflow-y-auto px-5 pb-4 space-y-4">
                    <CopyTicketCode code={selectedTicket.ticket_code} size="large" />

                    <p className="text-sm text-slate-600 leading-relaxed">
                      {missed
                        ? `The motorcycle was not dropped off on ${when}. No work was done.`
                        : cancelled
                        ? `This booking for ${when} was cancelled. No work was done.`
                        : `Finished on ${when}.`}
                      {cancelled && selectedTicket.cancellation_reason && (
                        <span className="block mt-1">
                          <span className="font-semibold text-slate-800">Reason:</span> {selectedTicket.cancellation_reason}
                        </span>
                      )}
                    </p>

                    <dl className="rounded-2xl border border-slate-200 divide-y divide-slate-100 text-sm">
                      {rows.map((row) => (
                        <div key={row.label} className="flex items-start justify-between gap-4 px-4 py-3">
                          <dt className="text-slate-500 shrink-0">{row.label}</dt>
                          <dd className="font-semibold text-slate-900 text-right min-w-0 break-words">{row.value}</dd>
                        </div>
                      ))}
                    </dl>

                    {/* Their rating, or a short form to rate a finished job */}
                    {review ? (
                      <div className="rounded-2xl border border-slate-200 px-4 py-3 text-sm">
                        <span className="text-slate-500 block">Your rating</span>
                        <span className="font-semibold text-amber-600">{review.rating} out of 5</span>
                        {review.comment && <p className="text-slate-600 mt-1">"{review.comment}"</p>}
                      </div>
                    ) : done ? (
                      <div className="rounded-2xl border border-slate-200 px-4 py-3 space-y-2.5">
                        <span className="text-sm font-semibold text-slate-900 block">Rate this service</span>
                        <div className="flex items-center gap-1">
                          {[1, 2, 3, 4, 5].map((star) => (
                            <button
                              key={star}
                              type="button"
                              onClick={() => setReviewRating(star)}
                              onMouseEnter={() => setHoverRating(star)}
                              onMouseLeave={() => setHoverRating(0)}
                              className="p-1 cursor-pointer"
                              aria-label={`${star} out of 5`}
                            >
                              <Star
                                className={`w-6 h-6 ${
                                  (hoverRating || reviewRating) >= star ? 'text-amber-400 fill-amber-400' : 'text-slate-200'
                                }`}
                              />
                            </button>
                          ))}
                        </div>
                        <textarea
                          rows={2}
                          value={reviewComment}
                          onChange={(e) => setReviewComment(e.target.value)}
                          placeholder="How was the work? (optional)"
                          className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-sm text-slate-800 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-orange-500"
                        />
                        <button
                          type="button"
                          disabled={isSubmittingReview || reviewRating === 0}
                          onClick={() => handleSubmitReview(selectedTicket)}
                          className="w-full sm:w-auto px-5 py-2.5 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white font-semibold text-sm rounded-full transition cursor-pointer flex items-center justify-center gap-1.5"
                        >
                          {isSubmittingReview && <Loader2 className="w-4 h-4 animate-spin" />}
                          <span>Send rating</span>
                        </button>
                      </div>
                    ) : null}
                  </div>

                  {/* Footer stays visible */}
                  <div className="flex gap-2.5 px-5 py-4 border-t border-slate-100 pb-[max(1rem,env(safe-area-inset-bottom))]">
                    <button
                      type="button"
                      onClick={() => setSelectedTicket(null)}
                      className="flex-1 h-11 rounded-full border border-slate-200 text-slate-700 font-semibold text-sm hover:bg-slate-50 cursor-pointer"
                    >
                      Close
                    </button>
                    {done && (
                      <button
                        type="button"
                        onClick={handlePrint}
                        className="flex-1 h-11 rounded-full bg-orange-500 hover:bg-orange-600 text-white font-semibold text-sm cursor-pointer"
                      >
                        Print
                      </button>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        </div>,
          document.body
        )
      )}

      {/* Request Certified Hardcopy Modal */}
      <RequestHardcopyModal
        isOpen={isRequestModalOpen}
        onClose={() => setIsRequestModalOpen(false)}
        userId={userId || null}
        userProfile={userProfile}
        uniqueBikes={uniqueBikes}
        initialBikePlate={selectedBikePlate}
        onSuccess={() => {
          if (onRefreshHardcopy) onRefreshHardcopy();
        }}
      />

      {/* Standalone Rating Modal when clicking [Rate Service] */}
      {ratingTargetTicket && (
        createPortal(
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 sm:p-4">
          <ScrollLock />
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl relative">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-amber-50 text-amber-500 flex items-center justify-center">
                  <Star className="w-4 h-4 fill-current" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Rate Workshop Service</h3>
                  <p className="text-[10px] text-slate-400 font-mono">
                    #{ratingTargetTicket.ticket_code} • {ratingTargetTicket.motorcycles?.model || 'Motorcycle'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRatingTargetTicket(null)}
                className="p-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                  Rating:
                </label>
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setReviewRating(star)}
                      onMouseEnter={() => setHoverRating(star)}
                      onMouseLeave={() => setHoverRating(0)}
                      className="p-1 text-slate-300 hover:scale-110 transition cursor-pointer"
                    >
                      <Star
                        className={`w-6 h-6 ${
                          (hoverRating || reviewRating) >= star
                            ? 'text-amber-400 fill-amber-400'
                            : 'text-slate-200'
                        }`}
                      />
                    </button>
                  ))}
                  <span className="text-xs font-bold text-slate-700 ml-2">
                    {reviewRating} of 5 Stars
                  </span>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700 block">
                  Feedback & Comments (Optional):
                </label>
                <textarea
                  rows={3}
                  value={reviewComment}
                  onChange={(e) => setReviewComment(e.target.value)}
                  placeholder="Share feedback on repair quality, turnaround time, or technician professionalism..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-orange-500 transition resize-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setRatingTargetTicket(null)}
                className="px-4 py-2 rounded-full border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSubmittingReview || reviewRating === 0}
                onClick={() => handleSubmitReview(ratingTargetTicket)}
                className="px-5 py-2 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white font-bold text-xs rounded-full shadow-xs transition cursor-pointer flex items-center gap-1.5"
              >
                {isSubmittingReview && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Submit Review</span>
              </button>
            </div>
          </div>
        </div>,
          document.body
        )
      )}
    </div>
  );
}
