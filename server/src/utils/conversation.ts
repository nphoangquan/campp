import crypto from 'crypto';
import { Conversation } from '../models/Conversation';

/**
 * The id of the conversation between two people, made if they have none. A new one's id comes from
 * the pair, so when both open it at the same moment MongoDB keeps just one.
 */
export async function conversationBetween(a: string, b: string) {
  const old = await Conversation.findOne({ participants: { $all: [a, b], $size: 2 } }).select('_id');
  if (old) return old._id;
  const _id = crypto.createHash('sha256').update([a, b].sort().join()).digest('hex').slice(0, 24);
  try {
    await Conversation.updateOne({ _id }, { $setOnInsert: { participants: [a, b] } }, { upsert: true });
  } catch (err) {
    if ((err as { code?: number }).code !== 11000) throw err; // 11000: the other one just made it
  }
  return _id;
}
