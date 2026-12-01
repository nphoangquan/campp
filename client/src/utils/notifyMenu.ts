import { toast } from 'sonner';
import { Bell } from '../components/ui/icons';
import type { MenuEntry, MenuItem } from '../components/ui/CampMenu';
import { userApi } from '../services/api/user.api';
import { useAuthStore } from '../stores/useAuthStore';
import type { NotifyLevel } from '../types';

const LABEL: Record<NotifyLevel, string> = { all: 'All messages', mentions: 'Only mentions', nothing: 'Nothing' };

/** The level a server is set to for me (a muted server is "nothing"). */
export function serverLevel(serverId: string): NotifyLevel {
  const u = useAuthStore.getState().user;
  if (u?.mutedServers?.includes(serverId)) return 'nothing';
  return u?.notificationPrefs?.servers?.find((s) => s.serverId === serverId)?.level ?? 'mentions';
}

async function save(patch: Parameters<typeof userApi.updateNotificationPrefs>[0], done: string) {
  try {
    const r = await userApi.updateNotificationPrefs(patch);
    const u = useAuthStore.getState().user;
    if (u)
      useAuthStore.getState().setUser({ ...u, notificationPrefs: r.notificationPrefs, mutedServers: r.mutedServers });
    toast.success(done);
  } catch {
    toast.error("Couldn't change that. Try again.");
  }
}

/** "Notifications ›" for a server's menu: All / Only mentions / Nothing. */
export function serverNotifyItem(serverId: string, name: string): MenuItem {
  const current = serverLevel(serverId);
  return {
    label: 'Notifications',
    icon: Bell,
    hint: LABEL[current],
    submenu: (['all', 'mentions', 'nothing'] as NotifyLevel[]).map((level) => ({
      label: LABEL[level],
      checked: current === level,
      onSelect: () => void save({ server: { serverId, level } }, `${name}: ${LABEL[level].toLowerCase()}`),
    })),
  };
}

/** "Notifications ›" for a channel: follow the server, or its own level. */
export function channelNotifyItem(channelId: string, serverId: string, name: string): MenuItem {
  const own = useAuthStore.getState().user?.notificationPrefs?.channels?.find((c) => c.channelId === channelId)?.level;
  const entries: MenuEntry[] = [
    {
      label: `Like the server (${LABEL[serverLevel(serverId)].toLowerCase()})`,
      checked: !own,
      onSelect: () => void save({ channel: { channelId, level: 'default' } }, `#${name} follows the server`),
    },
    'separator',
    ...(['all', 'mentions', 'nothing'] as NotifyLevel[]).map((level) => ({
      label: LABEL[level],
      checked: own === level,
      onSelect: () => void save({ channel: { channelId, level } }, `#${name}: ${LABEL[level].toLowerCase()}`),
    })),
  ];
  return { label: 'Notifications', icon: Bell, hint: own ? LABEL[own] : undefined, submenu: entries };
}
