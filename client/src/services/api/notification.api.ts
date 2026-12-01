import apiClient from './client';
import { dedupe } from './dedupe';

export interface NotificationItem {
  _id: string;
  type: 'mention' | 'everyone' | 'here' | 'dm' | 'keyword';
  messageId: string;
  channelId: string | { _id: string; name: string };
  serverId?: string | { _id: string; name: string; icon?: string };
  authorId: { _id: string; username: string; displayName: string; avatar?: string };
  read: boolean;
  createdAt: string;
}

export interface UnreadItem {
  channelId: string;
  channelName: string;
  serverId: string;
  serverName: string;
  lastMessageAt: string;
  unreadCount: number;
}

export const notificationApi = {
  getNotifications: (
    tab: 'for-you' | 'unreads' | 'mentions',
    before?: string
  ): Promise<{
    notifications?: NotificationItem[];
    unreads?: UnreadItem[];
  }> =>
    dedupe(
      `notifications:${tab}:${before ?? ''}`,
      async () => (await apiClient.get('/notifications', { params: { tab, ...(before ? { before } : {}) } })).data
    ),

  getUnreadCount: (): Promise<{ count: number }> =>
    dedupe('notifications:unread-count', async () => (await apiClient.get('/notifications/unread-count')).data),

  markRead: async (id: string): Promise<void> => {
    await apiClient.patch(`/notifications/${id}/read`);
  },

  markAllRead: async (): Promise<void> => {
    await apiClient.patch('/notifications/read-all');
  },
};
