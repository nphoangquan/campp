import { useRef, type ComponentType } from 'react';

/**
 * A one-of-few choice as a filled track with the chosen segment raised (the same look as the
 * Voice channel / Somewhere else switch). A radiogroup: arrow keys move, Home/End jump.
 */
export default function Segmented<T extends string | number>({
  value,
  onChange,
  options,
  ariaLabel,
  size = 'md',
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; icon?: ComponentType<{ className?: string }> }[];
  ariaLabel: string;
  size?: 'sm' | 'md';
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const index = Math.max(
    0,
    options.findIndex((o) => o.value === value)
  );
  const go = (i: number) => {
    const n = (i + options.length) % options.length;
    onChange(options[n].value);
    refs.current[n]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="inline-flex p-1 gap-1 rounded-lg bg-surface-2 max-w-full overflow-x-auto"
      onKeyDown={(e) => {
        const to: Record<string, number> = {
          ArrowRight: index + 1,
          ArrowDown: index + 1,
          ArrowLeft: index - 1,
          ArrowUp: index - 1,
          Home: 0,
          End: options.length - 1,
        };
        if (!(e.key in to)) return;
        e.preventDefault();
        go(to[e.key]);
      }}
    >
      {options.map((o, i) => {
        const on = i === index;
        return (
          <button
            key={String(o.value)}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.value)}
            className={`${size === 'sm' ? 'h-7 px-2.5 text-[12px]' : 'h-8 px-3 text-[13px]'} inline-flex items-center gap-1.5 rounded-md font-semibold whitespace-nowrap cursor-pointer transition-colors ${
              on ? 'bg-surface text-fg shadow-[var(--shadow-soft)]' : 'text-fg-3 hover:text-fg'
            }`}
          >
            {o.icon && <o.icon className="w-4 h-4" />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
