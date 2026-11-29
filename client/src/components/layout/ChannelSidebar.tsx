import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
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
} from '../ui/icons';
import { useAuthStore } from '../../stores/useAuthStore';
import { useServerStore } from '../../stores/useServerStore';
import { usePermissions } from '../../hooks/usePermissions';
import ChannelPermissionsDialog, { isPrivateChannel, useEveryoneRoleId } from './ChannelPermissionsDialog';
import { useUIStore } from '../../stores/useUIStore';
import { useVoiceStore } from '../../stores/useVoiceStore';
import { serverApi } from '../../services/api/server.api';
import { userApi } from '../../services/api/user.api';
import { getSocket } from '../../services/socket/socketService';
import { joinVoiceChannel } from '../../services/voice/webrtcService';
import { toast } from 'sonner';
import ServerSettings from './ServerSettings';
import UserSettings from './UserSettings';
import VoicePanel from '../voice/VoicePanel';
import UserVolumeContextMenu from '../voice/UserVolumeContextMenu';
import type { Channel, Category } from '../../types';

interface ContextMenu {
  x: number;
  y: number;
  type: 'channel' | 'category';
  target: Channel | Category;
}

interface Props {
  onLogout: () => void;
  onClose?: () => void;
  onChannelSelect?: () => void;
  onReopenVoicePanel?: () => void;
  /** The call view (full or docked) is on screen, so the sidebar strip drops its Leave button. */
  callVisible?: boolean;
}

import { avatarStyle, nameStyle } from '../../utils/identity';
import UserBar from './UserBar';

export default function ChannelSidebar({
  onLogout,
  onClose,
  onChannelSelect,
  onReopenVoicePanel,
  callVisible = false,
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
    members,
    unreadCounts,
  } = useServerStore();
  const { voiceStates, connected: voiceConnected, channelId: voiceChannelId } = useVoiceStore();
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set());
  const [showSettings, setShowSettings] = useState(false);
  const showUserSettings = useUIStore((s) => s.showUserSettings);
  const setShowUserSettings = useUIStore((s) => s.setShowUserSettings);

  // Create channel modal
  const [showCreateChannel, setShowCreateChannel] = useState(false);
  const [createChannelCategoryId, setCreateChannelCategoryId] = useState<string | undefined>();
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelType, setNewChannelType] = useState<'text' | 'voice'>('text');

  // Create category
  const [showCreateCategory, setShowCreateCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');

  // Context menu
  const [contextMenu, setContextMenu] = useState<ContextMenu | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  // Alt+↑ / Alt+↓ move between text channels, in sidebar order.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      const st = useServerStore.getState();
      const ordered = [...st.uncategorizedChannels, ...st.categories.flatMap((c) => c.channels || [])].filter(
        (c) => c.type === 'text'
      );
      if (ordered.length === 0) return;
      e.preventDefault();
      const i = ordered.findIndex((c) => c._id === st.currentChannel?._id);
      const next = e.key === 'ArrowDown' ? (i + 1) % ordered.length : (i - 1 + ordered.length) % ordered.length;
      st.setCurrentChannel(ordered[i === -1 ? 0 : next]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // Opening a channel/category menu puts focus on its first action, for keyboard users.
  const contextMenuOpen = !!contextMenu;
  useEffect(() => {
    if (contextMenuOpen) contextMenuRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [contextMenuOpen]);

  // Delete confirmation
  const [deleteConfirm, setDeleteConfirm] = useState<{ type: 'channel' | 'category'; id: string; name: string } | null>(
    null
  );

  // User volume context menu (for voice participants in sidebar)
  const [userVolumeMenu, setUserVolumeMenu] = useState<{
    userId: string;
    displayName: string;
    x: number;
    y: number;
  } | null>(null);

  // Edit channel/category
  const [editTarget, setEditTarget] = useState<{
    type: 'channel' | 'category';
    id: string;
    name: string;
    topic?: string;
  } | null>(null);
  const [editName, setEditName] = useState('');
  const [editTopic, setEditTopic] = useState('');

  // Server header dropdown
  const [showServerMenu, setShowServerMenu] = useState(false);
  const serverMenuRef = useRef<HTMLDivElement>(null);
  const [deleteServerConfirm, setDeleteServerConfirm] = useState(false);
  const [leaveConfirm, setLeaveConfirm] = useState(false);
  const [deleteServerName, setDeleteServerName] = useState('');

  const isOwner = currentServer?.ownerId === user?._id;
  // What this person may do here, from their roles (owner and Administrator can do everything).
  const perms = usePermissions();
  const canManageChannels = perms.canManageChannels;
  // Channel permissions need Manage Roles (Discord's "Manage Permissions"); the "⋯" menu opens for either.
  const canEditChannelPerms = perms.canManageRoles;
  const canChannelMenu = canManageChannels || canEditChannelPerms;
  const everyoneRoleId = useEveryoneRoleId(currentServer?._id);
  const [permTarget, setPermTarget] = useState<Channel | null>(null);
  const canOpenSettings = perms.canManageServer || perms.canManageRoles || perms.canModerate;
  const serverMenuListRef = useRef<HTMLDivElement>(null);
  const serverMenuButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (showServerMenu) serverMenuListRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [showServerMenu]);

  // Close context menu & server menu & status menu on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        setContextMenu(null);
      }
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
      return next;
    });
  };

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
      await joinVoiceChannel(channel._id, channel.name, channel.serverId);
    } catch {
      toast.error("Couldn't join voice. Allow microphone access for this site, then try again.");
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

  const handleCreateCategory = async () => {
    if (!newCategoryName.trim() || !currentServer) return;
    try {
      await serverApi.createCategory(currentServer._id, newCategoryName.trim());
      const { categories: cats, uncategorized } = await serverApi.getChannels(currentServer._id);
      setChannelData(cats, uncategorized);
      setShowCreateCategory(false);
      setNewCategoryName('');
      toast.success('Category added');
    } catch {
      toast.error("Couldn't add the category. Try again.");
    }
  };

  const handleContextMenu = (e: React.MouseEvent, type: 'channel' | 'category', target: Channel | Category) => {
    if (type === 'channel' ? !canChannelMenu : !canManageChannels) return;
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY, type, target });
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
      });
      await refreshChannels();
      toast.success('Channel saved');
    } catch {
      toast.error("Couldn't save the channel. Try again.");
    }
    setEditTarget(null);
  };

  const handleEditCategory = async () => {
    if (!editTarget || editTarget.type !== 'category' || !editName.trim()) return;
    try {
      await serverApi.updateCategory(editTarget.id, editName.trim());
      await refreshChannels();
      toast.success('Category saved');
    } catch {
      toast.error("Couldn't save the category. Try again.");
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

  const handleCopyInvite = () => {
    if (!currentServer?.inviteCode) return;
    const inviteUrl = `${window.location.origin}/invite/${currentServer.inviteCode}`;
    navigator.clipboard.writeText(inviteUrl);
    toast.success('Invite link copied. Paste it to a friend.');
  };

  const getVoiceParticipants = (channelId: string) => {
    const users = voiceStates[channelId] || [];
    return users.map((vu) => {
      const member = members.find((m) => m._id === vu.userId);
      const isSelf = vu.userId === user?._id;
      return {
        ...vu,
        displayName: isSelf && user ? user.displayName : member?.displayName || 'Unknown',
        avatar: isSelf && user ? user.avatar : member?.avatar,
      };
    });
  };

  const renderChannel = (channel: Channel) => {
    const isVoice = channel.type === 'voice';
    const voiceParticipants = isVoice ? getVoiceParticipants(channel._id) : [];
    const isInThisVoice = voiceChannelId === channel._id;
    const isPrivate = isPrivateChannel(channel, everyoneRoleId);
    const ChIcon = isVoice ? Volume2 : Hash;

    return (
      <div key={channel._id}>
        <div
          onContextMenu={(e) => handleContextMenu(e, 'channel', channel)}
          className={`relative w-full flex items-center rounded-lg transition-colors duration-150 group/ch ${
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
          {canChannelMenu && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setContextMenu({ x: r.left, y: r.bottom + 4, type: 'channel', target: channel });
              }}
              aria-label={`Options for ${channel.name}`}
              aria-haspopup="menu"
              title="Channel options"
              className="w-7 h-7 mr-0.5 shrink-0 rounded-md flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface cursor-pointer opacity-0 group-hover/ch:opacity-100 focus-visible:opacity-100 group-focus-within/ch:opacity-100 transition-opacity"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
          )}
        </div>

        {isVoice && voiceParticipants.length > 0 && (
          <div className="ml-6 mt-0.5 mb-1.5 pl-2 border-l border-line space-y-px">
            {voiceParticipants.map((p) => {
              const isSelf = p.userId === user?._id;
              return (
                <div
                  key={p.userId}
                  className="flex items-center gap-2 px-2 h-7 rounded-lg hover:bg-surface-2 transition-colors cursor-pointer"
                  onContextMenu={
                    !isSelf
                      ? (e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setUserVolumeMenu({
                            userId: p.userId,
                            displayName: p.displayName,
                            x: e.clientX,
                            y: e.clientY,
                          });
                        }
                      : undefined
                  }
                >
                  <div className="relative">
                    <div
                      style={avatarStyle(p.userId)}
                      className={`w-5 h-5 rounded-full flex items-center justify-center overflow-hidden shrink-0 ${p.muted ? 'opacity-60' : ''}`}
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
  const isBannerImage = hasBanner && (bannerValue.startsWith('http://') || bannerValue.startsWith('https://'));

  return (
    <div className="w-60 shrink-0 h-full bg-surface flex flex-col">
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
              <span className="text-fg-3 text-sm">Select a server</span>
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
                handleCopyInvite();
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
                    setShowCreateCategory(true);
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
      <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
        {!currentServer && (
          <p className="text-fg-3 text-[13px] px-2.5 py-4 leading-relaxed">
            {serverCount > 0
              ? 'Pick a server on the left to see its channels.'
              : 'No servers yet. Create one or join with an invite using the + button.'}
          </p>
        )}

        {uncategorizedChannels.map(renderChannel)}

        {categories.map((cat) => (
          <div key={cat._id} className="mt-3 first:mt-0">
            {/* Category header */}
            <div
              className="flex items-center group/cat"
              onContextMenu={(e) => handleContextMenu(e, 'category', cat as any)}
            >
              <button
                onClick={() => toggleCategory(cat._id)}
                aria-expanded={!collapsedCategories.has(cat._id)}
                className="flex items-center gap-1 flex-1 min-w-0 pt-2 pb-1 px-1 text-fg-4 hover:text-fg-2 transition-colors cursor-pointer"
              >
                {collapsedCategories.has(cat._id) ? (
                  <ChevronRight className="w-3 h-3 shrink-0" />
                ) : (
                  <ChevronDown className="w-3 h-3 shrink-0" />
                )}
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] truncate">{cat.name}</span>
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

            {!collapsedCategories.has(cat._id) && <div className="space-y-0.5">{cat.channels.map(renderChannel)}</div>}
          </div>
        ))}

        {/* Add category button */}
        {currentServer && canManageChannels && (
          <div className="mt-4 pt-2">
            {showCreateCategory ? (
              <div className="px-1">
                <input
                  type="text"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  className="w-full input text-sm px-2 py-1.5 mb-1"
                  placeholder="Category name"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCreateCategory();
                    if (e.key === 'Escape') setShowCreateCategory(false);
                  }}
                />
                <div className="flex gap-1 mt-1">
                  <button
                    onClick={handleCreateCategory}
                    disabled={!newCategoryName.trim()}
                    className="h-7 px-2.5 rounded-md bg-fg text-bg text-xs font-semibold cursor-pointer disabled:opacity-40"
                  >
                    Create
                  </button>
                  <button
                    onClick={() => setShowCreateCategory(false)}
                    className="h-7 px-2.5 rounded-md text-xs font-medium text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                onClick={() => setShowCreateCategory(true)}
                className="flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 text-[13px] transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create category</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Voice panel */}
      {voiceConnected && <VoicePanel callVisible={callVisible} onOpen={onReopenVoicePanel} />}

      <UserBar onLogout={onLogout} />

      {/* Create Channel Modal */}
      {showCreateChannel &&
        createPortal(
          <div
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 px-4"
            onClick={() => setShowCreateChannel(false)}
            onKeyDown={(e) => e.key === 'Escape' && setShowCreateChannel(false)}
          >
            <div
              className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-md overflow-hidden animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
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
      {contextMenu &&
        createPortal(
          <div
            ref={contextMenuRef}
            role="menu"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setContextMenu(null);
                return;
              }
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
              e.preventDefault();
              const items = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button')];
              const i = items.indexOf(document.activeElement as HTMLButtonElement);
              const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
              items[next]?.focus();
            }}
            className="pop fixed z-60 rounded-xl p-1 min-w-[180px]"
            style={{
              top: Math.min(contextMenu.y, window.innerHeight - 200),
              left: Math.min(contextMenu.x, window.innerWidth - 200),
            }}
          >
            {contextMenu.type === 'channel' && (
              <>
                {canManageChannels && (
                  <button
                    onClick={() => {
                      const ch = contextMenu.target as Channel;
                      setEditTarget({ type: 'channel', id: ch._id, name: ch.name, topic: ch.topic });
                      setEditName(ch.name);
                      setEditTopic(ch.topic || '');
                      setContextMenu(null);
                    }}
                    role="menuitem"
                    className="w-full rounded-lg flex items-center gap-2.5 px-2.5 h-9 text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer transition-colors"
                  >
                    <Edit2 className="w-4 h-4" />
                    Edit channel
                  </button>
                )}
                {canEditChannelPerms && (
                  <button
                    onClick={() => {
                      setPermTarget(contextMenu.target as Channel);
                      setContextMenu(null);
                    }}
                    role="menuitem"
                    className="w-full rounded-lg flex items-center gap-2.5 px-2.5 h-9 text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer transition-colors"
                  >
                    <Lock className="w-4 h-4" />
                    Permissions
                  </button>
                )}
                {canManageChannels && (
                  <>
                    <div className="mx-2.5 my-1 h-px bg-line" />
                    <button
                      onClick={() => {
                        const ch = contextMenu.target as Channel;
                        setDeleteConfirm({ type: 'channel', id: ch._id, name: ch.name });
                        setContextMenu(null);
                      }}
                      role="menuitem"
                      className="w-full rounded-lg flex items-center gap-2.5 px-2.5 h-9 text-sm text-mention hover:bg-[var(--mention-tint)] cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                      Delete channel
                    </button>
                  </>
                )}
              </>
            )}
            {contextMenu.type === 'category' && (
              <>
                <button
                  onClick={() => {
                    const cat = contextMenu.target as any;
                    setEditTarget({ type: 'category', id: cat._id, name: cat.name });
                    setEditName(cat.name);
                    setContextMenu(null);
                  }}
                  role="menuitem"
                  className="w-full rounded-lg flex items-center gap-2.5 px-2.5 h-9 text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer transition-colors"
                >
                  <Edit2 className="w-4 h-4" />
                  Edit category
                </button>
                <button
                  onClick={() => {
                    openCreateChannel((contextMenu.target as any)._id);
                    setContextMenu(null);
                  }}
                  role="menuitem"
                  className="w-full rounded-lg flex items-center gap-2.5 px-2.5 h-9 text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  Create channel
                </button>
                <div className="mx-2.5 my-1 h-px bg-line" />
                <button
                  onClick={() => {
                    const cat = contextMenu.target as any;
                    setDeleteConfirm({ type: 'category', id: cat._id, name: cat.name });
                    setContextMenu(null);
                  }}
                  role="menuitem"
                  className="w-full rounded-lg flex items-center gap-2.5 px-2.5 h-9 text-sm text-mention hover:bg-[var(--mention-tint)] cursor-pointer transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                  Delete category
                </button>
              </>
            )}
          </div>,
          document.body
        )}

      {/* Delete Confirmation Modal */}
      {deleteConfirm &&
        createPortal(
          <div
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 px-4"
            onClick={() => setDeleteConfirm(null)}
            onKeyDown={(e) => e.key === 'Escape' && setDeleteConfirm(null)}
          >
            <div
              className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-sm overflow-hidden animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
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
      {permTarget && <ChannelPermissionsDialog channel={permTarget} onClose={() => setPermTarget(null)} />}

      {editTarget &&
        createPortal(
          <div
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 px-4"
            onClick={() => setEditTarget(null)}
          >
            <div
              className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-sm overflow-hidden animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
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
                      if (editTarget.type === 'channel') handleEditChannel();
                      else handleEditCategory();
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
                    if (editTarget.type === 'channel') handleEditChannel();
                    else handleEditCategory();
                  }}
                  disabled={
                    editTarget.type === 'category'
                      ? !editName.trim() || editName.trim() === editTarget.name
                      : !editName.trim() ||
                        (editName.trim() === editTarget.name && editTopic.trim() === (editTarget.topic || ''))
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
              className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-sm overflow-hidden animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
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
              className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-md overflow-hidden animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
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

      {userVolumeMenu && (
        <UserVolumeContextMenu
          userId={userVolumeMenu.userId}
          displayName={userVolumeMenu.displayName}
          x={userVolumeMenu.x}
          y={userVolumeMenu.y}
          onClose={() => setUserVolumeMenu(null)}
        />
      )}

      {showSettings && <ServerSettings onClose={() => setShowSettings(false)} />}
      {showUserSettings && <UserSettings onClose={() => setShowUserSettings(false)} />}
    </div>
  );
}
