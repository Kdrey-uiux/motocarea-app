import { describe, expect, it } from 'vitest';
import {
  nameProblem,
  tidyName,
  toNameInput,
  validateFirstName,
  validateLastName,
  validatePersonName,
} from '../../src/utils/validators';

describe('rider names: typing and tidying', () => {
  it('drops numbers and symbols as they are typed', () => {
    expect(toNameInput('Juan2')).toBe('Juan');
    expect(toNameInput('111')).toBe('');
    expect(toNameInput('Ma. Cristina!')).toBe('Ma Cristina');
    expect(toNameInput("O'Neil-Santos")).toBe("O'Neil-Santos");
    expect(toNameInput('Peña')).toBe('Peña');
    expect(toNameInput('  Juan   Carlos')).toBe('Juan Carlos');
  });

  it('fixes capitals and spaces when leaving the field', () => {
    expect(tidyName('  juan  DELA cruz ')).toBe('Juan Dela Cruz');
    expect(tidyName("o'neil")).toBe("O'Neil");
    expect(tidyName('ana-marie')).toBe('Ana-Marie');
    expect(tidyName('ñino')).toBe('Ñino');
  });
});

describe('rider names: real names only', () => {
  it('blocks swear words, also with look-alike letters or hidden inside', () => {
    for (const bad of ['Gago', 'g@go', 'Tanga', 'Put4', 'Putangina', 'Tangina Mo', 'Fuck', 'Yawa', 'Bobo Ka']) {
      expect(nameProblem(bad), bad).not.toBeNull();
    }
    expect(validateFirstName('Gago').isValid).toBe(false);
    expect(validateLastName('Tarantado').isValid).toBe(false);
  });

  it('blocks placeholder names', () => {
    for (const fake of ['Test', 'Admin', 'User', 'Sample', 'Test User', 'Unknown']) {
      expect(nameProblem(fake), fake).not.toBeNull();
    }
    expect(validateFirstName('Test').isValid).toBe(false);
  });

  it('lets real Filipino names through, even ones that contain a rude word', () => {
    const real = [
      'Juan', 'Maria Clara', 'Ma Cristina', 'Jose Rizal', 'Dela Cruz', 'Santos', 'Putong', 'Gaganza',
      'Tanghal', 'Dickson', 'Bautista', 'Peña', "O'Neil", 'Sy', 'Uy', 'Cassandra', 'Basco', 'Tanglao',
    ];
    for (const name of real) expect(nameProblem(name), name).toBeNull();
    expect(validateFirstName('Juan').isValid).toBe(true);
    expect(validateLastName('Dela Cruz').isValid).toBe(true);
    expect(validateLastName('Putong').isValid).toBe(true);
  });

  it('walk-in names typed by staff follow the same word rules', () => {
    expect(validatePersonName('Juan Dela Cruz')).toBeNull();
    expect(validatePersonName('Gago')).not.toBeNull();
    expect(validatePersonName('Test')).not.toBeNull();
  });
});
