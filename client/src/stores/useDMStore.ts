import { create } from 'zustand';
import type { Conversation, DirectMessage, User, UserStatus } from '../types';
import { mergeLatest, PAGE } from '../utils/mergeMessages';

interface DMState {
  conversations: Conversation[];
  currentConversation: Conversation | null;
  messages: DirectMessage[];
  friends: User[];
  incoming: User[];
  outgoing: User[];
  loading: boolean;
  hasMore: boolean;

  setConversations: (conversations: Conversation[]) => void;
  setCurrentConversation: (conversation: Conversation | null) => void;
  /** The open conversation's newest page; `known` = message ids held when it was asked for. */
  refresh: (latest: DirectMessage[], known: Set<string>) => void;
  addMessage: (message: DirectMessage) => void;
  prependMessages: (messages: DirectMessage[]) => void;
  setFriends: (friends: User[], incoming: User[], outgoing: User[]) => void;
  setLoading: (loading: boolean) => void;
  setHasMore: (hasMore: boolean) => void;
  clearMessages: () => void;
  updateConversationLastMessage: (conversationId: string, message: DirectMessage) => void;
  updateParticipantStatus: (userId: string, status: string) => void;
  updateReactions: (messageId: string, reactions: { emoji: string; users: string[] }[]) => void;
  /** Set (n) or add one (undefined) to a conversation's unread count. */
  setUnread: (conversationId: string, n?: number) => void;
}

export const useDMStore = create<DMState>((set) => ({
  conversations: [],
  currentConversation: null,
  messages: [],
  friends: [],
  incoming: [],
  outgoing: [],
  loading: false,
  hasMore: false,

  // the one on screen is being read, whatever the count was when the list was made
  setConversations: (conversations) =>
    set((s) => ({
      conversations: conversations.map((c) => (c._id === s.currentConversation?._id ? { ...c, unreadCount: 0 } : c)),
    })),
  setCurrentConversation: (conversation) => set({ currentConversation: conversation }),
  refresh: (latest, known) =>
    set((s) => {
      const { list, joins } = mergeLatest(s.messages, latest, known);
      return { messages: list, hasMore: joins ? s.hasMore : latest.length >= PAGE };
    }),
  addMessage: (message) =>
    set((s) => {
      const exists = s.messages.some((m) => m._id === message._id);
      if (exists) return s;
      return { messages: [...s.messages, message] };
    }),
  prependMessages: (messages) =>
    set((s) => {
      const have = new Set(s.messages.map((m) => m._id));
      return { messages: [...messages.filter((m) => !have.has(m._id)), ...s.messages] };
    }),
  setFriends: (friends, incoming, outgoing) => set({ friends, incoming, outgoing }),
  setLoading: (loading) => set({ loading }),
  setHasMore: (hasMore) => set({ hasMore }),
  clearMessages: () => set({ messages: [], hasMore: false }),
  setUnread: (conversationId, n) =>
    set((s) => ({
      conversations: s.conversations.map((c) =>
        c._id === conversationId ? { ...c, unreadCount: n ?? (c.unreadCount ?? 0) + 1 } : c
      ),
    })),
  updateReactions: (messageId, reactions) =>
    set((s) => ({
      messages: s.messages.map((m) => (m._id === messageId ? { ...m, reactions } : m)),
    })),
  updateConversationLastMessage: (conversationId, message) =>
    set((s) => ({
      conversations: s.conversations
        .map((c) =>
          c._id === conversationId
            ? {
                ...c,
                lastMessage: {
                  _id: message._id,
                  content: message.content,
                  authorId: { displayName: message.authorId.displayName },
                  createdAt: message.createdAt,
                  deleted: message.deleted,
                },
                updatedAt: message.createdAt,
              }
            : c
        )
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()),
    })),
  updateParticipantStatus: (userId, status) =>
    set((s) => {
      const mapPart = (p: User) => (String(p._id) === userId ? { ...p, status: status as UserStatus } : p);
      return {
        conversations: s.conversations.map((c) => ({ ...c, participants: c.participants.map(mapPart) })),
        friends: s.friends.map(mapPart),
        currentConversation: s.currentConversation
          ? { ...s.currentConversation, participants: s.currentConversation.participants.map(mapPart) }
          : s.currentConversation,
      };
    }),
}));
