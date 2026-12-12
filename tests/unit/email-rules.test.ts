import { describe, expect, it } from 'vitest';
import { validateEmail } from '../../src/utils/validators';

describe('Email rules', () => {
  it('accepts real addresses, any provider or business domain', () => {
    for (const email of ['juan.delacruz@gmail.com', 'Rider_01+moto@Yahoo.com.ph', 'owner@garahe-motoworks.ph', '  ana@outlook.com  ', 'kurt@up.edu.ph']) {
      expect(validateEmail(email, { newAccount: true }).isValid).toBe(true);
    }
  });

  it('explains what is wrong with a broken address', () => {
    expect(validateEmail('').error).toBe('Enter your email address.');
    expect(validateEmail('juan gmail.com').error).toMatch(/spaces/);
    expect(validateEmail('juangmail.com').error).toMatch(/needs an @/);
    expect(validateEmail('juan@@gmail.com').error).toMatch(/one @/);
    expect(validateEmail('juan@gmail').error).toMatch(/ending after the @/);
    expect(validateEmail('.juan@gmail.com').error).toMatch(/dot/);
    expect(validateEmail('ju..an@gmail.com').error).toMatch(/dot/);
    expect(validateEmail('juan@gmail.c').isValid).toBe(false);
    expect(validateEmail('juan@-gmail.com').isValid).toBe(false);
    expect(validateEmail('ju(an)@gmail.com').isValid).toBe(false);
    expect(validateEmail(`${'a'.repeat(65)}@gmail.com`).error).toMatch(/too long/);
  });

  it('suggests the fix for a misspelled gmail, yahoo, outlook or hotmail', () => {
    expect(validateEmail('juan@gmial.com')).toEqual({ isValid: false, error: 'Did you mean juan@gmail.com?', suggestion: 'juan@gmail.com' });
    expect(validateEmail('Juan@Gmail.con').suggestion).toBe('juan@gmail.com');
    expect(validateEmail('ana@yahoo.com.p').suggestion).toBe('ana@yahoo.com.ph');
    expect(validateEmail('ana@hotmial.com').suggestion).toBe('ana@hotmail.com');
  });

  it('new rider accounts need an inbox they keep', () => {
    expect(validateEmail('juan@mailinator.com', { newAccount: true }).isValid).toBe(false);
    expect(validateEmail('asdfasdf@gmail.com', { newAccount: true }).isValid).toBe(false);
    // Signing in still works with any address that is already an account
    expect(validateEmail('juan@mailinator.com').isValid).toBe(true);
  });

  it('warns about an address that is a letter or two away from a big provider', () => {
    const check = validateEmail('kurt@gyhaoo.com', { newAccount: true });
    expect(check.isValid).toBe(true);
    expect(check.suggestion).toBe('kurt@yahoo.com');
    expect(validateEmail('kurt@gmaiil.com').suggestion).toBe('kurt@gmail.com');
    expect(validateEmail('kurt@outlouk.com').suggestion).toBe('kurt@outlook.com');
    expect(validateEmail('kurt@yahooo.com.ph').suggestion).toBe('kurt@yahoo.com.ph');
  });

  it('leaves real providers, schools and businesses alone', () => {
    for (const email of ['a@mail.com', 'a@ymail.com', 'a@gmx.com', 'a@live.com', 'a@up.edu.ph', 'a@globe.com.ph', 'a@garahe-motoworks.ph', 'a@deped.gov.ph']) {
      const check = validateEmail(email, { newAccount: true });
      expect(check.isValid).toBe(true);
      expect(check.warning).toBeUndefined();
    }
  });
});
