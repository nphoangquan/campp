import { useState, useEffect, useRef } from 'react';
import {
  Crown,
  X,
  Plus,
  Shield,
  Users,
  Lock,
  Paintbrush,
  Gavel,
  ScrollText,
  UserX,
  Image,
  ImagePlus,
  Link2,
  Copy,
  UserPlus,
  Search,
  LogOut,
  Ban,
  Unlock,
  MicOff,
  Mic,
  Tag,
  Pencil,
  Trash2,
  Sparkles,
  ClipboardList,
  Smile,
  Flag,
} from '../ui/icons';
import ServerEmojiPage from '../settings/ServerEmojiPage';
import TransferOwnershipCard from '../settings/TransferOwnershipCard';
import ActiveInvitesCard from '../settings/ActiveInvitesCard';
import ReportsPage from '../settings/ReportsPage';
import {
  SettingsShell,
  NavSection,
  NavItem,
  Page,
  Card,
  Field,
  Switch,
  SettingRow,
  Swatch,
  SaveBar,
  Tile,
  labelCls,
} from '../settings/kit';
import { avatarStyle, nameStyle } from '../../utils/identity';
import { usePermissions, invalidateRoles, outranks } from '../../hooks/usePermissions';
import { useServerStore } from '../../stores/useServerStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { roleApi, moderationApi } from '../../services/api/moderation.api';
import { serverApi } from '../../services/api/server.api';
import { messageApi } from '../../services/api/message.api';
import { toast } from 'sonner';
import type { Role, BanEntry, AuditLogEntry, ServerMember, ServerData } from '../../types';
import { Permissions, PERMISSION_LABELS } from '../../types';
import DiscoveryCard from '../settings/DiscoveryCard';
import Select from '../ui/controls/Select';

export type Page = 'overview' | 'invites' | 'roles' | 'emoji' | 'members' | 'bans' | 'reports' | 'audit-log';
type RoleTab = 'display' | 'permissions' | 'members';

const PRESET_COLORS = [
  '#5f646a',
  '#0b6f63',
  '#3fd1bf',
  '#5a6512',
  '#b9c25a',
  '#6a35c9',
  '#a98bff',
  '#a01db3',
  '#e47af0',
  '#a3245f',
  '#f07aa8',
  '#8a4b1f',
  '#d99a6c',
  '#34373b',
];

const BANNER_COLORS = [
  '#121314',
  '#34373b',
  '#5f646a',
  '#c6d0da',
  '#0b6f63',
  '#3fd1bf',
  '#5a6512',
  '#b9c25a',
  '#6a35c9',
  '#a98bff',
  '#a01db3',
  '#e47af0',
  '#a3245f',
  '#f07aa8',
  '#8a4b1f',
  '#e4ae39',
];

const PERMISSION_DESCRIPTIONS: Record<number, string> = {
  [Permissions.ADMINISTRATOR]: 'Full access to all server settings and actions.',
  [Permissions.MANAGE_SERVER]: 'Edit server name, icon and other settings.',
  [Permissions.MANAGE_CHANNELS]: 'Create, edit, and delete channels.',
  [Permissions.MANAGE_ROLES]: 'Create, edit, and delete roles below this one.',
  [Permissions.KICK_MEMBERS]: 'Remove members from the server.',
  [Permissions.BAN_MEMBERS]: 'Permanently ban members from the server.',
  [Permissions.MANAGE_MESSAGES]: 'Delete or pin messages from other members.',
  [Permissions.SEND_MESSAGES]: 'Send messages in text channels.',
  [Permissions.READ_MESSAGES]: 'See channels and read their messages. Channels can override this.',
  [Permissions.ATTACH_FILES]: 'Upload files and media in messages.',
  [Permissions.ADD_REACTIONS]: 'Add emoji reactions to messages.',
  [Permissions.MUTE_MEMBERS]: 'Temporarily mute members in the server.',
};

interface Props {
  onClose: () => void;
  /** Page to open on (e.g. 'reports' from a report toast) */
  initialPage?: Page;
}

export default function ServerSettings({ onClose, initialPage }: Props) {
  const { currentServer, members, updateServer } = useServerStore();
  const user = useAuthStore((s) => s.user);
  const [page, setPage] = useState<Page>(initialPage ?? 'overview');

  const [roles, setRoles] = useState<Role[]>([]);
  const [bans, setBans] = useState<BanEntry[]>([]);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [logsHasMore, setLogsHasMore] = useState(false);
  const loadOlderLogs = async () => {
    const last = logs[logs.length - 1];
    if (!last || !currentServer) return;
    try {
      const { logs: more, hasMore } = await moderationApi.getAuditLog(currentServer._id, last._id);
      setLogs((prev) => [...prev, ...more]);
      setLogsHasMore(!!hasMore);
    } catch {
      toast.error("Couldn't load older entries. Try again.");
    }
  };
  const [loading, setLoading] = useState(false);

  const [selectedRole, setSelectedRole] = useState<Role | null>(null);
  const [roleTab, setRoleTab] = useState<RoleTab>('display');

  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState('#5f646a');
  const [editPerms, setEditPerms] = useState(0);
  const [showCustomColor, setShowCustomColor] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);

  const colorInputRef = useRef<HTMLInputElement>(null);

  const isOwner = currentServer?.ownerId === user?._id;
  // Check if user is a moderator (or admin) in the server
  const getUserServerRole = () => {
    if (!currentServer || !user) return 'member';
    const sm = currentServer.members.find((m) => m.userId === user._id);
    return sm?.role || 'member';
  };
  const userServerRole = getUserServerRole();
  const isModerator = userServerRole === 'moderator' || userServerRole === 'admin';
  const perms = usePermissions();
  // Each page needs its own permission; the view opens for anyone who can use at least one.
  const allowed: Record<Page, boolean> = {
    overview: perms.canManageServer,
    invites: perms.canManageServer,
    roles: perms.canManageRoles,
    emoji: perms.canManageServer,
    members: perms.canModerate || perms.canManageRoles,
    bans: perms.canBan,
    reports: perms.canModerate || perms.can(Permissions.MANAGE_MESSAGES),
    'audit-log': perms.canModerate || perms.canManageRoles,
  };
  const canAccessSettings = isOwner || Object.values(allowed).some(Boolean);
  const firstAllowed = (Object.keys(allowed) as Page[]).find((k) => allowed[k]);
  useEffect(() => {
    if (!allowed[page] && firstAllowed) setPage(firstAllowed);
  }, [allowed[page], firstAllowed]);

  useEffect(() => {
    if (!currentServer) return;
    loadPageData();
  }, [currentServer?._id, page]);

  useEffect(() => {
    if (selectedRole) {
      setEditName(selectedRole.name);
      setEditColor(selectedRole.color);
      setEditPerms(selectedRole.permissions);
      setHasChanges(false);
    }
  }, [selectedRole]);

  const loadPageData = async () => {
    if (!currentServer) return;
    setLoading(true);
    try {
      if (page === 'overview' || page === 'invites' || page === 'emoji' || page === 'reports') {
        setLoading(false);
        return;
      }
      if (page === 'roles') {
        const [{ roles: r }, { server }] = await Promise.all([
          roleApi.getRoles(currentServer._id),
          serverApi.getServer(currentServer._id),
        ]);
        updateServer(server);
        setRoles(r);
        if (!selectedRole && r.length > 0) setSelectedRole(r[0]);
      } else if (page === 'bans') {
        const { bans: b } = await moderationApi.getBans(currentServer._id);
        setBans(b);
      } else {
        const { logs: l, hasMore } = await moderationApi.getAuditLog(currentServer._id);
        setLogs(l);
        setLogsHasMore(!!hasMore);
      }
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to load data';
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleCreateRole = async (data?: { name: string; color: string }) => {
    if (!currentServer) return;
    const name = (data?.name?.trim() || 'new role').slice(0, 100);
    const color = data?.color || '#5f646a';
    try {
      const { role } = await roleApi.createRole(currentServer._id, { name, color });
      setRoles((prev) => [...prev, role]);
      setSelectedRole(role);
      setRoleTab('display');
      toast.success('Role created');
      if (currentServer) invalidateRoles(currentServer._id);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to create role';
      toast.error(msg);
      throw err;
    }
  };

  const handleSaveRole = async () => {
    if (!selectedRole) return;
    try {
      const { role } = await roleApi.updateRole(selectedRole._id, {
        name: editName,
        color: editColor,
        permissions: editPerms,
      });
      setRoles((prev) => prev.map((r) => (r._id === role._id ? role : r)));
      setSelectedRole(role);
      setHasChanges(false);
      toast.success('Role saved');
      if (currentServer) invalidateRoles(currentServer._id);
    } catch {
      toast.error("Couldn't save the role. Try again.");
    }
  };

  const handleDeleteRole = async () => {
    if (!selectedRole || selectedRole.isSystemRole) return;
    try {
      await roleApi.deleteRole(selectedRole._id);
      const updated = roles.filter((r) => r._id !== selectedRole._id);
      setRoles(updated);
      setSelectedRole(updated[0] || null);
      toast.success('Role deleted');
      if (currentServer) invalidateRoles(currentServer._id);
    } catch {
      toast.error("Couldn't delete the role. Try again.");
    }
  };

  const handleResetChanges = () => {
    if (!selectedRole) return;
    setEditName(selectedRole.name);
    setEditColor(selectedRole.color);
    setEditPerms(selectedRole.permissions);
    setHasChanges(false);
  };

  const markChanged = () => setHasChanges(true);

  const handleUnban = async (memberId: string) => {
    if (!currentServer) return;
    try {
      await moderationApi.unban(currentServer._id, memberId);
      setBans((prev) => prev.filter((b) => b.userId._id !== memberId));
      toast.success('Ban revoked');
    } catch {
      toast.error("Couldn't revoke the ban. Try again.");
    }
  };

  const formatDate = (d: string) =>
    new Date(d).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

  const actionLabels: Record<string, string> = {
    MEMBER_KICK: 'kicked',
    MEMBER_BAN: 'banned',
    MEMBER_UNBAN: 'unbanned',
    MEMBER_MUTE: 'muted',
    MEMBER_UNMUTE: 'unmuted',
    ROLE_CREATE: 'created role',
    ROLE_UPDATE: 'updated role',
    ROLE_DELETE: 'deleted role',
    ROLE_ASSIGN: 'assigned role to',
    ROLE_REMOVE: 'removed role from',
    OWNER_TRANSFER: 'made the server owner',
  };

  const actionIcons: Record<string, React.ReactNode> = {
    MEMBER_KICK: <LogOut className="w-4 h-4" />,
    MEMBER_BAN: <Ban className="w-4 h-4" />,
    MEMBER_UNBAN: <Unlock className="w-4 h-4" />,
    MEMBER_MUTE: <MicOff className="w-4 h-4" />,
    MEMBER_UNMUTE: <Mic className="w-4 h-4" />,
    ROLE_CREATE: <Sparkles className="w-4 h-4" />,
    ROLE_UPDATE: <Pencil className="w-4 h-4" />,
    ROLE_DELETE: <Trash2 className="w-4 h-4" />,
    ROLE_ASSIGN: <Tag className="w-4 h-4" />,
    ROLE_REMOVE: <Tag className="w-4 h-4" />,
    OWNER_TRANSFER: <Crown className="w-4 h-4" />,
  };

  if (!currentServer || !canAccessSettings) return null;

  const item = (key: Page, label: string, icon: React.ReactNode) => (
    <NavItem icon={icon} label={label} active={page === key} onClick={() => setPage(key)} />
  );

  return (
    <SettingsShell
      badge={
        <Tile
          src={currentServer.icon}
          letter={currentServer.name.charAt(0).toUpperCase()}
          style={{ background: 'var(--fg)', color: 'var(--bg)' }}
        />
      }
      title={currentServer.name}
      caption="Server settings"
      onClose={onClose}
      nav={
        <>
          {(allowed.overview || allowed.invites || allowed.roles || allowed.emoji) && (
            <NavSection title="Server">
              {allowed.overview && item('overview', 'Overview', <Image className="w-4 h-4" />)}
              {allowed.invites && item('invites', 'Invites', <Link2 className="w-4 h-4" />)}
              {allowed.roles && item('roles', 'Roles', <Shield className="w-4 h-4" />)}
              {allowed.emoji && item('emoji', 'Emoji', <Smile className="w-4 h-4" />)}
            </NavSection>
          )}
          {(allowed.members || allowed.bans || allowed.reports || allowed['audit-log']) && (
            <NavSection title="Moderation">
              {allowed.members && item('members', 'Members', <Users className="w-4 h-4" />)}
              {allowed.bans && item('bans', 'Bans', <UserX className="w-4 h-4" />)}
              {allowed.reports && item('reports', 'Reports', <Flag className="w-4 h-4" />)}
              {allowed['audit-log'] && item('audit-log', 'Audit log', <ScrollText className="w-4 h-4" />)}
            </NavSection>
          )}
        </>
      }
    >
      {loading && page !== 'roles' ? (
        <div className="flex-1 overflow-hidden px-5 md:px-10 pt-8 space-y-4 max-w-[720px]" aria-label="Loading">
          <div className="h-7 w-48 rounded-md bg-surface animate-pulse motion-reduce:animate-none" />
          <div className="h-40 rounded-xl bg-surface animate-pulse motion-reduce:animate-none" />
          <div className="h-28 rounded-xl bg-surface animate-pulse motion-reduce:animate-none" />
        </div>
      ) : page === 'overview' ? (
        <OverviewPage currentServer={currentServer} />
      ) : page === 'invites' ? (
        <InvitesPage currentServer={currentServer} />
      ) : page === 'roles' ? (
        <RolesPage
          roles={roles}
          loading={loading}
          selectedRole={selectedRole}
          setSelectedRole={setSelectedRole}
          roleTab={roleTab}
          setRoleTab={setRoleTab}
          editName={editName}
          setEditName={(v) => {
            setEditName(v);
            markChanged();
          }}
          editColor={editColor}
          setEditColor={(v) => {
            setEditColor(v);
            markChanged();
          }}
          editPerms={editPerms}
          setEditPerms={(v) => {
            setEditPerms(v);
            markChanged();
          }}
          showCustomColor={showCustomColor}
          setShowCustomColor={setShowCustomColor}
          colorInputRef={colorInputRef}
          hasChanges={hasChanges}
          onSave={handleSaveRole}
          onReset={handleResetChanges}
          onDelete={handleDeleteRole}
          onCreate={handleCreateRole}
          canCreateRole={perms.canManageRoles}
          members={members}
          currentServer={currentServer}
          isOwner={isOwner}
          isModerator={isModerator}
          onRefreshServer={async () => {
            if (!currentServer) return;
            const { server } = await serverApi.getServer(currentServer._id);
            updateServer(server);
          }}
        />
      ) : page === 'emoji' ? (
        <ServerEmojiPage serverId={currentServer._id} />
      ) : page === 'members' ? (
        <MembersPage
          serverId={currentServer._id}
          ownerId={currentServer.ownerId}
          meId={user?._id ?? ''}
          perms={perms}
        />
      ) : page === 'bans' ? (
        <BansPage bans={bans} onUnban={handleUnban} />
      ) : page === 'reports' ? (
        <ReportsPage serverId={currentServer._id} />
      ) : (
        <AuditLogPage
          logs={logs}
          hasMore={logsHasMore}
          onLoadMore={loadOlderLogs}
          actionLabels={actionLabels}
          actionIcons={actionIcons}
          formatDate={formatDate}
        />
      )}
    </SettingsShell>
  );
}

/* ===== Overview Page ===== */
function OverviewPage({
  currentServer,
}: {
  currentServer: { _id: string; name: string; description?: string; icon?: string; banner?: string };
}) {
  const { updateServer } = useServerStore();
  const [name, setName] = useState(currentServer.name);
  const [description, setDescription] = useState(currentServer.description || '');
  const [icon, setIcon] = useState(currentServer.icon || '');
  const [banner, setBanner] = useState(currentServer.banner || '');
  const [saving, setSaving] = useState(false);
  const [uploadingIcon, setUploadingIcon] = useState(false);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const iconInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  const hasChanges =
    name !== currentServer.name ||
    description !== (currentServer.description || '') ||
    icon !== (currentServer.icon || '') ||
    banner !== (currentServer.banner || '');

  const handleSave = async () => {
    if (!hasChanges) return;
    setSaving(true);
    try {
      const { server } = await serverApi.updateServer(currentServer._id, {
        name,
        description: description || undefined,
        icon: icon || undefined,
        banner: banner || undefined,
      });
      updateServer(server);
      toast.success('Server updated');
    } catch {
      toast.error("Couldn't save your changes. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleIconUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    const files = fileList ? Array.from(fileList) : [];
    e.target.value = '';
    if (!files.length) return;
    setUploadingIcon(true);
    try {
      const { attachments } = await messageApi.uploadFiles(files);
      const img = attachments.find((a) => a.type === 'image');
      if (img) {
        setIcon(img.url);
      } else {
        toast.error("That file isn't an image. Pick a PNG, JPG or GIF.");
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : (err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Upload failed';
      toast.error(msg);
    } finally {
      setUploadingIcon(false);
    }
  };

  const handleBannerUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    const files = fileList ? Array.from(fileList) : [];
    e.target.value = '';
    if (!files.length) return;
    setUploadingBanner(true);
    try {
      const { attachments } = await messageApi.uploadFiles(files);
      const img = attachments.find((a) => a.type === 'image');
      if (img) {
        setBanner(img.url);
      } else {
        toast.error("That file isn't an image. Pick a PNG, JPG or GIF.");
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : (err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Upload failed';
      toast.error(msg);
    } finally {
      setUploadingBanner(false);
    }
  };

  const isBannerImage = banner && (banner.startsWith('http://') || banner.startsWith('https://'));

  return (
    <>
      <Page title="Overview" description="How your server looks in the sidebar and on invite links.">
        <Card title="Identity">
          <div className="flex items-center gap-4 mb-5">
            <Tile
              src={icon}
              letter={(name || '?').charAt(0).toUpperCase()}
              style={{ background: 'var(--fg)', color: 'var(--bg)' }}
              size={72}
            />
            <div>
              <div className="flex flex-wrap gap-2">
                <input ref={iconInputRef} type="file" accept="image/*" className="hidden" onChange={handleIconUpload} />
                <button
                  onClick={() => iconInputRef.current?.click()}
                  disabled={uploadingIcon}
                  className="btn-primary text-sm h-9 py-0 inline-flex items-center gap-1.5"
                >
                  <ImagePlus className="w-4 h-4" />
                  {uploadingIcon ? 'Uploading…' : 'Change icon'}
                </button>
                {icon && (
                  <button onClick={() => setIcon('')} className="btn-secondary text-sm h-9 py-0">
                    Remove
                  </button>
                )}
              </div>
              <p className="text-fg-3 text-xs mt-2">Square images work best, at least 512 × 512.</p>
            </div>
          </div>
          <div className="space-y-4">
            <Field label="Server name" htmlFor="ss-name">
              <input
                id="ss-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="input"
                placeholder="Hội Bạn Thân Sài Gòn"
              />
            </Field>
            <Field
              label="Description"
              htmlFor="ss-desc"
              hint="Shown on the invite page."
              counter={`${description.length}/500`}
            >
              <textarea
                id="ss-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value.slice(0, 500))}
                className="input min-h-[88px] resize-y"
                placeholder="Chỗ tụ tập chơi game và tám chuyện mỗi tối"
                maxLength={500}
              />
            </Field>
          </div>
        </Card>

        <Card
          title="Banner"
          description="Sits behind the server name in the channel sidebar and on invites. Pick a colour or upload an image."
        >
          <div
            className="rounded-lg overflow-hidden h-28 mb-4 bg-surface-2 flex items-end p-3"
            style={
              banner
                ? isBannerImage
                  ? { backgroundImage: `url(${banner})`, backgroundSize: 'cover', backgroundPosition: 'center' }
                  : { backgroundColor: banner }
                : undefined
            }
          >
            {!banner && <span className="text-fg-3 text-[13px]">No banner yet</span>}
          </div>
          <div className="grid grid-cols-8 gap-2 w-fit mb-4">
            {BANNER_COLORS.map((c) => (
              <Swatch key={c} color={c} selected={banner === c} onClick={() => setBanner(c)} />
            ))}
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            <input ref={bannerInputRef} type="file" accept="image/*" className="hidden" onChange={handleBannerUpload} />
            <button
              onClick={() => bannerInputRef.current?.click()}
              disabled={uploadingBanner}
              className="btn-secondary text-sm h-9 py-0 inline-flex items-center gap-1.5"
            >
              <ImagePlus className="w-4 h-4" />
              {uploadingBanner ? 'Uploading…' : 'Upload image'}
            </button>
            {banner && (
              <button
                onClick={() => setBanner('')}
                className="h-9 px-3 rounded-lg text-sm font-medium text-fg-3 hover:text-mention hover:bg-surface-2 cursor-pointer transition-colors"
              >
                Remove banner
              </button>
            )}
          </div>
        </Card>
        <DiscoveryCard server={currentServer as ServerData} />
        <TransferOwnershipCard />
      </Page>
      <SaveBar
        visible={hasChanges}
        saving={saving}
        onSave={handleSave}
        onReset={() => {
          setName(currentServer.name);
          setDescription(currentServer.description || '');
          setIcon(currentServer.icon || '');
          setBanner(currentServer.banner || '');
        }}
      />
    </>
  );
}

/* ===== Invites Page ===== */
function InvitesPage({ currentServer }: { currentServer: { _id: string; name: string; inviteCode: string } }) {
  const { updateServer } = useServerStore();
  const [regenerating, setRegenerating] = useState(false);

  const inviteUrl = typeof window !== 'undefined' ? `${window.location.origin}/invite/${currentServer.inviteCode}` : '';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      toast.success('Invite link copied');
    } catch {
      toast.error("Couldn't copy. Select the link and copy it by hand.");
    }
  };

  const handleRegenerate = async () => {
    setRegenerating(true);
    try {
      const { server } = await serverApi.regenerateInvite(currentServer._id);
      updateServer(server);
      toast.success('New invite link created');

      const newUrl = `${window.location.origin}/invite/${server.inviteCode}`;
      await navigator.clipboard.writeText(newUrl);
      toast.success('New link copied to clipboard');
    } catch {
      toast.error("Couldn't make a new link. Try again.");
    } finally {
      setRegenerating(false);
    }
  };

  return (
    <Page
      title="Invites"
      description="Links that let people join. Members make their own, with an expiry and use limit, from Invite people."
    >
      <ActiveInvitesCard serverId={currentServer._id} />

      <Card
        title="Permanent link"
        description="The server's own link: it never expires and has no use limit. Share it carefully."
      >
        <div className="flex items-center gap-2">
          <button
            onClick={handleCopy}
            className="flex-1 min-w-0 flex items-center justify-between gap-3 px-3 h-10 bg-surface-2 rounded-lg hover:bg-raised transition-colors cursor-pointer text-left"
            title="Copy link"
          >
            <span className="text-fg text-sm truncate tabular-nums">{inviteUrl}</span>
            <Copy className="w-4 h-4 text-fg-3 shrink-0" />
          </button>
          <button onClick={handleCopy} className="btn-primary text-sm h-10 py-0 shrink-0">
            Copy
          </button>
        </div>
      </Card>

      <Card
        title="Replace the permanent link"
        description="Makes a new permanent link and copies it. The current one stops working straight away."
        action={
          <button
            onClick={handleRegenerate}
            disabled={regenerating}
            className="btn-secondary text-sm h-9 py-0 inline-flex items-center gap-1.5 shrink-0"
          >
            {regenerating ? (
              <>
                <span className="w-3.5 h-3.5 border-2 border-fg-4 border-t-fg rounded-full animate-spin" />
                Creating…
              </>
            ) : (
              <>
                <Link2 className="w-4 h-4" />
                New link
              </>
            )}
          </button>
        }
      />
    </Page>
  );
}

/* ===== Roles Page ===== */
function RolesPage({
  roles,
  loading,
  selectedRole,
  setSelectedRole,
  roleTab,
  setRoleTab,
  editName,
  setEditName,
  editColor,
  setEditColor,
  editPerms,
  setEditPerms,
  showCustomColor,
  setShowCustomColor,
  colorInputRef,
  hasChanges,
  onSave,
  onReset,
  onDelete,
  onCreate,
  canCreateRole,
  members,
  currentServer,
  isOwner,
  isModerator,
  onRefreshServer,
}: {
  roles: Role[];
  loading: boolean;
  selectedRole: Role | null;
  setSelectedRole: (r: Role) => void;
  roleTab: RoleTab;
  setRoleTab: (t: RoleTab) => void;
  editName: string;
  setEditName: (v: string) => void;
  editColor: string;
  setEditColor: (v: string) => void;
  editPerms: number;
  setEditPerms: (v: number) => void;
  showCustomColor: boolean;
  setShowCustomColor: (v: boolean) => void;
  colorInputRef: React.RefObject<HTMLInputElement | null>;
  hasChanges: boolean;
  onSave: () => void;
  onReset: () => void;
  onDelete: () => void;
  onCreate: (data?: { name: string; color: string }) => void;
  canCreateRole: boolean;
  members: { _id: string; displayName: string; avatar: string; status: string }[];
  currentServer: { _id: string; members: ServerMember[] };
  isOwner: boolean;
  isModerator: boolean;
  onRefreshServer?: () => Promise<void>;
}) {
  const [showCreateRoleModal, setShowCreateRoleModal] = useState(false);
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleColor, setNewRoleColor] = useState('#5f646a');
  const [creating, setCreating] = useState(false);

  const openCreateModal = () => {
    setNewRoleName('');
    setNewRoleColor('#5f646a');
    setShowCreateRoleModal(true);
  };

  const submitCreateRole = async () => {
    setCreating(true);
    try {
      await Promise.resolve(onCreate({ name: newRoleName.trim() || 'new role', color: newRoleColor }));
      setShowCreateRoleModal(false);
    } catch {
      // Parent already shows toast; keep modal open
    } finally {
      setCreating(false);
    }
  };

  const countFor = (role: Role) =>
    role.isSystemRole
      ? role.type === 'member'
        ? currentServer.members.length
        : currentServer.members.filter((m) => m.role === role.type).length
      : currentServer.members.filter((m) => (m.customRoleIds ?? []).includes(role._id)).length;

  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => setConfirmDelete(false), [selectedRole?._id]);

  return (
    <div className="flex-1 flex flex-col md:flex-row min-h-0">
      {showCreateRoleModal && (
        <div
          data-settings-modal
          className="fixed inset-0 z-60 flex items-center justify-center bg-black/50 px-4"
          onClick={() => !creating && setShowCreateRoleModal(false)}
        >
          <form
            role="dialog"
            aria-label="Create role"
            onSubmit={(e) => {
              e.preventDefault();
              submitCreateRole();
            }}
            onKeyDown={(e) => e.key === 'Escape' && !creating && setShowCreateRoleModal(false)}
            className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-md p-6 animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-fg font-bold text-lg">Create a role</h3>
            <p className="text-fg-3 text-sm mt-1 mb-5">You can change permissions right after.</p>
            <div className="space-y-4">
              <Field label="Role name" htmlFor="new-role-name">
                <input
                  id="new-role-name"
                  type="text"
                  value={newRoleName}
                  onChange={(e) => setNewRoleName(e.target.value.slice(0, 100))}
                  placeholder="Đội trưởng"
                  className="input"
                  autoFocus
                />
              </Field>
              <div>
                <p className={labelCls}>Colour</p>
                <div className="flex flex-wrap gap-2">
                  {PRESET_COLORS.map((c) => (
                    <Swatch key={c} color={c} selected={newRoleColor === c} onClick={() => setNewRoleColor(c)} />
                  ))}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-6">
              <button
                type="button"
                onClick={() => !creating && setShowCreateRoleModal(false)}
                className="btn-secondary text-sm h-9 py-0"
                disabled={creating}
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary text-sm h-9 py-0" disabled={creating}>
                {creating ? 'Creating…' : 'Create role'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Role list */}
      <div className="md:w-60 shrink-0 flex flex-col md:pt-8 pt-4 px-3 md:pl-6 md:pr-2 min-h-0">
        <div className="flex items-center justify-between px-2 mb-2 max-md:pr-12">
          <span className="text-fg-3 text-[11px] font-semibold uppercase tracking-[0.08em]">
            Roles <span className="text-fg-4 tabular-nums">{roles.length}</span>
          </span>
          {canCreateRole && (
            <button
              onClick={openCreateModal}
              className="h-7 pl-1.5 pr-2.5 rounded-lg bg-surface text-fg-2 hover:text-fg shadow-[var(--shadow-soft)] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" /> New
            </button>
          )}
        </div>
        <div className="flex md:flex-col gap-0.5 overflow-x-auto md:overflow-y-auto pb-2 [scrollbar-width:none]">
          {loading && roles.length === 0
            ? [0, 1, 2].map((i) => (
                <div key={i} className="h-9 rounded-lg bg-surface/70 animate-pulse motion-reduce:animate-none" />
              ))
            : [...roles]
                .sort((a, b) => (b.position ?? 0) - (a.position ?? 0))
                .map((role) => {
                  const active = selectedRole?._id === role._id;
                  return (
                    <button
                      key={role._id}
                      onClick={() => {
                        setSelectedRole(role);
                        setRoleTab('display' as RoleTab);
                      }}
                      aria-current={active ? 'true' : undefined}
                      className={`shrink-0 md:w-full flex items-center gap-2.5 px-2.5 h-9 rounded-lg text-left cursor-pointer transition-colors ${active ? 'bg-surface text-fg shadow-[var(--shadow-soft)]' : 'text-fg-2 hover:bg-surface/70 hover:text-fg'}`}
                    >
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: role.color }} />
                      <span className={`text-sm truncate flex-1 min-w-0 ${active ? 'font-semibold' : 'font-medium'}`}>
                        {role.name}
                      </span>
                      <span className="text-fg-4 text-xs tabular-nums shrink-0">{countFor(role)}</span>
                    </button>
                  );
                })}
        </div>
      </div>

      {/* Editor */}
      {selectedRole ? (
        <div className="flex-1 min-w-0 flex flex-col min-h-0 relative">
          <div className="flex-1 overflow-y-auto">
            <div className="max-w-[680px] px-5 md:px-8 pt-6 md:pt-8 pb-32">
              <div className="flex items-center gap-2.5 pr-12">
                <h1 className="text-fg font-bold text-[22px] tracking-[-0.01em] leading-tight truncate">
                  {selectedRole.name}
                </h1>
                {selectedRole.isSystemRole && (
                  <span className="text-[11px] font-semibold text-fg-3 bg-surface rounded-md px-1.5 py-0.5 shrink-0">
                    Built-in
                  </span>
                )}
              </div>
              <div
                role="tablist"
                aria-label="Role sections"
                className="inline-flex max-w-full overflow-x-auto [scrollbar-width:none] items-center gap-0.5 p-1 rounded-lg bg-surface mt-4 mb-5"
              >
                {(
                  [
                    { key: 'display', icon: <Paintbrush className="w-3.5 h-3.5" />, label: 'Display' },
                    { key: 'permissions', icon: <Lock className="w-3.5 h-3.5" />, label: 'Permissions' },
                    {
                      key: 'members',
                      icon: <Users className="w-3.5 h-3.5" />,
                      label: `Members · ${countFor(selectedRole)}`,
                    },
                  ] as { key: RoleTab; icon: React.ReactNode; label: string }[]
                ).map((t) => (
                  <button
                    key={t.key}
                    role="tab"
                    aria-selected={roleTab === t.key}
                    onClick={() => setRoleTab(t.key)}
                    className={`h-8 px-3 rounded-md text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-all ${roleTab === t.key ? 'bg-surface-2 text-fg' : 'text-fg-3 hover:text-fg'}`}
                  >
                    {t.icon}
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="space-y-4">
                {roleTab === 'display' && (
                  <>
                    <DisplayTab
                      editName={editName}
                      setEditName={setEditName}
                      editColor={editColor}
                      setEditColor={setEditColor}
                      showCustomColor={showCustomColor}
                      setShowCustomColor={setShowCustomColor}
                      colorInputRef={colorInputRef}
                      isDefault={selectedRole.isSystemRole}
                    />
                    {!selectedRole.isSystemRole && (
                      <Card
                        danger
                        title="Delete role"
                        description={`Everyone with ${selectedRole.name} loses it and the permissions it grants.`}
                        action={
                          confirmDelete ? (
                            <span className="flex gap-2 shrink-0">
                              <button
                                onClick={() => setConfirmDelete(false)}
                                className="h-9 px-3 rounded-lg text-sm font-medium text-fg-2 hover:bg-surface-2 cursor-pointer"
                              >
                                Keep
                              </button>
                              <button onClick={onDelete} className="btn-danger text-sm h-9 py-0">
                                Delete
                              </button>
                            </span>
                          ) : (
                            <button
                              onClick={() => setConfirmDelete(true)}
                              className="h-9 px-3 rounded-lg text-sm font-semibold bg-[var(--mention-tint)] text-mention cursor-pointer shrink-0 inline-flex items-center gap-1.5"
                            >
                              <Trash2 className="w-4 h-4" /> Delete role
                            </button>
                          )
                        }
                      />
                    )}
                  </>
                )}
                {roleTab === 'permissions' && (
                  <PermissionsTab
                    editPerms={editPerms}
                    togglePerm={(p) => setEditPerms(editPerms ^ p)}
                    isOwner={isOwner}
                    isModerator={isModerator}
                  />
                )}
                {roleTab === 'members' && (
                  <MembersTab
                    role={selectedRole}
                    members={members}
                    serverMembers={currentServer.members}
                    serverId={currentServer._id}
                    onRefreshServer={onRefreshServer}
                  />
                )}
              </div>
            </div>
          </div>
          <SaveBar visible={hasChanges} onSave={onSave} onReset={onReset} />
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center text-fg-3 text-sm px-6 text-center">
          {loading ? '' : 'Pick a role on the left to edit it.'}
        </div>
      )}
    </div>
  );
}

/* ===== Display Tab ===== */
function DisplayTab({
  editName,
  setEditName,
  editColor,
  setEditColor,
  showCustomColor,
  setShowCustomColor,
  colorInputRef,
  isDefault,
}: {
  editName: string;
  setEditName: (v: string) => void;
  editColor: string;
  setEditColor: (v: string) => void;
  showCustomColor: boolean;
  setShowCustomColor: (v: boolean) => void;
  colorInputRef: React.RefObject<HTMLInputElement | null>;
  isDefault: boolean;
}) {
  return (
    <Card>
      <div className="space-y-5">
        <Field label="Role name" htmlFor="role-name" hint={isDefault ? 'Built-in roles keep their name.' : undefined}>
          <input
            id="role-name"
            type="text"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            className="input disabled:opacity-60"
            placeholder="Đội trưởng"
            disabled={isDefault}
          />
        </Field>

        <div>
          <p className={labelCls}>Colour</p>
          <p className="text-fg-3 text-[13px] mb-3">
            Marks the role in this list and on role badges. Member names keep each person's own colour.
          </p>
          <div className="flex flex-wrap gap-2">
            {PRESET_COLORS.map((color) => (
              <Swatch
                key={color}
                color={color}
                selected={editColor === color && !showCustomColor}
                onClick={() => {
                  setEditColor(color);
                  setShowCustomColor(false);
                }}
              />
            ))}
            <button
              type="button"
              onClick={() => {
                setShowCustomColor(true);
                setTimeout(() => colorInputRef.current?.click(), 50);
              }}
              aria-label="Custom colour"
              title="Custom colour"
              aria-pressed={showCustomColor}
              className={`w-8 h-8 rounded-lg cursor-pointer transition-transform flex items-center justify-center ${showCustomColor ? 'ring-2 ring-fg ring-offset-2 ring-offset-surface' : 'bg-surface-2 hover:bg-raised hover:scale-105'}`}
              style={showCustomColor ? { backgroundColor: editColor } : undefined}
            >
              {!showCustomColor && <Paintbrush className="w-3.5 h-3.5 text-fg-3" />}
            </button>
          </div>

          {showCustomColor && (
            <div className="mt-3 flex items-center gap-3">
              <input
                ref={colorInputRef as React.RefObject<HTMLInputElement>}
                type="color"
                value={editColor}
                onChange={(e) => setEditColor(e.target.value)}
                aria-label="Pick a colour"
                className="w-10 h-10 rounded-lg cursor-pointer border-0 bg-transparent [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-lg [&::-webkit-color-swatch]:border-0"
              />
              <label className="flex items-center h-10 bg-surface-2 rounded-lg px-3 gap-1 focus-within:ring-4 focus-within:ring-link/15">
                <span className="text-fg-3 text-sm">#</span>
                <input
                  type="text"
                  aria-label="Hex colour"
                  value={editColor.replace('#', '')}
                  onChange={(e) => {
                    const v = e.target.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 6);
                    setEditColor('#' + v);
                  }}
                  className="bg-transparent text-fg text-sm w-20 outline-none focus-visible:outline-none tabular-nums uppercase"
                  maxLength={6}
                />
              </label>
            </div>
          )}
        </div>

        <div>
          <p className={labelCls}>Preview</p>
          <div className="rounded-lg bg-surface-2 p-3 flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 h-6 px-2 rounded-md bg-surface text-[13px] font-medium text-fg">
              <span
                aria-hidden="true"
                className="block w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: editColor }}
              />
              {editName || 'Role'}
            </span>
            <span className="text-fg-3 text-xs">as it shows on a member</span>
          </div>
        </div>
      </div>
    </Card>
  );
}

/* ===== Permissions Tab ===== */
function PermissionsTab({
  editPerms,
  togglePerm,
  isOwner,
}: {
  editPerms: number;
  togglePerm: (p: number) => void;
  isOwner: boolean;
  isModerator?: boolean;
}) {
  // Owner: sees and can toggle all permissions. Moderator: only moderation and below (no Administrator / Manage Server / Manage Channels / Manage Roles).
  const ADMIN_ONLY_PERMS = new Set([
    Permissions.ADMINISTRATOR,
    Permissions.MANAGE_SERVER,
    Permissions.MANAGE_CHANNELS,
    Permissions.MANAGE_ROLES,
  ]);
  const canSeeAdminPerms = isOwner;
  const canToggleAdminPerm = isOwner;

  return (
    <Card>
      <div className="divide-y divide-line">
        {Object.entries(Permissions)
          .filter(([, value]) => canSeeAdminPerms || !ADMIN_ONLY_PERMS.has(value))
          .map(([key, value]) => {
            const isEnabled = (editPerms & value) !== 0;
            const isAdmin = value === Permissions.ADMINISTRATOR;
            const locked = (isAdmin || ADMIN_ONLY_PERMS.has(value)) && !canToggleAdminPerm;
            return (
              <SettingRow
                key={key}
                title={
                  <span className="inline-flex items-center gap-2">
                    {PERMISSION_LABELS[value]}
                    {isAdmin && isEnabled && (
                      <span className="text-[11px] font-semibold text-mention bg-[var(--mention-tint)] rounded px-1.5 py-0.5">
                        Grants everything
                      </span>
                    )}
                  </span>
                }
                description={
                  <>
                    {PERMISSION_DESCRIPTIONS[value]}
                    {locked && <span className="block text-fg-4">Only the server owner can change this.</span>}
                  </>
                }
                control={
                  <Switch
                    checked={isEnabled}
                    disabled={locked}
                    onChange={() => togglePerm(value)}
                    label={PERMISSION_LABELS[value]}
                  />
                }
              />
            );
          })}
      </div>
    </Card>
  );
}

/* ===== Members Tab ===== */
function MembersTab({
  role,
  members,
  serverMembers,
  serverId,
  onRefreshServer,
}: {
  role: Role;
  members: { _id: string; displayName: string; avatar: string; status: string; username?: string }[];
  serverMembers: ServerMember[];
  serverId: string;
  onRefreshServer?: () => Promise<void>;
}) {
  const [showAddModal, setShowAddModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [assigning, setAssigning] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [searchResultsToAdd, setSearchResultsToAdd] = useState<typeof members>([]);
  const [searchingToAdd, setSearchingToAdd] = useState(false);
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout>>();

  // System roles: members with this server role. Custom roles: members whose customRoleIds include this role.
  const membersWithRole = role.isSystemRole
    ? (serverMembers
        .filter((sm) => sm.role === role.type || role.type === 'member')
        .map((sm) => members.find((m) => m._id === sm.userId))
        .filter(Boolean) as typeof members)
    : (serverMembers
        .filter((sm) => (sm.customRoleIds ?? []).includes(role._id))
        .map((sm) => members.find((m) => m._id === sm.userId))
        .filter(Boolean) as typeof members);

  const membersWithoutRole = role.isSystemRole
    ? (serverMembers
        .filter((sm) => sm.role !== role.type)
        .map((sm) => members.find((m) => m._id === sm.userId))
        .filter(Boolean) as typeof members)
    : (serverMembers
        .filter((sm) => !(sm.customRoleIds ?? []).includes(role._id))
        .map((sm) => members.find((m) => m._id === sm.userId))
        .filter(Boolean) as typeof members);

  useEffect(() => {
    if (!showAddModal) return;
    if (!searchQuery.trim()) {
      setSearchResultsToAdd([]);
      return;
    }
    searchTimeoutRef.current = setTimeout(() => {
      setSearchingToAdd(true);
      serverApi
        .getMembers(serverId, { search: searchQuery.trim(), limit: 100 })
        .then(({ members: m }) => {
          if (role.isSystemRole) {
            const withoutRole = m.filter(
              (u) =>
                !serverMembers.find((sm) => sm.userId === u._id) ||
                serverMembers.find((sm) => sm.userId === u._id)?.role !== role.type
            );
            setSearchResultsToAdd(withoutRole);
          } else {
            const withoutCustomRole = m.filter(
              (u) => !(serverMembers.find((sm) => sm.userId === u._id)?.customRoleIds ?? []).includes(role._id)
            );
            setSearchResultsToAdd(withoutCustomRole);
          }
        })
        .catch(() => setSearchResultsToAdd([]))
        .finally(() => setSearchingToAdd(false));
    }, 300);
    return () => {
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    };
  }, [showAddModal, searchQuery, serverId, role._id, role.isSystemRole, serverMembers]);

  const filteredToAdd = searchQuery.trim() ? searchResultsToAdd : membersWithoutRole;
  const DISPLAY_LIMIT = 100;
  const toDisplay = filteredToAdd.slice(0, DISPLAY_LIMIT);
  const hasMoreToAdd = filteredToAdd.length > DISPLAY_LIMIT;

  const handleAssign = async (memberId: string) => {
    if (!onRefreshServer) return;
    setAssigning(memberId);
    try {
      if (role.isSystemRole) {
        await roleApi.assignRole(serverId, memberId, role.type);
      } else {
        await roleApi.addCustomRoleToMember(serverId, memberId, role._id);
      }
      await onRefreshServer();
      setShowAddModal(false);
      toast.success('Member added to role');
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to add member';
      toast.error(msg);
    } finally {
      setAssigning(null);
    }
  };

  const handleRemove = async (memberId: string) => {
    if (!onRefreshServer) return;
    if (role.isSystemRole && role.type === 'member') return;
    setRemoving(memberId);
    try {
      if (role.isSystemRole) {
        await roleApi.assignRole(serverId, memberId, 'member');
      } else {
        await roleApi.removeCustomRoleFromMember(serverId, memberId, role._id);
      }
      await onRefreshServer();
      toast.success('Member removed from role');
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to remove member';
      toast.error(msg);
    } finally {
      setRemoving(null);
    }
  };

  const canRemove = onRefreshServer && ((role.isSystemRole && role.type !== 'member') || !role.isSystemRole);

  return (
    <Card
      title={`${membersWithRole.length} ${membersWithRole.length === 1 ? 'member' : 'members'}`}
      description={role.isSystemRole && role.type === 'member' ? 'Everyone in the server has this role.' : undefined}
      action={
        onRefreshServer && !(role.isSystemRole && role.type === 'member') ? (
          <button
            onClick={() => setShowAddModal(true)}
            className="btn-primary text-sm h-9 py-0 inline-flex items-center gap-1.5 shrink-0"
          >
            <UserPlus className="w-4 h-4" /> Add members
          </button>
        ) : undefined
      }
    >
      {membersWithRole.length === 0 ? (
        <p className="text-fg-3 text-sm py-6 text-center">Nobody has this role yet.</p>
      ) : (
        <ul className="space-y-0.5 -mx-2">
          {membersWithRole.map((m) => (
            <li
              key={m._id}
              className="group flex items-center gap-3 px-2 h-12 rounded-lg hover:bg-surface-2 transition-colors"
            >
              <Tile
                src={m.avatar}
                letter={m.displayName?.charAt(0)?.toUpperCase() ?? '?'}
                style={avatarStyle(m._id)}
                size={32}
                round
              />
              <span className="flex-1 min-w-0">
                <span style={nameStyle(m._id)} className="text-sm font-semibold block truncate">
                  {m.displayName || m.username}
                </span>
                {m.username && <span className="text-fg-4 text-xs">@{m.username}</span>}
              </span>
              {canRemove && (
                <button
                  onClick={() => handleRemove(m._id)}
                  disabled={removing === m._id}
                  aria-label={`Remove ${m.displayName} from ${role.name}`}
                  title={role.isSystemRole ? 'Move back to Member' : 'Remove role'}
                  className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-mention hover:bg-[var(--mention-tint)] transition-all cursor-pointer"
                >
                  {removing === m._id ? (
                    <span className="w-3.5 h-3.5 border-2 border-fg-4 border-t-mention rounded-full animate-spin" />
                  ) : (
                    <X className="w-4 h-4" />
                  )}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {showAddModal && (
        <div
          data-settings-modal
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-60 px-4"
          onClick={() => setShowAddModal(false)}
        >
          <div
            role="dialog"
            aria-label={`Add members to ${role.name}`}
            onKeyDown={(e) => e.key === 'Escape' && setShowAddModal(false)}
            className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-md max-h-[70vh] flex flex-col overflow-hidden animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pl-5 pr-3 h-14 shrink-0">
              <h3 className="text-fg font-semibold">Add members to {role.name}</h3>
              <button
                onClick={() => setShowAddModal(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="px-4 pb-3 shrink-0">
              <label className="flex items-center gap-2 h-10 px-3 rounded-lg bg-surface-2 focus-within:ring-4 focus-within:ring-link/15">
                <Search className="w-4 h-4 text-fg-4" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search members"
                  aria-label="Search members"
                  autoFocus
                  className="flex-1 min-w-0 bg-transparent text-sm text-fg placeholder-fg-4 focus:outline-none focus-visible:outline-none"
                />
              </label>
            </div>
            <div className="flex-1 overflow-y-auto px-2 pb-2 min-h-0">
              {searchingToAdd ? (
                <div className="space-y-1 px-2" aria-label="Searching">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="h-12 rounded-lg bg-surface-2 animate-pulse motion-reduce:animate-none" />
                  ))}
                </div>
              ) : filteredToAdd.length === 0 ? (
                <p className="text-fg-3 text-sm text-center py-8">
                  {searchQuery ? 'No member by that name.' : 'Everyone already has this role.'}
                </p>
              ) : (
                <ul className="space-y-0.5">
                  {toDisplay.map((m) => (
                    <li
                      key={m._id}
                      className="flex items-center justify-between gap-3 px-2 h-12 rounded-lg hover:bg-surface-2 transition-colors"
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <Tile
                          src={m.avatar}
                          letter={m.displayName?.charAt(0)?.toUpperCase() ?? '?'}
                          style={avatarStyle(m._id)}
                          size={32}
                          round
                        />
                        <span className="min-w-0">
                          <span style={nameStyle(m._id)} className="text-sm font-semibold block truncate">
                            {m.displayName || m.username}
                          </span>
                          {m.username && <span className="text-fg-4 text-xs">@{m.username}</span>}
                        </span>
                      </span>
                      <button
                        onClick={() => handleAssign(m._id)}
                        disabled={assigning === m._id}
                        className="h-8 px-3 rounded-lg bg-fg text-bg text-[13px] font-semibold hover:opacity-90 cursor-pointer transition shrink-0 disabled:opacity-60"
                      >
                        {assigning === m._id ? 'Adding…' : 'Add'}
                      </button>
                    </li>
                  ))}
                  {hasMoreToAdd && (
                    <li className="text-fg-3 text-xs text-center py-3">
                      {filteredToAdd.length - DISPLAY_LIMIT} more. Search to narrow it down.
                    </li>
                  )}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

/* ===== Bans Page ===== */
function BansPage({ bans, onUnban }: { bans: BanEntry[]; onUnban: (id: string) => void }) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  return (
    <Page title="Bans" description="Banned people can't rejoin, even with an invite. Revoke a ban to let them back.">
      {bans.length === 0 ? (
        <Card>
          <div className="text-center py-8">
            <span className="w-11 h-11 rounded-full bg-surface-2 flex items-center justify-center mx-auto mb-3">
              <Gavel className="w-5 h-5 text-fg-3" />
            </span>
            <p className="text-fg text-sm font-semibold">No bans</p>
            <p className="text-fg-3 text-[13px] mt-1">Ban someone from their member menu and they'll be listed here.</p>
          </div>
        </Card>
      ) : (
        <Card title={`${bans.length} banned`}>
          <ul className="space-y-0.5 -mx-2">
            {bans.map((ban) => (
              <li
                key={ban._id}
                className="group flex items-center gap-3 px-2 min-h-[56px] py-2 rounded-lg hover:bg-surface-2 transition-colors"
              >
                <Tile
                  letter={ban.userId.displayName.charAt(0).toUpperCase()}
                  style={avatarStyle(ban.userId._id)}
                  size={36}
                  round
                />
                <span className="flex-1 min-w-0">
                  <span className="flex items-baseline gap-1.5">
                    <span className="text-fg text-sm font-semibold truncate">{ban.userId.displayName}</span>
                    <span className="text-fg-4 text-xs">@{ban.userId.username}</span>
                  </span>
                  <span className="block text-fg-3 text-[13px] truncate">
                    {ban.reason ? `Reason: ${ban.reason}` : 'No reason given'}
                  </span>
                </span>
                {confirmId === ban.userId._id ? (
                  <span className="flex gap-1.5 shrink-0">
                    <button
                      onClick={() => setConfirmId(null)}
                      className="h-8 px-3 rounded-lg text-fg-2 hover:bg-surface text-[13px] font-medium cursor-pointer"
                    >
                      Keep ban
                    </button>
                    <button
                      onClick={() => {
                        setConfirmId(null);
                        onUnban(ban.userId._id);
                      }}
                      className="h-8 px-3 rounded-lg bg-fg text-bg text-[13px] font-semibold cursor-pointer"
                    >
                      Let {ban.userId.displayName} back
                    </button>
                  </span>
                ) : (
                  <button
                    onClick={() => setConfirmId(ban.userId._id)}
                    className="h-8 px-3 rounded-lg bg-surface-2 group-hover:bg-surface text-fg-2 hover:text-fg text-[13px] font-medium cursor-pointer transition-colors shrink-0"
                  >
                    Revoke ban
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Page>
  );
}

/* ===== Audit Log Page ===== */
function AuditLogPage({
  logs,
  hasMore,
  onLoadMore,
  actionLabels,
  actionIcons,
  formatDate,
}: {
  logs: AuditLogEntry[];
  hasMore: boolean;
  onLoadMore: () => Promise<void>;
  actionLabels: Record<string, string>;
  actionIcons: Record<string, React.ReactNode>;
  formatDate: (d: string) => string;
}) {
  const [who, setWho] = useState('');
  const [kind, setKind] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const people = [
    ...new Map(
      logs.flatMap((l) => [
        [l.moderatorId._id, l.moderatorId.displayName],
        [l.targetId._id, l.targetId.displayName],
      ])
    ).entries(),
  ];
  const kinds = [...new Set(logs.map((l) => l.action))];
  const shown = logs.filter(
    (l) => (!who || l.moderatorId._id === who || l.targetId._id === who) && (!kind || l.action === kind)
  );
  return (
    <Page title="Audit log" description="Every kick, ban, mute and role change, newest first.">
      {logs.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <div className="w-[200px]">
            <Select
              size="sm"
              ariaLabel="Filter by person"
              value={who}
              onChange={setWho}
              options={[{ value: '', label: 'Everyone' }, ...people.map(([id, name]) => ({ value: id, label: name }))]}
            />
          </div>
          <div className="w-[200px]">
            <Select
              size="sm"
              ariaLabel="Filter by action"
              value={kind}
              onChange={setKind}
              options={[
                { value: '', label: 'All actions' },
                ...kinds.map((k) => ({ value: k, label: actionLabels[k] ?? k })),
              ]}
            />
          </div>
          {(who || kind) && (
            <button
              onClick={() => {
                setWho('');
                setKind('');
              }}
              className="h-9 px-3 rounded-lg text-sm text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
      )}
      {logs.length === 0 ? (
        <Card>
          <div className="text-center py-8">
            <span className="w-11 h-11 rounded-full bg-surface-2 flex items-center justify-center mx-auto mb-3">
              <ClipboardList className="w-5 h-5 text-fg-3" />
            </span>
            <p className="text-fg text-sm font-semibold">Nothing logged yet</p>
            <p className="text-fg-3 text-[13px] mt-1">Moderation actions show up here as they happen.</p>
          </div>
        </Card>
      ) : (
        <Card>
          {shown.length === 0 && <p className="text-fg-3 text-sm py-6 text-center">Nothing matches these filters.</p>}
          <ol className="-mx-2">
            {shown.map((log) => (
              <li
                key={log._id}
                className="flex items-start gap-3 px-2 py-3 rounded-lg hover:bg-surface-2 transition-colors"
              >
                <span className="w-8 h-8 rounded-lg bg-surface-2 text-fg-2 flex items-center justify-center shrink-0">
                  {actionIcons[log.action] || <ScrollText className="w-4 h-4" />}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm text-fg-2">
                    <span style={nameStyle(log.moderatorId._id)} className="font-semibold">
                      {log.moderatorId.displayName}
                    </span>{' '}
                    {actionLabels[log.action] || log.action}{' '}
                    <span style={nameStyle(log.targetId._id)} className="font-semibold">
                      {log.targetId.displayName}
                    </span>
                  </span>
                  {log.reason && <span className="block text-fg-3 text-[13px] mt-0.5">“{log.reason}”</span>}
                  <span className="block text-fg-4 text-xs mt-0.5 tabular-nums">{formatDate(log.createdAt)}</span>
                </span>
              </li>
            ))}
          </ol>
          {hasMore && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={async () => {
                setLoadingMore(true);
                await onLoadMore();
                setLoadingMore(false);
              }}
              className="mt-2 w-full h-9 rounded-lg text-[13px] font-semibold text-fg-2 hover:text-fg hover:bg-surface-2 cursor-pointer disabled:opacity-60"
            >
              {loadingMore ? 'Loading…' : 'Load older entries'}
            </button>
          )}
        </Card>
      )}
    </Page>
  );
}

/* ===== Members Page ===== */
function MembersPage({
  serverId,
  ownerId,
  meId,
  perms,
}: {
  serverId: string;
  ownerId: string;
  meId: string;
  perms: ReturnType<typeof usePermissions>;
}) {
  const { currentServer, members, updateServer } = useServerStore();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ id: string; action: 'kick' | 'ban' } | null>(null);

  const rows = (currentServer?.members ?? [])
    .map((sm) => ({ sm, user: members.find((m) => m._id === sm.userId) }))
    .filter((r) => r.user)
    .filter((r) => {
      const q = query.trim().toLowerCase();
      return (
        !q ||
        r.user!.displayName.toLowerCase().includes(q) ||
        (r.user as { username?: string }).username?.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const rank = (x: typeof a) =>
        x.sm.userId === ownerId ? 0 : x.sm.role === 'admin' ? 1 : x.sm.role === 'moderator' ? 2 : 3;
      return rank(a) - rank(b) || a.user!.displayName.localeCompare(b.user!.displayName);
    });

  const refresh = async () => {
    const { server } = await serverApi.getServer(serverId);
    updateServer(server);
  };
  const run = async (id: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(id);
    try {
      await fn();
      await refresh();
      toast.success(ok);
    } catch (err: unknown) {
      toast.error(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          "Couldn't do that. You may not have permission."
      );
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  const roleLabel: Record<string, string> = { admin: 'Admin', moderator: 'Moderator', member: 'Member' };

  return (
    <Page
      title="Members"
      description="Everyone in the server, highest role first. Change a role or remove someone here."
      wide
    >
      <label className="flex items-center gap-2 h-10 px-3 rounded-lg bg-surface-2 focus-within:ring-4 focus-within:ring-link/15 max-w-sm">
        <Search className="w-4 h-4 text-fg-4" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search members"
          aria-label="Search members"
          className="flex-1 min-w-0 bg-transparent text-sm text-fg placeholder-fg-4 focus:outline-none focus-visible:outline-none"
        />
      </label>
      <Card title={`${rows.length} ${rows.length === 1 ? 'member' : 'members'}`}>
        <ul className="-mx-2">
          {rows.map(({ sm, user: u }) => {
            const isOwnerRow = sm.userId === ownerId;
            const isMe = sm.userId === meId;
            const canTouch = !isOwnerRow && !isMe && outranks(currentServer, meId, sm.userId);
            return (
              <li
                key={sm.userId}
                className="flex items-center gap-3 px-2 min-h-[56px] py-2 rounded-lg hover:bg-surface-2 transition-colors"
              >
                <Tile
                  src={u!.avatar}
                  letter={u!.displayName.charAt(0).toUpperCase()}
                  style={avatarStyle(u!._id)}
                  size={36}
                  round
                />
                <span className="flex-1 min-w-0">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span style={nameStyle(u!._id)} className="text-sm font-semibold truncate">
                      {u!.displayName}
                    </span>
                    {isOwnerRow && (
                      <span className="text-[11px] font-semibold text-fg-3 bg-surface-2 rounded px-1.5 py-0.5">
                        Owner
                      </span>
                    )}
                    {isMe && <span className="text-[11px] text-fg-4">(you)</span>}
                  </span>
                  <span className="block text-fg-3 text-xs tabular-nums">
                    Joined{' '}
                    {new Date(sm.joinedAt).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </span>
                </span>
                {perms.canManageRoles && canTouch ? (
                  <div className="w-[132px] shrink-0">
                    <Select
                      size="sm"
                      ariaLabel={`Role for ${u!.displayName}`}
                      value={sm.role}
                      disabled={busy === sm.userId}
                      onChange={(role) =>
                        role !== sm.role &&
                        run(
                          sm.userId,
                          () => roleApi.assignRole(serverId, sm.userId, role),
                          `${u!.displayName} is now ${roleLabel[role]}`
                        )
                      }
                      options={[
                        { value: 'member', label: 'Member', hint: 'Talks and reacts' },
                        { value: 'moderator', label: 'Moderator', hint: 'Mutes, kicks, reviews reports' },
                        ...(isOwnerRow ? [] : [{ value: 'admin', label: 'Admin', hint: 'Runs the server' }]),
                      ]}
                    />
                  </div>
                ) : (
                  <span className="h-8 px-2.5 inline-flex items-center rounded-lg bg-surface-2 text-[13px] text-fg-2">
                    {isOwnerRow ? 'Owner' : roleLabel[sm.role]}
                  </span>
                )}
                {canTouch &&
                  (perms.can(Permissions.KICK_MEMBERS) || perms.canBan) &&
                  (confirm?.id === sm.userId ? (
                    <span className="flex gap-1.5 shrink-0">
                      <button
                        onClick={() => setConfirm(null)}
                        className="h-8 px-3 rounded-lg text-fg-2 hover:bg-surface text-[13px] font-medium cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={() =>
                          confirm.action === 'kick'
                            ? run(
                                sm.userId,
                                () => moderationApi.kick(serverId, sm.userId),
                                `${u!.displayName} was removed`
                              )
                            : run(
                                sm.userId,
                                () => moderationApi.ban(serverId, sm.userId),
                                `${u!.displayName} was banned`
                              )
                        }
                        className="btn-danger text-[13px] h-8 py-0 cursor-pointer"
                      >
                        {confirm.action === 'kick' ? 'Kick' : 'Ban'} {u!.displayName}
                      </button>
                    </span>
                  ) : (
                    <span className="flex gap-1 shrink-0">
                      {perms.can(Permissions.KICK_MEMBERS) && (
                        <button
                          onClick={() => setConfirm({ id: sm.userId, action: 'kick' })}
                          className="h-8 px-2.5 rounded-lg text-[13px] text-fg-3 hover:text-fg hover:bg-surface cursor-pointer"
                        >
                          Kick
                        </button>
                      )}
                      {perms.canBan && (
                        <button
                          onClick={() => setConfirm({ id: sm.userId, action: 'ban' })}
                          className="h-8 px-2.5 rounded-lg text-[13px] text-mention hover:bg-[var(--mention-tint)] cursor-pointer"
                        >
                          Ban
                        </button>
                      )}
                    </span>
                  ))}
              </li>
            );
          })}
          {rows.length === 0 && <li className="text-fg-3 text-sm py-6 text-center">No member by that name.</li>}
        </ul>
      </Card>
    </Page>
  );
}
