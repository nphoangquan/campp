import apiClient from './client';

export interface ServerEvent {
  _id: string;
  serverId: string;
  title: string;
  description: string;
  channelId: { _id: string; name: string } | null;
  place: string;
  startsAt: string;
  endsAt: string | null;
  createdBy: { _id: string; displayName: string; username: string; avatar?: string };
  interestedCount: number;
  meInterested: boolean;
}

export interface EventInput {
  title: string;
  description?: string;
  channelId?: string | null;
  place?: string;
  startsAt: string;
  endsAt?: string | null;
}

/** An event without an end time counts as running for two hours (matches the server). */
export const DEFAULT_LENGTH_MS = 2 * 3600 * 1000;
export const eventEnd = (e: ServerEvent) =>
  e.endsAt ? new Date(e.endsAt).getTime() : new Date(e.startsAt).getTime() + DEFAULT_LENGTH_MS;
export const isLive = (e: ServerEvent, now = Date.now()) => new Date(e.startsAt).getTime() <= now && now < eventEnd(e);

/** Window event that opens the server's events list (e.g. from a "starting now" toast). */
export const OPEN_EVENTS_EVENT = 'camp:open-events';

export const eventApi = {
  list: async (serverId: string): Promise<{ events: ServerEvent[] }> =>
    (await apiClient.get(`/servers/${serverId}/events`)).data,
  create: async (serverId: string, data: EventInput): Promise<{ event: ServerEvent }> =>
    (await apiClient.post(`/servers/${serverId}/events`, data)).data,
  update: async (id: string, data: EventInput): Promise<void> => {
    await apiClient.patch(`/events/${id}`, data);
  },
  cancel: async (id: string): Promise<void> => {
    await apiClient.delete(`/events/${id}`);
  },
  setInterest: async (id: string, on: boolean): Promise<{ interestedCount: number; meInterested: boolean }> =>
    (await (on ? apiClient.put(`/events/${id}/interest`) : apiClient.delete(`/events/${id}/interest`))).data,
};
