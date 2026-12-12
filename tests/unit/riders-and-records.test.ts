// Rider details, ticket notes, codes, bays, mechanics, chat and the missed-booking policy
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  formatPHMobile,
  isValidLTOPlate,
  passwordChecks,
  phMobileDigits,
  toPHMobileInput,
  validatePersonName,
  validatePHMobile,
} from '../../src/utils/validators';
import { parseTicketNotes } from '../../src/utils/ticketNotesParser';
import { CODE_ALPHABET, newHardcopyId, newTicketCode, newWalkInCode } from '../../src/utils/ticketCode';
import { normalizeBayNumber, occupiesBay } from '../../src/internal/utils/bays';
import {
  cleanMechanicName,
  isMechanicName,
  isPlaceholderMechanic,
  loadOf,
  mechanicLoads,
  namesNotOnRoster,
  renameInRoster,
} from '../../src/utils/workshopMechanics';
import { isRiderBlocked, isRiderPhoneVerified, isRiderProfileComplete } from '../../src/utils/riderProfile';
import { findWaitingMessage } from '../../src/utils/systemMessages';
import { MISSED_POLICY } from '../../src/lib/missedPolicy';

describe('Mobile numbers, plates, names and passwords', () => {
  it('accepts PH mobile numbers in any common form', () => {
    for (const n of ['0917 123 4567', '917-123-4567', '+63 917 123 4567', '639171234567']) {
      expect(phMobileDigits(n)).toBe('9171234567');
    }
  });

  it('refuses numbers that are not PH mobiles', () => {
    expect(phMobileDigits('02 8123 4567')).toBeNull();
    expect(validatePHMobile('817 123 4567')).toMatch(/Must start with 9/);
    expect(validatePHMobile('917 123')).toMatch(/Incomplete number/);
    expect(validatePHMobile('')).toBe('Enter a mobile number.');
  });

  it('cleans what is typed into the +63 field and shows it nicely', () => {
    expect(toPHMobileInput('0917-123-4567')).toBe('9171234567');
    expect(formatPHMobile('9171234567')).toBe('+63 917 123 4567');
  });

  it('knows LTO plate formats', () => {
    for (const p of ['NDE 1234', 'AB 12345', 'ABC 123', '1234 AB', '123 ABC', '1301-00000123456']) expect(isValidLTOPlate(p)).toBe(true);
    for (const p of ['', 'HELLO', '12', 'A1B2C3']) expect(isValidLTOPlate(p)).toBe(false);
  });

  it('accepts real names and refuses keyboard mashing', () => {
    expect(validatePersonName('Juan Dela Cruz')).toBeNull();
    expect(validatePersonName('Ma. Ñiño')).toBeNull();
    expect(validatePersonName('asdfgh')).not.toBeNull();
    expect(validatePersonName('Juan123')).not.toBeNull();
    expect(validatePersonName('J')).toBe('Name is too short.');
  });

  it('checks the password rules', () => {
    const allOk = (p: string) => passwordChecks(p).every((c) => c.valid);
    expect(allOk('Bright#Road42')).toBe(true);
    expect(allOk('Motocare#2026')).toBe(false); // the site's name is too easy to guess
    expect(allOk('motocare2026')).toBe(false); // no capital, no symbol
    expect(allOk('Moto care#26')).toBe(false); // space
    expect(allOk('Mc#1')).toBe(false); // too short
  });
});

describe('Ticket notes', () => {
  const notes =
    '[BOOKING:PENDING_DROPOFF] Reported Symptoms: engine noise when cold | Arrival Window: 08:00 AM - 10:00 AM | [CHECKED_IN: 9:10 AM by Casey]';

  it('never shows shop tags to the rider', () => {
    const parsed = parseTicketNotes(notes);
    expect(parsed.rawRemaining).not.toMatch(/\[BOOKING|\[CHECKED_IN/);
    expect(parsed.symptoms).toBe('engine noise when cold');
    expect(parsed.arrivalWindow).toBe('08:00 AM - 10:00 AM');
  });

  it('reads walk-in customer details', () => {
    const parsed = parseTicketNotes('Customer: Ramon Bautista | Contact: 0917 123 4567 | Reported Symptoms: flat tire');
    expect(parsed.customerName).toBe('Ramon Bautista');
    expect(parsed.phone).toBe('09171234567');
  });

  it('handles empty notes', () => {
    expect(parseTicketNotes(null).symptoms).toBe('');
  });
});

describe('Ticket codes', () => {
  it('has the right shape and only easy-to-read characters', () => {
    const body = new RegExp(`^[${CODE_ALPHABET}]{6}$`);
    for (let i = 0; i < 50; i++) {
      expect(newTicketCode().replace('MC-', '')).toMatch(body);
      expect(newWalkInCode().replace('MC-W-', '')).toMatch(body);
      expect(newHardcopyId().replace('HR-', '')).toMatch(body);
    }
    expect(CODE_ALPHABET).not.toMatch(/[01ILOW]/);
  });

  it('does not repeat codes', () => {
    const codes = new Set(Array.from({ length: 500 }, newTicketCode));
    expect(codes.size).toBe(500);
  });
});

describe('Bays', () => {
  it('reads bay labels in any form', () => {
    expect(normalizeBayNumber('Bay 01')).toBe(1);
    expect(normalizeBayNumber('bay-3')).toBe(3);
    expect(normalizeBayNumber('Lift #7')).toBe(7);
    expect(normalizeBayNumber(null)).toBeNull();
  });

  it('frees the bay when the job is Ready (stage 5)', () => {
    expect(occupiesBay({ status: 'IN_PROGRESS', stage: 3, assigned_bay: 'Bay 01' })).toBe(true);
    expect(occupiesBay({ status: 'IN_PROGRESS', stage: 5, assigned_bay: 'Bay 01' })).toBe(false);
    expect(occupiesBay({ status: 'READY_FOR_PICKUP', stage: 5, assigned_bay: 'Bay 01' })).toBe(false);
    expect(occupiesBay({ status: 'IN_PROGRESS', stage: 2, assigned_bay: null })).toBe(false);
  });
});

describe('Mechanics', () => {
  const tickets = [
    { status: 'IN_PROGRESS', stage: 3, assigned_mechanic: 'Jayson Domingo' },
    { status: 'IN_PROGRESS', stage: 2, assigned_mechanic: '  jayson   domingo ' },
    { status: 'COMPLETED', stage: 5, assigned_mechanic: 'Jayson Domingo' },
    { status: 'READY_FOR_PICKUP', stage: 5, assigned_mechanic: 'Jayson Domingo' },
    { status: 'IN_PROGRESS', stage: 2, assigned_mechanic: 'Queued for assignment' },
    { status: 'IN_PROGRESS', stage: 2, assigned_mechanic: 'Boss A' },
  ];

  it('cleans names and ignores placeholder text', () => {
    expect(cleanMechanicName('  Juan   Dela Cruz ')).toBe('Juan Dela Cruz');
    expect(isPlaceholderMechanic('Queued for assignment')).toBe(true);
    expect(isPlaceholderMechanic('Renier John Carman')).toBe(false);
  });

  it('counts open and released jobs per mechanic, ignoring spacing and capitals', () => {
    const jayson = { name: 'Jayson Domingo', previousNames: [] };
    expect(loadOf(mechanicLoads(tickets), jayson)).toEqual({ active: 2, done: 1 });
  });

  it('keeps old names after a rename so history still counts', () => {
    const roster = { mechanics: [{ id: 'm1', name: 'Jayson D.', previousNames: [], active: true }], presentDate: '', presentIds: [], ignoredNames: [] };
    const renamed = renameInRoster(roster as never, 'm1', 'Jayson Domingo');
    expect(renamed.mechanics[0].previousNames).toEqual(['Jayson D.']);
    expect(isMechanicName(renamed.mechanics[0], 'jayson d.')).toBe(true);
  });

  it('lists typed names that are not on the mechanic list', () => {
    const roster = { mechanics: [{ id: 'm1', name: 'Jayson Domingo', previousNames: [], active: true }], presentDate: '', presentIds: [], ignoredNames: [] };
    expect(namesNotOnRoster(tickets, roster as never)).toEqual([{ name: 'Boss A', tickets: 1 }]);
  });
});

describe('Rider profile', () => {
  const full = { full_name: 'Juan Dela Cruz', phone_number: '9171234567', terms_accepted_at: '2026-12-01', phone_verified_at: null };

  it('is complete without the SMS code while the SMS switch is off', () => {
    expect(isRiderProfileComplete({ ...full, verificationAvailable: false })).toBe(true);
  });

  it('needs the SMS code when the switch is on', () => {
    expect(isRiderPhoneVerified({ ...full, verificationAvailable: true })).toBe(false);
    expect(isRiderProfileComplete({ ...full, verificationAvailable: true })).toBe(false);
    expect(isRiderProfileComplete({ ...full, verificationAvailable: true, phone_verified_at: '2026-12-01' })).toBe(true);
  });

  it('needs a name, a number and the Terms', () => {
    expect(isRiderProfileComplete({ ...full, terms_accepted_at: null, verificationAvailable: false })).toBe(false);
    expect(isRiderProfileComplete({ ...full, phone_number: '', verificationAvailable: false })).toBe(false);
  });

  it('knows a blocked rider', () => {
    expect(isRiderBlocked({ is_active: false })).toBe(true);
    expect(isRiderBlocked({ is_active: true })).toBe(false);
  });
});

describe('Chat: which rider message is still waiting for the staff', () => {
  const msg = (sender_role: string, message: string, created_at: string) => ({ sender_role, message, created_at });

  it('a typed question waits for the staff', () => {
    const newestFirst = [msg('customer', 'Pwede po ba bukas?', '2026-12-05T02:00:00Z')];
    expect(findWaitingMessage(newestFirst)?.message).toBe('Pwede po ba bukas?');
  });

  it('a staff reply clears the waiting question', () => {
    const newestFirst = [
      msg('staff', 'Opo, pwede.', '2026-12-05T02:05:00Z'),
      msg('customer', 'Pwede po ba bukas?', '2026-12-05T02:00:00Z'),
    ];
    expect(findWaitingMessage(newestFirst)).toBeNull();
  });

  it('an automatic answer only clears the question right before it', () => {
    const newestFirst = [
      msg('admin', '[AUTO_REPLY] {"text":"Your motorcycle is in Repair."}', '2026-12-05T02:06:00Z'),
      msg('customer', 'Repair status', '2026-12-05T02:05:59Z'),
      msg('customer', 'Magkano po ang change oil?', '2026-12-05T02:00:00Z'),
    ];
    expect(findWaitingMessage(newestFirst)?.message).toBe('Magkano po ang change oil?');
  });
});

describe('Missed-booking policy', () => {
  it('is 3 misses in 90 days, paused 30 days', () => {
    expect(MISSED_POLICY).toEqual({ strikes: 3, windowDays: 90, pauseDays: 30 });
  });

  it('matches the numbers in the database (migration 35)', () => {
    const sql = readFileSync(path.resolve(__dirname, '../../supabase/migrations/35_missed_booking_policy.sql'), 'utf8');
    const m = sql.match(/missed_policy_numbers\([\s\S]*?SELECT\s+(\d+),\s*(\d+),\s*(\d+);/);
    expect(m && m.slice(1).map(Number)).toEqual([MISSED_POLICY.strikes, MISSED_POLICY.windowDays, MISSED_POLICY.pauseDays]);
  });
});

describe('Pages in long lists', () => {
  it('splits a list into pages and keeps the page in range', async () => {
    const { paginate } = await import('../../src/utils/pagination');
    const items = Array.from({ length: 23 }, (_, i) => i + 1);
    const first = paginate(items, 1, 10);
    expect(first.pageItems).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(first.totalPages).toBe(3);
    const last = paginate(items, 3, 10);
    expect(last.pageItems).toEqual([21, 22, 23]);
    expect(paginate(items, 9, 10).currentPage).toBe(3); // past the end after a filter: last page
    expect(paginate([], 1, 10)).toMatchObject({ pageItems: [], totalPages: 1, total: 0 });
  });
});

describe('ticket number box (landing page)', () => {
  it('accepts real ticket numbers and refuses junk', async () => {
    const { isTicketCodePart, newTicketCode, newWalkInCode } = await import('../../src/utils/ticketCode');
    expect(isTicketCodePart(newTicketCode().slice(3))).toBe(true);
    expect(isTicketCodePart(newWalkInCode().slice(3))).toBe(true);
    expect(isTicketCodePart('1234')).toBe(true); // older codes
    expect(isTicketCodePart('W-4821')).toBe(true);
    for (const bad of ['', 'ABC', '7KQ4P', '7KQ4P9X', 'OOOOOO', 'W-', 'W-ABC', '12AB']) {
      expect(isTicketCodePart(bad)).toBe(false);
    }
  });
});
