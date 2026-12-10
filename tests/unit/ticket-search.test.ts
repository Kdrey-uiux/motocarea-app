import { describe, expect, it } from 'vitest';
import { matchesTicketSearch } from '../../src/utils/ticketSearch';

const ticket = ['MC-CX54Q3', 'Juan Dela Cruz', '09171234567', 'Honda Click 125', 'ABC 1234', 'Change Oil'];

describe('staff ticket search', () => {
  it('finds plates and ticket codes without spaces or dashes', () => {
    expect(matchesTicketSearch('abc1234', ticket)).toBe(true);
    expect(matchesTicketSearch('ABC 1234', ticket)).toBe(true);
    expect(matchesTicketSearch('mccx54', ticket)).toBe(true);
  });

  it('finds a phone number typed any way', () => {
    expect(matchesTicketSearch('+63 917 123 4567', ticket)).toBe(true);
    expect(matchesTicketSearch('0917-123', ticket)).toBe(true);
  });

  it('narrows down with several words, and misses what is not there', () => {
    expect(matchesTicketSearch('juan click', ticket)).toBe(true);
    expect(matchesTicketSearch('juan nmax', ticket)).toBe(false);
    expect(matchesTicketSearch('xyz', ticket)).toBe(false);
    expect(matchesTicketSearch('   ', ticket)).toBe(true);
  });
});
