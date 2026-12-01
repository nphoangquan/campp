import type { ReactNode } from 'react';
import { Check } from '../icons';

/**
 * Camp's checkbox: an 18px filled square (surface-2, hairline inset edge) that turns ink with a
 * check when on. The real input stays in the DOM (screen readers, Space to toggle, forms);
 * focus shows the app's ring on the box.
 */
export function Checkbox({
  checked,
  onChange,
  label,
  description,
  disabled,
  className = '',
  ariaLabel,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  className?: string;
  /** When there's no visible label */
  ariaLabel?: string;
}) {
  return (
    <label
      className={`group/cb inline-flex items-start gap-2.5 select-none ${disabled ? 'opacity-50 cursor-default' : 'cursor-pointer'} ${className}`}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className={`mt-[1px] w-[18px] h-[18px] shrink-0 rounded-[5px] flex items-center justify-center transition-[background-color,box-shadow] duration-150 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-link/70 ${
          checked
            ? 'bg-fg text-bg'
            : 'bg-surface-2 shadow-[inset_0_0_0_1.5px_var(--line-strong)] group-hover/cb:bg-raised'
        }`}
      >
        <Check className={`w-3 h-3 transition-transform duration-150 ease-out ${checked ? 'scale-100' : 'scale-0'}`} />
      </span>
      {(label || description) && (
        <span className="min-w-0">
          {label && <span className="block text-sm text-fg-2 leading-5">{label}</span>}
          {description && <span className="block text-xs text-fg-3 mt-0.5">{description}</span>}
        </span>
      )}
    </label>
  );
}

/**
 * A choice row for one-of-many (radio): a filled row; the chosen one gets the 2px ink inset ring
 * and a filled ink dot (DESIGN.md "Dialogs").
 */
export function RadioRow({
  name,
  value,
  checked,
  onChange,
  label,
  description,
  autoFocus,
}: {
  name: string;
  value: string;
  checked: boolean;
  onChange: (value: string) => void;
  label: ReactNode;
  description?: ReactNode;
  autoFocus?: boolean;
}) {
  return (
    <label
      className={`flex items-center gap-3 min-h-10 px-3 py-2 rounded-lg cursor-pointer transition-colors ${
        checked
          ? 'bg-surface-2 text-fg shadow-[inset_0_0_0_2px_var(--fg)]'
          : 'bg-surface-2/50 text-fg-2 hover:bg-surface-2'
      }`}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={() => onChange(value)}
        autoFocus={autoFocus}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className={`w-[18px] h-[18px] rounded-full shrink-0 flex items-center justify-center peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-link/70 ${
          checked ? 'bg-fg' : 'bg-surface shadow-[inset_0_0_0_1.5px_var(--line-strong)]'
        }`}
      >
        <span
          className={`w-2 h-2 rounded-full bg-bg transition-transform duration-150 ${checked ? 'scale-100' : 'scale-0'}`}
        />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        {description && <span className="block text-xs text-fg-3 mt-0.5">{description}</span>}
      </span>
    </label>
  );
}

/** Just the box, for rows that are already a <label> around a `peer sr-only` checkbox */
export function CheckMark({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`w-[18px] h-[18px] shrink-0 rounded-[5px] flex items-center justify-center transition-colors duration-150 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-link/70 ${
        checked ? 'bg-fg text-bg' : 'bg-surface shadow-[inset_0_0_0_1.5px_var(--line-strong)]'
      }`}
    >
      <Check className={`w-3 h-3 transition-transform duration-150 ${checked ? 'scale-100' : 'scale-0'}`} />
    </span>
  );
}
