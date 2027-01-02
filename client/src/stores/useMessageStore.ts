import { create } from 'zustand';
import type { Message, Reaction } from '../types';
import { mergeLatest, PAGE } from '../utils/mergeMessages';

/** How many channels keep their messages in memory, and how many each keeps once you leave it. */
const CACHED_CHANNELS = 15;
const KEEP_PER_CHANNEL = 100;

interface ChannelCache {
  messages: Message[];
  hasMore: boolean;
}

interface MessageState {
  messageCache: Record<string, ChannelCache>;
  /** Most recently opened first; decides which channel caches survive. */
  recentChannels: string[];
  currentChannelId: string | null;
  isLoading: boolean;
  setCurrentChannelId: (channelId: string | null) => void;
  /** The open channel once it's caught up with the server (a kept list may be behind until then). */
  freshChannelId: string | null;
  /** The newest page, as just loaded; `known` = message ids held when it was asked for. */
  refresh: (channelId: string, latest: Message[], known: Set<string>) => void;
  addMessage: (message: Message) => void;
  addOptimisticMessage: (message: Message) => string;
  replaceOptimisticMessage: (tempId: string, realMessage: Message) => void;
  removeOptimisticMessage: (tempId: string) => void;
  prependMessages: (channelId: string, messages: Message[]) => void;
  updateMessage: (message: Message) => void;
  removeMessage: (messageId: string) => void;
  updateReactions: (messageId: string, reactions: Reaction[]) => void;
  togglePinLocal: (messageId: string) => void;
  setHasMore: (channelId: string, hasMore: boolean) => void;
  setLoading: (loading: boolean) => void;
  clear: () => void;
  clearChannel: (channelId: string) => void;
  getMessagesForChannel: (channelId: string | null) => Message[];
  hasCachedMessages: (channelId: string) => boolean;
}

const updateMessageInCache = (
  cache: Record<string, ChannelCache>,
  messageId: string,
  updater: (m: Message) => Message
): Record<string, ChannelCache> => {
  const next = { ...cache };
  for (const [cid, data] of Object.entries(next)) {
    const idx = data.messages.findIndex((m) => m._id === messageId);
    if (idx >= 0) {
      const messages = [...data.messages];
      messages[idx] = updater(messages[idx]);
      next[cid] = { ...data, messages };
      break;
    }
  }
  return next;
};

export const useMessageStore = create<MessageState>((set, get) => ({
  messageCache: {},
  recentChannels: [],
  currentChannelId: null,
  freshChannelId: null,
  isLoading: false,

  // Switching channels also bounds memory: channels you left keep only their newest messages
  // (scrolling back reloads older ones) and only the most recently opened channels stay cached.
  setCurrentChannelId: (channelId) =>
    set((s) => {
      const recent = [channelId, ...s.recentChannels.filter((c) => c !== channelId)].filter((c): c is string => !!c);
      const keep = new Set(recent.slice(0, CACHED_CHANNELS));
      const messageCache: typeof s.messageCache = {};
      for (const [cid, data] of Object.entries(s.messageCache)) {
        if (!keep.has(cid)) continue;
        messageCache[cid] =
          cid !== channelId && data.messages.length > KEEP_PER_CHANNEL
            ? { messages: data.messages.slice(-KEEP_PER_CHANNEL), hasMore: true }
            : data;
      }
      return {
        currentChannelId: channelId,
        freshChannelId: null,
        messageCache,
        recentChannels: recent.slice(0, CACHED_CHANNELS),
      };
    }),

  refresh: (channelId, latest, known) =>
    set((s) => {
      const existing = s.messageCache[channelId];
      const { list, joins } = mergeLatest(existing?.messages ?? [], latest, known);
      return {
        messageCache: {
          ...s.messageCache,
          [channelId]: { messages: list, hasMore: joins ? existing.hasMore : latest.length >= PAGE },
        },
        freshChannelId: s.currentChannelId === channelId ? channelId : s.freshChannelId,
      };
    }),

  addMessage: (message) =>
    set((s) => {
      const channelId = message.channelId as string;
      const existing = s.messageCache[channelId];
      if (!existing) return s;
      const already = existing.messages.some((m) => m._id === message._id);
      if (already) return s;
      return {
        messageCache: {
          ...s.messageCache,
          [channelId]: {
            ...existing,
            messages: [...existing.messages, message],
          },
        },
      };
    }),

  addOptimisticMessage: (message) => {
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const channelId = message.channelId as string;
    const optimistic = { ...message, _id: tempId };
    set((s) => {
      const existing = s.messageCache[channelId] ?? { messages: [], hasMore: true };
      return {
        messageCache: {
          ...s.messageCache,
          [channelId]: {
            ...existing,
            messages: [...existing.messages, optimistic],
          },
        },
      };
    });
    return tempId;
  },

  replaceOptimisticMessage: (tempId, realMessage) =>
    set((s) => {
      const channelId = realMessage.channelId as string;
      const existing = s.messageCache[channelId];
      if (!existing) return s;
      return {
        messageCache: {
          ...s.messageCache,
          [channelId]: {
            ...existing,
            // after a reconnect the list may have the real one already
            messages: existing.messages.some((m) => m._id === realMessage._id)
              ? existing.messages.filter((m) => m._id !== tempId)
              : existing.messages.map((m) => (m._id === tempId ? realMessage : m)),
          },
        },
      };
    }),

  removeOptimisticMessage: (tempId) =>
    set((s) => {
      let next = { ...s.messageCache };
      for (const [cid, data] of Object.entries(next)) {
        const filtered = data.messages.filter((m) => m._id !== tempId);
        if (filtered.length !== data.messages.length) {
          next = { ...next, [cid]: { ...data, messages: filtered } };
          break;
        }
      }
      return { messageCache: next };
    }),

  prependMessages: (channelId, messages) =>
    set((s) => {
      const existing = s.messageCache[channelId];
      if (!existing) return s;
      const ids = new Set(existing.messages.map((m) => m._id));
      const newOnes = messages.filter((m) => !ids.has(m._id));
      if (newOnes.length === 0) return s;
      return {
        messageCache: {
          ...s.messageCache,
          [channelId]: {
            ...existing,
            messages: [...newOnes, ...existing.messages],
          },
        },
      };
    }),

  updateMessage: (message) =>
    set((s) => ({
      messageCache: updateMessageInCache(s.messageCache, message._id, () => message),
    })),

  // A deleted message leaves no trace in the list; replies to it say the original is gone.
  removeMessage: (messageId) =>
    set((s) => {
      const next: typeof s.messageCache = {};
      for (const [cid, data] of Object.entries(s.messageCache)) {
        if (!data.messages.some((m) => m._id === messageId || m.replyTo?._id === messageId)) {
          next[cid] = data;
          continue;
        }
        next[cid] = {
          ...data,
          messages: data.messages
            .filter((m) => m._id !== messageId)
            .map((m) =>
              m.replyTo?._id === messageId ? { ...m, replyTo: { ...m.replyTo, content: '', deleted: true } } : m
            ),
        };
      }
      return { messageCache: next };
    }),

  updateReactions: (messageId, reactions) =>
    set((s) => ({
      messageCache: updateMessageInCache(s.messageCache, messageId, (m) => ({ ...m, reactions })),
    })),

  togglePinLocal: (messageId) =>
    set((s) => ({
      messageCache: updateMessageInCache(s.messageCache, messageId, (m) => ({ ...m, pinned: !m.pinned })),
    })),

  setHasMore: (channelId, hasMore) =>
    set((s) => {
      const existing = s.messageCache[channelId];
      if (!existing) return s;
      return {
        messageCache: {
          ...s.messageCache,
          [channelId]: { ...existing, hasMore },
        },
      };
    }),

  setLoading: (loading) => set({ isLoading: loading }),

  clear: () => set({ messageCache: {}, currentChannelId: null, isLoading: false }),

  clearChannel: (channelId) =>
    set((s) => {
      const next = { ...s.messageCache };
      delete next[channelId];
      return { messageCache: next };
    }),

  getMessagesForChannel: (channelId) => {
    if (!channelId) return [];
    return get().messageCache[channelId]?.messages ?? [];
  },

  hasCachedMessages: (channelId) => {
    const data = get().messageCache[channelId];
    return !!(data && data.messages.length > 0);
  },
}));
