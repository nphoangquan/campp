import { Message, type IMessage } from '../models/Message';

/** How many earlier versions a message keeps; older ones drop off. */
export const EDIT_HISTORY_LIMIT = 20;

/**
 * Applies an edit to a channel message, keeping the version it replaces in its history.
 * Returns false (and changes nothing) when the text is the same as before.
 */
export async function applyEdit(message: IMessage, content: string): Promise<boolean> {
  if (message.content === content) return false;
  const previous = { content: message.content, editedAt: message.editedAt ?? message.createdAt };
  await Message.updateOne(
    { _id: message._id },
    { $push: { editHistory: { $each: [previous], $slice: -EDIT_HISTORY_LIMIT } } }
  );
  message.content = content;
  message.editedAt = new Date();
  await message.save();
  return true;
}
