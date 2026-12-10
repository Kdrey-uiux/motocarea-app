/**
 * Forgiving search for staff lists (Queue, History).
 * - Spaces, dashes and dots don't matter: "abc1234" finds plate "ABC 1234", "mccx54" finds "MC-CX54Q3".
 * - Phone numbers match in any form: "+63 917…", "63917…" and "0917…" are the same number.
 * - Several words narrow it down: "juan click" finds Juan's Honda Click.
 */
const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** "+639171234567" / "639171234567" → "09171234567" (other text is only compacted) */
function phoneForm(s: string): string {
  const c = compact(s);
  return /^63\d{10}$/.test(c) ? `0${c.slice(2)}` : c;
}

function wordMatches(word: string, field: string): boolean {
  if (field.toLowerCase().includes(word)) return true;
  const w = compact(word);
  if (w.length < 2) return false;
  return compact(field).includes(w) || phoneForm(field).includes(phoneForm(word));
}

export function matchesTicketSearch(query: string, fields: (string | null | undefined)[]): boolean {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const values = fields.filter((f): f is string => Boolean(f));
  // Whole query first (so "ABC 1234" still matches as one plate), then word by word
  if (values.some((v) => wordMatches(query.toLowerCase().trim(), v))) return true;
  return words.every((word) => values.some((v) => wordMatches(word, v)));
}
