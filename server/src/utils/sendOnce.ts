import type { Model } from 'mongoose';

interface Sent {
  authorId: unknown;
  nonce?: string;
}

/**
 * The app gives every message it sends a nonce and sends it again when no answer came: the message
 * may have been saved just before the connection or the server went away. Returns the saved one's id.
 */
export async function alreadySent<T extends Sent>(model: Model<T>, authorId: string, nonce?: string) {
  if (!nonce) return null;
  return (await (model as unknown as Model<Sent>).exists({ authorId, nonce }))?._id ?? null;
}

/** Save a new message. When two attempts arrive together, the unique index lets one in: `again` is the other. */
export async function saveOnce<T extends Sent>(model: Model<T>, data: Record<string, unknown>) {
  try {
    return { id: (await model.create(data as never))._id, again: false };
  } catch (err) {
    const id =
      (err as { code?: number }).code === 11000
        ? await alreadySent(model, String(data.authorId), data.nonce as string | undefined)
        : null;
    if (!id) throw err;
    return { id, again: true };
  }
}
