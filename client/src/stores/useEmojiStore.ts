import { create } from 'zustand';
import { serverApi, type CustomEmoji } from '../services/api/server.api';

const FREQ_KEY = 'camp:emoji-frequent';
const SKIN_KEY = 'camp:emoji-skin';

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

interface EmojiState {
  /** Server emoji per server id. */
  byServer: Record<string, CustomEmoji[]>;
  /** Every loaded server emoji, by id, for rendering `<:name:id>` anywhere. */
  byId: Record<string, CustomEmoji>;
  limits: Record<string, number>;
  /** Use counts keyed by unicode (base, no skin tone) or custom token. */
  frequent: Record<string, number>;
  /** 0 = default yellow, 1–5 = light to dark. */
  skin: number;

  loadServer: (serverId: string, force?: boolean) => Promise<void>;
  loadServers: (serverIds: string[]) => Promise<void>;
  upsert: (emoji: CustomEmoji) => void;
  remove: (serverId: string, emojiId: string) => void;
  bump: (key: string) => void;
  setSkin: (tone: number) => void;
}

const inflight = new Map<string, Promise<void>>();

export const useEmojiStore = create<EmojiState>((set, get) => ({
  byServer: {},
  byId: {},
  limits: {},
  frequent: readJson<Record<string, number>>(FREQ_KEY, {}),
  skin: readJson<number>(SKIN_KEY, 0),

  loadServer: (serverId, force = false) => {
    if (!force && get().byServer[serverId]) return Promise.resolve();
    const running = inflight.get(serverId);
    if (running && !force) return running;
    const p = serverApi
      .listEmojis(serverId)
      .then(({ emojis, limit }) => {
        set((s) => {
          const byId = { ...s.byId };
          for (const e of s.byServer[serverId] ?? []) delete byId[e._id];
          for (const e of emojis) byId[e._id] = e;
          return { byServer: { ...s.byServer, [serverId]: emojis }, byId, limits: { ...s.limits, [serverId]: limit } };
        });
      })
      .catch(() => {
        /* a server we can't read stays empty; messages fall back to :name: text */
      })
      .finally(() => inflight.delete(serverId));
    inflight.set(serverId, p);
    return p;
  },

  loadServers: async (serverIds) => {
    await Promise.all(serverIds.map((id) => get().loadServer(id)));
  },

  upsert: (emoji) =>
    set((s) => {
      const list = (s.byServer[emoji.serverId] ?? []).filter((e) => e._id !== emoji._id);
      list.push(emoji);
      return { byServer: { ...s.byServer, [emoji.serverId]: list }, byId: { ...s.byId, [emoji._id]: emoji } };
    }),

  remove: (serverId, emojiId) =>
    set((s) => {
      const byId = { ...s.byId };
      delete byId[emojiId];
      return {
        byServer: { ...s.byServer, [serverId]: (s.byServer[serverId] ?? []).filter((e) => e._id !== emojiId) },
        byId,
      };
    }),

  bump: (key) => {
    const frequent = { ...get().frequent, [key]: (get().frequent[key] ?? 0) + 1 };
    // keep the 60 most used so the store stays small
    const top = Object.entries(frequent)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 60);
    const next = Object.fromEntries(top);
    set({ frequent: next });
    try {
      localStorage.setItem(FREQ_KEY, JSON.stringify(next));
    } catch {
      /* storage full or blocked */
    }
  },

  setSkin: (tone) => {
    set({ skin: tone });
    try {
      localStorage.setItem(SKIN_KEY, JSON.stringify(tone));
    } catch {
      /* ignore */
    }
  },
}));
