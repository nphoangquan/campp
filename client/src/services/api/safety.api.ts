import apiClient from './client';
import { useAuthStore } from '../../stores/useAuthStore';

export type ReportReason = 'spam' | 'harassment' | 'hate' | 'nsfw' | 'violence' | 'other';
export type ReportStatus = 'open' | 'resolved' | 'dismissed';

type Person = { _id: string; username: string; displayName: string; avatar?: string };

export interface ReportItem {
  _id: string;
  messageId: string;
  channelId: { _id: string; name: string } | string;
  reporterId: Person;
  targetUserId: Person;
  reason: ReportReason;
  details: string;
  snapshot: string;
  status: ReportStatus;
  handledBy: Person | null;
  handledAt: string | null;
  createdAt: string;
}

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  spam: 'Spam or scam',
  harassment: 'Harassment or bullying',
  hate: 'Hate speech',
  nsfw: 'Sexual or graphic content',
  violence: 'Threats or violence',
  other: 'Something else',
};

/** Blocking (yours alone) and reporting (to a server's moderators). */
export const safetyApi = {
  getBlocked: async (): Promise<{ blocked: Person[] }> => (await apiClient.get('/users/me/blocks')).data,

  /** Blocks and records it on the signed-in user, so their messages hide at once. */
  block: async (userId: string): Promise<void> => {
    await apiClient.put(`/users/me/blocks/${userId}`);
    const { user, setUser } = useAuthStore.getState();
    if (user) setUser({ ...user, blockedUsers: [...new Set([...(user.blockedUsers ?? []), userId])] });
  },

  unblock: async (userId: string): Promise<void> => {
    await apiClient.delete(`/users/me/blocks/${userId}`);
    const { user, setUser } = useAuthStore.getState();
    if (user) setUser({ ...user, blockedUsers: (user.blockedUsers ?? []).filter((id) => id !== userId) });
  },

  report: async (messageId: string, reason: ReportReason, details?: string): Promise<void> => {
    await apiClient.post('/reports', { messageId, reason, details });
  },

  listReports: async (
    serverId: string,
    status: ReportStatus,
    before?: string
  ): Promise<{ reports: ReportItem[]; hasMore: boolean; openCount: number }> =>
    (await apiClient.get(`/servers/${serverId}/reports`, { params: { status, ...(before ? { before } : {}) } })).data,

  openCount: async (serverId: string): Promise<number> =>
    (await apiClient.get(`/servers/${serverId}/reports/open-count`)).data.count ?? 0,

  closeReport: async (reportId: string, status: 'resolved' | 'dismissed'): Promise<void> => {
    await apiClient.patch(`/reports/${reportId}`, { status });
  },
};
