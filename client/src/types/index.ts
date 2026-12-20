export type UserStatus = 'online' | 'idle' | 'dnd' | 'offline' | 'invisible';

export type FriendRequestLevel = 'everyone' | 'friends_of_friends' | 'none';

export interface User {
  /** Nickname in the open server (member lists only); empty when not set. */
  nickname?: string;
  /** Picture just for the open server (member lists only); empty = their account avatar. */
  serverAvatar?: string;
  _id: string;
  username: string;
  email: string;
  displayName: string;
  avatar: string;
  banner?: string;
  status: UserStatus;
  activityStatus: string;
  mutedServers?: string[];
  /** People this user blocked; their messages are hidden behind a "Show". */
  blockedUsers?: string[];
  twoFactorEnabled?: boolean;
  emailVerified?: boolean;
  allowDMs?: boolean;
  allowFriendRequests?: FriendRequestLevel;
  notificationSound?: boolean;
  desktopNotifications?: boolean;
  notificationPrefs?: NotificationPrefs;
  /** Only on your own account (/auth/me): Camp Plus lasts until this moment. */
  plusUntil?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type NotifyLevel = 'all' | 'mentions' | 'nothing';
export interface NotificationPrefs {
  servers: { serverId: string; level: NotifyLevel; suppressEveryone: boolean }[];
  channels: { channelId: string; level: NotifyLevel }[];
  keywords: string[];
  quietHours: { enabled: boolean; start: string; end: string; timeZone: string };
}

export type AutomodAction = 'block' | 'block_alert' | 'block_timeout';
export interface AutomodSettings {
  enabled: boolean;
  blockedWords: string[];
  blockLinks: boolean;
  allowedDomains: string[];
  blockInvites: boolean;
  mentionLimit: number;
  action: AutomodAction;
  timeoutMinutes: number;
  exemptRoleIds: string[];
}

export interface OnboardingSettings {
  enabled: boolean;
  welcomeTitle: string;
  welcomeMessage: string;
  rules: string[];
  requireAgreement: boolean;
  systemChannelId: string | null;
}

export interface AuthResponse {
  accessToken: string;
  user: User;
}

/** Login with two-factor on: no tokens yet, a ticket for the code step instead. */
export interface TwoFactorChallenge {
  twoFactorRequired: true;
  ticket: string;
}

export interface ServerData {
  _id: string;
  name: string;
  description?: string;
  icon: string;
  banner?: string;
  ownerId: string;
  members: ServerMember[];
  categories: Category[];
  channels: Channel[];
  inviteCode: string;
  /** Listed in Discover */
  discoverable?: boolean;
  category?: string;
  tags?: string[];
  onboarding?: OnboardingSettings;
  safety?: {
    requireVerifiedEmail: boolean;
    minAccountAgeMinutes: number;
    minMemberAgeMinutes: number;
    raidProtection: boolean;
    raidJoinsPerMinute: number;
    raidPauseMinutes: number;
    joinsPausedUntil: string | null;
  };
  createdAt: string;
  updatedAt: string;
}

export type MemberRole = 'admin' | 'moderator' | 'member';

export interface ServerMember {
  userId: string;
  role: MemberRole;
  customRoleIds?: string[];
  isBooster: boolean;
  isVip: boolean;
  joinedAt: string;
  nickname: string;
  mutedUntil: string | null;
  rulesAcceptedAt?: string | null;
}

export interface Category {
  _id: string;
  name: string;
  serverId: string;
  position: number;
  channels: Channel[];
  /** One emoji shown before the name */
  emoji?: string;
  /** Channels with the same overrides are synced and follow changes here */
  permissionOverrides?: PermissionOverride[];
  createdAt: string;
}

export type ChannelType = 'text' | 'voice' | 'thread';

export interface Channel {
  _id: string;
  name: string;
  type: ChannelType;
  serverId: string;
  categoryId: string | null;
  topic: string;
  /** Seconds between one person's messages; 0 = off. */
  slowModeSeconds?: number;
  /** Voice: most people at once (0 = no limit of its own) */
  userLimit?: number;
  position: number;
  /** Per-role overrides; a deny of View Channel on the Member role makes the channel private. */
  permissionOverrides?: PermissionOverride[];
  createdAt: string;
  updatedAt: string;
}

export interface PermissionOverride {
  /** A role id, or a user id when `member` is set (one person's own entry) */
  roleId: string;
  member?: boolean;
  allow: number;
  deny: number;
}

export type MessageType = 'default' | 'reply' | 'system' | 'poll';

export interface Poll {
  question: string;
  options: { _id: string; text: string; votes: string[] }[];
  allowMultiple: boolean;
  endsAt: string;
}

export interface Message {
  _id: string;
  content: string;
  authorId: User;
  channelId: string;
  serverId: string;
  type: MessageType;
  replyTo: { _id: string; content: string; authorId: string | User; deleted?: boolean } | null;
  attachments: Attachment[];
  reactions: Reaction[];
  mentions?: string[];
  pinned: boolean;
  editedAt: string | null;
  /** Posted by a webhook: shown with its name and picture and an APP tag */
  webhook?: { id: string; name: string; avatar: string };
  /** Set on poll messages. */
  poll?: Poll;
  /** Summary of the thread started from this message. */
  thread?: { _id: string; name: string; messageCount: number; lastMessageAt: string };
  deleted: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A thread: a channel of type 'thread' hanging off one message. */
export interface ThreadInfo {
  _id: string;
  name: string;
  parentId: string;
  serverId: string;
  starterMessageId: string;
  messageCount: number;
  lastMessageAt: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface Attachment {
  url: string;
  type: 'image' | 'video' | 'file';
  name: string;
  size: number;
  spoiler?: boolean;
  /** smaller copy shown in the chat (pictures); the full file opens on click */
  thumb?: string;
  width?: number;
  height?: number;
}

export interface Reaction {
  emoji: string;
  users: string[];
}

export type RoleType = 'admin' | 'moderator' | 'member';

export interface Role {
  _id: string;
  name: string;
  type: RoleType;
  color: string;
  permissions: number;
  position: number;
  serverId: string;
  isSystemRole: boolean;
  createdAt: string;
}

export interface BanEntry {
  _id: string;
  userId: User;
  serverId: string;
  bannedBy: User;
  reason: string;
  createdAt: string;
}

export interface AuditLogEntry {
  _id: string;
  serverId: string;
  action: string;
  moderatorId: { _id: string; username: string; displayName: string };
  /** null for server-wide changes (AutoMod, onboarding settings) */
  targetId: { _id: string; username: string; displayName: string } | null;
  reason: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export const Permissions = {
  ADMINISTRATOR: 1 << 0,
  MANAGE_SERVER: 1 << 1,
  MANAGE_CHANNELS: 1 << 2,
  MANAGE_ROLES: 1 << 3,
  KICK_MEMBERS: 1 << 4,
  BAN_MEMBERS: 1 << 5,
  MANAGE_MESSAGES: 1 << 6,
  SEND_MESSAGES: 1 << 7,
  READ_MESSAGES: 1 << 8,
  ATTACH_FILES: 1 << 9,
  ADD_REACTIONS: 1 << 10,
  MUTE_MEMBERS: 1 << 11,
  CONNECT_VOICE: 1 << 12,
  SPEAK_VOICE: 1 << 13,
  VIDEO_VOICE: 1 << 14,
  MENTION_EVERYONE: 1 << 15,
  MANAGE_EVENTS: 1 << 16,
  MOVE_MEMBERS: 1 << 17,
  DEAFEN_MEMBERS: 1 << 18,
} as const;

export const PERMISSION_LABELS: Record<number, string> = {
  [Permissions.ADMINISTRATOR]: 'Administrator',
  [Permissions.MANAGE_SERVER]: 'Manage Server',
  [Permissions.MANAGE_CHANNELS]: 'Manage Channels',
  [Permissions.MANAGE_ROLES]: 'Manage Roles',
  [Permissions.KICK_MEMBERS]: 'Kick Members',
  [Permissions.BAN_MEMBERS]: 'Ban Members',
  [Permissions.MANAGE_MESSAGES]: 'Manage Messages',
  [Permissions.SEND_MESSAGES]: 'Send Messages',
  [Permissions.READ_MESSAGES]: 'View Channel',
  [Permissions.ATTACH_FILES]: 'Attach Files',
  [Permissions.ADD_REACTIONS]: 'Add Reactions',
  [Permissions.MUTE_MEMBERS]: 'Mute Members',
  [Permissions.CONNECT_VOICE]: 'Connect to Voice',
  [Permissions.SPEAK_VOICE]: 'Speak in Voice',
  [Permissions.VIDEO_VOICE]: 'Use Video',
  [Permissions.MENTION_EVERYONE]: 'Mention @everyone',
  [Permissions.MANAGE_EVENTS]: 'Manage Events',
  [Permissions.MOVE_MEMBERS]: 'Move Members',
  [Permissions.DEAFEN_MEMBERS]: 'Deafen Members',
};

export interface Conversation {
  _id: string;
  participants: User[];
  /** Messages from the other person you haven't read. */
  unreadCount?: number;
  lastMessage: {
    _id: string;
    content: string;
    authorId: { displayName: string };
    createdAt: string;
    deleted: boolean;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface DirectMessage {
  _id: string;
  conversationId: string;
  authorId: User;
  content: string;
  attachments: Attachment[];
  readBy?: string[];
  reactions?: { emoji: string; users: string[] }[];
  editedAt: string | null;
  deleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ApiError {
  error: string;
}
