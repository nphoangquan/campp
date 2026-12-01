import apiClient from './client';
import type { AutomodSettings, OnboardingSettings } from '../../types';

/** AutoMod (managers), onboarding and the rules gate. */
export const communityApi = {
  getAutomod: async (serverId: string): Promise<AutomodSettings> =>
    (await apiClient.get(`/servers/${serverId}/automod`)).data.automod,
  updateAutomod: async (serverId: string, automod: AutomodSettings): Promise<AutomodSettings> =>
    (await apiClient.put(`/servers/${serverId}/automod`, automod)).data.automod,
  updateOnboarding: async (serverId: string, onboarding: OnboardingSettings): Promise<OnboardingSettings> =>
    (await apiClient.put(`/servers/${serverId}/onboarding`, onboarding)).data.onboarding,
  acceptRules: async (serverId: string): Promise<{ rulesAcceptedAt: string }> =>
    (await apiClient.post(`/servers/${serverId}/rules/accept`)).data,
};

export interface ManagedMember {
  userId: string;
  username: string;
  displayName: string;
  avatar: string;
  accountCreatedAt: string | null;
  role: 'admin' | 'moderator' | 'member';
  customRoleIds: string[];
  nickname: string;
  joinedAt: string;
  mutedUntil: string | null;
  joinedVia: { kind: 'invite' | 'discover' | 'owner'; code?: string; inviterName: string | null } | null;
  lastMessageAt: string | null;
  isOwner: boolean;
}
export type MemberSort = 'role' | 'newest' | 'oldest' | 'name';

export interface SafetySettings {
  requireVerifiedEmail: boolean;
  minAccountAgeMinutes: number;
  minMemberAgeMinutes: number;
  raidProtection: boolean;
  raidJoinsPerMinute: number;
  raidPauseMinutes: number;
  joinsPausedUntil?: string | null;
}

export interface Insights {
  days: number;
  timeZone: string;
  today: string;
  summary: { members: number; joined: number; messages: number; activeMembers: number };
  members: { day: string; joins: number; total: number }[];
  activity: { day: string; messages: number; activeMembers: number }[];
  topChannels: { channelId: string; name: string; isThread: boolean; messages: number }[];
  hours: number[][];
}

/** Member management (staff), safety settings and insights. */
export const staffApi = {
  listMembers: async (
    serverId: string,
    params: { q?: string; role?: string; sort?: MemberSort; offset?: number }
  ): Promise<{ total: number; offset: number; hasMore: boolean; members: ManagedMember[] }> =>
    (await apiClient.get(`/servers/${serverId}/members/manage`, { params })).data,
  bulk: async (
    serverId: string,
    body: { action: 'kick' | 'add_role' | 'remove_role'; userIds: string[]; roleId?: string }
  ): Promise<{ done: number; skipped: number }> =>
    (await apiClient.post(`/servers/${serverId}/members/bulk`, body)).data,
  prune: async (
    serverId: string,
    days: number,
    dryRun: boolean
  ): Promise<{ count?: number; sample?: string[]; removed?: number }> =>
    (await apiClient.post(`/servers/${serverId}/members/prune`, { days, dryRun })).data,
  updateSafety: async (serverId: string, s: Omit<SafetySettings, 'joinsPausedUntil'>): Promise<SafetySettings> =>
    (await apiClient.put(`/servers/${serverId}/safety`, s)).data.safety,
  pauseJoins: async (serverId: string, minutes: number): Promise<{ joinsPausedUntil: string | null }> =>
    (await apiClient.post(`/servers/${serverId}/safety/pause`, { minutes })).data,
  insights: async (serverId: string, days: number): Promise<Insights> =>
    (
      await apiClient.get(`/servers/${serverId}/insights`, {
        params: { days, tz: Intl.DateTimeFormat().resolvedOptions().timeZone },
      })
    ).data,
};

export interface WebhookInfo {
  _id: string;
  name: string;
  avatar: string;
  channelId: string;
  uses: number;
  lastUsedAt: string | null;
  createdAt: string;
  /** Only right after creating or resetting it */
  url?: string;
}

export interface TemplatePreview {
  roles: { name: string; color: string }[];
  categories: { name: string; emoji: string; channels: { name: string; type: 'text' | 'voice' }[] }[];
  loose: { name: string; type: 'text' | 'voice' }[];
  counts: { text: number; voice: number; roles: number };
}
export interface TemplateInfo {
  code: string;
  name: string;
  description: string;
  uses: number;
  syncedAt: string;
  preview: TemplatePreview;
  creatorName?: string;
}

/** Webhooks, server templates and the data download. */
export const toolsApi = {
  webhooks: async (serverId: string): Promise<WebhookInfo[]> =>
    (await apiClient.get(`/servers/${serverId}/webhooks`)).data.webhooks,
  createWebhook: async (serverId: string, name: string, channelId: string): Promise<WebhookInfo> =>
    (await apiClient.post(`/servers/${serverId}/webhooks`, { name, channelId })).data.webhook,
  updateWebhook: async (
    id: string,
    patch: { name?: string; channelId?: string; avatar?: string; resetToken?: boolean }
  ): Promise<WebhookInfo> => (await apiClient.patch(`/webhooks/${id}`, patch)).data.webhook,
  deleteWebhook: async (id: string): Promise<void> => void (await apiClient.delete(`/webhooks/${id}`)),

  serverTemplate: async (serverId: string): Promise<TemplateInfo | null> =>
    (await apiClient.get(`/servers/${serverId}/template`)).data.template,
  saveTemplate: async (serverId: string, name: string, description: string): Promise<TemplateInfo> =>
    (await apiClient.put(`/servers/${serverId}/template`, { name, description })).data.template,
  deleteTemplate: async (serverId: string): Promise<void> =>
    void (await apiClient.delete(`/servers/${serverId}/template`)),
  previewTemplate: async (code: string): Promise<TemplateInfo> =>
    (await apiClient.get(`/templates/${encodeURIComponent(code)}`)).data.template,

  /** Everything Camp keeps about me, as a file download */
  exportMyData: async (): Promise<{ blob: Blob; filename: string }> => {
    const res = await apiClient.get('/users/me/export', { responseType: 'blob' });
    const cd = String(res.headers['content-disposition'] ?? '');
    const filename = /filename="([^"]+)"/.exec(cd)?.[1] ?? 'camp-data.json';
    return { blob: res.data as Blob, filename };
  },
};
