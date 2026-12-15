import mongoose, { Document, Schema } from 'mongoose';

export interface ICategory extends Document {
  name: string;
  serverId: mongoose.Types.ObjectId;
  position: number;
  channels: mongoose.Types.ObjectId[];
  /** A single emoji shown before the name (optional). */
  emoji: string;
  /** Role overrides; channels whose overrides match are "synced" and follow changes here. */
  permissionOverrides: { roleId: mongoose.Types.ObjectId; member?: boolean; allow: number; deny: number }[];
  createdAt: Date;
}

const categorySchema = new Schema<ICategory>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    serverId: {
      type: Schema.Types.ObjectId,
      ref: 'Server',
      required: true,
    },
    position: {
      type: Number,
      default: 0,
    },
    channels: [{ type: Schema.Types.ObjectId, ref: 'Channel' }],
    emoji: { type: String, default: '', maxlength: 16 },
    permissionOverrides: [
      {
        _id: false,
        roleId: { type: Schema.Types.ObjectId, ref: 'Role', required: true },
        member: { type: Boolean, default: false },
        allow: { type: Number, default: 0 },
        deny: { type: Number, default: 0 },
      },
    ],
  },
  { timestamps: true }
);

categorySchema.index({ serverId: 1, position: 1 });

export const Category = mongoose.model<ICategory>('Category', categorySchema);
