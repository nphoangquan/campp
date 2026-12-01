import { create } from 'zustand';

/**
 * How messages show on this device: link previews, animated GIFs, and spoilers. Kept per browser
 * like Appearance (a phone on data can differ from a desktop).
 */
export interface ChatPrefs {
  /** Cards for links (title, picture) under messages */
  linkPreviews: boolean;
  /** GIFs move on their own; off = a still picture that plays while hovered */
  autoplayGifs: boolean;
  /** Show spoilers (text and pictures) without a click */
  revealSpoilers: boolean;
}

const KEY = 'camp-chat-prefs';
const DEFAULTS: ChatPrefs = { linkPreviews: true, autoplayGifs: true, revealSpoilers: false };

function read(): ChatPrefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return DEFAULTS;
  }
}

interface State extends ChatPrefs {
  set: (patch: Partial<ChatPrefs>) => void;
}

export const useChatPrefs = create<State>((set, get) => ({
  ...read(),
  set: (patch) => {
    set(patch);
    const { linkPreviews, autoplayGifs, revealSpoilers } = get();
    localStorage.setItem(KEY, JSON.stringify({ linkPreviews, autoplayGifs, revealSpoilers }));
  },
}));

export const isGif = (url: string, name = '') => /\.gif($|\?)/i.test(url) || /\.gif$/i.test(name);
