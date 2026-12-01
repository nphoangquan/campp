import { useEffect, useState } from 'react';
import { ACTIONS, comboKeys, matches, useKeybinds } from '../../utils/keybinds';
import { createPortal } from 'react-dom';
import { X } from './icons';

/** Only shortcuts that exist in the app today. */
const GROUPS: { title: string; items: { keys: string[]; label: string }[] }[] = [
  {
    title: 'Chat',
    items: [
      { keys: ['Enter'], label: 'Send the message' },
      { keys: ['Esc'], label: 'Cancel a reply or close a panel' },
    ],
  },
  {
    title: 'Mentions',
    items: [
      { keys: ['@'], label: 'Mention someone, a role, @everyone or @here' },
      { keys: ['↑', '↓'], label: 'Move through suggestions' },
      { keys: ['Enter'], label: 'Pick a suggestion (Tab works too)' },
    ],
  },
  {
    title: 'Anywhere',
    items: [
      { keys: ['?'], label: 'Show this list' },
      { keys: ['Esc'], label: 'Close dialogs, menus and settings' },
    ],
  },
];

export const SHORTCUTS_EVENT = 'camp:shortcuts';

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="min-w-6 h-6 px-1.5 inline-flex items-center justify-center rounded-md bg-surface-2 text-fg text-xs font-semibold font-sans shadow-[inset_0_-1px_0_var(--line-strong)]">
      {children}
    </kbd>
  );
}

/** Keyboard shortcut sheet: "?" (outside text fields) or Ctrl/⌘ + / anywhere, or the user menu. */
export default function ShortcutSheet() {
  const [open, setOpen] = useState(false);
  const keymap = useKeybinds((s) => s.map);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      if (matches(e, 'shortcuts')) {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === '?' && !typing && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setOpen(true);
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener(SHORTCUTS_EVENT, onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(SHORTCUTS_EVENT, onOpen);
    };
  }, []);

  if (!open) return null;
  return createPortal(
    <div
      data-settings-modal
      className="fixed inset-0 z-[80] bg-black/50 flex items-center justify-center px-4"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-md max-h-[85vh] overflow-y-auto animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pl-6 pr-4 pt-5 pb-2">
          <h2 id="shortcuts-title" className="text-fg font-bold text-[18px] tracking-[-0.01em]">
            Keyboard shortcuts
          </h2>
          <button
            onClick={() => setOpen(false)}
            aria-label="Close"
            autoFocus
            className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-6 pb-6 space-y-5">
          {[
            {
              title: 'Your shortcuts',
              items: ACTIONS.filter((a) => keymap[a.id]).map((a) => ({
                label: a.label,
                keys: comboKeys(keymap[a.id]),
              })),
            },
            ...GROUPS,
          ].map((g) => (
            <section key={g.title}>
              <h3 className="text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5">{g.title}</h3>
              <ul className="divide-y divide-line">
                {g.items.map((it) => (
                  <li key={it.label} className="flex items-center justify-between gap-4 py-2">
                    <span className="text-sm text-fg-2">{it.label}</span>
                    <span className="flex items-center gap-1 shrink-0">
                      {it.keys.map((k) => (
                        <Kbd key={k}>{k}</Kbd>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <p className="text-xs text-fg-3">Change your shortcuts in User Settings › Keybinds.</p>
        </div>
      </div>
    </div>,
    document.body
  );
}
