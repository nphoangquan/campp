import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from '../icons';

export interface SelectOption<T extends string | number> {
  value: T;
  label: string;
  /** Second line under the label */
  hint?: string;
  /** Colour dot (roles) */
  dot?: string;
  icon?: ComponentType<{ className?: string }>;
  disabled?: boolean;
}

/**
 * Camp's dropdown: a filled trigger (like inputs) that opens a pop listbox under it, flipping up
 * when there's no room. Keyboard: ↑/↓/Home/End move, Enter or Space picks, Esc closes, letters
 * jump to the next option starting with them. The chosen option carries a check.
 */
export default function Select<T extends string | number>({
  value,
  onChange,
  options,
  ariaLabel,
  id,
  placeholder = 'Choose…',
  disabled,
  className = '',
  size = 'md',
  renderValue,
}: {
  value: T | null | undefined;
  onChange: (value: T) => void;
  options: SelectOption<T>[];
  ariaLabel?: string;
  id?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  size?: 'sm' | 'md';
  /** Custom text in the trigger */
  renderValue?: (option: SelectOption<T> | undefined) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const selected = options.find((o) => o.value === value);

  const place = () => {
    const r = triggerRef.current?.getBoundingClientRect();
    if (!r) return;
    const want = Math.min(280, options.length * 40 + 8);
    const up = r.bottom + want + 8 > window.innerHeight && r.top > window.innerHeight - r.bottom;
    setPos({
      left: Math.min(r.left, window.innerWidth - Math.max(r.width, 180) - 8),
      top: up ? r.top - 4 : r.bottom + 4,
      width: Math.max(r.width, 180),
      up,
    });
  };

  const openList = (at?: number) => {
    if (disabled) return;
    place();
    setOpen(true);
    const i = options.findIndex((o) => o.value === value);
    setActive(at ?? (i >= 0 ? i : options.findIndex((o) => !o.disabled)));
  };
  const close = (focus = true) => {
    setOpen(false);
    if (focus) triggerRef.current?.focus();
  };
  const pick = (i: number) => {
    const o = options[i];
    if (!o || o.disabled) return;
    onChange(o.value);
    close();
  };

  useLayoutEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!listRef.current?.contains(t) && !triggerRef.current?.contains(t)) close(false);
    };
    const onScroll = (e: Event) => {
      if (!listRef.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', place);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const step = (from: number, dir: 1 | -1) => {
    for (let k = 1; k <= options.length; k++) {
      const i = (from + dir * k + options.length) % options.length;
      if (!options[i].disabled) return i;
    }
    return from;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        openList();
      }
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => step(a, e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      setActive(e.key === 'Home' ? step(-1, 1) : step(options.length, -1));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick(active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      close(false);
    } else if (e.key.length === 1 && /\S/.test(e.key)) {
      const k = e.key.toLowerCase();
      const order = [...options.keys()].map((x) => (active + 1 + x) % options.length);
      const hit = order.find((i) => !options[i].disabled && options[i].label.toLowerCase().startsWith(k));
      if (hit !== undefined) setActive(hit);
    }
  };

  const h = size === 'sm' ? 'h-8 text-[13px]' : 'h-10 text-sm';
  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onKeyDown}
        className={`${h} w-full min-w-0 flex items-center gap-2 pl-3 pr-2 rounded-lg bg-surface-2 text-left text-fg hover:bg-raised cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-default ${
          open ? 'bg-surface shadow-[inset_0_0_0_1px_var(--line-strong)] ring-4 ring-link/15' : ''
        } ${className}`}
      >
        {selected?.dot && (
          <span aria-hidden="true" className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: selected.dot }} />
        )}
        {selected?.icon && <selected.icon className="w-4 h-4 text-fg-3 shrink-0" />}
        <span className={`flex-1 min-w-0 truncate ${selected ? '' : 'text-fg-4'}`}>
          {renderValue ? renderValue(selected) : (selected?.label ?? placeholder)}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`w-4 h-4 text-fg-3 shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open &&
        pos &&
        createPortal(
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={ariaLabel}
            onKeyDown={onKeyDown}
            style={{
              left: pos.left,
              width: pos.width,
              ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }),
            }}
            className="pop fixed z-[300] max-h-[280px] overflow-y-auto rounded-xl p-1 animate-[pop-in_110ms_ease-out] motion-reduce:animate-none"
          >
            {options.map((o, i) => {
              const isSel = o.value === value;
              return (
                <li
                  key={String(o.value)}
                  id={`${listId}-${i}`}
                  data-i={i}
                  role="option"
                  aria-selected={isSel}
                  aria-disabled={o.disabled}
                  onMouseEnter={() => !o.disabled && setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(i)}
                  className={`flex items-center gap-2.5 px-2.5 ${o.hint ? 'py-1.5' : 'h-9'} rounded-lg text-sm cursor-pointer select-none ${
                    o.disabled ? 'opacity-40 cursor-default' : ''
                  } ${i === active ? 'bg-surface-2 text-fg' : 'text-fg-2'} ${isSel ? 'font-semibold text-fg' : ''}`}
                >
                  {o.dot && (
                    <span
                      aria-hidden="true"
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ background: o.dot }}
                    />
                  )}
                  {o.icon && <o.icon className="w-4 h-4 text-fg-3 shrink-0" />}
                  <span className="flex-1 min-w-0">
                    <span className="block truncate">{o.label}</span>
                    {o.hint && <span className="block text-xs text-fg-3 font-normal truncate">{o.hint}</span>}
                  </span>
                  {isSel && <Check aria-hidden="true" className="w-4 h-4 shrink-0 text-fg" />}
                </li>
              );
            })}
          </ul>,
          document.body
        )}
    </>
  );
}
