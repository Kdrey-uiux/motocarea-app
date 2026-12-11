import { passwordChecks, type PasswordOwner } from '../../utils/validators';
import FieldNote from '../ui/FieldNote';

// What is still missing, in a few words ("Add a number, a symbol")
const MISSING_TEXT: Record<string, string> = {
  length: 'at least 8 characters',
  uppercase: 'a capital letter',
  lowercase: 'a small letter',
  number: 'a number',
  special: 'a symbol like ! or @',
};

/**
 * One slim line under a new-password field: an orange bar that fills up, then what is still
 * missing. Same rules everywhere (passwordChecks): sign-up, rider Change password, staff Settings,
 * and the Reset password page.
 */
export default function PasswordHint({
  password,
  owner,
  className = '',
}: {
  password: string;
  /** The user's name and email: a password that contains them is not allowed */
  owner?: PasswordOwner;
  className?: string;
}) {
  if (!password) return null;
  const checks = passwordChecks(password, owner);
  const failed = (id: string) => checks.some((c) => c.id === id && !c.valid);
  const done = checks.filter((c) => c.valid).length;
  const allDone = done === checks.length;
  const hasSpace = /\s/.test(password);
  const missing = checks.filter((c) => !c.valid && MISSING_TEXT[c.id]).map((c) => MISSING_TEXT[c.id]);

  return (
    <div className={`mt-2 ${className}`} aria-live="polite">
      {/* The bar shows progress only while something is missing */}
      {!allDone && (
        <div className="mb-1.5 h-1 w-full rounded-full bg-slate-200 overflow-hidden">
          <div className="h-full rounded-full bg-orange-500 transition-all duration-300" style={{ width: `${(done / checks.length) * 100}%` }} />
        </div>
      )}
      {allDone ? (
        <FieldNote tone="ok" className="!mt-0">Strong password</FieldNote>
      ) : (
        <p className="text-xs text-slate-500">
          {failed('personal') && <span className="font-medium text-slate-700">Don't use your name or email. </span>}
          {failed('common') && <span className="font-medium text-slate-700">Too easy to guess. </span>}
          {hasSpace && 'Remove the spaces. '}
          {missing.length > 0 && `Add ${joinWords(missing)}.`}
        </p>
      )}
    </div>
  );
}

/** "a, b and c" */
function joinWords(words: string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}
