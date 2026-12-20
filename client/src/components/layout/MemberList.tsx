import { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { VariableSizeList as List } from 'react-window';
import {
  MoreVertical,
  X,
  Crown,
  Search,
  Shield,
  Volume2,
  Check,
  UserRound,
  MessageSquare,
  AtSign,
  Copy,
  UserPlus,
  Ban,
  MicOff,
  Mic,
  DoorOpen,
  Gavel,
  Fingerprint,
} from '../ui/icons';
import UserProfilePopup, { profileAnchor, type ProfileAnchor } from '../ui/UserProfilePopup';
import { useServerStore } from '../../stores/useServerStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { roleApi, moderationApi } from '../../services/api/moderation.api';
import { usePermissions, outranks, rolesFor } from '../../hooks/usePermissions';
import { useServerNames } from '../../hooks/useServerNames';
import { Permissions } from '../../types';
import { serverApi } from '../../services/api/server.api';
import { toast } from 'sonner';
import type { Role, User } from '../../types';

interface Props {
  onOpenDM?: (conversationId: string) => void;
  onClose?: () => void;
  showCloseButton?: boolean;
}

import StatusDot from '../ui/StatusDot';
import { avatarStyle, identityColor } from '../../utils/identity';
import { useVoiceStore } from '../../stores/useVoiceStore';
import { copyText, INSERT_MENTION_EVENT, openContextMenu, type MenuSpec } from '../ui/CampMenu';
import { useDMStore } from '../../stores/useDMStore';
import { dmApi } from '../../services/api/dm.api';
import { friendApi } from '../../services/api/friend.api';
import { safetyApi } from '../../services/api/safety.api';

function GroupHeader({ label, count }: { label: string; count: number }) {
  return (
    <h3 className="flex items-center gap-2 px-3 pt-4 pb-1 text-fg-4 text-[11px] font-semibold uppercase tracking-[0.08em]">
      <span className="truncate">{label}</span>
      <span className="text-[11px] font-semibold tabular-nums tracking-normal text-fg-3">{count}</span>
    </h3>
  );
}

export default function MemberList({ onOpenDM, onClose, showCloseButton }: Props) {
  const { members, currentServer } = useServerStore();
  const nameOf = useServerNames();
  const user = useAuthStore((s) => s.user);
  const [menuMemberId, setMenuMemberId] = useState<string | null>(null);
  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number } | null>(null);
  const [showReasonModal, setShowReasonModal] = useState<{
    action: string;
    memberId: string;
    memberName: string;
  } | null>(null);
  const [reason, setReason] = useState('');
  const [muteDuration, setMuteDuration] = useState(5);
  const [roles, setRoles] = useState<Role[]>([]);
  const [profilePopup, setProfilePopup] = useState<{
    user: User;
    position: ProfileAnchor;
    isServerOwner?: boolean;
  } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<User[]>([]);
  const [searching, setSearching] = useState(false);
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
  const menuRef = useRef<HTMLDivElement>(null);
  const [showRoleSubmenu, setShowRoleSubmenu] = useState(false);
  const [assigningRole, setAssigningRole] = useState<string | null>(null);

  const isOwner = currentServer?.ownerId === user?._id;

  // Each menu item follows its own permission bit, and only reaches people ranked below you.
  const perms = usePermissions();
  const canKick = perms.can(Permissions.KICK_MEMBERS);
  const canBan = perms.can(Permissions.BAN_MEMBERS);
  const canMute = perms.can(Permissions.MUTE_MEMBERS);
  const canManageMembers = perms.canManageRoles || canKick || canBan || canMute;

  useEffect(() => {
    if (!currentServer || !searchQuery.trim()) {
      setSearchResults([]);
      return;
    }
    searchTimeoutRef.current = setTimeout(() => {
      setSearching(true);
      serverApi
        .getMembers(currentServer._id, { search: searchQuery.trim(), limit: 100 })
        .then(({ members }) => setSearchResults(members))
        .catch(() => setSearchResults([]))
        .finally(() => setSearching(false));
    }, 300);
    return () => {
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    };
  }, [currentServer?._id, searchQuery]);

  useEffect(() => {
    if (!currentServer) return;
    // shared, cached per server and cleared when roles change
    rolesFor(currentServer._id)
      .then((r) => setRoles(r))
      .catch(() => {});
  }, [currentServer?._id]);

  // Refetch roles when opening member menu so custom roles (created by admin/moderator) are included
  useEffect(() => {
    if (!menuMemberId || !currentServer) return;
    roleApi
      .getRoles(currentServer._id)
      .then(({ roles: r }) => setRoles(r))
      .catch(() => {});
  }, [menuMemberId, currentServer?._id]);

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuMemberId(null);
        setShowRoleSubmenu(false);
      }
    };
    if (menuMemberId) document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [menuMemberId]);

  const voiceStates = useVoiceStore((st) => st.voiceStates);
  const voiceRoomOf = (userId: string) => {
    for (const [cid, users] of Object.entries(voiceStates)) {
      if (users?.some((u) => u.userId === userId)) {
        const ch = (currentServer?.channels ?? []).find((c) => (typeof c === 'string' ? c : c._id) === cid);
        return typeof ch === 'object' && ch ? ch.name : 'voice';
      }
    }
    return null;
  };

  const getMemberHighestRole = (memberId: string): Role | null => {
    if (!currentServer) return null;
    const serverMember = currentServer.members.find((m) => m.userId === memberId);
    if (!serverMember) return null;
    const memberRole = roles.find((r) => r.type === serverMember.role);
    return memberRole || null;
  };

  const getMemberCurrentRole = (memberId: string): string => {
    if (!currentServer) return 'member';
    const serverMember = currentServer.members.find((m) => m.userId === memberId);
    return serverMember?.role || 'member';
  };

  const groupMembersByRole = () => {
    const online = members.filter((m) => m.status !== 'offline');
    const offline = members.filter((m) => m.status === 'offline');

    const roleGroups: { role: Role | null; label: string; members: typeof members }[] = [];
    const assignedOnline = new Set<string>();

    const sortedRoles = [...roles].filter((r) => r.type !== 'member').sort((a, b) => b.position - a.position);

    for (const role of sortedRoles) {
      const roleMembers = online.filter((m) => {
        if (assignedOnline.has(m._id)) return false;
        const highest = getMemberHighestRole(m._id);
        return highest?._id === role._id;
      });
      if (roleMembers.length > 0) {
        roleMembers.forEach((m) => assignedOnline.add(m._id));
        roleGroups.push({ role, label: role.name, members: roleMembers });
      }
    }

    const unassignedOnline = online.filter((m) => !assignedOnline.has(m._id));
    if (unassignedOnline.length > 0) {
      roleGroups.push({ role: null, label: 'Online', members: unassignedOnline });
    }

    if (offline.length > 0) {
      roleGroups.push({ role: null, label: 'Offline', members: offline });
    }

    return roleGroups;
  };

  const handleAction = async () => {
    if (!showReasonModal || !currentServer) return;
    const { action, memberId } = showReasonModal;
    try {
      if (action === 'kick') {
        await moderationApi.kick(currentServer._id, memberId, reason);
        toast.success('Member kicked');
      } else if (action === 'ban') {
        await moderationApi.ban(currentServer._id, memberId, reason);
        toast.success('Member banned');
      } else if (action === 'mute') {
        await moderationApi.mute(currentServer._id, memberId, muteDuration, reason);
        toast.success('Member muted');
      }
    } catch {
      toast.error(`Couldn't ${action} this member. You may not have permission.`);
    }
    setShowReasonModal(null);
    setReason('');
    setMenuMemberId(null);
  };

  const handleUnmute = async (memberId: string) => {
    if (!currentServer) return;
    try {
      await moderationApi.unmute(currentServer._id, memberId);
      toast.success('Member unmuted');
    } catch {
      toast.error("Couldn't unmute. Try again.");
    }
    setMenuMemberId(null);
  };

  const handleAssignRole = async (memberId: string, role: Role) => {
    if (!currentServer) return;
    setAssigningRole(role._id);
    try {
      await roleApi.assignRole(currentServer._id, memberId, role.type);
      const { server } = await serverApi.getServer(currentServer._id);
      useServerStore.getState().updateServer(server);
      toast.success(`Role "${role.name}" assigned`);
    } catch {
      toast.error("Couldn't assign the role. Try again.");
    } finally {
      setAssigningRole(null);
      setShowRoleSubmenu(false);
      setMenuMemberId(null);
    }
  };

  const handleToggleCustomRole = async (memberId: string, role: Role) => {
    if (!currentServer) return;
    const serverMember = currentServer.members.find((m) => m.userId === memberId);
    const hasRole = (serverMember?.customRoleIds ?? []).includes(role._id);
    setAssigningRole(role._id);
    try {
      if (hasRole) {
        await roleApi.removeCustomRoleFromMember(currentServer._id, memberId, role._id);
        toast.success(`"${role.name}" removed`);
      } else {
        await roleApi.addCustomRoleToMember(currentServer._id, memberId, role._id);
        toast.success(`"${role.name}" assigned`);
      }
      const { server } = await serverApi.getServer(currentServer._id);
      useServerStore.getState().updateServer(server);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to update role';
      toast.error(msg);
    } finally {
      setAssigningRole(null);
    }
  };

  const groups = groupMembersByRole();

  type FlatItem = { type: 'header'; label: string; count: number } | { type: 'member'; member: User };
  const flatItems: FlatItem[] = searchQuery.trim()
    ? searchResults.map((m) => ({ type: 'member' as const, member: m }))
    : groups.flatMap((g) => [
        { type: 'header' as const, label: g.label, count: g.members.length },
        ...g.members.map((m) => ({ type: 'member' as const, member: m })),
      ]);
  const useVirtualList = flatItems.length > 50;
  const listContainerRef = useRef<HTMLDivElement>(null);
  const [listHeight, setListHeight] = useState(400);
  useEffect(() => {
    const el = listContainerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setListHeight(el.clientHeight));
    ro.observe(el);
    setListHeight(el.clientHeight);
    return () => ro.disconnect();
  }, []);
  const HEADER_HEIGHT = 40;
  const MEMBER_HEIGHT = 44;

  const getItemSize = useCallback(
    (index: number) => (flatItems[index].type === 'header' ? HEADER_HEIGHT : MEMBER_HEIGHT),
    [flatItems]
  );

  // Right-click a member: who they are, quick ways to reach them, then (if you may) moderation
  const friends = useDMStore((s) => s.friends);
  const memberMenu = (member: User, shown: User, e: React.MouseEvent, isServerOwner: boolean): MenuSpec => {
    const isSelf = member._id === user?._id;
    const anchor = { x: e.clientX, y: e.clientY } as unknown as ProfileAnchor;
    const canModerateThem =
      !isSelf && !isServerOwner && !!currentServer && outranks(currentServer, user?._id, member._id);
    const blocked = !!user?.blockedUsers?.includes(member._id);
    const isFriend = friends.some((f) => f._id === member._id);
    const serverMember = currentServer?.members.find((m) => String(m.userId) === member._id);
    const currentRole = getMemberCurrentRole(member._id);
    const openDM = async () => {
      try {
        const { conversation } = await dmApi.getOrCreateConversation(member._id);
        onOpenDM?.(conversation._id);
      } catch (err) {
        toast.error(
          (err as { response?: { data?: { error?: string } } })?.response?.data?.error || "Couldn't open a DM."
        );
      }
    };
    const profile = () => setProfilePopup({ user: shown, position: profileAnchor(e) ?? anchor, isServerOwner });
    const mention = () => window.dispatchEvent(new CustomEvent(INSERT_MENTION_EVENT, { detail: member.username }));
    return {
      target: {
        title: nameOf(shown),
        subtitle: `@${member.username}${isServerOwner ? ' · owner' : ''}`,
        visual: (
          <span
            style={avatarStyle(member._id)}
            className="w-8 h-8 rounded-full overflow-hidden flex items-center justify-center text-xs font-semibold"
          >
            {shown.serverAvatar || shown.avatar ? (
              <img src={shown.serverAvatar || shown.avatar} alt="" className="w-full h-full object-cover" />
            ) : (
              shown.displayName.charAt(0).toUpperCase()
            )}
          </span>
        ),
      },
      quick: [
        { label: 'Profile', icon: UserRound, onSelect: profile },
        !isSelf && { label: 'Message', icon: MessageSquare, onSelect: openDM },
        { label: 'Mention', icon: AtSign, onSelect: mention },
        { label: 'Copy username', icon: Copy, onSelect: () => copyText(member.username, 'Username') },
      ].filter(Boolean) as MenuSpec['quick'],
      items: [
        { label: 'View profile', icon: UserRound, onSelect: profile },
        !isSelf && { label: 'Send a message', icon: MessageSquare, onSelect: openDM },
        { label: 'Mention', icon: AtSign, onSelect: mention },
        'separator',
        !isSelf &&
          !isFriend &&
          !blocked && {
            label: 'Add friend',
            icon: UserPlus,
            onSelect: () =>
              friendApi
                .sendRequest(member._id)
                .then(() => toast.success(`Friend request sent to ${shown.displayName}`))
                .catch((err) => toast.error(err?.response?.data?.error || "Couldn't send the request.")),
          },
        !isSelf && {
          label: blocked ? 'Unblock' : 'Block',
          icon: Ban,
          onSelect: () =>
            (blocked ? safetyApi.unblock(member._id) : safetyApi.block(member._id))
              .then(() => toast.success(blocked ? `Unblocked ${shown.displayName}` : `Blocked ${shown.displayName}`))
              .catch(() => toast.error("Couldn't change that. Try again.")),
        },
        canModerateThem && perms.canManageRoles && 'separator',
        canModerateThem && perms.canManageRoles && { section: 'Moderation' },
        canModerateThem &&
          perms.canManageRoles && {
            label: 'Roles',
            icon: Shield,
            submenu: [
              { section: 'Server role' },
              ...roles
                .filter((r) => r.isSystemRole && r.type !== 'member' && (isOwner || r.type !== 'admin'))
                .map((r) => ({
                  label: r.name,
                  dot: r.color,
                  checked: currentRole === r.type,
                  disabled: currentRole === r.type,
                  onSelect: () => handleAssignRole(member._id, r),
                })),
              roles.some((r) => !r.isSystemRole) && { section: 'Custom roles' },
              ...roles
                .filter((r) => !r.isSystemRole)
                .map((r) => ({
                  label: r.name,
                  dot: r.color,
                  checked: (serverMember?.customRoleIds ?? []).includes(r._id),
                  onSelect: () => handleToggleCustomRole(member._id, r),
                })),
            ],
          },
        canModerateThem && canMute && 'separator',
        canModerateThem &&
          canMute && {
            label: 'Mute',
            icon: MicOff,
            onSelect: () => setShowReasonModal({ action: 'mute', memberId: member._id, memberName: shown.displayName }),
          },
        canModerateThem &&
          canMute &&
          serverMember?.mutedUntil &&
          new Date(serverMember.mutedUntil) > new Date() && {
            label: 'Unmute',
            icon: Mic,
            onSelect: () => handleUnmute(member._id),
          },
        canModerateThem && (canKick || canBan) && 'separator',
        canModerateThem &&
          canKick && {
            label: `Kick ${shown.displayName}`,
            icon: DoorOpen,
            danger: true,
            onSelect: () => setShowReasonModal({ action: 'kick', memberId: member._id, memberName: shown.displayName }),
          },
        canModerateThem &&
          canBan && {
            label: `Ban ${shown.displayName}`,
            icon: Gavel,
            danger: true,
            onSelect: () => setShowReasonModal({ action: 'ban', memberId: member._id, memberName: shown.displayName }),
          },
        { label: 'Copy user ID', icon: Fingerprint, dev: true, onSelect: () => copyText(member._id, 'User ID') },
      ],
    };
  };

  const renderMember = (member: (typeof members)[0]) => {
    const isSelf = member._id === user?._id;
    const effectiveMember =
      isSelf && user
        ? {
            ...member,
            avatar: user.avatar,
            banner: user.banner,
            displayName: user.displayName,
            activityStatus: user.activityStatus,
          }
        : member;
    const isServerOwner = member._id === currentServer?.ownerId;
    const isOffline = member.status === 'offline' || member.status === 'invisible';
    // One colour per person everywhere; roles show through the group header and the crown.
    const nameColor = isOffline ? 'var(--fg-4)' : identityColor(member._id);
    const voiceRoom = voiceRoomOf(member._id);

    return (
      <div
        key={member._id}
        data-profile-anchor
        onContextMenu={(e) => openContextMenu(e, memberMenu(member, effectiveMember, e, isServerOwner))}
        className={`flex items-center gap-2.5 px-2 h-[42px] mx-1 rounded-lg hover:bg-surface-2 transition-colors group/member relative cursor-default`}
      >
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={(e) => {
            e.stopPropagation();
            setProfilePopup({ user: effectiveMember, position: profileAnchor(e), isServerOwner: isServerOwner });
          }}
          className="relative shrink-0 cursor-pointer hover:opacity-90 transition-opacity"
        >
          <div
            style={isOffline ? undefined : avatarStyle(member._id)}
            className={`w-8 h-8 rounded-full flex items-center justify-center overflow-hidden ${isOffline ? 'bg-raised text-fg-4 grayscale' : ''}`}
          >
            {effectiveMember.serverAvatar || effectiveMember.avatar ? (
              <img
                src={effectiveMember.serverAvatar || effectiveMember.avatar}
                alt=""
                className="w-full h-full object-cover"
              />
            ) : (
              <span className="text-xs font-semibold">{effectiveMember.displayName.charAt(0).toUpperCase()}</span>
            )}
          </div>
          <StatusDot status={member.status} className="absolute -bottom-0.5 -right-0.5" />
        </button>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setProfilePopup({ user: effectiveMember, position: profileAnchor(e), isServerOwner: isServerOwner });
              }}
              className="text-[14px] truncate font-semibold text-left hover:underline underline-offset-2 cursor-pointer"
              style={{ color: nameColor }}
            >
              {nameOf(effectiveMember)}
            </button>
            {isServerOwner && <Crown aria-label="Server owner" className="w-3.5 h-3.5 text-unread shrink-0" />}
          </div>
          {voiceRoom ? (
            <p className="flex items-center gap-1 text-fg-3 text-[12px] truncate">
              <Volume2 aria-hidden="true" className="w-3 h-3 text-online shrink-0" />
              In {voiceRoom}
            </p>
          ) : (
            effectiveMember.activityStatus && (
              <p className="text-fg-3 text-[12px] truncate">{effectiveMember.activityStatus}</p>
            )
          )}
        </div>

        {canManageMembers && !isSelf && !isServerOwner && outranks(currentServer, user?._id, member._id) && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
              if (menuMemberId === member._id) {
                setMenuMemberId(null);
                setMenuPosition(null);
                setShowRoleSubmenu(false);
              } else {
                setMenuMemberId(member._id);
                setMenuPosition({ x: rect.right, y: rect.top });
                setShowRoleSubmenu(false);
              }
            }}
            aria-label={`Manage ${effectiveMember.displayName}`}
            className="opacity-0 group-hover/member:opacity-100 focus-visible:opacity-100 text-fg-3 hover:text-fg cursor-pointer transition-all p-1 rounded-lg hover:bg-raised"
          >
            <MoreVertical className="w-4 h-4" />
          </button>
        )}
      </div>
    );
  };

  // Render the member action menu via Portal so it's not clipped
  const renderMemberMenu = () => {
    if (!menuMemberId || !menuPosition) return null;
    const member = members.find((m) => m._id === menuMemberId);
    if (!member) return null;
    const memberCurrentRole = getMemberCurrentRole(menuMemberId);

    // Server roles (Admin, Moderator) assignable here; Member is default.
    const assignableServerRoles = roles.filter((r) => {
      if (!r.isSystemRole) return false;
      if (r.type === 'member') return false;
      if (!isOwner && r.type === 'admin') return false;
      return true;
    });
    // Custom roles (created by admin/moderator) — show so they can be assigned
    const customRoles = roles.filter((r) => !r.isSystemRole);
    const serverMember = currentServer?.members.find((m) => String(m.userId) === String(menuMemberId));
    const memberCustomRoleIds = serverMember?.customRoleIds ?? [];

    return createPortal(
      <div
        ref={menuRef}
        className="pop fixed z-[100] rounded-xl p-1 w-48"
        style={{
          left: Math.min(menuPosition.x + 4, window.innerWidth - 200),
          top: Math.min(menuPosition.y, window.innerHeight - 320),
        }}
      >
        <div className="px-3 py-1.5 border-b border-line mb-1">
          <p className="text-fg text-xs font-semibold truncate">{nameOf(member)}</p>
          <p className="text-fg-4 text-2xs capitalize">Current role: {memberCurrentRole}</p>
        </div>

        {/* Manage roles submenu — opens below so it stays on screen (member list is on the right) */}
        {perms.canManageRoles && (
          <div className="relative">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowRoleSubmenu(!showRoleSubmenu);
              }}
              className="w-full text-left px-2.5 h-9 text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer transition-colors rounded-lg flex items-center gap-2"
            >
              <Shield className="w-3.5 h-3.5" />
              Manage roles
            </button>
            {showRoleSubmenu && (
              <div className="pop absolute left-0 top-full mt-0.5 rounded-xl p-1 w-52 z-[101] max-h-64 overflow-y-auto">
                <p className="px-3 py-1 text-fg-3 text-2xs font-bold uppercase">Assign server role</p>
                {assignableServerRoles.length === 0 ? (
                  <p className="px-3 py-2 text-fg-4 text-2xs">No server roles to assign</p>
                ) : (
                  assignableServerRoles.map((role) => {
                    const isCurrentRole = memberCurrentRole === role.type;
                    return (
                      <button
                        key={role._id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAssignRole(menuMemberId, role);
                        }}
                        disabled={assigningRole === role._id || isCurrentRole}
                        className={`w-full text-left px-2.5 h-9 text-sm cursor-pointer transition-colors rounded-lg flex items-center gap-2 ${isCurrentRole ? 'text-fg font-semibold bg-surface-2' : 'text-fg-2 hover:bg-surface-2 hover:text-fg'} disabled:opacity-50`}
                      >
                        <div className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: role.color }} />
                        {role.name}
                        {isCurrentRole && <Check aria-label="Assigned" className="w-3.5 h-3.5 ml-auto" />}
                      </button>
                    );
                  })
                )}
                {customRoles.length > 0 && (
                  <>
                    <p className="px-3 py-1.5 pt-2 text-fg-3 text-2xs font-bold uppercase border-t border-line mt-1">
                      Custom roles
                    </p>
                    {customRoles.map((role) => {
                      const hasCustomRole = memberCustomRoleIds.includes(role._id);
                      return (
                        <button
                          key={role._id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleCustomRole(menuMemberId, role);
                          }}
                          disabled={assigningRole === role._id}
                          className={`w-full text-left px-2.5 h-9 text-sm cursor-pointer transition-colors rounded-lg flex items-center gap-2 ${hasCustomRole ? 'text-fg font-semibold bg-surface-2' : 'text-fg-2 hover:bg-surface-2 hover:text-fg'} disabled:opacity-50`}
                        >
                          <div className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: role.color }} />
                          {role.name}
                          {hasCustomRole && <Check aria-label="Assigned" className="w-3.5 h-3.5 ml-auto" />}
                        </button>
                      );
                    })}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {canMute && (
          <>
            <button
              onClick={() => {
                setShowReasonModal({ action: 'mute', memberId: member._id, memberName: member.displayName });
              }}
              className="w-full text-left px-2.5 h-9 text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer transition-colors rounded-lg mx-0"
            >
              Mute
            </button>
            <button
              onClick={() => handleUnmute(member._id)}
              className="w-full text-left px-2.5 h-9 text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer transition-colors rounded-lg"
            >
              Unmute
            </button>
          </>
        )}
        {(canKick || canBan) && (perms.canManageRoles || canMute) && <div className="h-px bg-line my-1 mx-2.5" />}
        {canKick && (
          <button
            onClick={() => {
              setShowReasonModal({ action: 'kick', memberId: member._id, memberName: member.displayName });
            }}
            className="w-full text-left px-2.5 h-9 text-sm text-mention hover:bg-[var(--mention-tint)] cursor-pointer transition-colors rounded-lg"
          >
            Kick
          </button>
        )}
        {canBan && (
          <button
            onClick={() => {
              setShowReasonModal({ action: 'ban', memberId: member._id, memberName: member.displayName });
            }}
            className="w-full text-left px-2.5 h-9 text-sm text-mention hover:bg-[var(--mention-tint)] cursor-pointer transition-colors rounded-lg"
          >
            Ban
          </button>
        )}
      </div>,
      document.body
    );
  };

  const Row = useCallback(
    ({ index, style }: { index: number; style: React.CSSProperties }) => {
      const item = flatItems[index];
      if (!item) return null;
      if (item.type === 'header') {
        return (
          <div style={style} className="px-1 pt-1">
            <GroupHeader label={item.label} count={item.count} />
          </div>
        );
      }
      return (
        <div style={style} className="px-1">
          {renderMember(item.member)}
        </div>
      );
    },
    [flatItems, renderMember]
  );

  return (
    <>
      <aside aria-label="Members" className="w-60 shrink-0 bg-surface flex flex-col h-full">
        {showCloseButton && onClose && (
          <div className="h-12 px-2 flex items-center shrink-0">
            <button
              onClick={onClose}
              className="w-10 h-10 flex items-center justify-center rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors"
              aria-label="Close member list"
            >
              <X className="w-5 h-5" />
            </button>
            <span className="text-fg font-semibold text-sm">Members</span>
          </div>
        )}
        <div className="px-2 h-12 flex items-center shrink-0">
          <div className="relative w-full">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-fg-3" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search members"
              aria-label="Search members"
              className="w-full bg-surface-2 text-fg text-[13px] pl-8 pr-2 h-8 rounded-lg focus:outline-none focus-visible:outline-none focus:ring-4 focus:ring-link/15 focus:bg-surface focus:shadow-[inset_0_0_0_1px_var(--line-strong)] placeholder-fg-4 transition-colors"
            />
          </div>
        </div>
        <div ref={listContainerRef} className="flex-1 overflow-hidden min-h-0">
          {searchQuery.trim() ? (
            searching ? (
              <div className="flex items-center justify-center py-8">
                <div className="w-5 h-5 border-2 border-line-strong border-t-fg rounded-full animate-spin" />
              </div>
            ) : useVirtualList ? (
              <List
                height={Math.max(listHeight, 200)}
                itemCount={flatItems.length}
                itemSize={getItemSize}
                width="100%"
                overscanCount={10}
              >
                {Row}
              </List>
            ) : (
              <div className="overflow-y-auto py-1">
                {flatItems.length === 0 ? (
                  <p className="text-fg-4 text-sm text-center py-6">No members found</p>
                ) : (
                  flatItems.map((item, i) =>
                    item.type === 'header' ? (
                      <div key={`h-${i}`} className="px-1">
                        <GroupHeader label={item.label} count={item.count} />
                      </div>
                    ) : (
                      <div key={item.member._id} className="px-1">
                        {renderMember(item.member)}
                      </div>
                    )
                  )
                )}
              </div>
            )
          ) : useVirtualList ? (
            <List
              height={Math.max(listHeight, 200)}
              itemCount={flatItems.length}
              itemSize={getItemSize}
              width="100%"
              overscanCount={10}
            >
              {Row}
            </List>
          ) : (
            <div className="flex-1 overflow-y-auto">
              {groups.map((group, gi) => (
                <div key={gi} className="px-1">
                  <GroupHeader label={group.label} count={group.members.length} />
                  {group.members.map(renderMember)}
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* Member action menu - rendered via Portal */}
      {renderMemberMenu()}

      {/* User profile popup */}
      {profilePopup && (
        <UserProfilePopup
          user={profilePopup.user}
          position={profilePopup.position}
          onClose={() => setProfilePopup(null)}
          onOpenDM={onOpenDM}
          isServerOwner={profilePopup.isServerOwner}
        />
      )}

      {/* Moderation modal */}
      {showReasonModal &&
        createPortal(
          <div
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 px-4"
            onClick={() => setShowReasonModal(null)}
            onKeyDown={(e) => e.key === 'Escape' && setShowReasonModal(null)}
          >
            <div
              className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-md max-h-[88dvh] overflow-y-auto animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6">
                <div className="flex items-center justify-between mb-1">
                  <h3 className="text-fg font-bold text-[18px] tracking-[-0.01em]">
                    {showReasonModal.action === 'kick' ? 'Kick' : showReasonModal.action === 'ban' ? 'Ban' : 'Mute'}{' '}
                    {showReasonModal.memberName}?
                  </h3>
                  <button
                    onClick={() => setShowReasonModal(null)}
                    aria-label="Close"
                    className="w-8 h-8 -mr-1.5 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-fg-3 text-sm mb-5">
                  {showReasonModal.action === 'kick'
                    ? `${showReasonModal.memberName} will be removed from the server but can rejoin with an invite.`
                    : showReasonModal.action === 'ban'
                      ? `${showReasonModal.memberName} will be permanently removed and cannot rejoin.`
                      : `${showReasonModal.memberName} will be temporarily unable to send messages.`}
                </p>

                {showReasonModal.action === 'mute' && (
                  <div className="mb-4">
                    <label className="block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5">
                      Duration
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { value: 1, label: '1 min' },
                        { value: 5, label: '5 min' },
                        { value: 10, label: '10 min' },
                        { value: 60, label: '1 hour' },
                        { value: 1440, label: '1 day' },
                        { value: 10080, label: '1 week' },
                      ].map((opt) => (
                        <button
                          key={opt.value}
                          onClick={() => setMuteDuration(opt.value)}
                          aria-pressed={muteDuration === opt.value}
                          className={`h-9 rounded-lg text-sm font-medium cursor-pointer transition-colors ${
                            muteDuration === opt.value
                              ? 'bg-fg text-bg font-semibold'
                              : 'bg-surface-2 text-fg-2 hover:bg-raised hover:text-fg'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="mb-2">
                  <label className="block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5">
                    Reason
                  </label>
                  <textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="input text-sm resize-none h-20"
                    placeholder="Optional. Shows up in the audit log."
                  />
                </div>
              </div>

              <div className="bg-surface-2 px-6 py-4 flex gap-3 justify-end">
                <button
                  onClick={() => setShowReasonModal(null)}
                  className="h-9 px-4 rounded-lg text-sm font-medium text-fg-2 hover:text-fg hover:bg-raised cursor-pointer transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleAction}
                  className={`${showReasonModal.action === 'mute' ? 'btn-primary' : 'btn-danger'} text-sm cursor-pointer`}
                >
                  {showReasonModal.action === 'kick' ? 'Kick' : showReasonModal.action === 'ban' ? 'Ban' : 'Mute'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
