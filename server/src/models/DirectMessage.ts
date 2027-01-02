import mongoose, { Document, Schema } from 'mongoose';

export interface IDirectMessage extends Document {
  conversationId: mongoose.Types.ObjectId;
  authorId: mongoose.Types.ObjectId;
  content: string;
  attachments: {
    url: string;
    type: 'image' | 'video' | 'file';
    name: string;
    size: number;
  }[];
  readBy: mongoose.Types.ObjectId[];
  /** Same shape as channel messages: one entry per emoji (unicode), with who reacted. */
  reactions: { emoji: string; users: mongoose.Types.ObjectId[] }[];
  editedAt: Date | null;
  deleted: boolean;
  /** The sending app's own id for it, so a repeated send is saved once (utils/sendOnce.ts) */
  nonce?: string;
  createdAt: Date;
  updatedAt: Date;
}

const directMessageSchema = new Schema<IDirectMessage>(
  {
    conversationId: {
      type: Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
    },
    authorId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    content: {
      type: String,
      default: '',
      maxlength: 4000, // PLUS_MESSAGE_MAX; free accounts are held to 2000 by utils/plus.ts
    },
    attachments: [
      {
        url: { type: String, required: true },
        type: { type: String, enum: ['image', 'video', 'file'], required: true },
        name: { type: String, required: true },
        size: { type: Number, required: true },
        thumb: String,
        width: Number,
        height: Number,
      },
    ],
    readBy: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    reactions: [
      {
        _id: false,
        emoji: { type: String, required: true, maxlength: 64 },
        users: [{ type: Schema.Types.ObjectId, ref: 'User' }],
      },
    ],
    editedAt: { type: Date, default: null },
    deleted: { type: Boolean, default: false },
    nonce: { type: String, select: false },
  },
  { timestamps: true }
);

directMessageSchema.index({ conversationId: 1, createdAt: -1 });
directMessageSchema.index({ 'attachments.url': 1 }, { sparse: true });
directMessageSchema.index({ conversationId: 1, _id: -1 });
directMessageSchema.index(
  { authorId: 1, nonce: 1 },
  { unique: true, partialFilterExpression: { nonce: { $type: 'string' } } }
);

export const DirectMessage = mongoose.model<IDirectMessage>('DirectMessage', directMessageSchema);
