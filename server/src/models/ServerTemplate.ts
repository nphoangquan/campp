import mongoose, { Document, Schema } from 'mongoose';
import crypto from 'crypto';
import type { ServerSnapshot } from '../services/serverBuilder';

/**
 * A shareable copy of a server's structure (roles, categories, channels, permissions), with no
 * people or messages. Anyone with the code can start a new server from it; the owner can sync
 * it to the server's current shape or delete it. One per server.
 */
export interface IServerTemplate extends Document {
  code: string;
  serverId: mongoose.Types.ObjectId;
  creatorId: mongoose.Types.ObjectId;
  name: string;
  description: string;
  snapshot: ServerSnapshot;
  uses: number;
  syncedAt: Date;
  createdAt: Date;
}

const templateSchema = new Schema<IServerTemplate>(
  {
    code: { type: String, required: true, unique: true, default: () => crypto.randomBytes(6).toString('base64url') },
    serverId: { type: Schema.Types.ObjectId, ref: 'Server', required: true, unique: true },
    creatorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, default: '', trim: true, maxlength: 300 },
    snapshot: { type: Schema.Types.Mixed, required: true },
    uses: { type: Number, default: 0 },
    syncedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const ServerTemplate = mongoose.model<IServerTemplate>('ServerTemplate', templateSchema);
