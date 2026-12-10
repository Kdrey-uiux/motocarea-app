import type { InputHTMLAttributes } from 'react';
import { Check } from '../icons';

/**
 * The app's one checkbox look: the same box as the service checklist in Book a service
 * (rounded square, orange with a white check when ticked). Use it instead of the browser's checkbox.
 */
export function CheckboxMark({ checked, invalid = false, className = '' }: { checked: boolean; invalid?: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition ${
        checked ? 'border-orange-500 bg-orange-500 text-white' : invalid ? 'border-rose-400 bg-white' : 'border-slate-300 bg-white'
      } ${className}`}
    >
      {checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
    </span>
  );
}

type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'> & {
  checked: boolean;
  /** Extra classes for the box, e.g. "mt-0.5" to line up with the first line of a label */
  className?: string;
};

/** A real checkbox (keyboard, screen readers and <label> clicks all work) drawn with CheckboxMark */
export default function Checkbox({ checked, className = '', disabled, ...rest }: CheckboxProps) {
  return (
    <span className={`relative inline-flex shrink-0 ${disabled ? 'opacity-50' : ''} ${className}`}>
      <input type="checkbox" checked={checked} disabled={disabled} className="peer sr-only" {...rest} />
      <CheckboxMark
        checked={checked}
        invalid={rest['aria-invalid'] === true}
        className="peer-focus-visible:ring-4 peer-focus-visible:ring-orange-500/20"
      />
    </span>
  );
}
