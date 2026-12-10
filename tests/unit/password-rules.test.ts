import { describe, expect, it } from 'vitest';
import { isCommonPassword, passwordChecks, passwordHasPersonalInfo } from '../../src/utils/validators';

const kurt = { names: ['Kurt Andrei', 'Alerta'], email: 'kurt.alerta@example.com' };
const passes = (pw: string, owner = kurt) => passwordChecks(pw, owner).every((c) => c.valid);

describe('password: not your name or email', () => {
  it('blocks any part of the name, any case, with or without look-alike letters', () => {
    for (const pw of ['Kurt@2026', 'ALERTA123!', 'Andrei#1x', 'kUr7#Moto9', 'KurtAndrei1!', 'My$Alerta99']) {
      expect(passwordHasPersonalInfo(pw, kurt), pw).toBe(true);
      expect(passes(pw), pw).toBe(false);
    }
  });

  it('blocks the start of the email', () => {
    const owner = { names: ['Juan Dela Cruz'], email: 'jdc2026@example.com' };
    expect(passwordHasPersonalInfo('Xjdc2026!', owner)).toBe(true);
    expect(passwordHasPersonalInfo('DelaCruz#88', owner)).toBe(true);
  });

  it('ignores name parts shorter than 3 letters and other people', () => {
    expect(passwordHasPersonalInfo('Sy#Gat3way!', { names: ['Li Sy'], email: null })).toBe(false);
    expect(passwordHasPersonalInfo('Bright#Road42', kurt)).toBe(false);
    expect(passes('Bright#Road42')).toBe(true);
  });
});

describe('password: not a common one', () => {
  it('blocks well-known passwords and the site name', () => {
    for (const pw of ['Password123!', 'P@ssw0rd1!', 'Qwerty123!', 'Motocare2026!', 'Abcd1234!', 'Iloveyou1!', 'Aaaaaaaa']) {
      expect(isCommonPassword(pw), pw).toBe(true);
    }
  });

  it('lets a normal strong password through', () => {
    for (const pw of ['Bright#Road42', 'Tapsi!log2026', 'Gr33n-Lantern?7']) {
      expect(isCommonPassword(pw), pw).toBe(false);
    }
  });
});
