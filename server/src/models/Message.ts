import mongoose, { Document, Schema } from 'mongoose';

export type MessageType = 'default' | 'reply' | 'system' | 'poll';

export interface IPoll {
  question: string;
  options: { _id: mongoose.Types.ObjectId; text: string; votes: mongoose.Types.ObjectId[] }[];
  allowMultiple: boolean;
  /** Voting closes at this time (ending early moves it to now). */
  endsAt: Date;
}

export interface IAttachment {
  url: string;
  type: 'image' | 'video' | 'file';
  name: string;
  size: number;
  thumb?: string;
  width?: number;
  height?: number;
  spoiler?: boolean;
}

export interface IReaction {
  emoji: string;
  users: mongoose.Types.ObjectId[];
}

export interface IMessage extends Document {
  content: string;
  authorId: mongoose.Types.ObjectId;
  channelId: mongoose.Types.ObjectId;
  serverId: mongoose.Types.ObjectId;
  type: MessageType;
  replyTo: mongoose.Types.ObjectId | null;
  attachments: IAttachment[];
  reactions: IReaction[];
  mentions: mongoose.Types.ObjectId[];
  pinned: boolean;
  editedAt: Date | null;
  /** Summary of the thread started from this message, if any. */
  thread?: { _id: mongoose.Types.ObjectId; name: string; messageCount: number; lastMessageAt: Date };
  /** Set on type 'poll' messages (controllers/poll.controller.ts). */
  poll?: IPoll;
  /** Earlier versions, oldest first (not loaded unless asked for). */
  editHistory?: { content: string; editedAt: Date }[];
  /** Posted by a webhook: shown with its name and picture (authorId is whoever made the webhook) */
  webhook?: { id: mongoose.Types.ObjectId; name: string; avatar: string };
  deleted: boolean;
  /** The sending app's own id for it, so a repeated send is saved once (utils/sendOnce.ts) */
  nonce?: string;
  createdAt: Date;
  updatedAt: Date;
}

const messageSchema = new Schema<IMessage>(
  {
    content: {
      type: String,
      default: '',
      maxlength: 4000, // PLUS_MESSAGE_MAX; free accounts are held to 2000 by utils/plus.ts
    },
    authorId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    channelId: {
      type: Schema.Types.ObjectId,
      ref: 'Channel',
      required: true,
    },
    serverId: {
      type: Schema.Types.ObjectId,
      ref: 'Server',
      required: true,
    },
    type: {
      type: String,
      enum: ['default', 'reply', 'system', 'poll'],
      default: 'default',
    },
    replyTo: {
      type: Schema.Types.ObjectId,
      ref: 'Message',
      default: null,
    },
    attachments: [
      {
        url: { type: String, required: true },
        type: { type: String, enum: ['image', 'video', 'file'], required: true },
        name: { type: String, required: true },
        size: { type: Number, required: true },
        spoiler: { type: Boolean, default: false },
        thumb: String,
        width: Number,
        height: Number,
      },
    ],
    reactions: [
      {
        emoji: { type: String, required: true },
        users: [{ type: Schema.Types.ObjectId, ref: 'User' }],
      },
    ],
    mentions: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    pinned: { type: Boolean, default: false },
    editedAt: { type: Date, default: null },
    thread: {
      type: new Schema(
        {
          _id: { type: Schema.Types.ObjectId, ref: 'Channel' },
          name: String,
          messageCount: { type: Number, default: 0 },
          lastMessageAt: Date,
        },
        { _id: false }
      ),
      default: undefined,
    },
    poll: {
      type: new Schema(
        {
          question: { type: String, required: true, maxlength: 300 },
          // Own schema so each answer keeps an _id (votes point at it)
          options: [
            new Schema({
              text: { type: String, required: true, maxlength: 55 },
              votes: [{ type: Schema.Types.ObjectId, ref: 'User' }],
            }),
          ],
          allowMultiple: { type: Boolean, default: false },
          endsAt: { type: Date, required: true },
        },
        { _id: false }
      ),
      default: undefined,
    },
    webhook: {
      type: new Schema(
        { id: { type: Schema.Types.ObjectId, ref: 'Webhook' }, name: String, avatar: String },
        { _id: false }
      ),
      default: undefined,
    },
    editHistory: {
      type: [{ _id: false, content: { type: String, default: '' }, editedAt: { type: Date, required: true } }],
      default: undefined,
      select: false,
    },
    deleted: { type: Boolean, default: false },
    nonce: { type: String, select: false },
  },
  { timestamps: true }
);

messageSchema.index({ channelId: 1, createdAt: -1 });
// the unused-upload sweep looks files up by URL (services/media.ts)
messageSchema.index({ 'attachments.url': 1 }, { sparse: true });
messageSchema.index({ 'webhook.avatar': 1 }, { sparse: true });
messageSchema.index({ channelId: 1, _id: -1 });
messageSchema.index({ channelId: 1, deleted: 1, createdAt: -1 });
messageSchema.index({ serverId: 1 });
// Discover: messages per server this week
messageSchema.index({ serverId: 1, createdAt: -1 });
messageSchema.index({ channelId: 1, pinned: 1 });
// Slow mode: someone's latest message in a channel
messageSchema.index({ channelId: 1, authorId: 1, _id: -1 });
messageSchema.index(
  { authorId: 1, nonce: 1 },
  { unique: true, partialFilterExpression: { nonce: { $type: 'string' } } }
);

export const Message = mongoose.model<IMessage>('Message', messageSchema);
