import mongoose, { Document, Schema } from 'mongoose';

export type ChannelType = 'text' | 'voice' | 'thread';

export interface IPermissionOverride {
  /** A role id, or a user id when `member` is set (Discord's per-member overrides) */
  roleId: mongoose.Types.ObjectId;
  member?: boolean;
  allow: number;
  deny: number;
}

export interface IChannel extends Document {
  name: string;
  type: ChannelType;
  serverId: mongoose.Types.ObjectId;
  categoryId: mongoose.Types.ObjectId | null;
  topic: string;
  /** Seconds between one person's messages (0 = off); see utils/slowMode.ts. */
  slowModeSeconds: number;
  /** Voice: most people at once (0 = only the app's cap) */
  userLimit: number;
  /** Threads only (controllers/thread.controller.ts). */
  parentId?: mongoose.Types.ObjectId | null;
  starterMessageId?: mongoose.Types.ObjectId | null;
  messageCount?: number;
  lastMessageAt?: Date | null;
  createdBy?: mongoose.Types.ObjectId | null;
  position: number;
  permissionOverrides: IPermissionOverride[];
  createdAt: Date;
  updatedAt: Date;
}

const channelSchema = new Schema<IChannel>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    type: {
      type: String,
      enum: ['text', 'voice', 'thread'],
      default: 'text',
    },
    serverId: {
      type: Schema.Types.ObjectId,
      ref: 'Server',
      required: true,
    },
    slowModeSeconds: { type: Number, default: 0, min: 0, max: 21600 },
    userLimit: { type: Number, default: 0, min: 0, max: 99 },
    parentId: { type: Schema.Types.ObjectId, ref: 'Channel', default: null },
    starterMessageId: { type: Schema.Types.ObjectId, ref: 'Message', default: null },
    messageCount: { type: Number, default: 0 },
    lastMessageAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    categoryId: {
      type: Schema.Types.ObjectId,
      ref: 'Category',
      default: null,
    },
    topic: {
      type: String,
      default: '',
      maxlength: 1024,
    },
    position: {
      type: Number,
      default: 0,
    },
    permissionOverrides: [
      {
        roleId: { type: Schema.Types.ObjectId, ref: 'Role', required: true },
        member: { type: Boolean, default: false },
        allow: { type: Number, default: 0 },
        deny: { type: Number, default: 0 },
      },
    ],
  },
  { timestamps: true }
);

channelSchema.index({ serverId: 1, position: 1 });

channelSchema.index({ parentId: 1, lastMessageAt: -1 });

export const Channel = mongoose.model<IChannel>('Channel', channelSchema);
