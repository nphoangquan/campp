import apiClient from './client';
import type { User } from '../../types';

import type { NotificationPrefs, NotifyLevel } from '../../types';
export const userApi = {
  updateProfile: async (data: {
    username?: string;
    displayName?: string;
    avatar?: string;
    banner?: string;
    activityStatus?: string;
  }): Promise<{ user: User }> => {
    const res = await apiClient.put<{ user: User }>('/users/me', data);
    return res.data;
  },

  updatePassword: async (data: { currentPassword: string; newPassword: string }): Promise<{ message: string }> => {
    const res = await apiClient.put<{ message: string }>('/users/me/password', data);
    return res.data;
  },

  getMutedServers: async (): Promise<{ mutedServers: string[] }> => {
    const res = await apiClient.get<{ mutedServers: string[] }>('/users/me/muted-servers');
    return res.data;
  },

  toggleMuteServer: async (serverId: string): Promise<{ muted: boolean; mutedServers: string[] }> => {
    const res = await apiClient.patch<{ muted: boolean; mutedServers: string[] }>(
      `/users/me/muted-servers/${serverId}`
    );
    return res.data;
  },

  /** Levels per server / channel, keywords, quiet hours (send only what changes) */
  updateNotificationPrefs: async (data: {
    server?: { serverId: string; level?: NotifyLevel; suppressEveryone?: boolean };
    channel?: { channelId: string; level: NotifyLevel | 'default' };
    keywords?: string[];
    quietHours?: NotificationPrefs['quietHours'];
  }): Promise<{ notificationPrefs: NotificationPrefs; mutedServers: string[] }> => {
    const res = await apiClient.patch('/users/me/notification-prefs', data);
    return res.data;
  },

  updatePrivacySettings: async (data: {
    allowDMs?: boolean;
    allowFriendRequests?: 'everyone' | 'friends_of_friends' | 'none';
  }): Promise<{ allowDMs: boolean; allowFriendRequests: string }> => {
    const res = await apiClient.patch<{ allowDMs: boolean; allowFriendRequests: string }>('/users/me/privacy', data);
    return res.data;
  },

  updateNotificationSettings: async (data: {
    notificationSound?: boolean;
    desktopNotifications?: boolean;
  }): Promise<{ notificationSound: boolean; desktopNotifications: boolean }> => {
    const res = await apiClient.patch<{ notificationSound: boolean; desktopNotifications: boolean }>(
      '/users/me/notifications',
      data
    );
    return res.data;
  },
  /** Whether the current Terms/Privacy version was agreed to (TermsGate) */
  /** What a profile card shows about someone beyond their name (Camp Plus for now). */
  badges: async (userId: string): Promise<{ plus: boolean }> => {
    const res = await apiClient.get<{ plus: boolean }>(`/users/${userId}/badges`);
    return res.data;
  },
  termsStatus: async (): Promise<{ version: string; accepted: boolean }> => {
    const res = await apiClient.get<{ version: string; accepted: boolean }>('/users/me/terms');
    return res.data;
  },
  acceptTerms: async (version: string): Promise<{ version: string; accepted: boolean }> => {
    const res = await apiClient.post<{ version: string; accepted: boolean }>('/users/me/terms', { version });
    return res.data;
  },
};
