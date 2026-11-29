import mongoose, { Document, Schema } from 'mongoose';

/** A server's own emoji, used in text as `<:name:id>` (or `<a:name:id>` when animated). */
export interface IEmoji extends Document {
  serverId: mongoose.Types.ObjectId;
  name: string;
  url: string;
  animated: boolean;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const emojiSchema = new Schema<IEmoji>(
  {
    serverId: { type: Schema.Types.ObjectId, ref: 'Server', required: true },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 32 },
    url: { type: String, required: true },
    animated: { type: Boolean, default: false },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

emojiSchema.index({ serverId: 1, name: 1 }, { unique: true });

export const Emoji = mongoose.model<IEmoji>('Emoji', emojiSchema);
