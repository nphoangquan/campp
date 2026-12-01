import { NextFunction, Request, Response } from 'express';
import { Channel } from '../models/Channel';
import { Category } from '../models/Category';
import { getIO } from '../socket';

/**
 * After a channel or category change succeeds, tell everyone in the server to reload its channel
 * list, so a new, renamed, moved or deleted channel shows up without a reload. The server is looked
 * up before the handler runs (a deleted channel can't be looked up afterwards).
 */
export async function announceChannels(req: Request, res: Response, next: NextFunction): Promise<void> {
  let serverId = req.params.serverId as string | undefined;
  try {
    if (!serverId && req.params.channelId) {
      serverId = String((await Channel.findById(req.params.channelId).select('serverId').lean())?.serverId ?? '');
    } else if (!serverId && req.params.categoryId) {
      serverId = String((await Category.findById(req.params.categoryId).select('serverId').lean())?.serverId ?? '');
    }
  } catch {
    serverId = undefined; // bad id: the handler answers it
  }
  res.on('finish', () => {
    if (!serverId || res.statusCode >= 300) return;
    getIO()?.to(`server:${serverId}`).emit('channelsChanged', { serverId });
  });
  next();
}
