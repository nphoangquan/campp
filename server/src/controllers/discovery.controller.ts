import { Request, Response } from 'express';
import { checkRaid, joinsPausedUntil, pausedMessage } from '../utils/safety';
import { announceJoin } from './community.controller';
import mongoose from 'mongoose';
import { Server } from '../models/Server';
import { User } from '../models/User';
import { Ban } from '../models/Ban';
import { LIMITS } from '../utils/limits';
import { escapeRegex } from '../utils/paging';
import {
  CATEGORY_LABELS,
  DISCOVERY_CATEGORIES,
  forgetRecommendations,
  onlineCounts,
  recommendFor,
  toCard,
} from '../services/discovery';

const PAGE = 24;

/** GET /discover/categories */
export function listCategories(_req: Request, res: Response): void {
  res.json({ categories: DISCOVERY_CATEGORIES.map((id) => ({ id, label: CATEGORY_LABELS[id] })) });
}

/** GET /discover/recommended — ranked for this person, with the reasons why. */
export async function recommended(req: Request, res: Response): Promise<void> {
  try {
    res.json({ servers: await recommendFor(req.user!.userId) });
  } catch (error) {
    console.error('Recommend servers error:', error);
    res.status(500).json({ error: 'Failed to load recommendations' });
  }
}

/** GET /discover?q=&category=&sort=popular|new&page= — browse every discoverable server. */
export async function browse(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const q = String(req.query.q ?? '')
    .trim()
    .slice(0, 100);
  const category = String(req.query.category ?? '');
  const sort = req.query.sort === 'new' ? 'new' : 'popular';
  const page = Math.max(0, parseInt(String(req.query.page ?? '0'), 10) || 0);
  try {
    const match: Record<string, unknown> = { discoverable: true };
    if ((DISCOVERY_CATEGORIES as readonly string[]).includes(category)) match.category = category;
    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i');
      match.$or = [{ name: rx }, { description: rx }, { tags: q.toLowerCase() }];
    }
    const rows = await Server.aggregate([
      { $match: match },
      { $addFields: { memberCount: { $size: '$members' } } },
      { $sort: sort === 'new' ? { createdAt: -1, _id: -1 } : { memberCount: -1, _id: -1 } },
      { $skip: page * PAGE },
      { $limit: PAGE + 1 },
      {
        $project: {
          name: 1,
          description: 1,
          icon: 1,
          banner: 1,
          category: 1,
          tags: 1,
          createdAt: 1,
          'members.userId': 1,
          'members.joinedAt': 1,
        },
      },
    ]).option({ maxTimeMS: 5000 });
    const shown = rows.slice(0, PAGE);
    const online = await onlineCounts(shown);
    res.json({
      servers: shown.map((s) =>
        toCard(
          s,
          online.get(String(s._id)) ?? 0,
          s.members.some((m: { userId: unknown }) => String(m.userId) === userId)
        )
      ),
      hasMore: rows.length > PAGE,
    });
  } catch (error) {
    console.error('Browse servers error:', error);
    res.status(500).json({ error: 'Failed to load servers' });
  }
}

/** POST /discover/:serverId/join — join a discoverable server without an invite. */
export async function joinFromDiscovery(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const serverId = String(req.params.serverId);
  try {
    const server = mongoose.isValidObjectId(serverId) ? await Server.findById(serverId) : null;
    if (!server || !server.discoverable) {
      res.status(404).json({ error: "This server isn't open to join from Discover" });
      return;
    }
    if (server.members.some((m) => String(m.userId) === userId)) {
      res.json({ server, alreadyMember: true });
      return;
    }
    if (await Ban.exists({ serverId: server._id, userId })) {
      res.status(403).json({ error: 'You are banned from this server' });
      return;
    }
    const paused = joinsPausedUntil(server);
    if (paused) {
      res.status(403).json({ error: pausedMessage(paused), paused: true });
      return;
    }
    if (((await User.findById(userId).select('servers').lean())?.servers.length ?? 0) >= LIMITS.SERVERS_PER_USER) {
      res
        .status(400)
        .json({ error: `You can be in up to ${LIMITS.SERVERS_PER_USER} servers. Leave one to join this.` });
      return;
    }
    // Atomic: only adds the member if they aren't in yet (two clicks can't add twice)
    const updated = await Server.findOneAndUpdate(
      { _id: server._id, 'members.userId': { $ne: userId } },
      {
        $push: {
          members: {
            userId,
            role: 'member',
            customRoleIds: [],
            joinedAt: new Date(),
            nickname: '',
            mutedUntil: null,
            joinedVia: { kind: 'discover' },
          },
        },
      },
      { returnDocument: 'after' }
    );
    if (updated) {
      await User.findByIdAndUpdate(userId, { $addToSet: { servers: server._id } });
      void announceJoin(server._id, userId);
      void checkRaid(server._id);
    }
    forgetRecommendations(userId);
    res.json({ server: updated ?? server, alreadyMember: !updated });
  } catch (error) {
    console.error('Join from discovery error:', error);
    res.status(500).json({ error: 'Failed to join' });
  }
}
