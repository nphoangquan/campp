import { create } from 'zustand';

/**
 * How Camp looks on this device (like the theme, it's per browser, not per account):
 * chat text size, message spacing, 12/24-hour clock and reduced motion. Applied as attributes
 * and CSS variables on <html>, so every screen follows without re-rendering.
 */
export type Density = 'comfy' | 'compact';
export type Clock = 'auto' | '12h' | '24h';
export type Motion = 'system' | 'reduce';

export interface Appearance {
  /** Chat text size in px (messages, threads, DMs) */
  chatSize: number;
  density: Density;
  clock: Clock;
  motion: Motion;
}

const KEY = 'camp-appearance';
export const CHAT_SIZES = [13, 14, 15, 16, 18, 20];
const DEFAULTS: Appearance = { chatSize: 15, density: 'comfy', clock: 'auto', motion: 'system' };

function read(): Appearance {
  try {
    const v = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') } as Appearance;
    if (!CHAT_SIZES.includes(v.chatSize)) v.chatSize = DEFAULTS.chatSize;
    return v;
  } catch {
    return DEFAULTS;
  }
}

export function applyAppearance(a: Appearance): void {
  const root = document.documentElement;
  root.style.setProperty('--chat-font', `${a.chatSize}px`);
  root.dataset.density = a.density;
  if (a.motion === 'system') delete root.dataset.motion;
  else root.dataset.motion = a.motion;
}

interface AppearanceState extends Appearance {
  set: (patch: Partial<Appearance>) => void;
  reset: () => void;
}

export const useAppearance = create<AppearanceState>((set, get) => ({
  ...read(),
  set: (patch) => {
    set(patch);
    const { chatSize, density, clock, motion } = get();
    const next = { chatSize, density, clock, motion };
    localStorage.setItem(KEY, JSON.stringify(next));
    applyAppearance(next);
  },
  reset: () => get().set(DEFAULTS),
}));

applyAppearance(read());

/** hour12 for Intl, from the clock setting (undefined = the locale decides) */
export const hour12 = (): boolean | undefined => {
  const c = useAppearance.getState().clock;
  return c === 'auto' ? undefined : c === '12h';
};

/** A message time ("14:05" or "2:05 PM") following the clock setting. */
export const formatClock = (d: string | Date): string =>
  new Date(d).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: hour12() });

/** The same clock without AM/PM, for the narrow gutter beside follow-up messages. */
export const gutterClock = (d: string | Date): string =>
  new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: hour12() })
    .formatToParts(new Date(d))
    .filter((p) => p.type !== 'dayPeriod')
    .map((p) => p.value)
    .join('')
    .trim();
