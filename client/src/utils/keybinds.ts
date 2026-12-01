import { create } from 'zustand';

/**
 * Camp's keyboard shortcuts, changeable in Settings › Keybinds and kept per device.
 * A combo is written like "mod+shift+m": "mod" is Ctrl (⌘ on a Mac); the key is matched by its
 * place on the keyboard (event.code), so Shift doesn't change which key it is.
 */
export type HotkeyAction =
  | 'prevChannel'
  | 'nextChannel'
  | 'nextUnread'
  | 'search'
  | 'inbox'
  | 'markServerRead'
  | 'toggleMute'
  | 'toggleDeafen'
  | 'shortcuts';

export const ACTIONS: {
  id: HotkeyAction;
  label: string;
  group: 'Moving around' | 'Chat' | 'Voice' | 'Help';
  fallback: string;
}[] = [
  { id: 'prevChannel', label: 'Previous text channel', group: 'Moving around', fallback: 'alt+arrowup' },
  { id: 'nextChannel', label: 'Next text channel', group: 'Moving around', fallback: 'alt+arrowdown' },
  {
    id: 'nextUnread',
    label: 'Next channel with unread messages',
    group: 'Moving around',
    fallback: 'alt+shift+arrowdown',
  },
  { id: 'inbox', label: 'Open or close the inbox', group: 'Moving around', fallback: 'mod+i' },
  { id: 'search', label: 'Search this channel', group: 'Chat', fallback: 'mod+k' },
  { id: 'markServerRead', label: 'Mark this server as read', group: 'Chat', fallback: 'shift+escape' },
  { id: 'toggleMute', label: 'Mute or unmute your mic', group: 'Voice', fallback: 'mod+shift+m' },
  { id: 'toggleDeafen', label: 'Deafen or undeafen', group: 'Voice', fallback: 'mod+shift+d' },
  { id: 'shortcuts', label: 'Show all shortcuts', group: 'Help', fallback: 'mod+/' },
];

const KEY = 'camp-keybinds';
const DEFAULTS = Object.fromEntries(ACTIONS.map((a) => [a.id, a.fallback])) as Record<HotkeyAction, string>;

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** "KeyK" → "k", "Digit1" → "1", "Slash" → "/", "ArrowUp" → "arrowup" */
function keyOf(e: KeyboardEvent): string {
  const c = e.code;
  if (c.startsWith('Key')) return c.slice(3).toLowerCase();
  if (c.startsWith('Digit')) return c.slice(5);
  const named: Record<string, string> = {
    Slash: '/',
    Backslash: '\\',
    Period: '.',
    Comma: ',',
    Semicolon: ';',
    Quote: "'",
    BracketLeft: '[',
    BracketRight: ']',
    Minus: '-',
    Equal: '=',
    Backquote: '`',
    Space: 'space',
  };
  return named[c] ?? e.key.toLowerCase();
}

/** The combo a key event makes, e.g. "mod+shift+m" (just modifiers → "") */
export function comboOf(e: KeyboardEvent): string {
  if (['Control', 'Meta', 'Shift', 'Alt'].includes(e.key)) return '';
  const parts: string[] = [];
  if (isMac ? e.metaKey : e.ctrlKey) parts.push('mod');
  if (e.altKey) parts.push('alt');
  if (e.shiftKey) parts.push('shift');
  parts.push(keyOf(e));
  return parts.join('+');
}

/** How a combo looks on a key cap row: ["Ctrl", "Shift", "M"] */
export function comboKeys(combo: string): string[] {
  const nice: Record<string, string> = {
    mod: isMac ? '⌘' : 'Ctrl',
    alt: isMac ? '⌥' : 'Alt',
    shift: 'Shift',
    arrowup: '↑',
    arrowdown: '↓',
    arrowleft: '←',
    arrowright: '→',
    escape: 'Esc',
    enter: 'Enter',
    space: 'Space',
  };
  return combo
    .split('+')
    .filter(Boolean)
    .map((p) => nice[p] ?? (p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1)));
}

function read(): Record<HotkeyAction, string> {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

interface State {
  map: Record<HotkeyAction, string>;
  setCombo: (action: HotkeyAction, combo: string) => void;
  reset: (action?: HotkeyAction) => void;
}

export const useKeybinds = create<State>((set, get) => ({
  map: read(),
  setCombo: (action, combo) => {
    const map = { ...get().map, [action]: combo };
    localStorage.setItem(KEY, JSON.stringify(map));
    set({ map });
  },
  reset: (action) => {
    const map = action ? { ...get().map, [action]: DEFAULTS[action] } : { ...DEFAULTS };
    localStorage.setItem(KEY, JSON.stringify(map));
    set({ map });
  },
}));

/** Does this key event trigger that action (with the person's current keys)? */
export function matches(e: KeyboardEvent, action: HotkeyAction): boolean {
  const combo = useKeybinds.getState().map[action];
  return !!combo && comboOf(e) === combo;
}

/** Actions that share a combo with another (shown as a warning in Settings). */
export function conflicts(map: Record<HotkeyAction, string>): Set<HotkeyAction> {
  const seen = new Map<string, HotkeyAction>();
  const out = new Set<HotkeyAction>();
  for (const a of ACTIONS) {
    const c = map[a.id];
    if (!c) continue;
    if (seen.has(c)) {
      out.add(a.id);
      out.add(seen.get(c)!);
    } else seen.set(c, a.id);
  }
  return out;
}

/** Keys the browser or typing needs, so they can't be taken */
export function reserved(combo: string): string | null {
  const bare = !combo.includes('mod') && !combo.includes('alt');
  if (bare && /^(shift\+)?[a-z0-9`[\]\\;',./=-]$/.test(combo)) return 'That key is for typing. Add Ctrl or Alt.';
  if (['mod+c', 'mod+v', 'mod+x', 'mod+z', 'mod+a', 'mod+w', 'mod+t', 'mod+r', 'mod+l', 'mod+n'].includes(combo))
    return 'Your browser or system uses that one.';
  if (combo === 'enter' || combo === 'escape' || combo === 'tab') return 'Camp needs that key for typing and closing.';
  return null;
}
