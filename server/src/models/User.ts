import mongoose, { Document, Schema } from 'mongoose';
import bcrypt from 'bcryptjs';

export type UserStatus = 'online' | 'idle' | 'dnd' | 'offline' | 'invisible';

export type NotifyLevel = 'all' | 'mentions' | 'nothing';
export interface INotificationPrefs {
  servers: { serverId: mongoose.Types.ObjectId; level: NotifyLevel; suppressEveryone: boolean }[];
  channels: { channelId: mongoose.Types.ObjectId; level: NotifyLevel }[];
  /** Words that notify like a mention (case and accents ignored) */
  keywords: string[];
  /** No push or desktop pop-ups in this window (the inbox still fills); times in timeZone */
  quietHours: { enabled: boolean; start: string; end: string; timeZone: string };
}

export interface IUser extends Document {
  username: string;
  email: string;
  passwordHash: string;
  displayName: string;
  avatar: string;
  banner: string;
  status: UserStatus;
  invisibleMode: boolean;
  activityStatus: string;
  friends: mongoose.Types.ObjectId[];
  friendRequests: {
    incoming: mongoose.Types.ObjectId[];
    outgoing: mongoose.Types.ObjectId[];
  };
  servers: mongoose.Types.ObjectId[];
  mutedServers: mongoose.Types.ObjectId[];
  /** People this user blocked (no DMs or friend requests from them; their messages are hidden). */
  blockedUsers: mongoose.Types.ObjectId[];
  // Privacy settings
  allowDMs: boolean;
  allowFriendRequests: 'everyone' | 'friends_of_friends' | 'none';
  // Notification settings
  notificationSound: boolean;
  desktopNotifications: boolean;
  /** Per-server / per-channel levels, keywords and quiet hours (utils/notifyPrefs.ts) */
  notificationPrefs: INotificationPrefs;
  emailVerified: boolean;
  tokenVersion: number;
  /** Two-factor sign-in (utils/twoFactor.ts); the secret fields are never selected by default. */
  twoFactorEnabled: boolean;
  twoFactorSecret?: string;
  twoFactorPendingSecret?: string;
  twoFactorBackupCodes?: string[];
  twoFactorLastStep?: number;
  createdAt: Date;
  updatedAt: Date;
  comparePassword(password: string): Promise<boolean>;
}

const userSchema = new Schema<IUser>(
  {
    username: { type: String, required: true, unique: true, trim: true, minlength: 2, maxlength: 32 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    displayName: { type: String, required: true, trim: true, maxlength: 32 },
    avatar: { type: String, default: '' },
    banner: { type: String, default: '' },
    status: { type: String, enum: ['online', 'idle', 'dnd', 'offline', 'invisible'], default: 'offline' },
    invisibleMode: { type: Boolean, default: false },
    activityStatus: { type: String, default: '', maxlength: 128 },
    friends: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    friendRequests: {
      incoming: [{ type: Schema.Types.ObjectId, ref: 'User' }],
      outgoing: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    },
    servers: [{ type: Schema.Types.ObjectId, ref: 'Server' }],
    mutedServers: { type: [Schema.Types.ObjectId], ref: 'Server', default: [] },
    blockedUsers: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
    twoFactorEnabled: { type: Boolean, default: false },
    twoFactorSecret: { type: String, select: false },
    twoFactorPendingSecret: { type: String, select: false },
    twoFactorBackupCodes: { type: [String], select: false, default: undefined },
    twoFactorLastStep: { type: Number, select: false },
    // Privacy
    allowDMs: { type: Boolean, default: true },
    allowFriendRequests: { type: String, enum: ['everyone', 'friends_of_friends', 'none'], default: 'everyone' },
    // Notifications
    notificationSound: { type: Boolean, default: true },
    desktopNotifications: { type: Boolean, default: true },
    notificationPrefs: {
      servers: {
        type: [
          new Schema(
            {
              serverId: { type: Schema.Types.ObjectId, ref: 'Server', required: true },
              level: { type: String, enum: ['all', 'mentions', 'nothing'], default: 'mentions' },
              suppressEveryone: { type: Boolean, default: false },
            },
            { _id: false }
          ),
        ],
        default: [],
      },
      channels: {
        type: [
          new Schema(
            {
              channelId: { type: Schema.Types.ObjectId, ref: 'Channel', required: true },
              level: { type: String, enum: ['all', 'mentions', 'nothing'], required: true },
            },
            { _id: false }
          ),
        ],
        default: [],
      },
      keywords: { type: [String], default: [] },
      quietHours: {
        enabled: { type: Boolean, default: false },
        start: { type: String, default: '23:00' },
        end: { type: String, default: '07:00' },
        timeZone: { type: String, default: 'UTC' },
      },
    },
    emailVerified: { type: Boolean, default: false },
    tokenVersion: { type: Number, default: 0 },
  },
  { timestamps: true }
);

userSchema.methods.comparePassword = async function (password: string): Promise<boolean> {
  return bcrypt.compare(password, this.passwordHash);
};

userSchema.set('toJSON', {
  transform: (_doc, ret) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (ret as any).passwordHash;
    return ret;
  },
});

export const User = mongoose.model<IUser>('User', userSchema);
