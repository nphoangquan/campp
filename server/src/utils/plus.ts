import mongoose from 'mongoose';
import { User } from '../models/User';
import { Emoji } from '../models/Emoji';
import { Server } from '../models/Server';
import { MESSAGE_MAX, PLUS_MESSAGE_MAX } from '../config/plus';

export const isPlus = (user?: { plusUntil?: Date | null } | null): boolean =>
  !!user?.plusUntil && new Date(user.plusUntil).getTime() > Date.now();

export async function userIsPlus(userId: string): Promise<boolean> {
  return isPlus(await User.findById(userId).select('plusUntil').lean());
}

/** Why something can't be sent; `plus` says which Camp Plus perk would allow it (the app then offers Plus). */
export interface Refusal {
  error: string;
  plus?: 'emoji' | 'length' | 'upload';
}

const CUSTOM_EMOJI_RE = /<a?:\w{2,32}:([a-f0-9]{24})>/g;

/**
 * Why this text can't be sent, or null. Checks what Plus unlocks: messages over 2000 characters,
 * and server emoji used outside their own server (`serverId` is the channel's server, null in DMs).
 * Unknown emoji ids are let through: they show as :name: text.
 * `previous` is the text being edited: what it already had (written while Plus lasted) stays
 * allowed, so fixing a typo never needs Plus again.
 */
export async function contentRefusal(
  userId: string,
  text: string,
  serverId: string | null,
  previous = ''
): Promise<Refusal | null> {
  if (text.length > PLUS_MESSAGE_MAX) return { error: `Messages can be up to ${PLUS_MESSAGE_MAX} characters.` };
  let plus: boolean | null = null;
  const plusNow = async () => (plus ??= await userIsPlus(userId));

  if (text.length > MESSAGE_MAX && text.length > previous.length && !(await plusNow())) {
    return { error: `Messages over ${MESSAGE_MAX} characters need Camp Plus.`, plus: 'length' };
  }

  const had = new Set([...previous.matchAll(CUSTOM_EMOJI_RE)].map((m) => m[1]));
  const ids = [...new Set([...text.matchAll(CUSTOM_EMOJI_RE)].map((m) => m[1]))].filter((id) => !had.has(id));
  if (!ids.length) return null;
  const emojis = await Emoji.find({ _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) } })
    .select('serverId')
    .lean();
  const foreign = [...new Set(emojis.map((e) => String(e.serverId)).filter((s) => s !== serverId))];
  if (!foreign.length) return null;
  if (!(await plusNow())) return { error: 'Emoji from other servers need Camp Plus.', plus: 'emoji' };
  const memberOf = await Server.countDocuments({ _id: { $in: foreign }, 'members.userId': userId });
  return memberOf === foreign.length ? null : { error: "You can only use emoji from servers you're in." };
}
