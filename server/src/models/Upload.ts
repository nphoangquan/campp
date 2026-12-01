import mongoose, { Document, Schema } from 'mongoose';
import type { UploadKind } from '../config/uploadKinds';
import type { FileKind } from '../utils/sniff';

/**
 * One uploaded file, from "I'd like to upload" to ready-to-use. Places that show files (avatars,
 * banners, attachments…) point at a ready Upload, so Camp knows who owns every file, what it
 * really is, and which ones nothing uses any more.
 *
 * pending  → the browser has a signed URL and is sending the bytes (raw key)
 * ready    → checked and processed; `url` (+ `variants`) are what gets shown
 * Pending uploads older than an hour are deleted (services/media.ts cleanup).
 */
export interface IUploadVariant {
  key: string;
  url: string;
  width?: number;
  height?: number;
}

export interface IUpload extends Document {
  ownerId: mongoose.Types.ObjectId;
  kind: UploadKind;
  status: 'pending' | 'ready';
  /** Where the browser puts the raw bytes */
  rawKey: string;
  declaredMime: string;
  declaredSize: number;
  /** The original name, for downloads (never used as a path) */
  name: string;
  /** After checking: */
  mime?: string;
  fileKind?: FileKind;
  size?: number;
  key?: string;
  url?: string;
  width?: number;
  height?: number;
  /** Sized copies, e.g. { "256": {...} } for avatars or { thumb: {...} } for pictures */
  variants: Record<string, IUploadVariant>;
  /** Every URL this upload is served at (main + sizes): lets places check a picture is really theirs */
  urls: string[];
  /** First seen in use (a message, a profile…): from then on it's never swept for being unused */
  usedAt?: Date;
  /** The message showing it was deleted; the file goes 7 days later unless it's in use elsewhere */
  releasedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const uploadSchema = new Schema<IUpload>(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    kind: { type: String, required: true },
    status: { type: String, enum: ['pending', 'ready'], default: 'pending', index: true },
    rawKey: { type: String, required: true },
    declaredMime: { type: String, default: '' },
    declaredSize: { type: Number, required: true },
    name: { type: String, default: 'file', maxlength: 255 },
    mime: String,
    fileKind: String,
    size: Number,
    key: String,
    url: { type: String, index: true },
    width: Number,
    height: Number,
    variants: { type: Schema.Types.Mixed, default: {} },
    urls: { type: [String], default: [], index: true },
    usedAt: Date,
    releasedAt: { type: Date, index: { sparse: true } },
  },
  { timestamps: true }
);

uploadSchema.index({ status: 1, createdAt: 1 });
uploadSchema.index({ status: 1, usedAt: 1, createdAt: 1 });
uploadSchema.index({ ownerId: 1, createdAt: -1 });

export const Upload = mongoose.model<IUpload>('Upload', uploadSchema);
