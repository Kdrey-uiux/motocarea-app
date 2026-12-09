import { useState, type ComponentProps } from 'react';
import { InternalTicket, UserRole } from '../types/internal';
import { canVoidTicket } from '../utils/permissions';
import { parseTicketNotes, formatPhoneNumber } from '../../utils/ticketNotesParser';
import { toast } from '../utils/toast';
import { Copy, Edit, History, MessageSquare, Phone, Printer, Ticket, Trash2 } from '../../components/icons';
import type { MoreMenuItem } from '../components/MoreMenu';
import WalkInClaimSlipModal from '../modals/WalkInClaimSlipModal';
import VehicleHistoryModal from '../modals/VehicleHistoryModal';
import CancelTicketModal from '../modals/CancelTicketModal';

/**
 * The "⋯" menu tools for a ticket and the popups they open (previous visits, walk-in slip,
 * cancel), shared by the Queue and the Workshop so both work the same way.
 */
export function useTicketTools({
  tickets,
  currentRole,
  currentStaffName,
  onRefresh,
  onOpenDispatch,
  onOpenJobOrderPrint,
  onOpenChat,
}: {
  tickets: InternalTicket[];
  currentRole: UserRole;
  currentStaffName: string;
  onRefresh: () => void;
  onOpenDispatch: (ticket: InternalTicket) => void;
  onOpenJobOrderPrint?: (ticket: InternalTicket) => void;
  onOpenChat?: (userId: string) => void;
}) {
  const [historyVehicle, setHistoryVehicle] = useState<ComponentProps<typeof VehicleHistoryModal>['vehicle'] | null>(null);
  const [claimSlipTicket, setClaimSlipTicket] = useState<InternalTicket | null>(null);
  const [cancelTarget, setCancelTarget] = useState<InternalTicket | null>(null);

  /**
   * The tools for one ticket. `inShop`: the motorcycle is at the shop (checked in or a walk-in),
   * so it can be updated, printed, or cancelled.
   */
  const menuItemsFor = (ticket: InternalTicket, inShop: boolean): MoreMenuItem[] => {
    const notes = parseTicketNotes(ticket.notes);
    const phone =
      ticket.customer_phone && !ticket.customer_phone.includes(',') && ticket.customer_phone !== 'N/A'
        ? ticket.customer_phone
        : notes.phone;
    return [
      ...(inShop && ticket.stage >= 2 ? [{ label: 'Update ticket', icon: Edit, onClick: () => onOpenDispatch(ticket) }] : []),
      // Walk-ins have no account to chat with
      ...(onOpenChat && ticket.user_id
        ? [{ label: 'Chat with customer', icon: MessageSquare, onClick: () => onOpenChat(ticket.user_id as string) }]
        : []),
      ...(ticket.motorcycles?.plate_number
        ? [
            {
              label: 'Previous visits',
              icon: History,
              onClick: () =>
                setHistoryVehicle({
                  plate_number: ticket.motorcycles?.plate_number || 'NO PLATE',
                  model: ticket.motorcycles?.model || 'Motorcycle',
                  year_model: ticket.motorcycles?.year_model || '2024',
                  odometer: ticket.motorcycles?.odometer || '',
                  owner_name: ticket.customer_name || notes.customerName || 'Rider Customer',
                  owner_phone: phone || '',
                }),
            },
          ]
        : []),
      ...(inShop && ticket.is_walk_in
        ? [{ label: 'Walk-in ticket slip', icon: Ticket, onClick: () => setClaimSlipTicket(ticket) }]
        : []),
      ...(inShop && onOpenJobOrderPrint
        ? [{ label: 'Print job order', icon: Printer, onClick: () => onOpenJobOrderPrint(ticket) }]
        : []),
      ...(phone
        ? [
            {
              label: `Call ${formatPhoneNumber(phone)}`,
              icon: Phone,
              onClick: () => {
                window.location.href = `tel:${phone}`;
              },
            },
          ]
        : []),
      {
        label: `Copy ${ticket.ticket_code}`,
        icon: Copy,
        onClick: () => {
          navigator.clipboard.writeText(ticket.ticket_code);
          toast.success(`${ticket.ticket_code} copied.`);
        },
      },
      ...(inShop && canVoidTicket(currentRole)
        ? [{ label: 'Cancel ticket', icon: Trash2, onClick: () => setCancelTarget(ticket), danger: true }]
        : []),
    ];
  };

  const modals = (
    <>
      <WalkInClaimSlipModal
        slip={
          claimSlipTicket
            ? {
                ticketCode: claimSlipTicket.ticket_code,
                customerName:
                  claimSlipTicket.customer_name || parseTicketNotes(claimSlipTicket.notes).customerName || 'Walk-in Customer',
                bikeModel: claimSlipTicket.motorcycles?.model || 'Motorcycle',
                plateNumber: claimSlipTicket.motorcycles?.plate_number || 'NO PLATE',
                serviceType: claimSlipTicket.service_type,
                createdAt: claimSlipTicket.created_at,
              }
            : null
        }
        onClose={() => setClaimSlipTicket(null)}
      />
      {historyVehicle && (
        <VehicleHistoryModal isOpen onClose={() => setHistoryVehicle(null)} tickets={tickets} vehicle={historyVehicle} />
      )}
      {/* Decline a booking or cancel a ticket, with a reason */}
      {cancelTarget && (
        <CancelTicketModal
          ticket={cancelTarget}
          currentStaffName={currentStaffName}
          onClose={() => setCancelTarget(null)}
          onDone={onRefresh}
        />
      )}
    </>
  );

  return { menuItemsFor, openCancel: setCancelTarget, modals };
}
