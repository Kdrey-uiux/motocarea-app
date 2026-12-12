/**
 * Valid model years generation (1980 - present)
 */
export const MODEL_YEARS = Array.from({ length: 47 }, (_, i) => (2026 - i).toString());

/**
 * Philippine LTO Plate & MV File Validation
 * Supports:
 * - Modern 2 Letters + 4/5 digits (e.g. ND 45821)
 * - Old 3 Letters + 3/4 digits (e.g. ABC 1234)
 * - Old motorcycle 4 digits + 2 letters, or 3 digits + 3 letters (e.g. 1234 AB, 123 ABC)
 * - MV File Number (e.g. 1301-00000123456)
 */
export const isValidLTOPlate = (plate: string): boolean => {
  const cleaned = plate.trim().toUpperCase();
  const modern = /^[A-Z]{2}\s?\d{4,5}$/;
  const old = /^[A-Z]{3}\s?\d{3,4}$/;
  const oldMotorcycle = /^(\d{4}\s?[A-Z]{2}|\d{3}\s?[A-Z]{3})$/;
  const mvFile = /^\d{4}[-\s]?\d{6,12}$/;

  return modern.test(cleaned) || old.test(cleaned) || oldMotorcycle.test(cleaned) || mvFile.test(cleaned);
};

/** Common keyboard mashing / spam patterns (same rule as rider sign-up) */
export const KEYBOARD_MASH_REGEX = /(?:asdf|wasd|qwer|zxcv|hjkl|dfgh|jkl;|poiu|poa|qwe|zxc|asd|fgh|jkl|lkj|mnb|poi)/i;

/* Realistic first / last names for rider accounts (sign-up and Complete your profile) */

/**
 * Typing a name: drops numbers and symbols as they are typed (keeps letters incl. ñ and accents,
 * spaces, hyphens and apostrophes), so "Juan2" can't be entered at all.
 */
export function toNameInput(raw: string): string {
  return raw
    .replace(/[^\p{L}\s'-]/gu, '')
    .replace(/^\s+/, '')
    .replace(/\s{2,}/g, ' ')
    .slice(0, 40);
}

/** Leaving a name field: "  juan  DELA cruz " -> "Juan Dela Cruz", "o'neil" -> "O'Neil" */
export function tidyName(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}

// Swear words and rude words (Tagalog, Bisaya, English). Matched as a whole word, so real
// surnames that only contain them ("Putong", "Gaganza", "Dickson") still pass.
const RUDE_WORDS = new Set([
  'gago', 'gaga', 'tanga', 'bobo', 'boba', 'ulol', 'ulul', 'tarantado', 'tarantada', 'puta', 'puki', 'puke',
  'tite', 'burat', 'kantot', 'iyot', 'jakol', 'bayag', 'kupal', 'pakyu', 'hindot', 'pokpok', 'yawa', 'pisti',
  'piste', 'buang', 'bilat', 'oten', 'animal', 'hayop', 'fuck', 'shit', 'bitch', 'dick', 'cock', 'pussy',
  'cunt', 'ass', 'asshole', 'bastard', 'slut', 'whore', 'penis', 'vagina', 'sex', 'porn', 'boobs', 'tits',
  'damn', 'nigga', 'nigger', 'retard', 'stupid', 'idiot', 'dumb',
]);
// Long, unmistakable ones: blocked even inside a longer word or with the spaces taken out
const RUDE_PARTS = [
  'putangina', 'tangina', 'kingina', 'punyeta', 'tarantad', 'pakyu', 'fuck', 'shit', 'bitch', 'asshole',
  'nigg', 'pussy', 'kantot', 'jakol', 'hindot', 'porn',
];
// Placeholder or fake names people type to get past a form
const FAKE_NAMES = new Set([
  'test', 'tester', 'testing', 'user', 'admin', 'sample', 'unknown', 'none', 'null', 'name', 'firstname',
  'lastname', 'surname', 'customer', 'rider', 'anonymous', 'anon', 'guest', 'dummy', 'fake', 'noname',
  'qwerty', 'abc', 'abcd', 'xyz', 'na',
]);

/** Undoes look-alike letters ("g@go", "put4") so they can't slip past the word lists */
const unLeet = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[@4]/g, 'a')
    .replace(/[0]/g, 'o')
    .replace(/[1!|]/g, 'i')
    .replace(/[3]/g, 'e')
    .replace(/[5$]/g, 's')
    .replace(/[7]/g, 't');

/** Swear words, rude words, or an obvious fake name ("Test", "Admin") in a name; null when fine */
export function nameProblem(raw: string): string | null {
  const clean = unLeet(raw);
  const words = clean.split(/[\s'.-]+/).filter(Boolean);
  const joined = words.join('');
  if (words.some((w) => RUDE_WORDS.has(w)) || RUDE_PARTS.some((part) => joined.includes(part))) {
    return 'Please use your real name (no rude words).';
  }
  if (FAKE_NAMES.has(joined) || words.some((w) => FAKE_NAMES.has(w))) {
    return 'Please use your real name.';
  }
  return null;
}
// Whitelist of valid 2-letter surnames in the Philippines (mostly Chinese-Filipino roots)
const VALID_2_LETTER_SURNAMES = new Set([
  'sy', 'uy', 'po', 'yu', 'co', 'go', 'ng', 'ho', 'lo', 'do', 'wu', 'li', 'lu', 'su', 'ku'
]);

// Whitelist of valid 2-letter first names
const VALID_2_LETTER_FIRST_NAMES = new Set([
  'jo', 'al', 'ed', 'ty', 'bo', 'cy', 'vy', 'lu', 'li', 'an', 'aj', 'cj', 'dj', 'rj', 'pj', 'tj', 'mj', 'bj', 'jj', 'kc'
]);

// 1. Realistic First Name Validation
export function validateFirstName(nameStr: string): { isValid: boolean; error: string | null } {
  const trimmed = nameStr.trim();
  if (!trimmed) {
    return { isValid: false, error: 'First name is required.' };
  }
  if (trimmed.length < 2) {
    return { isValid: false, error: 'Must be at least 2 characters.' };
  }
  if (trimmed.length > 40) {
    return { isValid: false, error: 'Must be 40 characters or less.' };
  }
  // Only letters, spaces, hyphens, and apostrophes
  if (!/^[a-zA-ZñÑáéíóúÁÉÍÓÚ\s'-]+$/.test(trimmed)) {
    return { isValid: false, error: 'Letters and spaces only (no numbers or symbols).' };
  }
  // Check 2-letter first names
  if (trimmed.length === 2 && !VALID_2_LETTER_FIRST_NAMES.has(trimmed.toLowerCase())) {
    return { isValid: false, error: 'Please enter a valid first name (e.g. Juan, Maria, Mark).' };
  }
  // Block keyboard mashing patterns (like "poa", "asdf", "wasd")
  if (KEYBOARD_MASH_REGEX.test(trimmed)) {
    return { isValid: false, error: 'Please enter a realistic first name (no keyboard letters).' };
  }
  // Block repeating identical characters (e.g. "aaa", "xxx")
  if (/(.)\1{2,}/i.test(trimmed)) {
    return { isValid: false, error: 'Name cannot contain repeated identical letters.' };
  }
  // Must contain at least one vowel and one consonant
  if (!/[aeiouyAEIOUY]/.test(trimmed) || !/[bcdfghjklmnpqrstvwxzBCDFGHJKLMNPQRSTVWXZ]/i.test(trimmed)) {
    return { isValid: false, error: 'Please enter a realistic first name.' };
  }
  // Block 4+ consecutive consonants or 3+ consecutive vowels
  if (/[bcdfghjklmnpqrstvwxzBCDFGHJKLMNPQRSTVWXZ]{4,}/i.test(trimmed) || /[aeiouyAEIOUY]{3,}/i.test(trimmed)) {
    return { isValid: false, error: 'Invalid name pattern detected. Please enter a real name.' };
  }
  const problem = nameProblem(trimmed);
  if (problem) return { isValid: false, error: problem };
  return { isValid: true, error: null };
}

// 2. Realistic Last Name Validation (rejection of "sa", "poa", etc.)
export function validateLastName(nameStr: string): { isValid: boolean; error: string | null } {
  const trimmed = nameStr.trim();
  if (!trimmed) {
    return { isValid: false, error: 'Last name is required.' };
  }
  if (trimmed.length < 2) {
    return { isValid: false, error: 'Must be at least 2 characters.' };
  }
  if (trimmed.length > 40) {
    return { isValid: false, error: 'Must be 40 characters or less.' };
  }
  // Only letters, spaces, hyphens, and apostrophes
  if (!/^[a-zA-ZñÑáéíóúÁÉÍÓÚ\s'-]+$/.test(trimmed)) {
    return { isValid: false, error: 'Letters and spaces only (no numbers or symbols).' };
  }
  // 2-letter surnames MUST be in the recognized Philippine list (Sy, Uy, Po, Yu, Co, etc.)
  if (trimmed.length === 2 && !VALID_2_LETTER_SURNAMES.has(trimmed.toLowerCase())) {
    return { isValid: false, error: 'Please enter a valid last name (e.g. Dela Cruz, Santos, Garcia, Sy).' };
  }
  // Block keyboard mashing patterns
  if (KEYBOARD_MASH_REGEX.test(trimmed)) {
    return { isValid: false, error: 'Please enter a realistic last name (no keyboard letters).' };
  }
  // Block repeating identical characters
  if (/(.)\1{2,}/i.test(trimmed)) {
    return { isValid: false, error: 'Last name cannot contain repeated identical letters.' };
  }
  // Must contain at least one vowel and one consonant (unless valid 2-letter like "Ng")
  if (trimmed.toLowerCase() !== 'ng') {
    if (!/[aeiouyAEIOUY]/.test(trimmed) || !/[bcdfghjklmnpqrstvwxzBCDFGHJKLMNPQRSTVWXZ]/i.test(trimmed)) {
      return { isValid: false, error: 'Please enter a realistic last name.' };
    }
  }
  // Block 4+ consecutive consonants or 3+ consecutive vowels
  if (/[bcdfghjklmnpqrstvwxzBCDFGHJKLMNPQRSTVWXZ]{4,}/i.test(trimmed) || /[aeiouyAEIOUY]{3,}/i.test(trimmed)) {
    return { isValid: false, error: 'Invalid name pattern detected. Please enter a real name.' };
  }
  const problem = nameProblem(trimmed);
  if (problem) return { isValid: false, error: problem };
  return { isValid: true, error: null };
}

/** Error text for a field, or null when it's fine */
export type FieldError = string | null;

/**
 * A person's name typed by staff at the counter (first name only is OK).
 * Letters (incl. ñ and accents), spaces, dots, hyphens and apostrophes; no keyboard mashing.
 */
export function validatePersonName(raw: string): FieldError {
  const name = raw.trim().replace(/\s+/g, ' ');
  if (!name) return 'Enter the customer’s name.';
  if (name.length < 2) return 'Name is too short.';
  if (name.length > 60) return 'Keep the name under 60 characters.';
  if (!/^[\p{L}][\p{L} .'-]*$/u.test(name)) return 'Use letters only (no numbers or symbols).';
  if (/(\p{L})\1{2,}/iu.test(name)) return 'Check the spelling (repeated letters).';
  if (KEYBOARD_MASH_REGEX.test(name)) return 'Enter a real name (not random keys).';
  // Every word needs a vowel, except initials like "J." and short surnames like "Ng"
  const looksReal = name
    .split(' ')
    .every((w) => w.endsWith('.') || w.toLowerCase() === 'ng' || /[aeiouyáéíóú]/i.test(w));
  if (!looksReal || /[bcdfghjklmnpqrstvwxz]{5,}/i.test(name)) return 'Enter a real name.';
  if (nameProblem(name)) return 'Enter a real name (no rude words or placeholders).';
  return null;
}

/**
 * Philippine mobile numbers in any common form: 0917 123 4567, 917 123 4567, +63 917 123 4567.
 * Returns the 10 digits after +63 (9XXXXXXXXX), or null when it isn't a PH mobile number.
 */
export function phMobileDigits(raw: string): string | null {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('63') && digits.length === 12) digits = digits.slice(2);
  else if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);
  return /^9\d{9}$/.test(digits) ? digits : null;
}

/** For a +63 field that holds the 10 digits after +63 (9XXXXXXXXX) */
export function validatePHMobile(raw: string): FieldError {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return 'Enter a mobile number.';
  if (phMobileDigits(raw)) return null;
  const local = digits.startsWith('63') ? digits.slice(2) : digits.startsWith('0') ? digits.slice(1) : digits;
  if (!local.startsWith('9')) return 'Must start with 9, e.g. 917 123 4567.';
  if (local.length < 10) return `Incomplete number (${local.length} of 10 digits).`;
  return 'Too many digits. Use 10 digits after +63.';
}

/**
 * Typing or pasting into a +63 field: keeps digits only, drops a leading 0 or 63,
 * and stops at 10 digits ("0917-123-4567" -> "9171234567").
 */
export function toPHMobileInput(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('63') && digits.length > 10) digits = digits.slice(2);
  digits = digits.replace(/^0+/, '');
  return digits.slice(0, 10);
}

/** Shown and saved as "+63 917 123 4567" */
export function formatPHMobile(digits10: string): string {
  return `+63 ${digits10.slice(0, 3)} ${digits10.slice(3, 6)} ${digits10.slice(6)}`;
}

export function validatePlate(raw: string): FieldError {
  const plate = raw.trim();
  if (!plate) return 'Enter the plate number.';
  if (!isValidLTOPlate(plate)) return 'Not a valid plate. Examples: NDE 1234, AB 12345, or an MV file no.';
  return null;
}

/** Who the password belongs to: their name and email (so the password can't contain them) */
export interface PasswordOwner {
  names?: (string | null | undefined)[];
  email?: string | null;
}

// Passwords people pick first, and words tied to this site (NIST SP 800-63B: check new
// passwords against "commonly used, expected, or compromised" values). Compared after
// lowercasing and taking off trailing numbers and symbols, so "Password123!" counts too.
const COMMON_PASSWORD_ROOTS = new Set([
  'password', 'passw0rd', 'p@ssword', 'p@ssw0rd', 'pass', 'passwd', 'qwerty', 'qwertyuiop', 'asdfgh', 'asdfghjkl',
  'zxcvbnm', 'abc', 'abcd', 'abcde', 'abcdef', 'abcdefg', 'abcdefgh', 'letmein', 'welcome', 'admin', 'administrator',
  'iloveyou', 'loveyou', 'love', 'monkey', 'dragon', 'master', 'sunshine', 'princess', 'football', 'baseball',
  'basketball', 'shadow', 'superman', 'batman', 'trustno', 'hello', 'freedom', 'whatever', 'secret', 'login',
  'changeme', 'default', 'user', 'test', 'guest', 'qazwsx', 'starwars', 'pokemon', 'computer', 'internet',
  'mahalkita', 'iloveu', 'pilipinas', 'philippines', 'manila', 'jesus', 'godisgood', 'blessed', 'motor',
  'motorcycle', 'honda', 'yamaha', 'suzuki', 'kawasaki',
]);
// Never allowed anywhere inside a password
const SITE_WORDS = ['motocare', 'password', 'qwerty', '12345678', 'abcdefg'];

/** Lowercase letters and digits only ("Kurt-Andrei" -> "kurtandrei") */
const squash = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

/** True when the password contains the person's name (any part of 3+ letters) or the start of their email */
export function passwordHasPersonalInfo(password: string, owner?: PasswordOwner): boolean {
  if (!owner || !password) return false;
  // As typed, and with look-alikes undone ("Kur7" -> "kurt")
  const versions = [squash(password), squash(unLeet(password))];
  const parts = new Set<string>();
  for (const name of owner.names ?? []) {
    if (!name) continue;
    for (const word of name.split(/[\s'.-]+/)) {
      const w = squash(word);
      if (w.length >= 3) parts.add(w);
    }
    // "Dela Cruz" -> also "delacruz"
    const whole = squash(name);
    if (whole.length >= 3) parts.add(whole);
  }
  const local = squash((owner.email ?? '').split('@')[0] ?? '');
  if (local.length >= 3) parts.add(local);
  // Email starts like "kurt.alerta": each part on its own too
  for (const word of (owner.email ?? '').split('@')[0].split(/[^a-zA-Z]+/)) {
    const w = squash(word);
    if (w.length >= 3) parts.add(w);
  }
  return [...parts].some((part) => versions.some((pw) => pw.includes(part)));
}

/** True for passwords that are well known or easy to guess ("Password123!", "Motocare2026", "Qwerty12#") */
export function isCommonPassword(password: string): boolean {
  if (!password) return false;
  const versions = [squash(password), squash(unLeet(password))];
  if (versions.some((pw) => SITE_WORDS.some((w) => pw.includes(w)))) return true;
  // Take off the numbers and symbols people add at the end ("Password123!" -> "password")
  const root = squash(unLeet(password.toLowerCase().replace(/[^a-z@$]+$/, '')));
  if (COMMON_PASSWORD_ROOTS.has(root)) return true;
  // The same character over and over ("aaaaaaaa", "11111111")
  return versions.some((pw) => /^(.)\1+$/.test(pw));
}

/** The password rules, as a checklist for the rider and the console forms */
export function passwordChecks(password: string, owner?: PasswordOwner): { id: string; label: string; valid: boolean }[] {
  return [
    { id: 'length', label: '8+ characters', valid: password.length >= 8 },
    { id: 'uppercase', label: 'Uppercase (A-Z)', valid: /[A-Z]/.test(password) },
    { id: 'lowercase', label: 'Lowercase (a-z)', valid: /[a-z]/.test(password) },
    { id: 'number', label: 'Number (0-9)', valid: /[0-9]/.test(password) },
    { id: 'special', label: 'Special symbol', valid: /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?~]/.test(password) },
    { id: 'nospace', label: 'No spaces', valid: !/\s/.test(password) && password.length > 0 },
    { id: 'personal', label: 'Not your name or email', valid: password.length > 0 && !passwordHasPersonalInfo(password, owner) },
    { id: 'common', label: 'Not a common password', valid: password.length > 0 && !isCommonPassword(password) },
  ];
}

/* Email addresses (rider sign-up and sign-in, staff accounts, shop email) */

/** Longest email the system accepts (the email standard's limit) */
export const EMAIL_MAX_LENGTH = 254;

/**
 * Common misspellings of the big email providers riders use. Only exact matches, so real domains
 * like yahoo.com.ph or a business domain are never flagged.
 */
const EMAIL_DOMAIN_TYPOS: Record<string, string> = {
  'gmial.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmal.com': 'gmail.com',
  'gmil.com': 'gmail.com', 'gnail.com': 'gmail.com', 'gmaill.com': 'gmail.com', 'gmali.com': 'gmail.com',
  'gmail.co': 'gmail.com', 'gmail.con': 'gmail.com', 'gmail.cm': 'gmail.com', 'gmail.om': 'gmail.com',
  'gmail.comm': 'gmail.com', 'gmail.cmo': 'gmail.com', 'gmail.ocm': 'gmail.com', 'gmail.ph': 'gmail.com',
  'yaho.com': 'yahoo.com', 'yahooo.com': 'yahoo.com', 'yhoo.com': 'yahoo.com', 'yahoo.co': 'yahoo.com',
  'yahoo.con': 'yahoo.com', 'yahoo.cm': 'yahoo.com', 'yahoo.com.p': 'yahoo.com.ph',
  'hotmial.com': 'hotmail.com', 'hotmai.com': 'hotmail.com', 'hotmal.com': 'hotmail.com',
  'hotmail.co': 'hotmail.com', 'hotmail.con': 'hotmail.com',
  'outlok.com': 'outlook.com', 'outloo.com': 'outlook.com', 'outlook.co': 'outlook.com', 'outlook.con': 'outlook.com',
  'iclod.com': 'icloud.com', 'icoud.com': 'icloud.com', 'icloud.co': 'icloud.com', 'icloud.con': 'icloud.com',
};

/** Throwaway inboxes: a rider account needs an inbox they keep, for booking and reminder emails */
const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com', 'yopmail.com', '10minutemail.com', 'guerrillamail.com', 'guerrillamail.net',
  'sharklasers.com', 'grr.la', 'tempmail.com', 'temp-mail.org', 'tempmail.net', 'tempmailo.com',
  'tempail.com', 'trashmail.com', 'getnada.com', 'dispostable.com', 'maildrop.cc', 'throwawaymail.com',
  'fakeinbox.com', 'mailnesia.com', 'mintemail.com', 'emailondeck.com', 'moakt.com', 'mohmal.com',
  'burnermail.io', 'spamgourmet.com', 'mytemp.email', 'minuteinbox.com', 'mail.tm', 'tmpmail.org',
]);

/** The providers most riders use: an address one or two letters away from these is probably a typo */
const POPULAR_EMAIL_DOMAINS = ['gmail.com', 'yahoo.com', 'yahoo.com.ph', 'hotmail.com', 'outlook.com', 'icloud.com'];

/** Real providers that happen to look like a popular one (never "corrected") */
const REAL_LOOKALIKE_DOMAINS = new Set([
  ...POPULAR_EMAIL_DOMAINS, 'mail.com', 'email.com', 'gmx.com', 'ymail.com', 'rocketmail.com', 'googlemail.com',
  'live.com', 'msn.com', 'aol.com', 'me.com', 'mac.com', 'cloud.com', 'outlook.ph', 'proton.me', 'protonmail.com',
  'zoho.com', 'yahoo.co.uk', 'yahoo.co.jp', 'yahoo.com.sg', 'yahoo.com.au', 'hotmail.co.uk',
]);

/** Letters to add, remove, change or swap to turn one word into the other */
function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** The popular provider this domain is probably a misspelling of, if any */
function likelyProvider(domain: string): string | null {
  if (REAL_LOOKALIKE_DOMAINS.has(domain) || domain.length < 6) return null;
  let best: string | null = null;
  let bestDistance = 3;
  for (const provider of POPULAR_EMAIL_DOMAINS) {
    const distance = editDistance(domain, provider);
    if (distance < bestDistance) {
      best = provider;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * isValid false: the email can't be used (error says why; suggestion is the fix when it's a clear typo).
 * isValid true with a warning: it works, but looks like a typo of a big provider (warning + suggestion).
 * Business and school domains are real, so a near-miss is only a warning, never a block.
 */
export type EmailCheck = { isValid: boolean; error: string | null; suggestion?: string; warning?: string };

/**
 * Checks an email before it is sent to Supabase. The format must be real and have no common
 * misspelling of gmail/yahoo/outlook/hotmail/icloud. With `newAccount` (rider sign-up), throwaway
 * inboxes and keyboard mashing are not allowed either. Whether the inbox exists is checked by the
 * confirmation email Supabase sends, not here.
 */
export function validateEmail(raw: string, { newAccount = false }: { newAccount?: boolean } = {}): EmailCheck {
  const email = raw.trim().toLowerCase();
  const fail = (error: string, suggestion?: string): EmailCheck => ({ isValid: false, error, suggestion });

  if (!email) return fail('Enter your email address.');
  if (/\s/.test(email)) return fail("An email can't have spaces.");
  const at = email.split('@');
  if (at.length < 2) return fail('An email needs an @, like juan@gmail.com.');
  if (at.length > 2) return fail('An email can only have one @.');
  const [local, domain] = at;
  if (!local || !domain) return fail('Enter the full email, like juan@gmail.com.');
  if (email.length > EMAIL_MAX_LENGTH || local.length > 64) return fail('This email is too long.');

  if (!/^[a-z0-9._%+-]+$/.test(local)) return fail('Use only letters, numbers and . _ - + before the @.');
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    return fail("The part before the @ can't start or end with a dot, or have two dots in a row.");
  }

  // A misspelled big provider first, so the fix can be offered
  const fixedDomain = EMAIL_DOMAIN_TYPOS[domain];
  if (fixedDomain) {
    const suggestion = `${local}@${fixedDomain}`;
    return fail(`Did you mean ${suggestion}?`, suggestion);
  }

  if (!domain.includes('.')) return fail('Add the ending after the @, like gmail.com.');
  const labels = domain.split('.');
  const okLabel = (label: string) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label);
  const tld = labels[labels.length - 1];
  if (!labels.every(okLabel) || !/^[a-z]{2,}$/.test(tld)) return fail('Check the part after the @, like gmail.com.');

  if (newAccount) {
    if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
      return fail('Use your own email, not a temporary one. We send your booking updates there.');
    }
    if (/(?:asdf|wasd|qwer|zxcv|hjkl|dfgh){2,}/.test(local)) return fail('Please use your real email address.');
  }

  const provider = likelyProvider(domain);
  if (provider) {
    const suggestion = `${local}@${provider}`;
    return { isValid: true, error: null, suggestion, warning: `Did you mean ${suggestion}? Check it so you get our emails.` };
  }

  return { isValid: true, error: null };
}
