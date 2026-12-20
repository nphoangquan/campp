import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from '../ui/icons';

/**
 * Shared pieces for the full-screen settings views (server and user).
 * Paper ground, a surface nav column, content grouped in surface cards (tone, no outlines),
 * one floating save bar for unsaved edits.
 */

export function SettingsShell({
  badge,
  title,
  caption,
  nav,
  onClose,
  children,
}: {
  badge: ReactNode;
  title: string;
  caption: string;
  nav: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Let open menus, pickers and inputs inside dialogs handle Escape first.
      if (document.querySelector('[data-settings-modal]')) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${title} ${caption}`}
      className="fixed inset-0 z-50 bg-bg flex flex-col md:flex-row"
    >
      <aside className="md:w-[260px] shrink-0 bg-surface flex flex-col md:h-full shadow-[0_1px_0_var(--line)] md:shadow-none">
        <div className="flex items-center gap-3 px-4 pt-4 md:pt-6 pb-3 md:pb-5 pr-16 md:pr-4">
          {badge}
          <div className="min-w-0">
            <p className="text-fg font-bold text-[15px] leading-tight truncate">{title}</p>
            <p className="text-fg-3 text-xs mt-0.5">{caption}</p>
          </div>
        </div>
        <nav
          aria-label={caption}
          className="flex md:block gap-1 overflow-x-auto md:overflow-y-auto px-2 pb-2 md:pb-4 md:flex-1 max-md:[scrollbar-width:none]"
        >
          {nav}
        </nav>
      </aside>

      <main className="flex-1 min-w-0 min-h-0 md:relative flex flex-col">
        <div className="absolute top-3 right-3 md:top-6 md:right-6 z-10 flex flex-col items-center gap-1">
          <button
            onClick={onClose}
            aria-label="Close settings"
            className="w-9 h-9 rounded-full bg-surface shadow-[var(--shadow-soft)] ring-1 ring-line flex items-center justify-center text-fg-2 hover:text-fg hover:bg-surface-2 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
          <span
            aria-hidden="true"
            className="hidden md:block text-[11px] font-semibold text-fg-4 uppercase tracking-[0.08em]"
          >
            Esc
          </span>
        </div>
        {children}
      </main>
    </div>,
    document.body
  );
}

export function NavSection({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="contents md:block md:mb-3">
      {title && (
        <p className="hidden md:block text-fg-3 text-[11px] font-semibold uppercase tracking-[0.08em] px-2.5 mb-1 mt-1">
          {title}
        </p>
      )}
      {children}
    </div>
  );
}

export function NavItem({
  icon,
  label,
  active,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={`shrink-0 md:w-full flex items-center gap-2.5 px-2.5 h-9 rounded-lg text-sm whitespace-nowrap cursor-pointer transition-colors ${
        active ? 'bg-surface-2 text-fg font-semibold' : 'text-fg-2 hover:text-fg hover:bg-surface-2'
      }`}
    >
      <span className={active ? 'text-fg' : 'text-fg-3'}>{icon}</span>
      {label}
    </button>
  );
}

export function Page({
  title,
  description,
  children,
  wide = false,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="flex-1 overflow-y-auto">
      {/* the extra right padding keeps content clear of the floating close button */}
      <div
        className={`${wide ? 'max-w-[960px] md:max-xl:pr-18' : 'max-w-[720px] md:max-lg:pr-18'} px-5 md:px-10 pt-6 md:pt-8 pb-32`}
      >
        <h1 className="text-fg font-bold text-[22px] tracking-[-0.01em] leading-tight pr-12">{title}</h1>
        {description && <p className="text-fg-3 text-[15px] mt-1 mb-6 max-w-[60ch] pr-12">{description}</p>}
        {!description && <div className="h-6" />}
        <div className="space-y-4">{children}</div>
      </div>
    </div>
  );
}

export function Card({
  title,
  description,
  action,
  danger = false,
  children,
}: {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  danger?: boolean;
  children?: ReactNode;
}) {
  return (
    <section className="bg-surface rounded-xl p-5">
      {(title || action) && (
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="min-w-0">
            {title && <h2 className={`font-semibold text-[15px] ${danger ? 'text-mention' : 'text-fg'}`}>{title}</h2>}
            {description && <p className="text-fg-3 text-[13px] mt-0.5 leading-relaxed">{description}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export const labelCls = 'block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5';

export function Field({
  label,
  htmlFor,
  hint,
  counter,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: ReactNode;
  counter?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className={labelCls}>
        {label}
      </label>
      {children}
      {(hint || counter) && (
        <div className="flex justify-between gap-3 mt-1.5 text-xs text-fg-3">
          <span>{hint}</span>
          {counter && <span className="tabular-nums shrink-0">{counter}</span>}
        </div>
      )}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative w-10 h-6 rounded-full shrink-0 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default ${
        checked ? 'bg-fg' : 'bg-line-strong'
      }`}
    >
      <span
        className={`absolute top-1 left-1 w-4 h-4 rounded-full shadow-[0_1px_2px_rgba(0,0,0,0.25)] transition-transform duration-150 ease-out ${
          checked ? 'translate-x-4 bg-bg' : 'bg-white'
        }`}
      />
    </button>
  );
}

/** A labelled row with a control on the right; stacks in a card with hairless gaps. */
export function SettingRow({
  title,
  description,
  control,
}: {
  title: ReactNode;
  description?: ReactNode;
  control: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-6 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <p className="text-fg text-sm font-medium">{title}</p>
        {description && <p className="text-fg-3 text-[13px] mt-0.5 leading-relaxed">{description}</p>}
      </div>
      {control}
    </div>
  );
}

export function Swatch({
  color,
  selected,
  onClick,
  label,
}: {
  color: string;
  selected: boolean;
  onClick: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      aria-label={label ?? color}
      title={label ?? color}
      style={{ backgroundColor: color }}
      className={`w-8 h-8 rounded-lg cursor-pointer transition-transform shadow-[inset_0_0_0_1px_rgba(0,0,0,0.08)] ${
        selected ? 'ring-2 ring-fg ring-offset-2 ring-offset-surface' : 'hover:scale-105'
      }`}
    />
  );
}

export function SaveBar({
  visible,
  saving,
  onSave,
  onReset,
}: {
  visible: boolean;
  saving?: boolean;
  onSave: () => void;
  onReset: () => void;
}) {
  if (!visible) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-5 z-20 flex justify-center px-4">
      <div
        role="status"
        className="pop pointer-events-auto w-full max-w-[640px] flex items-center gap-3 pl-5 pr-2 h-14 rounded-xl animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
      >
        <span className="flex-1 min-w-0 text-sm text-fg-2 truncate">You have unsaved changes</span>
        <button
          onClick={onReset}
          disabled={saving}
          className="h-9 px-3 rounded-lg text-sm font-medium text-fg-2 hover:text-fg hover:bg-surface-2 cursor-pointer transition-colors"
        >
          Reset
        </button>
        <button
          onClick={onSave}
          disabled={saving}
          className="h-9 px-4 rounded-lg bg-fg text-bg text-sm font-semibold hover:opacity-90 active:scale-[0.98] transition disabled:opacity-60 cursor-pointer"
        >
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </div>
  );
}

/** Round identity avatar or square server tile used across settings previews. */
export function Tile({
  src,
  letter,
  style,
  size = 40,
  round = false,
}: {
  src?: string;
  letter: string;
  style?: React.CSSProperties;
  size?: number;
  round?: boolean;
}) {
  return (
    <span
      style={{ ...style, width: size, height: size }}
      className={`${round ? 'rounded-full' : 'rounded-xl'} flex items-center justify-center overflow-hidden shrink-0`}
    >
      {src ? (
        <img src={src} alt="" className="w-full h-full object-cover" />
      ) : (
        <span className="font-bold" style={{ fontSize: Math.round(size * 0.4) }}>
          {letter}
        </span>
      )}
    </span>
  );
}
