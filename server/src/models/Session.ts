import mongoose, { Document, Schema } from 'mongoose';

/** One signed-in device: its refresh token carries this id, so it can be listed and signed out. */
export interface ISession extends Document {
  userId: mongoose.Types.ObjectId;
  userAgent: string;
  ip: string;
  lastUsedAt: Date;
  /** Slides forward on each refresh; MongoDB removes the session once it passes. */
  expiresAt: Date;
  createdAt: Date;
}

const sessionSchema = new Schema<ISession>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    userAgent: { type: String, default: '', maxlength: 512 },
    ip: { type: String, default: '', maxlength: 64 },
    lastUsedAt: { type: Date, default: () => new Date() },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Session = mongoose.model<ISession>('Session', sessionSchema);
