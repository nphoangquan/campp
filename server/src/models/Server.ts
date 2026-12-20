import mongoose, { Document, Schema } from 'mongoose';
import crypto from 'crypto';

export type MemberRole = 'admin' | 'moderator' | 'member';

export interface IServerMember {
  userId: mongoose.Types.ObjectId;
  role: MemberRole;
  customRoleIds: mongoose.Types.ObjectId[];
  joinedAt: Date;
  nickname: string;
  mutedUntil: Date | null;
  /** When they agreed to the server rules (onboarding); null = not yet */
  rulesAcceptedAt?: Date | null;
  /** A picture just for this server (else their account avatar) */
  avatar?: string;
  /** Server mute / deafen by a moderator: held in every voice channel until lifted */
  voiceMuted?: boolean;
  voiceDeafened?: boolean;
  /** How they got in: an invite (whose, which code) or Discover */
  joinedVia?: {
    kind: 'invite' | 'discover' | 'owner';
    code?: string;
    inviterId?: mongoose.Types.ObjectId | null;
  } | null;
}

/**
 * Who may talk right after joining. Members without a staff or custom role must meet all of
 * these before they can post, react or speak (they can always read).
 */
export interface ISafety {
  requireVerifiedEmail: boolean;
  /** Account must be at least this old (minutes); 0 = off */
  minAccountAgeMinutes: number;
  /** Must have been in the server this long (minutes); 0 = off */
  minMemberAgeMinutes: number;
  /** Raid protection: too many joins in a minute pauses all joins for a while */
  raidProtection: boolean;
  raidJoinsPerMinute: number;
  raidPauseMinutes: number;
  /** Joins (invites and Discover) are refused until then; set by raid protection or by hand */
  joinsPausedUntil: Date | null;
}

export type AutomodAction = 'block' | 'block_alert' | 'block_timeout';
export interface IAutomod {
  enabled: boolean;
  /** Words or phrases (case and accents ignored, whole words) */
  blockedWords: string[];
  blockLinks: boolean;
  /** With blockLinks: these sites (and their subdomains) are still fine */
  allowedDomains: string[];
  /** Invite links to other Camp servers */
  blockInvites: boolean;
  /** More distinct @mentions than this in one message is spam; 0 = off */
  mentionLimit: number;
  action: AutomodAction;
  timeoutMinutes: number;
  /** Roles AutoMod leaves alone (moderators always are) */
  exemptRoleIds: mongoose.Types.ObjectId[];
}

export interface IOnboarding {
  enabled: boolean;
  welcomeTitle: string;
  welcomeMessage: string;
  rules: string[];
  /** New members must agree to the rules before they can talk */
  requireAgreement: boolean;
  /** Where "X joined" messages go; null = nowhere */
  systemChannelId: mongoose.Types.ObjectId | null;
}

export interface IServer extends Document {
  name: string;
  description?: string;
  icon: string;
  banner: string;
  ownerId: mongoose.Types.ObjectId;
  members: IServerMember[];
  categories: mongoose.Types.ObjectId[];
  channels: mongoose.Types.ObjectId[];
  roles: mongoose.Types.ObjectId[];
  inviteCode: string;
  /** Listed in Discover (services/discovery.ts); anyone can join it from there. */
  discoverable: boolean;
  category: string;
  tags: string[];
  automod: IAutomod;
  onboarding: IOnboarding;
  safety: ISafety;
  createdAt: Date;
  updatedAt: Date;
}

const serverSchema = new Schema<IServer>(
  {
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 100 },
    description: { type: String, default: '', trim: true, maxlength: 500 },
    icon: { type: String, default: '' },
    banner: { type: String, default: '' },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    members: [
      {
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        role: { type: String, enum: ['admin', 'moderator', 'member'], default: 'member' },
        customRoleIds: { type: [Schema.Types.ObjectId], ref: 'Role', default: [] },
        joinedAt: { type: Date, default: Date.now },
        nickname: { type: String, default: '' },
        mutedUntil: { type: Date, default: null },
        rulesAcceptedAt: { type: Date, default: null },
        avatar: { type: String, default: '' },
        voiceMuted: { type: Boolean, default: false },
        voiceDeafened: { type: Boolean, default: false },
        joinedVia: {
          type: new Schema(
            {
              kind: { type: String, enum: ['invite', 'discover', 'owner'] },
              code: { type: String },
              inviterId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
            },
            { _id: false }
          ),
          default: null,
        },
      },
    ],
    categories: [{ type: Schema.Types.ObjectId, ref: 'Category' }],
    channels: [{ type: Schema.Types.ObjectId, ref: 'Channel' }],
    roles: [{ type: Schema.Types.ObjectId, ref: 'Role' }],
    inviteCode: {
      type: String,
      unique: true,
      default: () => crypto.randomBytes(4).toString('hex'),
    },
    discoverable: { type: Boolean, default: false },
    category: { type: String, default: 'other' },
    tags: { type: [String], default: [] },
    // Hidden by default (members mustn't read the word list): load with .select('+automod')
    automod: {
      type: new Schema(
        {
          enabled: { type: Boolean, default: false },
          blockedWords: { type: [String], default: [] },
          blockLinks: { type: Boolean, default: false },
          allowedDomains: { type: [String], default: [] },
          blockInvites: { type: Boolean, default: false },
          mentionLimit: { type: Number, default: 0 },
          action: { type: String, enum: ['block', 'block_alert', 'block_timeout'], default: 'block_alert' },
          timeoutMinutes: { type: Number, default: 10 },
          exemptRoleIds: { type: [Schema.Types.ObjectId], ref: 'Role', default: [] },
        },
        { _id: false }
      ),
      default: () => ({}),
      select: false,
    },
    safety: {
      requireVerifiedEmail: { type: Boolean, default: false },
      minAccountAgeMinutes: { type: Number, default: 0 },
      minMemberAgeMinutes: { type: Number, default: 0 },
      raidProtection: { type: Boolean, default: false },
      raidJoinsPerMinute: { type: Number, default: 10 },
      raidPauseMinutes: { type: Number, default: 30 },
      joinsPausedUntil: { type: Date, default: null },
    },
    onboarding: {
      enabled: { type: Boolean, default: false },
      welcomeTitle: { type: String, default: '', maxlength: 80 },
      welcomeMessage: { type: String, default: '', maxlength: 1000 },
      rules: { type: [String], default: [] },
      requireAgreement: { type: Boolean, default: false },
      systemChannelId: { type: Schema.Types.ObjectId, ref: 'Channel', default: null },
    },
  },
  { timestamps: true }
);

serverSchema.index({ 'members.userId': 1 });
serverSchema.index({ discoverable: 1, category: 1 });
serverSchema.index({ discoverable: 1, tags: 1 });

export const Server = mongoose.model<IServer>('Server', serverSchema);
