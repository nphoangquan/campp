import mongoose, { Document, Schema } from 'mongoose';

/**
 * An invite link to a server, with an optional expiry and use limit. The server's own
 * `inviteCode` stays valid as a permanent link next to these.
 */
export interface IInvite extends Document {
  code: string;
  serverId: mongoose.Types.ObjectId;
  createdBy: mongoose.Types.ObjectId;
  /** null = never expires */
  expiresAt: Date | null;
  /** 0 = unlimited */
  maxUses: number;
  uses: number;
  createdAt: Date;
}

const inviteSchema = new Schema<IInvite>(
  {
    code: { type: String, required: true, unique: true },
    serverId: { type: Schema.Types.ObjectId, ref: 'Server', required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    expiresAt: { type: Date, default: null },
    maxUses: { type: Number, default: 0, min: 0 },
    uses: { type: Number, default: 0, min: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

inviteSchema.index({ serverId: 1, createdAt: -1 });
// MongoDB removes expired invites on its own (shortly after expiresAt; null never expires)
inviteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Invite = mongoose.model<IInvite>('Invite', inviteSchema);
