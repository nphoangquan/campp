import mongoose, { Document, Schema } from 'mongoose';

export const REPORT_REASONS = ['spam', 'harassment', 'hate', 'nsfw', 'violence', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** A member flagged a message for the server's moderators. */
export interface IReport extends Document {
  serverId: mongoose.Types.ObjectId;
  channelId: mongoose.Types.ObjectId;
  messageId: mongoose.Types.ObjectId;
  reporterId: mongoose.Types.ObjectId;
  targetUserId: mongoose.Types.ObjectId;
  reason: ReportReason;
  details: string;
  /** The message as it was when reported (it may be edited or deleted later). */
  snapshot: string;
  status: 'open' | 'resolved' | 'dismissed';
  handledBy: mongoose.Types.ObjectId | null;
  handledAt: Date | null;
  createdAt: Date;
}

const reportSchema = new Schema<IReport>(
  {
    serverId: { type: Schema.Types.ObjectId, ref: 'Server', required: true },
    channelId: { type: Schema.Types.ObjectId, ref: 'Channel', required: true },
    messageId: { type: Schema.Types.ObjectId, ref: 'Message', required: true },
    reporterId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    targetUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, enum: REPORT_REASONS, required: true },
    details: { type: String, default: '', maxlength: 500 },
    snapshot: { type: String, default: '', maxlength: 2000 },
    status: { type: String, enum: ['open', 'resolved', 'dismissed'], default: 'open' },
    handledBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    handledAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

reportSchema.index({ serverId: 1, status: 1, _id: -1 });
// One open report per person per message
reportSchema.index({ messageId: 1, reporterId: 1 }, { unique: true, partialFilterExpression: { status: 'open' } });

export const Report = mongoose.model<IReport>('Report', reportSchema);
