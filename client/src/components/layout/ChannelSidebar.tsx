import { lazy, Suspense, useState, useEffect, useRef } from 'react';
import SidebarResizer, { useSidebarWidth } from './SidebarResizer';
import { isPictureValue } from '../../utils/picture';
import { matches } from '../../utils/keybinds';
import { MARK_SERVER_READ_EVENT } from './hotkeyEvents';
import { channelNotifyItem } from '../../utils/notifyMenu';
import { createPortal } from 'react-dom';
import Select from '../ui/controls/Select';
import {
  Hash,
  Volume2,
  Plus,
  ChevronDown,
  ChevronRight,
  Settings,
  X,
  Trash2,
  Edit2,
  UserPlus,
  DoorOpen,
  Bell,
  MoreHorizontal,
  Lock,
  ArrowUp,
  ArrowDown,
  Pencil,
  Calendar,
  CheckCheck,
  Link2,
  Folder,
  Fingerprint,
  CollapseAll,
  ExpandAll,
  Eye,
} from '../ui/icons';
import { useAuthStore } from '../../stores/useAuthStore';
import { useServerStore } from '../../stores/useServerStore';
import { usePermissions } from '../../hooks/usePermissions';
import { useVoiceFace } from '../../hooks/useVoiceFace';
import ChannelPermissionsDialog, { isPrivateChannel, useEveryoneRoleId } from './ChannelPermissionsDialog';
import { useChannelReorder } from './useChannelReorder';
import NicknameDialog from './NicknameDialog';
import InviteDialog from './InviteDialog';
import { useUIStore } from '../../stores/useUIStore';
import { useVoiceStore } from '../../stores/useVoiceStore';
import { serverApi } from '../../services/api/server.api';
import { userApi } from '../../services/api/user.api';
import { getSocket } from '../../services/socket/socketService';
import { joinVoiceChannel } from '../../services/voice/webrtcService';
import { toast } from 'sonner';
import VoiceUserMenu, { type VoiceUserMenuTarget } from '../voice/VoiceUserMenu';
import type { Channel, Category } from '../../types';
import { Permissions } from '../../types';

interface Props {
  /** A server is being opened and its channels aren't known yet. */
  openingServer?: boolean;
  onLogout: () => void;
  onClose?: () => void;
  onChannelSelect?: () => void;
  onReopenVoicePanel?: () => void;
  /** The call view (full or docked) is on screen, so the sidebar strip drops its Leave button. */
  callVisible?: boolean;
  /** Phones: fill the width next to the server rail. */
  fill?: boolean;
}

import { avatarStyle, nameStyle } from '../../utils/identity';
import UserBar from './UserBar';
import EventsDialog from './EventsDialog';
import { useServerEvents } from '../../hooks/useServerEvents';
import { isLive, OPEN_EVENTS_EVENT } from '../../services/api/event.api';
import CategoryDialog from './CategoryDialog';
import { AnyEmoji } from '../emoji/Emoji';
import { copyText, openContextMenu, openMenuAt, type MenuSpec } from '../ui/CampMenu';
import { safetyApi } from '../../services/api/safety.api';
import type { Page as SettingsPage } from './ServerSettings';

// settings open rarely: loaded on first use
const ServerSettings = lazy(() => import('./ServerSettings'));
const UserSettings = lazy(() => import('./UserSettings'));

const SLOW_MODE_OPTIONS: [number, string][] = [
  [0, 'Off'],
  [5, '5 seconds'],
  [10, '10 seconds'],
  [15, '15 seconds'],
  [30, '30 seconds'],
  [60, '1 minute'],
  [120, '2 minutes'],
  [300, '5 minutes'],
  [600, '10 minutes'],
  [900, '15 minutes'],
  [1800, '30 minutes'],
  [3600, '1 hour'],
  [7200, '2 hours'],
  [21600, '6 hours'],
];

/** Window events the server rail's menu uses to reach this sidebar's dialogs. */
export const OPEN_SERVER_SETTINGS_EVENT = 'camp:open-server-settings';
export const LEAVE_SERVER_EVENT = 'camp:leave-server';

export default function ChannelSidebar({
  openingServer,
  onLogout,
  onClose,
  onChannelSelect,
  onReopenVoicePanel,
  callVisible = false,
  fill = false,
}: Props) {
  const serverCount = useServerStore((st) => st.servers.length);
  const user = useAuthStore((s) => s.user);
  const {
    currentServer,
    categories,
    uncategorizedChannels,
    currentChannel,
    setCurrentChannel,
    setChannelData,
    unreadCounts,
  } = useServerStore();
  const { voiceStates, channelId: voiceChannelId, speakingUsers } = useVoiceStore();
  // Collapsed categories and the "unread only" filter are remembered per server, per browser
  const collapseKey = `camp-collapsed:${currentServer?._id}`;
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set());
  const [unreadOnly, setUnreadOnly] = useState(false);
  useEffect(() => {
    if (!currentServer?._id) return;
    try {
      setCollapsedCategories(new Set(JSON.parse(localStorage.getItem(`camp-collapsed:${currentServer._id}`) || '[]')));
    } catch {
      setCollapsedCategories(new Set());
    }
    setUnreadOnly(localStorage.getItem(`camp-unread-only:${currentServer._id}`) === '1');
  }, [currentServer?._id]);
  const saveCollapsed = (next: Set<string>) => {
    if (currentServer?._id) localStorage.setItem(collapseKey, JSON.stringify([...next]));
    return next;
  };
  const toggleUnreadOnly = () =>
    setUnreadOnly((v) => {
      if (currentServer?._id) localStorage.setItem(`camp-unread-only:${currentServer._id}`, v ? '0' : '1');
      return !v;
    });
  const [categoryDialog, setCategoryDialog] = useState<{ editing: Category | null } | null>(null);
  const [catPermTarget, setCatPermTarget] = useState<Category | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const showUserSettings = useUIStore((s) => s.showUserSettings);
  const sidebarWidth = useSidebarWidth((s) => s.width);
  const setShowUserSettings = useUIStore((s) => s.setShowUserSettings);

  // Create channel modal
  const [showCreateChannel, setShowCreateChannel] = useState(false);
  const [createChannelCategoryId, setCreateChannelCategoryId] = useState<string | undefined>();
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelType, setNewChannelType] = useState<'text' | 'voice'>('text');

  // Moving between text channels with the keyboard (Settings › Keybinds), in sidebar order:
  // previous / next, or straight to the next one with unread messages.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const dir = matches(e, 'nextChannel') ? 1 : matches(e, 'prevChannel') ? -1 : 0;
      const unread = matches(e, 'nextUnread');
      if (!dir && !unread) return;
      const st = useServerStore.getState();
      const ordered = [...st.uncategorizedChannels, ...st.categories.flatMap((c) => c.channels || [])].filter(
        (c) => c.type === 'text'
      );
      if (ordered.length === 0) return;
      e.preventDefault();
      const i = ordered.findIndex((c) => c._id === st.currentChannel?._id);
      if (unread) {
        for (let k = 1; k <= ordered.length; k++) {
          const c = ordered[(Math.max(i, 0) + k) % ordered.length];
          if ((st.unreadCounts[c._id] ?? 0) > 0) return st.setCurrentChannel(c);
        }
        toast('You’re all caught up here.', { id: 'caught-up' });
        return;
      }
      const next = dir === 1 ? (i + 1) % ordered.length : (i - 1 + ordered.length) % ordered.length;
      st.setCurrentChannel(ordered[i === -1 ? 0 : next]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // "Mark this server as read" from the keyboard
  useEffect(() => {
    const onMark = () => void markRead(allChannels());
    window.addEventListener(MARK_SERVER_READ_EVENT, onMark);
    return () => window.removeEventListener(MARK_SERVER_READ_EVENT, onMark);
  });

  // Delete confirmation
  const [deleteConfirm, setDeleteConfirm] = useState<{ type: 'channel' | 'category'; id: string; name: string } | null>(
    null
  );

  // User volume context menu (for voice participants in sidebar)
  const [userVolumeMenu, setUserVolumeMenu] = useState<VoiceUserMenuTarget | null>(null);

  // Edit channel/category
  const [editTarget, setEditTarget] = useState<{
    type: 'channel' | 'category';
    id: string;
    name: string;
    topic?: string;
    slowModeSeconds?: number;
    /** voice channels only */
    userLimit?: number;
  } | null>(null);
  const [editName, setEditName] = useState('');
  const [editTopic, setEditTopic] = useState('');
  const [editSlow, setEditSlow] = useState(0);
  const [editLimit, setEditLimit] = useState(0);

  // Server header dropdown
  const [showServerMenu, setShowServerMenu] = useState(false);
  const serverMenuRef = useRef<HTMLDivElement>(null);
  const [deleteServerConfirm, setDeleteServerConfirm] = useState(false);
  const [leaveConfirm, setLeaveConfirm] = useState(false);
  const [deleteServerName, setDeleteServerName] = useState('');

  const isOwner = currentServer?.ownerId === user?._id;
  // What this person may do here, from their roles (owner and Administrator can do everything).
  const perms = usePermissions();
  const faceOf = useVoiceFace();
  // Server events: the sidebar row shows what's live or coming; the dialog lists them
  const [eventsOpen, setEventsOpen] = useState(false);
  const { events: serverEvents, reload: reloadEvents } = useServerEvents(currentServer?._id);
  const liveEvents = (serverEvents ?? []).filter((e) => isLive(e)).length;
  const upcomingEvents = (serverEvents ?? []).filter((e) => new Date(e.startsAt).getTime() > Date.now()).length;
  // The rail's menu (and report toasts) ask for Settings / Leave on a given server. The request
  // waits until that server is the open one, so it can never land on the wrong server.
  const [pendingAsk, setPendingAsk] = useState<{
    kind: 'settings' | 'leave';
    serverId: string;
    page?: SettingsPage;
  } | null>(null);
  const [settingsPage, setSettingsPage] = useState<SettingsPage | undefined>(undefined);
  useEffect(() => {
    const on = (kind: 'settings' | 'leave') => (e: Event) => {
      const d = (e as CustomEvent<{ serverId: string; page?: SettingsPage }>).detail;
      if (d?.serverId) setPendingAsk({ kind, serverId: d.serverId, page: d.page });
    };
    const settings = on('settings');
    const leave = on('leave');
    window.addEventListener(OPEN_SERVER_SETTINGS_EVENT, settings);
    window.addEventListener(LEAVE_SERVER_EVENT, leave);
    return () => {
      window.removeEventListener(OPEN_SERVER_SETTINGS_EVENT, settings);
      window.removeEventListener(LEAVE_SERVER_EVENT, leave);
    };
  }, []);
  useEffect(() => {
    if (!pendingAsk || currentServer?._id !== pendingAsk.serverId) return;
    if (pendingAsk.kind === 'settings') {
      setSettingsPage(pendingAsk.page);
      setShowSettings(true);
    } else setLeaveConfirm(true);
    setPendingAsk(null);
  }, [pendingAsk, currentServer?._id]);

  // Open reports, for people who handle them: a count on "Server settings"
  const canHandleReports = perms.canModerate || perms.can(Permissions.MANAGE_MESSAGES);
  const [openReports, setOpenReports] = useState(0);
  useEffect(() => {
    const sid = currentServer?._id;
    if (!sid || !canHandleReports) return setOpenReports(0);
    const load = () =>
      safetyApi
        .openCount(sid)
        .then(setOpenReports)
        .catch(() => {});
    load();
    const socket = getSocket();
    const onChange = (p: { serverId: string }) => p.serverId === sid && load();
    socket?.on('reportsChanged', onChange);
    return () => {
      socket?.off('reportsChanged', onChange);
    };
  }, [currentServer?._id, canHandleReports]);
  // "Starting now" toasts open the list
  useEffect(() => {
    const open = () => setEventsOpen(true);
    window.addEventListener(OPEN_EVENTS_EVENT, open);
    return () => window.removeEventListener(OPEN_EVENTS_EVENT, open);
  }, []);
  const canManageChannels = perms.canManageChannels;
  // Channel permissions need Manage Roles (Discord's "Manage Permissions"); the "⋯" menu opens for either.
  const canEditChannelPerms = perms.canManageRoles;
  // Drag-and-drop ordering of channels and categories (Move up / down in the menu for keyboards)
  const reorder = useChannelReorder(canManageChannels);
  const everyoneRoleId = useEveryoneRoleId(currentServer?._id);
  const [permTarget, setPermTarget] = useState<Channel | null>(null);
  const [nicknameOpen, setNicknameOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const canOpenSettings = perms.canManageServer || perms.canManageRoles || perms.canModerate;
  const serverMenuListRef = useRef<HTMLDivElement>(null);
  const serverMenuButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (showServerMenu) serverMenuListRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [showServerMenu]);

  // Close context menu & server menu & status menu on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (serverMenuRef.current && !serverMenuRef.current.contains(e.target as Node)) {
        setShowServerMenu(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  useEffect(() => {
    if (!currentServer) return;
    const socket = getSocket();
    if (socket) {
      socket.emit(
        'getVoiceStates',
        currentServer._id,
        (states: Record<string, { socketId: string; userId: string; muted: boolean; deafened: boolean }[]>) => {
          useVoiceStore.getState().setAllVoiceStates(states);
        }
      );
    }
  }, [currentServer?._id]);

  const toggleCategory = (catId: string) => {
    setCollapsedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(catId)) next.delete(catId);
      else next.add(catId);
      return saveCollapsed(next);
    });
  };
  const setAllCollapsed = (collapsed: boolean) =>
    setCollapsedCategories(saveCollapsed(collapsed ? new Set(categories.map((c) => c._id)) : new Set()));

  const handleSelectChannel = (channel: Channel) => {
    if (channel.type === 'text') {
      setCurrentChannel(channel);
      onChannelSelect?.();
    } else if (channel.type === 'voice') {
      handleJoinVoice(channel);
    }
  };

  const handleJoinVoice = async (channel: Channel) => {
    if (voiceChannelId === channel._id) {
      onReopenVoicePanel?.();
      return;
    }
    try {
      // no Speak here: join to listen without asking for the mic
      await joinVoiceChannel(channel._id, channel.name, channel.serverId, {
        listenOnly: !perms.inChannel(channel)(Permissions.SPEAK_VOICE),
      });
    } catch {
      toast.error("Couldn't join voice. Check your connection and try again.");
    }
  };

  const openCreateChannel = (categoryId?: string) => {
    setCreateChannelCategoryId(categoryId);
    setNewChannelName('');
    setNewChannelType('text');
    setShowCreateChannel(true);
  };

  const handleCreateChannel = async () => {
    if (!newChannelName.trim() || !currentServer) return;
    try {
      await serverApi.createChannel(currentServer._id, {
        name: newChannelName.trim().toLowerCase().replace(/\s+/g, '-'),
        type: newChannelType,
        categoryId: createChannelCategoryId,
      });
      const { categories: cats, uncategorized } = await serverApi.getChannels(currentServer._id);
      setChannelData(cats, uncategorized);
      setShowCreateChannel(false);
      setNewChannelName('');
      toast.success(`#${newChannelName.trim()} is ready`);
    } catch {
      toast.error("Couldn't create the channel. Names can't repeat in one server; try another.");
    }
  };

  // ===== Camp menus (right-click, and the "⋯" buttons) =====
  const unreadOf = (ids: string[]) => ids.filter((id) => (unreadCounts[id] ?? 0) > 0);
  const markRead = async (channels: Channel[]) => {
    const ids = unreadOf(channels.filter((c) => c.type === 'text').map((c) => c._id));
    if (!ids.length) return;
    useServerStore.setState((st) => {
      const next = { ...st.unreadCounts };
      for (const id of ids) delete next[id];
      return { unreadCounts: next };
    });
    await Promise.all(ids.map((id) => serverApi.markChannelRead(id).catch(() => undefined)));
    toast.success(ids.length === 1 ? 'Marked as read' : `Marked ${ids.length} channels as read`);
  };
  const allChannels = () => [...uncategorizedChannels, ...categories.flatMap((c) => c.channels)];
  const channelLink = (ch: Channel) => `${window.location.origin}/channels/${ch.serverId}/${ch._id}`;

  const moveToCategory = async (ch: Channel, targetId: string | null) => {
    if (!currentServer) return;
    const target = targetId ? categories.find((c) => c._id === targetId) : null;
    const order = [
      ...(target ? target.channels : uncategorizedChannels).map((c) => c._id).filter((id) => id !== ch._id),
      ch._id,
    ];
    try {
      await serverApi.reorderChannels(currentServer._id, targetId, order);
      await refreshChannels();
      toast.success(`Moved ${ch.type === 'voice' ? '' : '#'}${ch.name} to ${target ? target.name : 'no category'}`);
    } catch {
      toast.error("Couldn't move the channel. Try again.");
    }
  };

  const channelMenu = (ch: Channel, categoryId: string | null): MenuSpec => {
    const isVoice = ch.type === 'voice';
    const unread = !isVoice && (unreadCounts[ch._id] ?? 0) > 0;
    const parent = categories.find((c) => c._id === categoryId) ?? null;
    const Icon = isVoice ? Volume2 : Hash;
    return {
      target: {
        title: ch.name,
        subtitle: `${isVoice ? 'Voice channel' : 'Text channel'}${parent ? ` in ${parent.name}` : ''}${isPrivateChannel(ch, everyoneRoleId) ? ' · private' : ''}`,
        visual: (
          <span className="w-8 h-8 rounded-lg bg-surface flex items-center justify-center text-fg-2">
            <Icon className="w-4 h-4" />
          </span>
        ),
      },
      quick: [
        !isVoice && { label: 'Mark as read', icon: CheckCheck, onSelect: () => markRead([ch]) },
        { label: 'Copy link', icon: Link2, onSelect: () => copyText(channelLink(ch), 'Channel link') },
        { label: 'Invite people', icon: UserPlus, onSelect: () => setInviteOpen(true) },
        canManageChannels && { label: 'Edit channel', icon: Settings, onSelect: () => openEditChannel(ch) },
      ].filter(Boolean) as MenuSpec['quick'],
      items: [
        isVoice
          ? {
              label: voiceChannelId === ch._id ? 'Open the call' : 'Join voice',
              icon: Volume2,
              onSelect: () => handleJoinVoice(ch),
            }
          : { label: 'Mark as read', icon: CheckCheck, disabled: !unread, onSelect: () => markRead([ch]) },
        { label: 'Copy link', icon: Link2, onSelect: () => copyText(channelLink(ch), 'Channel link') },
        !isVoice && channelNotifyItem(ch._id, ch.serverId, ch.name),
        'separator',
        canManageChannels && { label: 'Edit channel', icon: Edit2, onSelect: () => openEditChannel(ch) },
        canEditChannelPerms && { label: 'Permissions', icon: Lock, onSelect: () => setPermTarget(ch) },
        canManageChannels && {
          label: 'Move',
          icon: ArrowUp,
          submenu: [
            { label: 'Up', icon: ArrowUp, onSelect: () => reorder.moveChannelBy(ch._id, -1) },
            { label: 'Down', icon: ArrowDown, onSelect: () => reorder.moveChannelBy(ch._id, 1) },
            'separator',
            { section: 'To category' },
            ...categories
              .filter((c) => c._id !== categoryId)
              .map((c) => ({ label: c.name, icon: Folder, onSelect: () => moveToCategory(ch, c._id) })),
            categoryId ? { label: 'No category', icon: Hash, onSelect: () => moveToCategory(ch, null) } : null,
          ],
        },
        'separator',
        canManageChannels && {
          label: 'Delete channel',
          icon: Trash2,
          danger: true,
          onSelect: () => setDeleteConfirm({ type: 'channel', id: ch._id, name: ch.name }),
        },
        { label: 'Copy channel ID', icon: Fingerprint, dev: true, onSelect: () => copyText(ch._id, 'Channel ID') },
      ],
    };
  };

  const categoryMenu = (cat: Category): MenuSpec => {
    const collapsed = collapsedCategories.has(cat._id);
    const anyUnread = unreadOf(cat.channels.map((c) => c._id)).length > 0;
    const priv = isPrivateChannel(cat as unknown as Channel, everyoneRoleId);
    return {
      target: {
        title: cat.name,
        subtitle: `${cat.channels.length} ${cat.channels.length === 1 ? 'channel' : 'channels'}${priv ? ' · private' : ''}`,
        visual: (
          <span className="w-8 h-8 rounded-lg bg-surface flex items-center justify-center text-fg-2">
            {cat.emoji ? <AnyEmoji value={cat.emoji} className="w-[18px] h-[18px]" /> : <Folder className="w-4 h-4" />}
          </span>
        ),
      },
      quick: [
        { label: 'Mark as read', icon: CheckCheck, onSelect: () => markRead(cat.channels) },
        {
          label: collapsed ? 'Expand' : 'Collapse',
          icon: collapsed ? ExpandAll : CollapseAll,
          onSelect: () => toggleCategory(cat._id),
        },
        canManageChannels && { label: 'Create channel', icon: Plus, onSelect: () => openCreateChannel(cat._id) },
      ].filter(Boolean) as MenuSpec['quick'],
      items: [
        {
          label: 'Mark category as read',
          icon: CheckCheck,
          disabled: !anyUnread,
          onSelect: () => markRead(cat.channels),
        },
        {
          label: collapsed ? 'Expand category' : 'Collapse category',
          icon: collapsed ? ExpandAll : CollapseAll,
          onSelect: () => toggleCategory(cat._id),
        },
        { label: 'Collapse all', icon: CollapseAll, onSelect: () => setAllCollapsed(true) },
        { label: 'Expand all', icon: ExpandAll, onSelect: () => setAllCollapsed(false) },
        'separator',
        canManageChannels && { label: 'Create channel', icon: Plus, onSelect: () => openCreateChannel(cat._id) },
        canManageChannels && {
          label: 'Edit category',
          icon: Edit2,
          onSelect: () => setCategoryDialog({ editing: cat }),
        },
        canEditChannelPerms && { label: 'Permissions', icon: Lock, onSelect: () => setCatPermTarget(cat) },
        'separator',
        canManageChannels && {
          label: 'Delete category',
          icon: Trash2,
          danger: true,
          onSelect: () => setDeleteConfirm({ type: 'category', id: cat._id, name: cat.name }),
        },
        { label: 'Copy category ID', icon: Fingerprint, dev: true, onSelect: () => copyText(cat._id, 'Category ID') },
      ],
    };
  };

  /** Right-click on empty space in the channel list */
  const listMenu = (): MenuSpec => ({
    items: [
      { label: 'Unread channels only', icon: Eye, checked: unreadOnly, onSelect: toggleUnreadOnly },
      {
        label: 'Mark server as read',
        icon: CheckCheck,
        disabled: !unreadOf(allChannels().map((c) => c._id)).length,
        onSelect: () => markRead(allChannels()),
      },
      {
        label: 'Collapse all categories',
        icon: CollapseAll,
        disabled: !categories.length,
        onSelect: () => setAllCollapsed(true),
      },
      {
        label: 'Expand all categories',
        icon: ExpandAll,
        disabled: !collapsedCategories.size,
        onSelect: () => setAllCollapsed(false),
      },
      'separator',
      canManageChannels && { label: 'Create channel', icon: Plus, onSelect: () => openCreateChannel() },
      canManageChannels && {
        label: 'Create category',
        icon: Folder,
        onSelect: () => setCategoryDialog({ editing: null }),
      },
      { label: 'Invite people', icon: UserPlus, onSelect: () => setInviteOpen(true) },
    ],
  });

  const openEditChannel = (ch: Channel) => {
    setEditTarget({
      type: 'channel',
      id: ch._id,
      name: ch.name,
      topic: ch.topic,
      slowModeSeconds: ch.slowModeSeconds ?? 0,
      userLimit: ch.type === 'voice' ? (ch.userLimit ?? 0) : undefined,
    });
    setEditName(ch.name);
    setEditTopic(ch.topic || '');
    setEditSlow(ch.slowModeSeconds ?? 0);
    setEditLimit(ch.userLimit ?? 0);
  };

  const refreshChannels = async () => {
    if (!currentServer) return;
    const { categories: cats, uncategorized } = await serverApi.getChannels(currentServer._id);
    setChannelData(cats, uncategorized);
  };

  const handleDeleteChannel = async () => {
    if (!deleteConfirm || deleteConfirm.type !== 'channel') return;
    try {
      await serverApi.deleteChannel(deleteConfirm.id);
      if (currentChannel?._id === deleteConfirm.id) setCurrentChannel(null as any);
      await refreshChannels();
      toast.success(`#${deleteConfirm.name} deleted`);
    } catch {
      toast.error("Couldn't delete the channel. Try again.");
    }
    setDeleteConfirm(null);
  };

  const handleDeleteCategory = async () => {
    if (!deleteConfirm || deleteConfirm.type !== 'category') return;
    try {
      await serverApi.deleteCategory(deleteConfirm.id);
      await refreshChannels();
      toast.success(`Category "${deleteConfirm.name}" deleted`);
    } catch {
      toast.error("Couldn't delete the category. Try again.");
    }
    setDeleteConfirm(null);
  };

  const handleEditChannel = async () => {
    if (!editTarget || editTarget.type !== 'channel' || !editName.trim()) return;
    try {
      await serverApi.updateChannel(editTarget.id, {
        name: editName.trim().toLowerCase().replace(/\s+/g, '-'),
        topic: editTopic.trim() || undefined,
        slowModeSeconds: editSlow,
        ...(editTarget.userLimit !== undefined ? { userLimit: editLimit } : {}),
      });
      await refreshChannels();
      toast.success('Channel saved');
    } catch {
      toast.error("Couldn't save the channel. Try again.");
    }
    setEditTarget(null);
  };

  const handleDeleteServer = async () => {
    if (!currentServer || deleteServerName !== currentServer.name) return;
    try {
      await serverApi.deleteServer(currentServer._id);
      useServerStore.getState().removeServer(currentServer._id);
      setDeleteServerConfirm(false);
      setDeleteServerName('');
      toast.success('Server deleted');
    } catch {
      toast.error("Couldn't delete the server. Try again.");
    }
  };

  const getVoiceParticipants = (channelId: string) => {
    const users = voiceStates[channelId] || [];
    return users.map((vu) => ({ ...vu, ...faceOf(vu, currentServer?._id) }));
  };

  const shown = (c: Channel) =>
    // previewing as a role: only what that role can see
    (!perms.previewing || perms.inChannel(c)(Permissions.READ_MESSAGES)) &&
    (!unreadOnly ||
      c._id === currentChannel?._id ||
      c._id === voiceChannelId ||
      (c.type === 'text' ? (unreadCounts[c._id] ?? 0) > 0 : (voiceStates[c._id]?.length ?? 0) > 0));

  const renderChannel = (channel: Channel, categoryId: string | null) => {
    const isVoice = channel.type === 'voice';
    const voiceParticipants = isVoice ? getVoiceParticipants(channel._id) : [];
    const isInThisVoice = voiceChannelId === channel._id;
    const isPrivate = isPrivateChannel(channel, everyoneRoleId);
    const ChIcon = isVoice ? Volume2 : Hash;

    return (
      <div key={channel._id}>
        <div
          {...reorder.channelDnd(channel, categoryId)}
          onContextMenu={(e) => openContextMenu(e, channelMenu(channel, categoryId))}
          className={`relative w-full flex items-center rounded-lg transition-colors duration-150 group/ch ${reorder.hintClass(channel._id)} ${
            isVoice
              ? isInThisVoice
                ? 'bg-raised text-fg font-medium'
                : 'text-fg-3 hover:text-fg hover:bg-surface-2'
              : currentChannel?._id === channel._id
                ? 'bg-raised text-fg font-medium'
                : (unreadCounts[channel._id] ?? 0) > 0
                  ? 'text-fg font-semibold hover:bg-surface-2'
                  : 'text-fg-3 hover:text-fg hover:bg-surface-2'
          }`}
        >
          <button
            type="button"
            data-channel-row
            onClick={() => handleSelectChannel(channel)}
            aria-current={!isVoice && currentChannel?._id === channel._id ? 'page' : undefined}
            aria-label={
              isVoice
                ? `${channel.name}, ${isPrivate ? 'private ' : ''}voice channel${isInThisVoice ? ', connected' : ''}${voiceParticipants.length ? `, ${voiceParticipants.length} in voice` : ''}`
                : `${channel.name}${isPrivate ? ', private' : ''}${(unreadCounts[channel._id] ?? 0) > 0 ? `, ${unreadCounts[channel._id]} unread` : ''}`
            }
            className="flex-1 min-w-0 flex items-center gap-2 pl-2 pr-1 h-8 rounded-lg text-[14px] text-left cursor-pointer"
          >
            <span aria-hidden="true" className="relative w-4 h-4 shrink-0">
              <ChIcon className={`w-4 h-4 ${isVoice && isInThisVoice ? 'text-online' : 'opacity-70'}`} />
              {isPrivate && (
                <span
                  title="Private channel"
                  className="absolute -right-[5px] -top-[5px] w-[13px] h-[13px] rounded-full bg-surface flex items-center justify-center"
                >
                  <Lock weight="fill" className="w-[10px] h-[10px]" />
                </span>
              )}
            </span>
            <span className="truncate flex-1">{channel.name}</span>
            {isVoice && (channel.userLimit ?? 0) > 0 && (
              <span
                className="shrink-0 h-[18px] px-1.5 rounded-md bg-surface-2 text-fg-3 text-[11px] font-semibold tabular-nums flex items-center"
                aria-label={`${voiceParticipants.length} of ${channel.userLimit} people`}
              >
                {String(voiceParticipants.length).padStart(2, '0')}/{String(channel.userLimit).padStart(2, '0')}
              </span>
            )}
            {!isVoice && (unreadCounts[channel._id] ?? 0) > 0 ? (
              <span
                aria-hidden="true"
                className="shrink-0 min-w-[20px] h-[18px] rounded-full bg-unread text-[#121314] text-[11px] font-semibold tabular-nums flex items-center justify-center px-1.5"
              >
                {(unreadCounts[channel._id] ?? 0) > 99 ? '99+' : unreadCounts[channel._id]}
              </span>
            ) : null}
          </button>

          {/* Channel actions (manage channels or permissions): visible on hover or keyboard focus */}
          {
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openMenuAt(e.currentTarget as HTMLElement, channelMenu(channel, categoryId), e.shiftKey);
              }}
              aria-label={`Options for ${channel.name}`}
              aria-haspopup="menu"
              title="Channel options"
              className="w-7 h-7 mr-0.5 shrink-0 rounded-md flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface cursor-pointer opacity-0 group-hover/ch:opacity-100 focus-visible:opacity-100 group-focus-within/ch:opacity-100 transition-opacity"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
          }
        </div>

        {isVoice && voiceParticipants.length > 0 && (
          <div className="ml-6 mt-0.5 mb-1.5 pl-2 border-l border-line space-y-px">
            {voiceParticipants.map((p) => {
              return (
                <div
                  key={p.userId}
                  className="flex items-center gap-2 px-2 h-7 rounded-lg hover:bg-surface-2 transition-colors cursor-pointer"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setUserVolumeMenu({
                      userId: p.userId,
                      displayName: p.displayName,
                      channelId: channel._id,
                      x: e.clientX,
                      y: e.clientY,
                    });
                  }}
                >
                  <div className="relative">
                    <div
                      style={avatarStyle(p.userId)}
                      className={`w-5 h-5 rounded-full flex items-center justify-center overflow-hidden shrink-0 transition-shadow ${p.muted ? 'opacity-60' : ''} ${
                        // talking right now (measured by your own call, so only while you're in it)
                        speakingUsers.has(p.socketId) || speakingUsers.has(p.userId)
                          ? 'ring-2 ring-online ring-offset-1 ring-offset-[var(--surface)]'
                          : ''
                      }`}
                    >
                      {p.avatar ? (
                        <img src={p.avatar} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-2xs font-bold">{p.displayName.charAt(0).toUpperCase()}</span>
                      )}
                    </div>
                    {p.muted && (
                      <div className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 bg-mention ring-2 ring-surface rounded-full flex items-center justify-center">
                        <div className="w-1 h-px bg-white rotate-45" />
                      </div>
                    )}
                  </div>
                  <span
                    style={p.muted ? undefined : nameStyle(p.userId)}
                    className={`text-[13px] font-medium truncate ${p.muted ? 'text-fg-4' : ''}`}
                  >
                    {p.displayName}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const bannerValue = currentServer?.banner || '';
  const hasBanner = !!bannerValue;
  const isBannerImage = isPictureValue(bannerValue);

  return (
    <div
      className={`${fill ? 'flex-1 min-w-0 rounded-tl-2xl overflow-hidden' : 'shrink-0'} relative h-full bg-surface flex flex-col`}
      style={fill ? undefined : { width: sidebarWidth }}
    >
      {!fill && <SidebarResizer />}
      {hasBanner && (
        <div className="w-full h-24 shrink-0 overflow-hidden">
          {isBannerImage ? (
            <img src={bannerValue} alt="" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full" style={{ backgroundColor: bannerValue }} />
          )}
        </div>
      )}
      {/* Server header with dropdown */}
      <div ref={serverMenuRef} className="relative">
        <div className="flex items-center h-12 shadow-[0_1px_0_var(--line)]">
          {onClose && (
            <button
              onClick={onClose}
              className="lg:hidden shrink-0 w-10 h-10 -ml-1 flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 rounded-lg transition-colors"
              aria-label="Close channel list"
            >
              <X className="w-5 h-5" />
            </button>
          )}
          <button
            ref={serverMenuButtonRef}
            onClick={() => currentServer && setShowServerMenu((v) => !v)}
            aria-haspopup="menu"
            aria-expanded={showServerMenu}
            className={`flex-1 min-w-0 h-9 mx-2 px-2.5 rounded-lg flex items-center justify-between cursor-pointer transition-colors ${
              showServerMenu ? 'bg-surface-2' : 'hover:bg-surface-2'
            }`}
          >
            {currentServer ? (
              <>
                <span className="text-fg font-semibold text-[15px] tracking-[-0.01em] truncate text-left">
                  {currentServer.name}
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-fg-3 shrink-0 transition-transform ${showServerMenu ? 'rotate-180' : ''}`}
                />
              </>
            ) : (
              <span className="text-fg-3 text-sm">{!openingServer && 'Select a server'}</span>
            )}
          </button>
        </div>

        {/* Server dropdown menu */}
        {showServerMenu && currentServer && (
          <div
            ref={serverMenuListRef}
            role="menu"
            aria-label={`${currentServer.name} menu`}
            onKeyDown={(e) => {
              if (e.key === 'Escape' || e.key === 'Tab') {
                if (e.key === 'Escape') e.preventDefault();
                setShowServerMenu(false);
                if (e.key === 'Escape') serverMenuButtonRef.current?.focus();
                return;
              }
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
              e.preventDefault();
              const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
              const i = items.indexOf(document.activeElement as HTMLButtonElement);
              const next =
                e.key === 'Home'
                  ? 0
                  : e.key === 'End'
                    ? items.length - 1
                    : e.key === 'ArrowDown'
                      ? (i + 1) % items.length
                      : (i - 1 + items.length) % items.length;
              items[next]?.focus();
            }}
            className="pop absolute top-full left-2 right-2 min-w-[220px] mt-1.5 rounded-xl p-1 z-50"
          >
            <button
              onClick={() => {
                setInviteOpen(true);
                setShowServerMenu(false);
              }}
              role="menuitem"
              className="w-full rounded-lg flex items-center gap-2.5 px-2.5 h-9 text-sm font-semibold text-fg hover:bg-surface-2 cursor-pointer transition-colors"
            >
              <UserPlus className="w-4 h-4 text-link" />
              Invite people
            </button>
            <button
              onClick={async () => {
                if (!currentServer) return;
                setShowServerMenu(false);
                try {
                  const { muted, mutedServers } = await userApi.toggleMuteServer(currentServer._id);
                  const u = useAuthStore.getState().user;
                  if (u) useAuthStore.getState().setUser({ ...u, mutedServers });
                  toast.success(muted ? 'Server muted' : 'Server unmuted');
                } catch {
                  toast.error("Couldn't change notifications for this server. Try again.");
                }
              }}
              role="menuitem"
              className="w-full rounded-lg flex items-center gap-2.5 px-2.5 h-9 text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer transition-colors"
            >
              <Bell className="w-4 h-4" />
              {(user?.mutedServers ?? []).includes(currentServer._id) ? 'Unmute server' : 'Mute server'}
            </button>
            <button
              onClick={() => {
                setShowServerMenu(false);
                setNicknameOpen(true);
              }}
              role="menuitem"
              className="w-full rounded-lg flex items-center gap-2.5 px-2.5 h-9 text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer transition-colors"
            >
              <Pencil className="w-4 h-4" />
              Edit server profile
            </button>
            {(canOpenSettings || canManageChannels) && <div className="mx-2.5 my-1 h-px bg-line" />}
            {canOpenSettings && (
              <button
                onClick={() => {
                  setShowSettings(true);
                  setShowServerMenu(false);
                }}
                role="menuitem"
                className="w-full rounded-lg flex items-center gap-2.5 px-2.5 h-9 text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer transition-colors"
              >
                <Settings className="w-4 h-4" />
                Server settings
                {openReports > 0 && (
                  <span
                    title={`${openReports} open ${openReports === 1 ? 'report' : 'reports'}`}
                    className="ml-auto min-w-[18px] h-[18px] px-1 rounded-full bg-chip-red text-white text-[11px] font-bold tabular-nums flex items-center justify-center"
                  >
                    {openReports}
                  </span>
                )}
              </button>
            )}
            {canManageChannels && (
              <>
                <button
                  onClick={() => {
                    openCreateChannel();
                    setShowServerMenu(false);
                  }}
                  role="menuitem"
                  className="w-full rounded-lg flex items-center gap-2.5 px-2.5 h-9 text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  Create channel
                </button>
                <button
                  onClick={() => {
                    setCategoryDialog({ editing: null });
                    setShowServerMenu(false);
                  }}
                  role="menuitem"
                  className="w-full rounded-lg flex items-center gap-2.5 px-2.5 h-9 text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  Create category
                </button>
              </>
            )}

            {!isOwner && (
              <>
                <div className="mx-2.5 my-1 h-px bg-line" />
                <button
                  onClick={() => {
                    setShowServerMenu(false);
                    setLeaveConfirm(true);
                  }}
                  role="menuitem"
                  className="w-full rounded-lg flex items-center gap-2.5 px-2.5 h-9 text-sm text-mention hover:bg-[var(--mention-tint)] cursor-pointer transition-colors"
                >
                  <DoorOpen className="w-4 h-4" />
                  Leave server
                </button>
              </>
            )}

            {isOwner && (
              <>
                <div className="mx-2.5 my-1 h-px bg-line" />
                <button
                  onClick={() => {
                    setDeleteServerConfirm(true);
                    setShowServerMenu(false);
                  }}
                  role="menuitem"
                  className="w-full rounded-lg flex items-center gap-2.5 px-2.5 h-9 text-sm text-mention hover:bg-[var(--mention-tint)] cursor-pointer transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                  Delete server
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Channel list */}
      <div
        className="flex-1 overflow-y-auto p-2 space-y-0.5"
        onContextMenu={(e) => currentServer && openContextMenu(e, listMenu())}
      >
        {currentServer && (
          <button
            type="button"
            onClick={() => setEventsOpen(true)}
            className="w-full mb-1.5 flex items-center gap-2.5 px-2.5 h-9 rounded-lg text-sm text-fg-2 hover:text-fg hover:bg-surface-2 cursor-pointer transition-colors"
          >
            <Calendar className="w-[18px] h-[18px] text-fg-3" />
            <span className="font-medium">Events</span>
            {liveEvents > 0 ? (
              <span className="ml-auto h-5 px-1.5 rounded-full bg-online text-white text-[11px] font-bold uppercase tracking-[0.04em] flex items-center">
                Live
              </span>
            ) : upcomingEvents > 0 ? (
              <span className="ml-auto min-w-5 h-5 px-1.5 rounded-full bg-surface-2 text-fg-2 text-[11px] font-bold tabular-nums flex items-center justify-center">
                {upcomingEvents}
              </span>
            ) : null}
          </button>
        )}
        {!currentServer && !openingServer && (
          <p className="text-fg-3 text-[13px] px-2.5 py-4 leading-relaxed">
            {serverCount > 0
              ? 'Pick a server on the left to see its channels.'
              : 'No servers yet. Create one or join with an invite using the + button.'}
          </p>
        )}

        {unreadOnly && currentServer && (
          <div className="mb-1 flex items-center gap-2 px-2.5 h-8 rounded-lg bg-surface-2 text-[12px] text-fg-3">
            <Eye className="w-3.5 h-3.5 shrink-0" />
            <span className="flex-1 truncate">Showing unread channels only</span>
            <button
              type="button"
              onClick={toggleUnreadOnly}
              className="font-semibold text-fg-2 hover:text-fg cursor-pointer"
            >
              Show all
            </button>
          </div>
        )}

        {uncategorizedChannels.filter(shown).map((ch) => renderChannel(ch, null))}

        {categories.map((cat) => {
          const collapsed = collapsedCategories.has(cat._id);
          const visibleChannels = cat.channels.filter(shown);
          if ((unreadOnly || perms.previewing) && !visibleChannels.length) return null;
          // A collapsed category still says what's going on inside it
          const unreadIn = cat.channels.reduce((n, c) => n + (c.type === 'text' ? (unreadCounts[c._id] ?? 0) : 0), 0);
          const voiceIn = cat.channels.reduce(
            (n, c) => n + (c.type === 'voice' ? (voiceStates[c._id]?.length ?? 0) : 0),
            0
          );
          const keepOpen = collapsed
            ? visibleChannels.filter((c) => c._id === currentChannel?._id || c._id === voiceChannelId)
            : [];
          return (
            <div key={cat._id} className="mt-3 first:mt-0">
              {/* Category header */}
              <div
                {...reorder.categoryDnd(cat)}
                className={`flex items-center group/cat ${reorder.hintClass(cat._id)}`}
                onContextMenu={(e) => openContextMenu(e, categoryMenu(cat))}
              >
                <button
                  onClick={() => toggleCategory(cat._id)}
                  aria-expanded={!collapsedCategories.has(cat._id)}
                  className="flex items-center gap-1 flex-1 min-w-0 pt-2 pb-1 px-1 text-fg-4 hover:text-fg-2 transition-colors cursor-pointer"
                >
                  {collapsed ? (
                    <ChevronRight className="w-3 h-3 shrink-0" />
                  ) : (
                    <ChevronDown className="w-3 h-3 shrink-0" />
                  )}
                  {cat.emoji && <AnyEmoji value={cat.emoji} className="w-3.5 h-3.5 shrink-0" />}
                  <span className="text-[11px] font-semibold uppercase tracking-[0.08em] truncate">{cat.name}</span>
                  {isPrivateChannel(cat as unknown as Channel, everyoneRoleId) && (
                    <Lock weight="fill" aria-label="Private" className="w-3 h-3 shrink-0" />
                  )}
                  {collapsed && (unreadIn > 0 || voiceIn > 0) && (
                    <span className="ml-auto flex items-center gap-1 shrink-0 normal-case tracking-normal">
                      {voiceIn > 0 && (
                        <span
                          title={`${voiceIn} in voice`}
                          className="h-[18px] px-1.5 rounded-full bg-surface-2 text-fg-2 text-[11px] font-semibold tabular-nums inline-flex items-center gap-1"
                        >
                          <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-online" />
                          {voiceIn}
                        </span>
                      )}
                      {unreadIn > 0 && (
                        <span
                          title={`${unreadIn} unread`}
                          className="min-w-[20px] h-[18px] px-1.5 rounded-full bg-unread text-[#121314] text-[11px] font-semibold tabular-nums inline-flex items-center justify-center"
                        >
                          {unreadIn > 99 ? '99+' : unreadIn}
                        </span>
                      )}
                    </span>
                  )}
                </button>
                {canManageChannels && (
                  <button
                    onClick={() => openCreateChannel(cat._id)}
                    aria-label={`Create a channel in ${cat.name}`}
                    className="opacity-0 group-hover/cat:opacity-100 text-fg-3 hover:text-fg-2 cursor-pointer p-0.5 transition-all"
                    title="Create Channel"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                )}
              </div>

              {!collapsed ? (
                <div className="space-y-0.5">{visibleChannels.map((ch) => renderChannel(ch, cat._id))}</div>
              ) : (
                keepOpen.length > 0 && (
                  <div className="space-y-0.5">{keepOpen.map((ch) => renderChannel(ch, cat._id))}</div>
                )
              )}
            </div>
          );
        })}

        {/* Add category button */}
        {currentServer && canManageChannels && (
          <div className="mt-4 pt-2">
            <button
              type="button"
              onClick={() => setCategoryDialog({ editing: null })}
              className="w-full flex items-center gap-2 px-2.5 h-8 rounded-lg text-[13px] text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4" />
              Create category
            </button>
          </div>
        )}
      </div>

      <UserBar onLogout={onLogout} overRail={!fill} callVisible={callVisible} onOpenCall={onReopenVoicePanel} />

      {/* Create Channel Modal */}
      {showCreateChannel &&
        createPortal(
          <div
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 px-4"
            onClick={() => setShowCreateChannel(false)}
            onKeyDown={(e) => e.key === 'Escape' && setShowCreateChannel(false)}
          >
            <div
              className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-md max-h-[88dvh] overflow-y-auto animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6">
                <div className={`flex items-center justify-between ${createChannelCategoryId ? 'mb-0.5' : 'mb-4'}`}>
                  <h3 className="text-fg font-bold text-[18px] tracking-[-0.01em]">Create a channel</h3>
                  <button
                    onClick={() => setShowCreateChannel(false)}
                    aria-label="Close"
                    className="w-8 h-8 -mr-1.5 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {createChannelCategoryId && (
                  <p className="text-fg-3 text-xs mb-4">
                    in {categories.find((c) => c._id === createChannelCategoryId)?.name}
                  </p>
                )}

                {/* Channel Type */}
                <div className="mb-4">
                  <label className="block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5">
                    Channel type
                  </label>
                  <div role="radiogroup" aria-label="Channel type" className="space-y-2">
                    <button
                      onClick={() => setNewChannelType('text')}
                      role="radio"
                      aria-checked={newChannelType === 'text'}
                      className={`w-full flex items-center gap-3 p-3 rounded-xl cursor-pointer transition-colors ${
                        newChannelType === 'text'
                          ? 'bg-surface-2 shadow-[inset_0_0_0_2px_var(--fg)]'
                          : 'bg-surface-2 hover:bg-raised'
                      }`}
                    >
                      <div
                        className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${newChannelType === 'text' ? 'bg-fg text-bg' : 'bg-surface text-fg-2'}`}
                      >
                        <Hash className="w-5 h-5" />
                      </div>
                      <div className="text-left">
                        <p className="text-fg text-sm font-semibold">Text</p>
                        <p className="text-fg-3 text-[13px]">Messages, images, links and replies.</p>
                      </div>
                      <div
                        className={`ml-auto w-[18px] h-[18px] rounded-full shrink-0 flex items-center justify-center ${
                          newChannelType === 'text' ? 'bg-fg' : 'bg-line-strong'
                        }`}
                      >
                        {newChannelType === 'text' && <div className="w-2 h-2 rounded-full bg-bg" />}
                      </div>
                    </button>

                    <button
                      onClick={() => setNewChannelType('voice')}
                      role="radio"
                      aria-checked={newChannelType === 'voice'}
                      className={`w-full flex items-center gap-3 p-3 rounded-xl cursor-pointer transition-colors ${
                        newChannelType === 'voice'
                          ? 'bg-surface-2 shadow-[inset_0_0_0_2px_var(--fg)]'
                          : 'bg-surface-2 hover:bg-raised'
                      }`}
                    >
                      <div
                        className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${newChannelType === 'voice' ? 'bg-fg text-bg' : 'bg-surface text-fg-2'}`}
                      >
                        <Volume2 className="w-5 h-5" />
                      </div>
                      <div className="text-left">
                        <p className="text-fg text-sm font-semibold">Voice</p>
                        <p className="text-fg-3 text-[13px]">Talk, turn on cameras, share a screen.</p>
                      </div>
                      <div
                        className={`ml-auto w-[18px] h-[18px] rounded-full shrink-0 flex items-center justify-center ${
                          newChannelType === 'voice' ? 'bg-fg' : 'bg-line-strong'
                        }`}
                      >
                        {newChannelType === 'voice' && <div className="w-2 h-2 rounded-full bg-bg" />}
                      </div>
                    </button>
                  </div>
                </div>

                {/* Channel Name */}
                <div className="mb-2">
                  <label className="block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5">
                    Channel name
                  </label>
                  <div className="flex items-center bg-surface-2 rounded-lg px-3 h-10 gap-2 focus-within:ring-4 focus-within:ring-link/15">
                    {newChannelType === 'text' ? (
                      <Hash className="w-4 h-4 text-fg-3 shrink-0" />
                    ) : (
                      <Volume2 className="w-4 h-4 text-fg-3 shrink-0" />
                    )}
                    <input
                      type="text"
                      value={newChannelName}
                      onChange={(e) => setNewChannelName(e.target.value)}
                      className="flex-1 bg-transparent text-fg text-sm outline-none focus-visible:outline-none placeholder-fg-4"
                      aria-label="Channel name"
                      placeholder="tam-su-dem-khuya"
                      autoFocus
                      onKeyDown={(e) => e.key === 'Enter' && handleCreateChannel()}
                    />
                  </div>
                </div>
              </div>

              <div className="bg-surface-2 px-6 py-4 flex gap-3 justify-end">
                <button
                  onClick={() => setShowCreateChannel(false)}
                  className="h-9 px-4 rounded-lg text-sm font-medium text-fg-2 hover:text-fg hover:bg-raised cursor-pointer transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleCreateChannel}
                  disabled={!newChannelName.trim()}
                  className="btn-primary text-sm disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Create channel
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Context Menu */}
      {/* Delete Confirmation Modal */}
      {deleteConfirm &&
        createPortal(
          <div
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 px-4"
            onClick={() => setDeleteConfirm(null)}
            onKeyDown={(e) => e.key === 'Escape' && setDeleteConfirm(null)}
          >
            <div
              className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-sm max-h-[88dvh] overflow-y-auto animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6">
                <h3 className="text-fg font-bold text-[18px] tracking-[-0.01em] mb-2">
                  Delete {deleteConfirm.type === 'channel' ? 'channel' : 'category'}?
                </h3>
                <p className="text-fg-2 text-sm">
                  Are you sure you want to delete{' '}
                  <strong className="text-fg">
                    {deleteConfirm.type === 'channel' ? `#${deleteConfirm.name}` : deleteConfirm.name}
                  </strong>
                  ? This can't be undone.
                  {deleteConfirm.type === 'category' && (
                    <span className="block mt-1 text-fg-3 text-xs">
                      All channels in this category will become uncategorized.
                    </span>
                  )}
                </p>
              </div>
              <div className="bg-surface-2 px-6 py-4 flex gap-3 justify-end">
                <button
                  onClick={() => setDeleteConfirm(null)}
                  className="h-9 px-4 rounded-lg text-sm font-medium text-fg-2 hover:text-fg hover:bg-raised cursor-pointer transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={deleteConfirm.type === 'channel' ? handleDeleteChannel : handleDeleteCategory}
                  className="btn-danger text-sm cursor-pointer transition-colors"
                >
                  Delete {deleteConfirm.type === 'channel' ? 'channel' : 'category'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Edit Channel/Category Modal */}
      {permTarget && (
        <ChannelPermissionsDialog
          channel={permTarget}
          parentCategory={categories.find((c) => c._id === permTarget.categoryId) ?? null}
          onClose={() => setPermTarget(null)}
        />
      )}
      {catPermTarget && (
        <ChannelPermissionsDialog
          category={{ ...catPermTarget, serverId: currentServer?._id ?? '' }}
          onClose={() => setCatPermTarget(null)}
        />
      )}
      {categoryDialog && currentServer && (
        <CategoryDialog
          serverId={currentServer._id}
          editing={categoryDialog.editing}
          onDone={async () => {
            setCategoryDialog(null);
            await refreshChannels();
          }}
          onClose={() => setCategoryDialog(null)}
        />
      )}
      {nicknameOpen && <NicknameDialog onClose={() => setNicknameOpen(false)} />}
      {inviteOpen && <InviteDialog onClose={() => setInviteOpen(false)} />}
      {eventsOpen && currentServer && (
        <EventsDialog
          serverId={currentServer._id}
          events={serverEvents}
          onChanged={reloadEvents}
          onClose={() => setEventsOpen(false)}
        />
      )}

      {editTarget &&
        createPortal(
          <div
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 px-4"
            onClick={() => setEditTarget(null)}
          >
            <div
              className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-sm max-h-[88dvh] overflow-y-auto animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-fg font-bold text-[18px] tracking-[-0.01em]">
                    Edit {editTarget.type === 'channel' ? 'channel' : 'category'}
                  </h3>
                  <button
                    onClick={() => setEditTarget(null)}
                    aria-label="Close"
                    className="w-8 h-8 -mr-1.5 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <label className="block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5">
                  {editTarget.type === 'channel' ? 'Channel' : 'Category'} name
                </label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full input text-sm px-3 py-2 mb-4"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      handleEditChannel();
                    }
                    if (e.key === 'Escape') setEditTarget(null);
                  }}
                />
                {editTarget.type === 'channel' && (
                  <>
                    <label className="block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5">
                      Topic
                    </label>
                    <textarea
                      value={editTopic}
                      onChange={(e) => setEditTopic(e.target.value)}
                      placeholder="What is this channel about?"
                      rows={3}
                      maxLength={1024}
                      className="w-full input text-sm px-3 py-2 resize-none"
                    />
                    {editTarget.slowModeSeconds !== undefined && (
                      <>
                        <label
                          htmlFor="edit-slow-mode"
                          className="block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mt-4 mb-1.5"
                        >
                          Slow mode
                        </label>
                        <Select
                          id="edit-slow-mode"
                          ariaLabel="Slow mode"
                          value={editSlow}
                          onChange={setEditSlow}
                          options={SLOW_MODE_OPTIONS.map(([v, label]) => ({ value: v, label }))}
                        />
                        <p className="text-fg-4 text-xs mt-1.5">
                          How long each person waits between messages. Moderators aren't slowed down.
                        </p>
                      </>
                    )}
                    {editTarget.userLimit !== undefined && (
                      <>
                        <label
                          htmlFor="edit-user-limit"
                          className="block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mt-4 mb-1.5"
                        >
                          User limit
                        </label>
                        <Select
                          id="edit-user-limit"
                          ariaLabel="User limit"
                          value={editLimit}
                          onChange={setEditLimit}
                          options={[
                            { value: 0, label: 'No limit (up to 8)' },
                            ...[2, 3, 4, 5, 6, 7].map((n) => ({ value: n, label: `${n} people` })),
                          ]}
                        />
                        <p className="text-fg-4 text-xs mt-1.5">
                          Most people in the call at once. People with Move Members can still join. A call holds 8 at
                          most.
                        </p>
                      </>
                    )}
                  </>
                )}
              </div>
              <div className="bg-surface-2 px-6 py-4 flex gap-3 justify-end">
                <button
                  onClick={() => setEditTarget(null)}
                  className="h-9 px-4 rounded-lg text-sm font-medium text-fg-2 hover:text-fg hover:bg-raised cursor-pointer transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    handleEditChannel();
                  }}
                  disabled={
                    editTarget.type === 'category'
                      ? !editName.trim() || editName.trim() === editTarget.name
                      : !editName.trim() ||
                        (editName.trim() === editTarget.name &&
                          editTopic.trim() === (editTarget.topic || '') &&
                          editSlow === (editTarget.slowModeSeconds ?? 0) &&
                          editLimit === (editTarget.userLimit ?? 0))
                  }
                  className="btn-primary text-sm disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Save
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Delete Server Confirmation Modal */}
      {leaveConfirm &&
        currentServer &&
        createPortal(
          <div
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 px-4"
            onClick={() => setLeaveConfirm(false)}
            onKeyDown={(e) => e.key === 'Escape' && setLeaveConfirm(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="leave-title"
              className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-sm max-h-[88dvh] overflow-y-auto animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6">
                <h3 id="leave-title" className="text-fg font-bold text-[18px] tracking-[-0.01em] mb-2">
                  Leave {currentServer.name}?
                </h3>
                <p className="text-fg-2 text-sm">
                  You'll stop seeing its channels. To come back you need a new invite.
                </p>
              </div>
              <div className="bg-surface-2 px-6 py-4 flex gap-3 justify-end">
                <button
                  autoFocus
                  onClick={() => setLeaveConfirm(false)}
                  className="h-9 px-4 rounded-lg text-sm font-medium text-fg-2 hover:text-fg hover:bg-raised cursor-pointer transition-colors"
                >
                  Stay
                </button>
                <button
                  onClick={async () => {
                    setLeaveConfirm(false);
                    try {
                      await serverApi.leaveServer(currentServer._id);
                      useServerStore.getState().removeServer(currentServer._id);
                      toast.success(`You left ${currentServer.name}`);
                    } catch {
                      toast.error("Couldn't leave the server. Check your connection and try again.");
                    }
                  }}
                  className="btn-danger text-sm cursor-pointer"
                >
                  Leave server
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {deleteServerConfirm &&
        currentServer &&
        createPortal(
          <div
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 px-4"
            onClick={() => {
              setDeleteServerConfirm(false);
              setDeleteServerName('');
            }}
          >
            <div
              className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-md max-h-[88dvh] overflow-y-auto animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6">
                <h3 className="text-fg font-bold text-[18px] tracking-[-0.01em] mb-2">Delete {currentServer.name}?</h3>
                <div className="bg-[var(--mention-tint)] rounded-lg p-3 mb-4">
                  <p className="text-mention text-sm font-semibold mb-0.5">This can't be undone.</p>
                  <p className="text-fg-2 text-[13px]">
                    Every channel and message goes, and everyone is removed from the server.
                  </p>
                </div>
                <label className="block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5">
                  Type the server name to confirm
                </label>
                <input
                  type="text"
                  value={deleteServerName}
                  onChange={(e) => setDeleteServerName(e.target.value)}
                  className="w-full input text-sm px-3 py-2"
                  placeholder={currentServer.name}
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && deleteServerName === currentServer.name) handleDeleteServer();
                    if (e.key === 'Escape') {
                      setDeleteServerConfirm(false);
                      setDeleteServerName('');
                    }
                  }}
                />
              </div>
              <div className="bg-surface-2 px-6 py-4 flex gap-3 justify-end">
                <button
                  onClick={() => {
                    setDeleteServerConfirm(false);
                    setDeleteServerName('');
                  }}
                  className="h-9 px-4 rounded-lg text-sm font-medium text-fg-2 hover:text-fg hover:bg-raised cursor-pointer transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleDeleteServer}
                  disabled={deleteServerName !== currentServer.name}
                  className="btn-danger text-sm disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Delete server
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {userVolumeMenu && <VoiceUserMenu target={userVolumeMenu} onClose={() => setUserVolumeMenu(null)} />}

      {showSettings && (
        <Suspense fallback={null}>
          <ServerSettings
            initialPage={settingsPage}
            onClose={() => {
              setShowSettings(false);
              setSettingsPage(undefined);
            }}
          />
        </Suspense>
      )}
      {showUserSettings && (
        <Suspense fallback={null}>
          <UserSettings onClose={() => setShowUserSettings(false)} />
        </Suspense>
      )}
    </div>
  );
}
