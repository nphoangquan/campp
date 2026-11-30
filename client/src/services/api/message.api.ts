import apiClient from './client';
import { dedupe } from './dedupe';
import { useAuthStore } from '../../stores/useAuthStore';
import type { Message, Attachment, Reaction } from '../../types';

export const messageApi = {
  getMessages: (channelId: string, before?: string): Promise<{ messages: Message[] }> =>
    dedupe(`messages:${channelId}:${before ?? 'latest'}`, async () => {
      const params: Record<string, string> = {};
      if (before) params.before = before;
      return (await apiClient.get(`/channels/${channelId}/messages`, { params })).data;
    }),

  sendMessage: async (
    channelId: string,
    data: {
      content: string;
      replyTo?: string;
      attachments?: Attachment[];
    }
  ): Promise<{ message: Message }> => {
    const res = await apiClient.post(`/channels/${channelId}/messages`, data);
    return res.data;
  },

  editMessage: async (messageId: string, content: string): Promise<{ message: Message }> => {
    const res = await apiClient.patch(`/channels/messages/${messageId}`, { content });
    return res.data;
  },

  createPoll: async (
    channelId: string,
    data: { question: string; options: string[]; allowMultiple: boolean; durationHours: number }
  ): Promise<{ message: Message }> => (await apiClient.post(`/channels/${channelId}/polls`, data)).data,

  /** Replaces your vote; an empty list removes it. */
  votePoll: async (messageId: string, optionIds: string[]): Promise<{ message: Message }> =>
    (await apiClient.post(`/channels/messages/${messageId}/poll/vote`, { optionIds })).data,

  endPoll: async (messageId: string): Promise<{ message: Message }> =>
    (await apiClient.post(`/channels/messages/${messageId}/poll/end`)).data,

  /** Earlier versions (oldest first), then the current text. */
  getEditHistory: async (
    messageId: string
  ): Promise<{ versions: { content: string; editedAt: string; current?: boolean }[] }> =>
    (await apiClient.get(`/channels/messages/${messageId}/edits`)).data,

  deleteMessage: async (messageId: string): Promise<void> => {
    await apiClient.delete(`/channels/messages/${messageId}`);
  },

  toggleReaction: async (messageId: string, emoji: string): Promise<{ reactions: Reaction[]; channelId: string }> => {
    const res = await apiClient.post(`/channels/messages/${messageId}/reactions`, { emoji });
    return res.data;
  },

  togglePin: async (messageId: string): Promise<{ message: Message }> => {
    const res = await apiClient.patch(`/channels/messages/${messageId}/pin`);
    return res.data;
  },

  getPinnedMessages: async (channelId: string): Promise<{ messages: Message[] }> => {
    const res = await apiClient.get(`/channels/${channelId}/pinned`);
    return res.data;
  },

  searchMessages: async (
    serverId: string,
    query: string,
    channelId?: string,
    before?: string
  ): Promise<{ messages: Message[]; query: string }> => {
    const params: Record<string, string> = { q: query };
    if (channelId) params.channelId = channelId;
    if (before) params.before = before;
    const res = await apiClient.get(`/search/${serverId}`, { params });
    return res.data;
  },

  uploadFiles: async (files: File[]): Promise<{ attachments: Attachment[] }> => {
    if (!files?.length) throw new Error('No files provided');
    const formData = new FormData();
    files.forEach((file) => formData.append('files', file, file.name));
    const baseUrl = import.meta.env.VITE_API_URL || '/api';
    const uploadUrl = `${baseUrl.replace(/\/$/, '')}/upload`;
    const token = useAuthStore.getState().accessToken;
    const res = await fetch(uploadUrl, {
      method: 'POST',
      body: formData,
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const msg = (err as { error?: string })?.error;
      if (res.status === 400 && msg?.includes('No files provided')) {
        throw new Error(
          'Upload failed. Set VITE_API_URL=http://localhost:5000/api in client .env to fix proxy issues.'
        );
      }
      throw new Error(msg || 'Upload failed');
    }
    return res.json();
  },
};
