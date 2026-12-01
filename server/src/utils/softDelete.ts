import type { HydratedDocument } from 'mongoose';
import { releaseUploads } from '../services/media';
import type { IMessage } from '../models/Message';
import { Notification } from '../models/Notification';
import { getIO } from '../socket';

/**
 * Delete a channel message for everyone: blank its text, drop its files and its pin, and take
 * its mentions out of people's inboxes (so nobody gets pinged about, or can still read, a message
 * that's gone). The record stays so replies can say "original message was deleted".
 */
export async function softDeleteMessage(message: HydratedDocument<IMessage>): Promise<void> {
  await releaseUploads(message.attachments.map((a) => a.url));
  message.deleted = true;
  message.content = '';
  message.set('attachments', []);
  message.pinned = false;
  await message.save();

  const io = getIO();
  io?.to(`channel:${message.channelId}`).emit('messageDeleted', {
    messageId: String(message._id),
    channelId: message.channelId,
  });
  const pinged = await Notification.find({ messageId: message._id }).distinct('userId');
  if (!pinged.length) return;
  await Notification.deleteMany({ messageId: message._id });
  for (const uid of pinged) io?.to(`user:${String(uid)}`).emit('inboxChanged');
}
