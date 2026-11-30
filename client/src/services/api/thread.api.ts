import apiClient from './client';
import type { Message, ThreadInfo } from '../../types';

export const threadApi = {
  /** Starts a thread on a message (name defaults to the message text). */
  create: async (channelId: string, messageId: string, name?: string): Promise<{ thread: ThreadInfo }> =>
    (await apiClient.post(`/channels/${channelId}/threads`, { messageId, name })).data,

  list: async (channelId: string): Promise<{ threads: ThreadInfo[] }> =>
    (await apiClient.get(`/channels/${channelId}/threads`)).data,

  get: async (threadId: string): Promise<{ thread: ThreadInfo; starter: Message | null }> =>
    (await apiClient.get(`/channels/threads/${threadId}`)).data,
};
