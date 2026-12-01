import mongoose, { Document, Schema } from 'mongoose';

/** A scheduled server event: in a voice channel or somewhere else, with people marking interest. */
export interface IEvent extends Document {
  serverId: mongoose.Types.ObjectId;
  title: string;
  description: string;
  /** Voice channel it happens in, or null with `place` set. */
  channelId: mongoose.Types.ObjectId | null;
  place: string;
  startsAt: Date;
  endsAt: Date | null;
  createdBy: mongoose.Types.ObjectId;
  interested: mongoose.Types.ObjectId[];
  /** Set once the "starting now" notice has gone out. */
  startNoticeAt: Date | null;
  createdAt: Date;
}

const eventSchema = new Schema<IEvent>(
  {
    serverId: { type: Schema.Types.ObjectId, ref: 'Server', required: true },
    title: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, default: '', maxlength: 1000 },
    channelId: { type: Schema.Types.ObjectId, ref: 'Channel', default: null },
    place: { type: String, default: '', maxlength: 100 },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    interested: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    startNoticeAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

eventSchema.index({ serverId: 1, startsAt: 1 });
eventSchema.index({ startNoticeAt: 1, startsAt: 1 });

export const Event = mongoose.model<IEvent>('Event', eventSchema);
