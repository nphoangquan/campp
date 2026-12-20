import apiClient from './client';
import { dedupe } from './dedupe';
import type { ServerData, Category, Channel, User, PermissionOverride } from '../../types';

export interface ServerTemplate {
  id: string;
  name: string;
  description?: string;
  categories: { name: string; channels: { name: string; type: 'text' | 'voice' }[] }[];
}

/** Server blueprints (server/src/config/blueprints.ts): structure, rules and roles. */
export interface BlueprintChannel {
  name: string;
  type: 'text' | 'voice';
  topic?: string;
  slowMode?: number;
  readOnly?: boolean;
  staffOnly?: boolean;
}
export interface BlueprintCategory {
  name: string;
  emoji?: string;
  staffOnly?: boolean;
  channels: BlueprintChannel[];
}
export interface BlueprintRole {
  name: string;
  color: string;
  level: 'member' | 'helper' | 'staff';
}
export interface BlueprintModule {
  id: string;
  name: string;
  description: string;
  icon: string;
  categories: BlueprintCategory[];
  roles?: BlueprintRole[];
}
export interface Blueprint extends ServerTemplate {
  tagline: string;
  group: string;
  icon: string;
  categories: BlueprintCategory[];
  roles?: BlueprintRole[];
  modules: string[];
}
export interface CreateServerInput {
  name: string;
  templateId?: string;
  modules?: string[];
  remixFrom?: string;
  /** A template code someone shared */
  fromTemplate?: string;
  icon?: string;
}

export const serverApi = {
  getMyServers: async (): Promise<{ servers: ServerData[] }> => {
    const res = await apiClient.get('/servers/me');
    return res.data;
  },

  getTemplates: async (): Promise<{
    templates: Blueprint[];
    modules?: BlueprintModule[];
    groups?: { id: string; label: string }[];
  }> => {
    const res = await apiClient.get('/servers/templates');
    return res.data;
  },

  /** createServer(name, templateId) or createServer({ name, templateId, modules, remixFrom, icon }) */
  createServer: async (input: string | CreateServerInput, templateId?: string): Promise<{ server: ServerData }> => {
    const body = typeof input === 'string' ? { name: input, templateId } : input;
    const res = await apiClient.post('/servers', body);
    return res.data;
  },

  getServer: (serverId: string): Promise<{ server: ServerData }> =>
    dedupe(`server:${serverId}`, async () => (await apiClient.get(`/servers/${serverId}`)).data),

  updateServer: async (
    serverId: string,
    data: {
      name?: string;
      description?: string;
      icon?: string;
      banner?: string;
      discoverable?: boolean;
      category?: string;
      tags?: string[];
    }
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

  /** Any member: a new invite link. maxAgeSeconds 0 = never expires; maxUses 0 = unlimited. */
  createInvite: async (serverId: string, maxAgeSeconds: number, maxUses: number): Promise<{ invite: InviteInfo }> => {
    const res = await apiClient.post(`/servers/${serverId}/invites`, { maxAgeSeconds, maxUses });
    return res.data;
  },

  /** Manage Server: the server's active invites. */
  listInvites: async (serverId: string): Promise<{ invites: InviteInfo[] }> => {
    const res = await apiClient.get(`/servers/${serverId}/invites`);
    return res.data;
  },

  /** Your own invite, or anyone's with Manage Server. */
  revokeInvite: async (serverId: string, code: string): Promise<void> => {
    await apiClient.delete(`/servers/${serverId}/invites/${code}`);
  },

  joinByInvite: async (inviteCode: string): Promise<{ server: ServerData; alreadyMember: boolean }> => {
    const res = await apiClient.post(`/servers/join/${inviteCode}`);
    return res.data;
  },

  /** Your own nickname in a server; empty clears it. */
  setNickname: async (serverId: string, nickname: string): Promise<{ nickname: string }> => {
    const res = await apiClient.patch(`/servers/${serverId}/members/me/nickname`, { nickname });
    return res.data;
  },

  /** Owner only: hand the server to another member. */
  transferOwnership: async (serverId: string, newOwnerId: string): Promise<{ server: ServerData }> => {
    const res = await apiClient.post(`/servers/${serverId}/transfer-ownership`, { newOwnerId });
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

  /** Every channel of a server you can see becomes read (and its mentions). */
  markServerRead: async (serverId: string): Promise<void> => {
    await apiClient.post(`/servers/${serverId}/read-all`);
  },

  /** Marks the channel read; resolves to how many messages were unread just before. */
  markChannelRead: async (channelId: string, unreadFrom?: string): Promise<number> => {
    const { data } = await apiClient.post(`/channels/${channelId}/read`, unreadFrom ? { unreadFrom } : {});
    return Number(data?.unread) || 0;
  },

  /** The full, ordered channel list of one category (null = no category); moves channels in too. */
  reorderChannels: async (serverId: string, categoryId: string | null, order: string[]): Promise<void> => {
    await apiClient.patch(`/servers/${serverId}/channels/reorder`, { categoryId, order });
  },

  /** This server's categories, in their new order. */
  reorderCategories: async (serverId: string, order: string[]): Promise<void> => {
    await apiClient.patch(`/servers/${serverId}/categories/reorder`, { order });
  },

  createCategory: async (
    serverId: string,
    data: { name: string; emoji?: string; private?: boolean; channelIds?: string[] }
  ): Promise<{ category: Category }> => (await apiClient.post(`/servers/${serverId}/categories`, data)).data,

  updateCategory: async (
    categoryId: string,
    data: { name?: string; emoji?: string }
  ): Promise<{ category: Category }> => (await apiClient.patch(`/servers/categories/${categoryId}`, data)).data,

  createChannel: async (
    serverId: string,
    data: { name: string; type?: string; categoryId?: string }
  ): Promise<{ channel: Channel }> => {
    const res = await apiClient.post(`/servers/${serverId}/channels`, data);
    return res.data;
  },

  /** Replace a channel's role overrides (needs Manage Roles). */
  /** Category overrides; synced channels (same overrides as before) follow. */
  updateCategoryPermissions: async (
    categoryId: string,
    permissionOverrides: PermissionOverride[]
  ): Promise<{ syncedChannels: number }> =>
    (await apiClient.patch(`/servers/categories/${categoryId}/permissions`, { permissionOverrides })).data,

  /** Give a channel its category's permissions again. */
  syncChannelPermissions: async (channelId: string): Promise<void> => {
    await apiClient.post(`/servers/channels/${channelId}/permissions/sync`);
  },

  /** A picture for this server only ('' = back to the account picture) */
  setServerAvatar: async (serverId: string, avatar: string): Promise<{ avatar: string }> =>
    (await apiClient.patch(`/servers/${serverId}/members/me/avatar`, { avatar })).data,

  updateChannelPermissions: async (
    channelId: string,
    permissionOverrides: PermissionOverride[]
  ): Promise<{ channel: Channel }> => {
    const res = await apiClient.patch(`/servers/channels/${channelId}/permissions`, { permissionOverrides });
    return res.data;
  },

  updateChannel: async (
    channelId: string,
    data: { name?: string; topic?: string; slowModeSeconds?: number; userLimit?: number }
  ): Promise<{ channel: Channel }> => {
    const res = await apiClient.patch(`/servers/channels/${channelId}`, data);
    return res.data;
  },

  deleteChannel: async (channelId: string): Promise<void> => {
    await apiClient.delete(`/servers/channels/${channelId}`);
  },

  deleteCategory: async (categoryId: string): Promise<void> => {
    await apiClient.delete(`/servers/categories/${categoryId}`);
  },

  /** Emoji by id from any server (up to 100), for showing ones from servers you're not in. */
  lookupEmojis: async (ids: string[]): Promise<CustomEmoji[]> => {
    const res = await apiClient.get('/emojis', { params: { ids: ids.slice(0, 100).join(',') } });
    return res.data.emojis;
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

export interface InviteInfo {
  code: string;
  createdBy: string | { _id: string; username: string; displayName: string; avatar?: string };
  /** null = never expires */
  expiresAt: string | null;
  /** 0 = unlimited */
  maxUses: number;
  uses: number;
  createdAt: string;
}
