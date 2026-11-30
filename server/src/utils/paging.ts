import mongoose from 'mongoose';

/** `?before=<id>`: newest-first lists continue below this document (ObjectIds sort by creation time). */
export function beforeFilter(before: unknown): { _id?: { $lt: mongoose.Types.ObjectId } } {
  return typeof before === 'string' && mongoose.isValidObjectId(before)
    ? { _id: { $lt: new mongoose.Types.ObjectId(before) } }
    : {};
}

/** Escapes text so it matches literally inside a RegExp (search must not run user regexes). */
export const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
