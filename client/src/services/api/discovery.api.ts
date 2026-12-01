import apiClient from './client';
import type { ServerData } from '../../types';

export interface DiscoveryCard {
  _id: string;
  name: string;
  description: string;
  icon: string;
  banner: string;
  category: string;
  tags: string[];
  memberCount: number;
  onlineCount: number;
  joined: boolean;
  /** Why it's recommended ("2 friends are here", "Active this week"…) */
  reasons?: string[];
}

export const DISCOVERY_CATEGORIES: { id: string; label: string }[] = [
  { id: 'gaming', label: 'Gaming' },
  { id: 'music', label: 'Music' },
  { id: 'education', label: 'Education' },
  { id: 'science-tech', label: 'Science & tech' },
  { id: 'entertainment', label: 'Entertainment' },
  { id: 'art-creative', label: 'Art & creative' },
  { id: 'sports', label: 'Sports' },
  { id: 'community', label: 'Community' },
  { id: 'other', label: 'Other' },
];
export const categoryLabel = (id: string) => DISCOVERY_CATEGORIES.find((c) => c.id === id)?.label ?? 'Other';

export const discoveryApi = {
  recommended: async (): Promise<{ servers: DiscoveryCard[] }> => (await apiClient.get('/discover/recommended')).data,
  browse: async (params: {
    q?: string;
    category?: string;
    sort?: 'popular' | 'new';
    page?: number;
  }): Promise<{ servers: DiscoveryCard[]; hasMore: boolean }> => (await apiClient.get('/discover', { params })).data,
  join: async (serverId: string): Promise<{ server: ServerData; alreadyMember: boolean }> =>
    (await apiClient.post(`/discover/${serverId}/join`)).data,
};
