import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { toast } from 'sonner';
import { Check, ChevronRight } from './icons';

/**
 * Camp's own right-click menu. Every menu has the same anatomy:
 *   1. a target card: what you right-clicked (avatar or glyph, name, a short line about it),
 *   2. a quick row: up to five round actions you'd reach for most,
 *   3. grouped rows with optional shortcut hints, checks and submenus,
 *   4. destructive rows last, in red, after a divider.
 * Holding Shift while right-clicking also shows "Copy … ID" rows (dev rows), and the footer says so.
 * Inputs, links and selected text keep the browser's own menu.
 */

type Icon = ComponentType<{ className?: string }>;

export interface MenuItem {
  label: string;
  icon?: Icon;
  /** Small text on the right, e.g. a shortcut */
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  /** Shows a check (toggle rows) */
  checked?: boolean;
  /** Colour dot instead of an icon (roles) */
  dot?: string;
  onSelect?: () => void;
  submenu?: MenuEntry[];
  /** Only shown when the menu was opened with Shift held */
  dev?: boolean;
}
export type MenuEntry = MenuItem | 'separator' | { section: string } | false | null | undefined | '';

export interface QuickAction {
  label: string;
  icon?: Icon;
  /** Custom content (an emoji image, for instance) instead of an icon */
  content?: ReactNode;
  active?: boolean;
  onSelect: () => void;
}

export interface MenuSpec {
  target?: { title: string; subtitle?: string; visual?: ReactNode };
  quick?: QuickAction[];
  items: MenuEntry[];
}

interface MenuState {
  menu: { x: number; y: number; spec: MenuSpec; shift: boolean } | null;
  show: (x: number, y: number, spec: MenuSpec, shift: boolean) => void;
  close: () => void;
}
const useMenuStore = create<MenuState>((set) => ({
  menu: null,
  show: (x, y, spec, shift) => set({ menu: { x, y, spec, shift } }),
  close: () => set({ menu: null }),
}));

/** True when the browser's own menu is more useful here (editing text, a link, a selection). */
function wantsNativeMenu(e: React.MouseEvent | MouseEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  if (t.closest('input, textarea, [contenteditable="true"], a[href]')) return true;
  const sel = window.getSelection();
  return !!sel && !sel.isCollapsed && sel.toString().trim().length > 0;
}

/** onContextMenu handler: opens a Camp menu at the pointer (unless the native menu fits better). */
export function openContextMenu(e: React.MouseEvent, spec: MenuSpec): void {
  if (wantsNativeMenu(e)) return;
  e.preventDefault();
  e.stopPropagation();
  useMenuStore.getState().show(e.clientX, e.clientY, spec, e.shiftKey);
}

/** Opens a Camp menu under an element (for "⋯" buttons), same menu as right-click. */
export function openMenuAt(el: HTMLElement, spec: MenuSpec, shift = false): void {
  const r = el.getBoundingClientRect();
  useMenuStore.getState().show(r.left, r.bottom + 4, spec, shift);
}

export const closeCampMenu = () => useMenuStore.getState().close();

/** Window event (detail: username) that puts @username into the open channel's composer. */
export const INSERT_MENTION_EVENT = 'camp:insert-mention';

/** Copies text with a toast (the most common menu action). */
export async function copyText(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied`);
  } catch {
    toast.error(`Couldn't copy the ${what.toLowerCase()}. Try again.`);
  }
}

const isItem = (e: MenuEntry): e is MenuItem => !!e && typeof e === 'object' && 'label' in e;

/** Removes hidden dev rows, empty sections and doubled / leading / trailing dividers. */
function tidy(entries: MenuEntry[], shift: boolean): Exclude<MenuEntry, false | null | undefined | ''>[] {
  const visible = entries.filter((e) => !!e && !(isItem(e) && e.dev && !shift)) as Exclude<
    MenuEntry,
    false | null | undefined | ''
  >[];
  const out: typeof visible = [];
  for (let i = 0; i < visible.length; i++) {
    const e = visible[i];
    const next = visible.slice(i + 1).find((x) => x !== 'separator');
    if (e === 'separator' && (out.length === 0 || out[out.length - 1] === 'separator')) continue;
    if (typeof e === 'object' && 'section' in e && (!next || !isItem(next))) continue;
    out.push(e);
  }
  while (out.length && out[out.length - 1] === 'separator') out.pop();
  return out;
}

function MenuList({
  entries,
  shift,
  onDone,
  level,
  autoFocus,
  onBack,
}: {
  entries: MenuEntry[];
  shift: boolean;
  onDone: () => void;
  level: number;
  autoFocus: boolean;
  /** Submenus: Left arrow goes back to the parent row */
  onBack?: () => void;
}) {
  const rows = tidy(entries, shift);
  const [openSub, setOpenSub] = useState<{ index: number; rect: DOMRect } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    if (autoFocus)
      listRef.current?.querySelector<HTMLButtonElement>('button[role^="menuitem"]:not(:disabled)')?.focus();
  }, [autoFocus]);

  const buttons = () => [
    ...(listRef.current?.querySelectorAll<HTMLButtonElement>(':scope > button[role^="menuitem"]') ?? []),
  ];

  return (
    <div
      ref={listRef}
      onKeyDown={(e) => {
        const items = buttons().filter((b) => !b.disabled);
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === 'ArrowLeft' && onBack) {
          e.preventDefault();
          e.stopPropagation();
          onBack();
          return;
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          const n = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
          items[n]?.focus();
        } else if (e.key === 'Home' || e.key === 'End') {
          e.preventDefault();
          items[e.key === 'Home' ? 0 : items.length - 1]?.focus();
        } else if (e.key.length === 1 && /\S/.test(e.key)) {
          // type-ahead: jump to the next row starting with that letter
          const k = e.key.toLowerCase();
          const order = [...items.slice(i + 1), ...items.slice(0, i + 1)];
          order.find((b) => b.textContent?.trim().toLowerCase().startsWith(k))?.focus();
        }
      }}
    >
      {rows.map((e, idx) => {
        if (e === 'separator') return <div key={`s${idx}`} role="separator" className="mx-2 my-1 h-px bg-line" />;
        if ('section' in e)
          return (
            <p
              key={`h${idx}`}
              className="px-2.5 pt-2 pb-1 text-[10.5px] font-bold uppercase tracking-[0.08em] text-fg-4"
            >
              {e.section}
            </p>
          );
        const Icon = e.icon;
        const hasSub = !!e.submenu?.length;
        return (
          <button
            key={`${e.label}${idx}`}
            type="button"
            role={e.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
            aria-checked={e.checked}
            aria-haspopup={hasSub ? 'menu' : undefined}
            aria-expanded={hasSub ? openSub?.index === idx : undefined}
            disabled={e.disabled}
            onMouseEnter={(ev) => {
              clearTimeout(hoverTimer.current);
              const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
              hoverTimer.current = setTimeout(
                () => setOpenSub(hasSub ? { index: idx, rect } : null),
                hasSub ? 90 : 160
              );
            }}
            onKeyDown={(ev) => {
              if (hasSub && (ev.key === 'ArrowRight' || ev.key === 'Enter' || ev.key === ' ')) {
                ev.preventDefault();
                ev.stopPropagation();
                setOpenSub({ index: idx, rect: (ev.currentTarget as HTMLElement).getBoundingClientRect() });
              }
            }}
            onClick={(ev) => {
              if (hasSub) {
                setOpenSub({ index: idx, rect: (ev.currentTarget as HTMLElement).getBoundingClientRect() });
                return;
              }
              onDone();
              e.onSelect?.();
            }}
            className={`w-full flex items-center gap-2.5 px-2.5 h-[34px] rounded-lg text-[13.5px] text-left cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-default focus:outline-none ${
              e.danger
                ? 'text-mention hover:bg-[var(--mention-tint)] focus-visible:bg-[var(--mention-tint)]'
                : `text-fg-2 hover:bg-surface-2 hover:text-fg focus-visible:bg-surface-2 focus-visible:text-fg ${openSub?.index === idx ? 'bg-surface-2 text-fg' : ''}`
            } ${e.dev ? 'font-mono text-[12px]' : ''}`}
          >
            {e.dot ? (
              <span aria-hidden="true" className="w-3 h-3 rounded-full shrink-0 mx-0.5" style={{ background: e.dot }} />
            ) : Icon ? (
              <Icon className="w-4 h-4 shrink-0" />
            ) : (
              <span className="w-4 shrink-0" />
            )}
            <span className="flex-1 min-w-0 truncate">{e.label}</span>
            {e.checked && <Check aria-hidden="true" className="w-4 h-4 shrink-0 text-fg" />}
            {e.hint && !hasSub && <kbd className="font-sans text-[11px] text-fg-4 shrink-0">{e.hint}</kbd>}
            {hasSub && <ChevronRight aria-hidden="true" className="w-3.5 h-3.5 shrink-0 text-fg-4" />}
          </button>
        );
      })}
      {openSub &&
        (() => {
          const item = rows[openSub.index];
          if (!isItem(item) || !item.submenu) return null;
          return (
            <Floating
              x={openSub.rect.right + 4}
              y={openSub.rect.top - 5}
              flipFrom={openSub.rect.left - 4}
              level={level + 1}
            >
              <MenuList
                entries={item.submenu}
                shift={shift}
                onDone={onDone}
                level={level + 1}
                autoFocus
                onBack={() => {
                  const i = openSub.index;
                  setOpenSub(null);
                  // back to the row that opened it (rows exclude dividers and section labels)
                  const pos = rows.slice(0, i).filter(isItem).length;
                  requestAnimationFrame(() => buttons()[pos]?.focus());
                }}
              />
              <span className="sr-only">Press Left to go back</span>
            </Floating>
          );
        })()}
    </div>
  );
}

/** A positioned pop surface that keeps itself on screen (flips left / up when it would overflow). */
function Floating({
  x,
  y,
  flipFrom,
  level,
  children,
  onKeyDown,
}: {
  x: number;
  y: number;
  /** For submenus: the left edge to flip to when there's no room on the right */
  flipFrom?: number;
  level: number;
  children: ReactNode;
  onKeyDown?: (e: React.KeyboardEvent) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; origin: string } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const fitsRight = x + w <= window.innerWidth - 8;
    const left = fitsRight ? x : Math.max(8, (flipFrom ?? x) - w);
    const fitsDown = y + h <= window.innerHeight - 8;
    const top = fitsDown ? y : Math.max(8, Math.min(y - h, window.innerHeight - h - 8));
    setPos({ left, top, origin: `${fitsRight ? 'left' : 'right'} ${fitsDown ? 'top' : 'bottom'}` });
  }, [x, y, flipFrom]);
  return (
    <div
      ref={ref}
      role="menu"
      data-camp-menu
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, transformOrigin: pos?.origin, zIndex: 200 + level }}
      className="pop fixed w-[244px] max-h-[calc(100dvh-16px)] overflow-y-auto rounded-xl p-1 animate-[pop-in_120ms_ease-out] motion-reduce:animate-none"
    >
      {children}
    </div>
  );
}

/** Mounted once (AppLayout): renders the open menu and handles closing. */
export function CampMenuHost() {
  const menu = useMenuStore((s) => s.menu);
  const close = useMenuStore((s) => s.close);
  const returnFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!menu) return;
    returnFocus.current = document.activeElement as HTMLElement | null;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('[data-camp-menu]')) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
        returnFocus.current?.focus?.();
      }
    };
    const shut = () => close();
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', shut);
    window.addEventListener('blur', shut);
    document.addEventListener('scroll', shut, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', shut);
      window.removeEventListener('blur', shut);
      document.removeEventListener('scroll', shut, true);
    };
  }, [menu, close]);

  // Right-clicking empty app chrome shows nothing (like a native app) instead of the browser's
  // page menu; inputs, links and selections still get theirs.
  useEffect(() => {
    const onCtx = (e: MouseEvent) => {
      if (e.defaultPrevented || wantsNativeMenu(e)) return;
      if ((e.target as HTMLElement).closest('img, video')) return;
      e.preventDefault();
    };
    document.addEventListener('contextmenu', onCtx);
    return () => document.removeEventListener('contextmenu', onCtx);
  }, []);

  if (!menu) return null;
  const { spec, shift } = menu;
  const hasDev = spec.items.some((e) => isItem(e) && e.dev);
  return createPortal(
    <Floating x={menu.x} y={menu.y} level={0}>
      {spec.target && (
        <div className="flex items-center gap-2.5 rounded-lg bg-surface-2 px-2.5 py-2 mb-1">
          {spec.target.visual && <span className="shrink-0">{spec.target.visual}</span>}
          <span className="min-w-0">
            <span className="block text-[13.5px] font-semibold text-fg truncate">{spec.target.title}</span>
            {spec.target.subtitle && (
              <span className="block text-[11.5px] text-fg-3 truncate">{spec.target.subtitle}</span>
            )}
          </span>
        </div>
      )}
      {!!spec.quick?.length && (
        <div className="flex gap-1 px-0.5 pb-1 mb-0.5" role="group" aria-label="Quick actions">
          {spec.quick.slice(0, 5).map((q) => {
            const Icon = q.icon;
            return (
              <button
                key={q.label}
                type="button"
                role="menuitem"
                title={q.label}
                aria-label={q.label}
                aria-pressed={q.active}
                onClick={() => {
                  close();
                  q.onSelect();
                }}
                className={`flex-1 h-9 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
                  q.active ? 'bg-fg text-bg' : 'bg-surface-2/70 text-fg-2 hover:bg-raised hover:text-fg'
                }`}
              >
                {q.content ?? (Icon ? <Icon className="w-[18px] h-[18px]" /> : null)}
              </button>
            );
          })}
        </div>
      )}
      <MenuList entries={spec.items} shift={shift} onDone={close} level={0} autoFocus={!spec.quick?.length} />
      {hasDev && !shift && <p className="px-2.5 pt-1.5 pb-1 text-[11px] text-fg-4">Shift + right-click shows IDs</p>}
    </Floating>,
    document.body
  );
}
