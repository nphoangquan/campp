import mongoose, { Document, Schema } from 'mongoose';

/**
 * A webhook posts into one channel from outside Camp (CI, a form, a bot) through a secret URL.
 * Only a hash of the token is kept: the full URL is shown once, when it's made or reset.
 */
export interface IWebhook extends Document {
  serverId: mongoose.Types.ObjectId;
  channelId: mongoose.Types.ObjectId;
  name: string;
  avatar: string;
  tokenHash: string;
  creatorId: mongoose.Types.ObjectId;
  uses: number;
  lastUsedAt: Date | null;
  createdAt: Date;
}

const webhookSchema = new Schema<IWebhook>(
  {
    serverId: { type: Schema.Types.ObjectId, ref: 'Server', required: true, index: true },
    channelId: { type: Schema.Types.ObjectId, ref: 'Channel', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    avatar: { type: String, default: '' },
    tokenHash: { type: String, required: true, select: false },
    creatorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    uses: { type: Number, default: 0 },
    lastUsedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export const Webhook = mongoose.model<IWebhook>('Webhook', webhookSchema);
