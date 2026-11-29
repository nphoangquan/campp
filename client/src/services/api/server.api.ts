import apiClient from './client';
import { dedupe } from './dedupe';
import type { ServerData, Category, Channel, User, PermissionOverride } from '../../types';

export interface ServerTemplate {
  id: string;
  name: string;
  description: string;
  categories: { name: string; channels: { name: string; type: 'text' | 'voice' }[] }[];
}

export const serverApi = {
  getMyServers: async (): Promise<{ servers: ServerData[] }> => {
    const res = await apiClient.get('/servers/me');
    return res.data;
  },

  getTemplates: async (): Promise<{ templates: ServerTemplate[] }> => {
    const res = await apiClient.get('/servers/templates');
    return res.data;
  },

  createServer: async (name: string, templateId?: string): Promise<{ server: ServerData }> => {
    const res = await apiClient.post('/servers', { name, templateId });
    return res.data;
  },

  getServer: (serverId: string): Promise<{ server: ServerData }> =>
    dedupe(`server:${serverId}`, async () => (await apiClient.get(`/servers/${serverId}`)).data),

  updateServer: async (
    serverId: string,
    data: { name?: string; description?: string; icon?: string; banner?: string }
  ): Promise<{ server: ServerData }> => {
    const res = await apiClient.patch(`/servers/${serverId}`, data);
    return res.data;
  },

  deleteServer: async (serverId: string): Promise<void> => {
    await apiClient.delete(`/servers/${serverId}`);
  },

  getInvitePreview: async (
    inviteCode: string
  ): Promise<{ name: string; icon: string; banner: string; memberCount: number; onlineCount: number }> => {
    const res = await apiClient.get(`/invite/${inviteCode}/preview`);
    return res.data;
  },

  regenerateInvite: async (serverId: string): Promise<{ server: ServerData }> => {
    const res = await apiClient.post(`/servers/${serverId}/regenerate-invite`);
    return res.data;
  },

  joinByInvite: async (inviteCode: string): Promise<{ server: ServerData; alreadyMember: boolean }> => {
    const res = await apiClient.post(`/servers/join/${inviteCode}`);
    return res.data;
  },

  leaveServer: async (serverId: string): Promise<void> => {
    await apiClient.post(`/servers/${serverId}/leave`);
  },

  getMembers: async (
    serverId: string,
    opts?: { search?: string; limit?: number; offset?: number }
  ): Promise<{ members: User[]; total?: number; hasMore?: boolean }> => {
    const params = new URLSearchParams();
    if (opts?.search) params.set('search', opts.search);
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.offset) params.set('offset', String(opts.offset));
    const q = params.toString();
    const res = await apiClient.get(`/servers/${serverId}/members${q ? `?${q}` : ''}`);
    return res.data;
  },

  getChannels: (serverId: string): Promise<{ categories: Category[]; uncategorized: Channel[] }> =>
    dedupe(`channels:${serverId}`, async () => (await apiClient.get(`/servers/${serverId}/channels`)).data),

  getUnreadCounts: (serverId: string): Promise<{ unreadCounts: Record<string, number> }> =>
    dedupe(`unread:${serverId}`, async () => (await apiClient.get(`/servers/${serverId}/unread-counts`)).data),

  markChannelRead: async (channelId: string): Promise<void> => {
    await apiClient.post(`/channels/${channelId}/read`);
  },

  createCategory: async (serverId: string, name: string): Promise<{ category: Category }> => {
    const res = await apiClient.post(`/servers/${serverId}/categories`, { name });
    return res.data;
  },

  updateCategory: async (categoryId: string, name: string): Promise<{ category: Category }> => {
    const res = await apiClient.patch(`/servers/categories/${categoryId}`, { name });
    return res.data;
  },

  createChannel: async (
    serverId: string,
    data: { name: string; type?: string; categoryId?: string }
  ): Promise<{ channel: Channel }> => {
    const res = await apiClient.post(`/servers/${serverId}/channels`, data);
    return res.data;
  },

  /** Replace a channel's role overrides (needs Manage Roles). */
  updateChannelPermissions: async (
    channelId: string,
    permissionOverrides: PermissionOverride[]
  ): Promise<{ channel: Channel }> => {
    const res = await apiClient.patch(`/servers/channels/${channelId}/permissions`, { permissionOverrides });
    return res.data;
  },

  updateChannel: async (channelId: string, data: { name?: string; topic?: string }): Promise<{ channel: Channel }> => {
    const res = await apiClient.patch(`/servers/channels/${channelId}`, data);
    return res.data;
  },

  deleteChannel: async (channelId: string): Promise<void> => {
    await apiClient.delete(`/servers/channels/${channelId}`);
  },

  deleteCategory: async (categoryId: string): Promise<void> => {
    await apiClient.delete(`/servers/categories/${categoryId}`);
  },

  listEmojis: async (serverId: string): Promise<{ emojis: CustomEmoji[]; limit: number }> => {
    const res = await apiClient.get(`/servers/${serverId}/emojis`);
    return res.data;
  },

  /** image: a data URL (PNG, GIF, WebP or JPEG, at most 256 KB). */
  createEmoji: async (serverId: string, name: string, image: string): Promise<{ emoji: CustomEmoji }> => {
    const res = await apiClient.post(`/servers/${serverId}/emojis`, { name, image });
    return res.data;
  },

  renameEmoji: async (serverId: string, emojiId: string, name: string): Promise<{ emoji: CustomEmoji }> => {
    const res = await apiClient.patch(`/servers/${serverId}/emojis/${emojiId}`, { name });
    return res.data;
  },

  deleteEmoji: async (serverId: string, emojiId: string): Promise<void> => {
    await apiClient.delete(`/servers/${serverId}/emojis/${emojiId}`);
  },
};

export interface CustomEmoji {
  _id: string;
  serverId: string;
  name: string;
  url: string;
  animated: boolean;
  createdBy: string;
  createdAt: string;
}
