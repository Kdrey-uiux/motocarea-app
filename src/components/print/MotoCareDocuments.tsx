import { QRCodeSVG } from 'qrcode.react';
import type { InternalTicket } from '../../internal/types/internal';
import { parseTicketNotes } from '../../utils/ticketNotesParser';
import { formatPrintDate } from '../../utils/printDocument';
import { bayDisplay } from '../../utils/workshopBays';
import { useShopInfo } from '../../utils/shopInfo';
import {
  recordDate,
  recordSummary,
  recordVerifyUrl,
  RECORD_DISCLAIMER,
  VERIFIED_SHOP_NAME,
  type MaintenanceRecord,
} from '../../lib/maintenanceRecord';
import MotoCareLogo from '../brand/MotoCareLogo';
import {
  PrintDocument,
  PrintSection,
  PrintFields,
  PrintChecklist,
  PrintLines,
  PrintSignatures,
} from './PrintTemplate';

/**
 * Every printable MotoCare document, built on the shared PrintTemplate layout.
 * Prices are never printed: payment is settled in cash at the counter, outside the system.
 */

/** Placeholder values the app stores before a real one is known */
function clean(value?: string | null): string {
  const v = (value || '').trim();
  if (!v || ['N/A', 'Queued for Assignment', 'Rider Customer'].includes(v)) return '';
  return v;
}

function code(ticketCode: string): string {
  return ticketCode.replace(/^#+/, '');
}

function shortDate(date: Date): string {
  return date.toLocaleDateString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric' });
}

/* -------------------------------------------------------------------------
   1. Job Order — printed at intake, stays with the motorcycle on the floor
   ------------------------------------------------------------------------- */
export function JobOrderDocument({ ticket }: { ticket: InternalTicket }) {
  const parsed = parseTicketNotes(ticket.notes);
  // rawRemaining still holds the labelled text, so only fall back to it when no symptoms were parsed
  const concern = parsed.symptoms || parsed.rawRemaining;
  const arrival = ticket.dropoff_window || parsed.arrivalWindow;

  return (
    <PrintDocument
      title="Job Order"
      numberLabel="Job order no."
      number={code(ticket.ticket_code)}
      issuedLabel="Date received"
      issuedAt={new Date(ticket.created_at)}
      footnote={
        <>
          The customer authorizes MotoCare to inspect the motorcycle described above. Any work beyond the
          requested service is done only after the customer approves it. Service prices are estimates; the final
          amount is confirmed before release and paid in cash at the counter. MotoCare is not responsible for
          valuables left in the motorcycle.
        </>
      }
    >
      <PrintSection title="Customer and motorcycle">
        <PrintFields
          fields={[
            { label: 'Customer', value: clean(ticket.customer_name || parsed.customerName) },
            { label: 'Contact no.', value: clean(ticket.customer_phone || parsed.phone) },
            { label: 'Motorcycle', value: ticket.motorcycles?.model },
            { label: 'Plate no.', value: ticket.motorcycles?.plate_number, mono: true },
            { label: 'Odometer (km)', value: clean(ticket.odometer || ticket.motorcycles?.odometer) },
            { label: 'Booking type', value: ticket.is_walk_in ? 'Walk-in' : 'Online booking' },
          ]}
        />
      </PrintSection>

      <PrintSection title="Work requested">
        <PrintFields
          fields={[
            { label: 'Service', value: ticket.service_type, wide: true },
            { label: 'Customer concern', value: concern || 'None reported', wide: true },
            { label: 'Workstation', value: bayDisplay(ticket.assigned_bay) || 'To be assigned' },
            { label: 'Mechanic', value: clean(ticket.assigned_mechanic) || 'To be assigned' },
            ...(arrival ? [{ label: 'Arrival window', value: arrival, wide: true }] : []),
          ]}
        />
      </PrintSection>

      <PrintSection title="Inspection checklist (mechanic)">
        <PrintChecklist
          items={[
            'Engine oil and filter',
            'CVT / drive chain and sprockets',
            'Brakes (pads, fluid, cables)',
            'Tires and pressure',
            'Battery and electrical / lights',
            'Road test',
          ]}
        />
      </PrintSection>

      <PrintSection title="Mechanic findings / parts needed">
        <PrintLines count={3} />
      </PrintSection>

      <PrintSignatures
        signers={[
          { role: 'Customer (vehicle surrendered)', name: clean(ticket.customer_name) },
          { role: 'Service advisor' },
          { role: 'Mechanic', name: clean(ticket.assigned_mechanic) },
        ]}
      />
    </PrintDocument>
  );
}

/* -------------------------------------------------------------------------
   2. Gate Pass — a small ticket handed over with the motorcycle at release.
      Only what the gate needs: which motorcycle, whose, and when it left.
   ------------------------------------------------------------------------- */
export function GatePassDocument({ ticket }: { ticket: InternalTicket }) {
  const shop = useShopInfo();
  const isReleased = ticket.status === 'COMPLETED';
  const releasedAt = ticket.paid_at ? new Date(ticket.paid_at) : new Date();
  const plate = clean(ticket.motorcycles?.plate_number);
  const model = clean(ticket.motorcycles?.model);

  return (
    <div className="gate-pass">
      <div className="gate-pass__head">
        <MotoCareLogo className="gate-pass__logo" />
        <span className="gate-pass__title">Gate pass</span>
      </div>

      <div className="gate-pass__bike">
        <div className="gate-pass__plate">{plate || 'No plate on file'}</div>
        {model && <div className="gate-pass__model">{model}</div>}
      </div>

      <dl className="gate-pass__rows">
        <div>
          <dt>Ticket</dt>
          <dd className="gate-pass__mono">{code(ticket.ticket_code)}</dd>
        </div>
        {clean(ticket.customer_name) && (
          <div>
            <dt>Owner</dt>
            <dd>{clean(ticket.customer_name)}</dd>
          </div>
        )}
        <div>
          <dt>{isReleased ? 'Released' : 'Date'}</dt>
          <dd>{formatPrintDate(releasedAt)}</dd>
        </div>
      </dl>

      <p className="gate-pass__note">Show this at the gate when leaving with the motorcycle.</p>
      <p className="gate-pass__shop">
        7-day workmanship warranty{shop.phone ? ` · ${shop.phone}` : ''}
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------
   3. Verified Maintenance Record — for a rider selling their motorcycle. Printed only by the
      shop. No owner details, mechanic, ticket codes or prices; the QR code opens the same record.
   ------------------------------------------------------------------------- */
export function MaintenanceRecordDocument({ record }: { record: MaintenanceRecord }) {
  const summary = recordSummary(record);
  const verifyUrl = recordVerifyUrl(record.record_no);

  return (
    <PrintDocument
      title="Maintenance Record"
      numberLabel="Record no."
      number={record.record_no}
      issuedAt={new Date(record.issued_at)}
      footnote={`Not valid without the signature and stamp of ${VERIFIED_SHOP_NAME}. ${RECORD_DISCLAIMER}`}
    >
      <div className="print-doc__verified">
        <div>
          <div className="print-doc__verified-title">Verified by {VERIFIED_SHOP_NAME}</div>
          <p className="print-doc__text">
            Every service below was done and released at our shop. To check this paper, scan the QR code or open{' '}
            <strong>{verifyUrl}</strong>. The page must match this paper.
          </p>
        </div>
        <QRCodeSVG value={verifyUrl} size={92} level="M" marginSize={0} />
      </div>

      <PrintSection title="Motorcycle">
        <PrintFields
          columns={3}
          fields={[
            { label: 'Model', value: record.model },
            { label: 'Plate / MV file no.', value: record.plate_number, mono: true },
            { label: 'Year', value: record.year_model },
            // Records printed before migration 48 have an odometer; newer ones don't
            ...(record.odometer_km != null
              ? [{ label: 'Odometer on date issued', value: `${record.odometer_km.toLocaleString('en-US')} km` }]
              : []),
            { label: 'First service', value: summary.first },
            { label: 'Last service', value: summary.last },
          ]}
        />
      </PrintSection>

      <PrintSection title={`Visits (${summary.visits})`}>
        <table className="print-doc__table">
          <thead>
            <tr>
              <th style={{ width: '7%' }}>#</th>
              <th style={{ width: '20%' }}>Date</th>
              <th>Services done</th>
            </tr>
          </thead>
          <tbody>
            {record.services.map((s, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>{recordDate(s.date)}</td>
                <td>{s.service}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </PrintSection>

      <div className="print-doc__signatures" style={{ gridTemplateColumns: '1fr 1fr', alignItems: 'end' }}>
        <div className="print-doc__signer">
          <div className="print-doc__signer-name">{' '}</div>
          <div className="print-doc__signer-role">Authorized signature, {VERIFIED_SHOP_NAME}</div>
        </div>
        <div className="print-doc__stamp">Shop stamp</div>
      </div>
    </PrintDocument>
  );
}

/* -------------------------------------------------------------------------
   4. Walk-in Ticket — half-page slip for customers without an account
   ------------------------------------------------------------------------- */
export interface WalkInTicketInfo {
  ticketCode: string;
  customerName: string;
  bikeModel: string;
  plateNumber: string;
  serviceType: string;
  createdAt: string;
}

export function WalkInTicketDocument({ slip, trackingUrl }: { slip: WalkInTicketInfo; trackingUrl: string }) {
  const created = new Date(slip.createdAt);

  return (
    <PrintDocument
      compact
      title="Walk-in Ticket"
      numberLabel="Ticket no."
      number={slip.ticketCode}
      issuedLabel="Created"
      issuedAt={created}
      footnote="Keep this slip. You need the ticket number and the date it was created to track your repair online and to claim your motorcycle."
    >
      <PrintSection title="Motorcycle">
        <PrintFields
          fields={[
            { label: 'Customer', value: clean(slip.customerName) },
            { label: 'Plate no.', value: clean(slip.plateNumber), mono: true },
            { label: 'Motorcycle', value: clean(slip.bikeModel), wide: true },
            { label: 'Service', value: slip.serviceType, wide: true },
          ]}
        />
      </PrintSection>

      <PrintSection title="Track your repair">
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <QRCodeSVG value={trackingUrl} size={96} level="M" marginSize={0} />
          <p className="print-doc__text">
            Scan the QR code, or open <strong>{trackingUrl.split('?')[0]}</strong> and enter the date on this slip
            ({formatPrintDate(created, false)}).
          </p>
        </div>
      </PrintSection>
    </PrintDocument>
  );
}

/* -------------------------------------------------------------------------
   Mechanic Service Record — jobs one mechanic did, signed by the mechanic and the owner
   ------------------------------------------------------------------------- */
export interface MechanicRecordRow {
  ticket_code: string;
  releasedAt: string;
  customer: string;
  motorcycle: string;
  service: string;
  /** Ticket code of the later job when this motorcycle came back (backjob) */
  cameBack?: string | null;
}

export function MechanicServiceRecordDocument({
  mechanicName,
  periodLabel,
  rows,
  cameBackCount,
  referenceNo,
}: {
  mechanicName: string;
  periodLabel: string;
  rows: MechanicRecordRow[];
  cameBackCount: number;
  referenceNo: string;
}) {
  return (
    <PrintDocument
      title="Mechanic Service Record"
      numberLabel="Reference no."
      number={referenceNo}
      footnote="Internal shop record. It lists the released tickets this mechanic handled in the MotoCare workshop system and contains customer details: keep it confidential."
    >
      <PrintSection title="Mechanic">
        <PrintFields
          columns={3}
          fields={[
            { label: 'Name', value: mechanicName },
            { label: 'Period', value: periodLabel },
            { label: 'Released tickets', value: `${rows.length}${cameBackCount > 0 ? ` (${cameBackCount} came back)` : ''}` },
          ]}
        />
      </PrintSection>

      <PrintSection title={`Released tickets (${rows.length})`}>
        <table className="print-doc__table">
          <thead>
            <tr>
              <th style={{ width: '5%' }}>#</th>
              <th style={{ width: '13%' }}>Released</th>
              <th style={{ width: '14%' }}>Ticket</th>
              <th style={{ width: '18%' }}>Customer</th>
              <th style={{ width: '22%' }}>Motorcycle</th>
              <th>Service</th>
              <th style={{ width: '12%' }}>Came back</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="print-doc__center">
                  No released jobs in this period.
                </td>
              </tr>
            ) : (
              rows.map((r, i) => (
                <tr key={r.ticket_code}>
                  <td>{i + 1}</td>
                  <td>{shortDate(new Date(r.releasedAt))}</td>
                  <td className="print-doc__mono">{code(r.ticket_code)}</td>
                  <td>{clean(r.customer) || '—'}</td>
                  <td>{r.motorcycle}</td>
                  <td>{r.service}</td>
                  <td className="print-doc__mono">{r.cameBack ? code(r.cameBack) : '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </PrintSection>

      <PrintSection title="Certification">
        <div className="print-doc__statement">
          The jobs above were handled by {mechanicName} at the MotoCare workshop, as recorded in the workshop system.
        </div>
      </PrintSection>

      <PrintSignatures
        signers={[
          { role: 'Mechanic', name: mechanicName },
          { role: 'Shop owner' },
          { role: 'Date signed' },
        ]}
      />
    </PrintDocument>
  );
}
