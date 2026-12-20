import { Request, Response } from 'express';
import { sniff } from '../utils/sniff';
import { MediaError, processFile } from '../services/media';
import { UPLOAD_KINDS } from '../config/uploadKinds';
import { Server } from '../models/Server';
import { Emoji } from '../models/Emoji';
import { getIO } from '../socket';
import { getMemberAccess, Permissions } from '../utils/memberPermissions';

export const MAX_EMOJIS_PER_SERVER = 50;
const MAX_IMAGE_BYTES = 256 * 1024;
const NAME_RE = /^[a-zA-Z0-9_]{2,32}$/;
const DATA_URL_RE = /^data:image\/(png|gif|webp|jpeg);base64,([A-Za-z0-9+/=]+)$/;

const toDto = (e: InstanceType<typeof Emoji>) => ({
  _id: e._id,
  serverId: e.serverId,
  name: e.name,
  url: e.url,
  animated: e.animated,
  createdBy: e.createdBy,
  createdAt: e.createdAt,
});

async function isMember(serverId: string, userId: string) {
  const server = await Server.findById(serverId).select('ownerId members.userId members.role members.customRoleIds');
  if (!server) return { server: null, member: null };
  const member = server.members.find((m) => m.userId.toString() === userId) ?? null;
  return { server, member };
}

/** Owner, or anyone whose roles grant Manage Server (same rule as the client). */
async function canManageEmoji(serverId: string, userId: string): Promise<boolean> {
  const server = await Server.findById(serverId).select('ownerId members.userId members.role members.customRoleIds');
  if (!server) return false;
  return (await getMemberAccess(server, userId)).can(Permissions.MANAGE_SERVER);
}

function broadcast(serverId: string) {
  getIO()?.to(`server:${serverId}`).emit('serverEmojisUpdated', { serverId });
}

export async function listEmojis(req: Request, res: Response): Promise<void> {
  const serverId = String(req.params.serverId);
  try {
    const { server, member } = await isMember(serverId, req.user!.userId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (!member) {
      res.status(403).json({ error: 'You are not a member of this server' });
      return;
    }
    const emojis = await Emoji.find({ serverId }).sort({ createdAt: 1 });
    res.json({ emojis: emojis.map(toDto), limit: MAX_EMOJIS_PER_SERVER });
  } catch (error) {
    console.error('List emojis error:', error);
    res.status(500).json({ error: 'Failed to load emoji' });
  }
}

/** Body: { name, image } where image is a data URL (png/gif/webp/jpeg, at most 256 KB). */
export async function createEmoji(req: Request, res: Response): Promise<void> {
  const serverId = String(req.params.serverId);
  const userId = req.user!.userId;
  const name = String(req.body?.name ?? '').trim();
  const image = String(req.body?.image ?? '');

  if (!NAME_RE.test(name)) {
    res.status(400).json({ error: 'Names use 2 to 32 letters, numbers or underscores.' });
    return;
  }
  const match = DATA_URL_RE.exec(image);
  if (!match) {
    res.status(400).json({ error: 'Use a PNG, GIF, WebP or JPEG image.' });
    return;
  }
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length > MAX_IMAGE_BYTES) {
    res.status(400).json({ error: 'The image is over 256 KB. Try a smaller one.' });
    return;
  }

  try {
    if (!(await canManageEmoji(serverId, userId))) {
      res.status(403).json({ error: 'You need Manage Server to add emoji.' });
      return;
    }
    const count = await Emoji.countDocuments({ serverId });
    if (count >= MAX_EMOJIS_PER_SERVER) {
      res.status(400).json({ error: `This server already has ${MAX_EMOJIS_PER_SERVER} emoji. Remove one first.` });
      return;
    }
    if (await Emoji.exists({ serverId, name })) {
      res.status(409).json({ error: `:${name}: is already taken on this server.` });
      return;
    }

    // Stored as a file, not as a data URL inside every emoji list; the real bytes decide the type
    const sniffed = sniff(bytes, `image/${match[1]}`);
    if (!sniffed || sniffed.kind !== 'image') {
      res.status(400).json({ error: 'Use a PNG, GIF, WebP or JPEG image.' });
      return;
    }
    let url: string;
    try {
      url = (await processFile(bytes, UPLOAD_KINDS.emoji, sniffed, `${name}${sniffed.ext}`)).url;
    } catch (err) {
      if (err instanceof MediaError) {
        res.status(400).json({ error: err.message });
        return;
      }
      throw err;
    }

    const emoji = await Emoji.create({ serverId, name, url, animated: match[1] === 'gif', createdBy: userId });
    broadcast(serverId);
    res.status(201).json({ emoji: toDto(emoji) });
  } catch (error) {
    console.error('Create emoji error:', error);
    res.status(500).json({ error: 'Failed to add emoji' });
  }
}

export async function renameEmoji(req: Request, res: Response): Promise<void> {
  const serverId = String(req.params.serverId);
  const emojiId = String(req.params.emojiId);
  const name = String(req.body?.name ?? '').trim();
  if (!NAME_RE.test(name)) {
    res.status(400).json({ error: 'Names use 2 to 32 letters, numbers or underscores.' });
    return;
  }
  try {
    if (!(await canManageEmoji(serverId, req.user!.userId))) {
      res.status(403).json({ error: 'You need Manage Server to rename emoji.' });
      return;
    }
    if (await Emoji.exists({ serverId, name, _id: { $ne: emojiId } })) {
      res.status(409).json({ error: `:${name}: is already taken on this server.` });
      return;
    }
    const emoji = await Emoji.findOneAndUpdate({ _id: emojiId, serverId }, { name }, { returnDocument: 'after' });
    if (!emoji) {
      res.status(404).json({ error: 'Emoji not found' });
      return;
    }
    broadcast(serverId);
    res.json({ emoji: toDto(emoji) });
  } catch (error) {
    console.error('Rename emoji error:', error);
    res.status(500).json({ error: 'Failed to rename emoji' });
  }
}

export async function deleteEmoji(req: Request, res: Response): Promise<void> {
  const serverId = String(req.params.serverId);
  const emojiId = String(req.params.emojiId);
  try {
    if (!(await canManageEmoji(serverId, req.user!.userId))) {
      res.status(403).json({ error: 'You need Manage Server to remove emoji.' });
      return;
    }
    const emoji = await Emoji.findOneAndDelete({ _id: emojiId, serverId });
    if (!emoji) {
      res.status(404).json({ error: 'Emoji not found' });
      return;
    }
    broadcast(serverId);
    res.json({ ok: true });
  } catch (error) {
    console.error('Delete emoji error:', error);
    res.status(500).json({ error: 'Failed to remove emoji' });
  }
}

/**
 * GET /api/emojis?ids=a,b — server emoji by id, from any server. Messages can carry emoji from
 * servers the reader isn't in (Camp Plus); this lets them show as pictures instead of :name:.
 * Only what a message already reveals is returned: name, picture and whether it moves.
 */
export async function lookupEmojis(req: Request, res: Response): Promise<void> {
  const ids = String(req.query.ids ?? '')
    .split(',')
    .filter((id) => /^[a-f0-9]{24}$/.test(id))
    .slice(0, 100);
  if (!ids.length) {
    res.json({ emojis: [] });
    return;
  }
  try {
    const emojis = await Emoji.find({ _id: { $in: ids } }).select('serverId name url animated');
    res.json({
      emojis: emojis.map((e) => ({ _id: e._id, serverId: e.serverId, name: e.name, url: e.url, animated: e.animated })),
    });
  } catch (error) {
    console.error('Lookup emojis error:', error);
    res.status(500).json({ error: 'Failed to load emoji' });
  }
}
