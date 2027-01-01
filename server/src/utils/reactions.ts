import type { Model } from 'mongoose';
import { LIMITS } from './limits';

interface Reactable {
  deleted: boolean;
  reactions: { emoji: string; users: unknown[] }[];
}

/**
 * Takes someone's reaction back, or adds it. Each step is one update in the database, so people
 * reacting at the same moment all count and land in the same pile (a read, change and save would
 * lose some). Returns null when the message is gone, 'full' when it has no room for another emoji.
 */
export async function toggleReactionOn<T extends Reactable>(
  model: Model<T>,
  messageId: unknown,
  userId: string,
  emoji: string
): Promise<{ added: boolean; reactions: { emoji: string; users: string[] }[] } | 'full' | null> {
  const messages = model as unknown as Model<Reactable>;
  const message = { _id: messageId, deleted: { $ne: true } };
  const mine = { ...message, reactions: { $elemMatch: { emoji, users: userId } } };

  const taken = await messages.updateOne(
    mine,
    { $pull: { 'reactions.$[r].users': userId } },
    { arrayFilters: [{ 'r.emoji': emoji }] }
  );
  if (taken.modifiedCount) await messages.updateOne(message, { $pull: { reactions: { users: { $size: 0 } } } });

  let added = false;
  // a second round when someone else made, or emptied, the emoji's pile between the two updates
  for (let i = 0; i < 5 && !taken.modifiedCount && !added; i++) {
    const joined = await messages.updateOne(
      { ...message, 'reactions.emoji': emoji },
      { $addToSet: { 'reactions.$.users': userId } }
    );
    added = !!joined.matchedCount;
    if (added) break;
    const started = await messages.updateOne(
      {
        ...message,
        'reactions.emoji': { $ne: emoji },
        [`reactions.${LIMITS.REACTIONS_PER_MESSAGE - 1}`]: { $exists: false },
      },
      { $push: { reactions: { emoji, users: [userId] } } }
    );
    added = !!started.matchedCount;
  }

  const now = await messages.findOne(message).select('reactions').lean();
  if (!now) return null;
  if (!added && !taken.modifiedCount) return 'full';
  return { added, reactions: now.reactions.map((r) => ({ emoji: r.emoji, users: r.users.map(String) })) };
}
