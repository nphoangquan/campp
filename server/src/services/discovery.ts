import { onEveryNode } from '../socket/everyNode';
import mongoose from 'mongoose';
import { Server, type IServer } from '../models/Server';
import { User } from '../models/User';
import { Message } from '../models/Message';
import { Ban } from '../models/Ban';

/**
 * Server discovery: the categories a server can list itself under, and the recommender.
 *
 * The recommender scores each discoverable server the person isn't in by five signals, each
 * explainable in a short reason shown on the card:
 *   social     friends who are members (strongest), and people you already share servers with
 *   interest   overlap with the categories and tags of the servers you're in
 *   activity   messages in the last 7 days (log-scaled, so one busy server can't drown the rest)
 *   size       member count (log-scaled; a light tie-breaker, not a popularity contest)
 *   momentum   share of members who joined in the last 7 days, plus a small bump for new servers
 * People with no servers or friends yet get the activity / size / momentum ranking (cold start).
 * The final list is re-ranked for variety: each pick lowers the score of others in its category.
 */

export const DISCOVERY_CATEGORIES = [
  'gaming',
  'music',
  'education',
  'science-tech',
  'entertainment',
  'art-creative',
  'sports',
  'community',
  'other',
] as const;
export type DiscoveryCategory = (typeof DISCOVERY_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<DiscoveryCategory, string> = {
  gaming: 'Gaming',
  music: 'Music',
  education: 'Education',
  'science-tech': 'Science & tech',
  entertainment: 'Entertainment',
  'art-creative': 'Art & creative',
  sports: 'Sports',
  community: 'Community',
  other: 'Other',
};

const WEEK_MS = 7 * 86400_000;
/** How many of the largest discoverable servers are considered (plus any with your friends in). */
const POOL = 300;
const CACHE_MS = 5 * 60_000;

export const WEIGHTS = {
  friend: 3, // per friend, up to 5
  coMember: 2, // log2(1 + people you share servers with)
  category: 2.5,
  tags: 3,
  activity: 1.5, // log10(1 + messages this week)
  size: 1, // log10(1 + members)
  growth: 2, // capped
  fresh: 0.5,
  diversityPenalty: 0.15, // per already-picked server in the same category
} as const;

export interface DiscoveryCard {
  _id: string;
  name: string;
  description: string;
  icon: string;
  banner: string;
  category: string;
  tags: string[];
  memberCount: number;
  onlineCount: number;
  joined: boolean;
  reasons?: string[];
  score?: number;
}

type Candidate = Pick<IServer, '_id' | 'name' | 'description' | 'icon' | 'banner' | 'createdAt'> & {
  category?: string;
  tags?: string[];
  members: { userId: mongoose.Types.ObjectId; joinedAt: Date }[];
};

export async function onlineCounts(servers: { _id: unknown; members: { userId: unknown }[] }[]) {
  const ids = [...new Set(servers.flatMap((s) => s.members.map((m) => String(m.userId))))];
  const online = new Set(
    (
      await User.find({ _id: { $in: ids }, status: { $in: ['online', 'idle', 'dnd'] } })
        .select('_id')
        .lean()
    ).map((u) => String(u._id))
  );
  return new Map(servers.map((s) => [String(s._id), s.members.filter((m) => online.has(String(m.userId))).length]));
}

export function toCard(s: Candidate, onlineCount: number, joined: boolean): DiscoveryCard {
  return {
    _id: String(s._id),
    name: s.name,
    description: s.description ?? '',
    icon: s.icon,
    banner: s.banner,
    category: s.category ?? 'other',
    tags: s.tags ?? [],
    memberCount: s.members.length,
    onlineCount,
    joined,
  };
}

/** Pure scoring step (exported for tests): candidates + the person's context -> ranked, explained picks. */
export function rankServers(
  candidates: Candidate[],
  ctx: {
    friends: Set<string>;
    coMembers: Set<string>;
    categoryWeight: Map<string, number>; // 0..1
    tagWeight: Map<string, number>; // 0..1
    messagesThisWeek: Map<string, number>;
    now?: number;
  },
  limit = 12
): { server: Candidate; score: number; reasons: string[] }[] {
  const now = ctx.now ?? Date.now();
  const scored = candidates.map((s) => {
    const memberIds = s.members.map((m) => String(m.userId));
    const friendsHere = memberIds.filter((id) => ctx.friends.has(id)).length;
    const coHere = memberIds.filter((id) => ctx.coMembers.has(id) && !ctx.friends.has(id)).length;
    const cat = ctx.categoryWeight.get(s.category ?? 'other') ?? 0;
    const matchingTags = (s.tags ?? []).filter((t) => ctx.tagWeight.has(t));
    const tagScore = Math.min(
      1,
      matchingTags.reduce((n, t) => n + (ctx.tagWeight.get(t) ?? 0), 0)
    );
    const msgs = ctx.messagesThisWeek.get(String(s._id)) ?? 0;
    const joinedThisWeek = s.members.filter((m) => now - new Date(m.joinedAt).getTime() < WEEK_MS).length;
    const growth = s.members.length ? joinedThisWeek / s.members.length : 0;
    const isNew = now - new Date(s.createdAt).getTime() < 14 * 86400_000;

    const parts = {
      social: Math.min(friendsHere, 5) * WEIGHTS.friend + Math.log2(1 + coHere) * WEIGHTS.coMember,
      interest: cat * WEIGHTS.category + tagScore * WEIGHTS.tags,
      activity: Math.log10(1 + msgs) * WEIGHTS.activity,
      size: Math.log10(1 + s.members.length) * WEIGHTS.size,
      momentum: Math.min(growth * 10, 1) * WEIGHTS.growth + (isNew ? WEIGHTS.fresh : 0),
    };
    const score = parts.social + parts.interest + parts.activity + parts.size + parts.momentum;

    const reasons: string[] = [];
    if (friendsHere) reasons.push(friendsHere === 1 ? '1 friend is here' : `${friendsHere} friends are here`);
    if (coHere >= 2) reasons.push(`${coHere} people from your servers`);
    if (cat > 0 || matchingTags.length)
      reasons.push(
        matchingTags.length
          ? `Matches your interests: ${matchingTags.slice(0, 2).join(', ')}`
          : `More ${CATEGORY_LABELS[(s.category ?? 'other') as DiscoveryCategory] ?? 'like your servers'}`
      );
    if (msgs >= 50) reasons.push('Active this week');
    if (growth >= 0.1 && joinedThisWeek >= 3) reasons.push('Growing fast');
    if (isNew) reasons.push('New');
    return { server: s, score, reasons: reasons.slice(0, 3) };
  });

  // Greedy re-rank for variety: same-category picks get progressively cheaper
  const picked: typeof scored = [];
  const perCategory = new Map<string, number>();
  const pool = scored.filter((x) => x.score > 0);
  while (picked.length < limit && pool.length) {
    let best = 0;
    let bestScore = -Infinity;
    pool.forEach((x, i) => {
      const n = perCategory.get(x.server.category ?? 'other') ?? 0;
      const adjusted = x.score * Math.pow(1 - WEIGHTS.diversityPenalty, n);
      if (adjusted > bestScore) {
        bestScore = adjusted;
        best = i;
      }
    });
    const [choice] = pool.splice(best, 1);
    const c = choice.server.category ?? 'other';
    perCategory.set(c, (perCategory.get(c) ?? 0) + 1);
    picked.push(choice);
  }
  return picked;
}

const cache = new Map<string, { at: number; cards: DiscoveryCard[] }>();
export const forgetRecommendations = onEveryNode('forgetRecommendations', async (_io, userId: string) => {
  cache.delete(userId);
});

/** Recommended servers for one person (cached a few minutes). */
export async function recommendFor(userId: string, limit = 12): Promise<DiscoveryCard[]> {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.cards;

  const me = await User.findById(userId).select('friends').lean();
  const friends = new Set((me?.friends ?? []).map(String));
  const mine = await Server.find({ 'members.userId': userId }).select('category tags members.userId').lean();
  const mineIds = new Set(mine.map((s) => String(s._id)));
  const banned = new Set((await Ban.find({ userId }).select('serverId').lean()).map((b) => String(b.serverId)));

  // Interest profile: how much of my membership sits in each category / tag (normalised 0..1)
  const catCount = new Map<string, number>();
  const tagCount = new Map<string, number>();
  const coMembers = new Set<string>();
  for (const s of mine) {
    const c = (s as { category?: string }).category;
    if (c && c !== 'other') catCount.set(c, (catCount.get(c) ?? 0) + 1);
    for (const t of (s as { tags?: string[] }).tags ?? []) tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
    for (const m of s.members) if (String(m.userId) !== userId) coMembers.add(String(m.userId));
  }
  const norm = (m: Map<string, number>) => {
    const max = Math.max(0, ...m.values());
    return new Map([...m].map(([k, v]) => [k, max ? v / max : 0]));
  };

  // Candidate pool: the biggest discoverable servers, plus any where a friend is
  const largest = await Server.aggregate([
    { $match: { discoverable: true } },
    { $addFields: { memberCount: { $size: '$members' } } },
    { $sort: { memberCount: -1 } },
    { $limit: POOL },
    { $project: { _id: 1 } },
  ]);
  const withFriends = friends.size
    ? await Server.find({ discoverable: true, 'members.userId': { $in: [...friends] } })
        .select('_id')
        .limit(POOL)
        .lean()
    : [];
  const ids = [...new Set([...largest, ...withFriends].map((s) => String(s._id)))].filter(
    (id) => !mineIds.has(id) && !banned.has(id)
  );
  const candidates = (await Server.find({ _id: { $in: ids } })
    .select('name description icon banner category tags createdAt members.userId members.joinedAt')
    .lean()) as unknown as Candidate[];

  const weekAgo = new Date(Date.now() - WEEK_MS);
  const activity = await Message.aggregate<{ _id: mongoose.Types.ObjectId; n: number }>([
    { $match: { serverId: { $in: candidates.map((c) => c._id) }, createdAt: { $gte: weekAgo }, deleted: false } },
    { $group: { _id: '$serverId', n: { $sum: 1 } } },
  ]);

  const ranked = rankServers(
    candidates,
    {
      friends,
      coMembers,
      categoryWeight: norm(catCount),
      tagWeight: norm(tagCount),
      messagesThisWeek: new Map(activity.map((a) => [String(a._id), a.n])),
    },
    limit
  );
  const online = await onlineCounts(ranked.map((r) => r.server));
  const cards = ranked.map((r) => ({
    ...toCard(r.server, online.get(String(r.server._id)) ?? 0, false),
    reasons: r.reasons,
    score: Math.round(r.score * 100) / 100,
  }));
  cache.set(userId, { at: Date.now(), cards });
  return cards;
}
