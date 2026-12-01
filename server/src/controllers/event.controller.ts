import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Event, type IEvent } from '../models/Event';
import { Server } from '../models/Server';
import { Channel } from '../models/Channel';
import { canViewChannel, getMemberAccess, Permissions } from '../utils/memberPermissions';
import { getIO } from '../socket';
import { sendPush } from '../services/push';

/** Events that ended more than this long ago drop off the list (and are removed). */
const KEEP_ENDED_MS = 24 * 3600 * 1000;
/** An event without an end time counts as running for this long. */
export const DEFAULT_LENGTH_MS = 2 * 3600 * 1000;
const MAX_UPCOMING = 100;

const bodySchema = z
  .object({
    title: z.string().trim().min(1, 'Give the event a title').max(100),
    description: z.string().trim().max(1000).optional(),
    channelId: z
      .string()
      .refine((v) => mongoose.isValidObjectId(v), 'Invalid channel')
      .nullable()
      .optional(),
    place: z.string().trim().max(100).optional(),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date().nullable().optional(),
  })
  .refine((b) => !!b.channelId || !!b.place, { message: 'Pick a voice channel or say where it happens' })
  .refine((b) => !b.endsAt || b.endsAt > b.startsAt, { message: 'The end has to be after the start' });

const endOf = (e: Pick<IEvent, 'startsAt' | 'endsAt'>) =>
  (e.endsAt ?? new Date(e.startsAt.getTime() + DEFAULT_LENGTH_MS)).getTime();

const announce = (serverId: unknown) =>
  getIO()
    ?.to(`server:${String(serverId)}`)
    .emit('eventsChanged', { serverId: String(serverId) });

async function memberOf(serverId: string, userId: string) {
  if (!mongoose.isValidObjectId(serverId)) return null;
  const server = await Server.findById(serverId);
  if (!server) return null;
  const access = await getMemberAccess(server, userId);
  return access.isMember ? { server, access } : null;
}

/** A voice channel in this server that the person can see. */
async function validVoiceChannel(
  channelId: string,
  serverId: string,
  access: Awaited<ReturnType<typeof getMemberAccess>>
) {
  const ch = await Channel.findOne({ _id: channelId, serverId, type: 'voice' });
  return ch && canViewChannel(access, ch) ? ch : null;
}

/** GET /servers/:serverId/events — live and upcoming, plus those that ended in the last day. */
export async function listEvents(req: Request, res: Response): Promise<void> {
  try {
    const ctx = await memberOf(String(req.params.serverId), req.user!.userId);
    if (!ctx) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const events = await Event.find({
      serverId: ctx.server._id,
      startsAt: { $gte: new Date(Date.now() - 30 * 86400_000) },
    })
      .sort({ startsAt: 1 })
      .limit(MAX_UPCOMING + 50)
      .populate('createdBy', 'username displayName avatar')
      .populate('channelId', 'name type')
      .lean();
    const now = Date.now();
    const shown = events.filter((e) => endOf(e as unknown as IEvent) > now - KEEP_ENDED_MS);
    res.json({
      events: shown.map((e) => ({
        ...e,
        interestedCount: e.interested.length,
        meInterested: e.interested.some((u) => String(u) === req.user!.userId),
        interested: undefined,
      })),
    });
  } catch (error) {
    console.error('List events error:', error);
    res.status(500).json({ error: 'Failed to load events' });
  }
}

/** POST /servers/:serverId/events — needs Manage Events. */
export async function createEvent(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  try {
    const ctx = await memberOf(String(req.params.serverId), userId);
    if (!ctx) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (!ctx.access.can(Permissions.MANAGE_EVENTS)) {
      res.status(403).json({ error: 'You need Manage Events to schedule events' });
      return;
    }
    const b = parsed.data;
    if (b.startsAt.getTime() < Date.now() - 5 * 60_000) {
      res.status(400).json({ error: 'The start has to be in the future' });
      return;
    }
    if ((await Event.countDocuments({ serverId: ctx.server._id, startsAt: { $gte: new Date() } })) >= MAX_UPCOMING) {
      res.status(400).json({ error: `A server can have up to ${MAX_UPCOMING} upcoming events` });
      return;
    }
    if (b.channelId && !(await validVoiceChannel(b.channelId, String(ctx.server._id), ctx.access))) {
      res.status(400).json({ error: 'Pick one of this server’s voice channels' });
      return;
    }
    const event = await Event.create({
      serverId: ctx.server._id,
      title: b.title,
      description: b.description ?? '',
      channelId: b.channelId || null,
      place: b.channelId ? '' : (b.place ?? ''),
      startsAt: b.startsAt,
      endsAt: b.endsAt ?? null,
      createdBy: userId,
      interested: [userId], // the organiser is going
    });
    announce(ctx.server._id);
    res
      .status(201)
      .json({ event: { ...event.toObject(), interestedCount: 1, meInterested: true, interested: undefined } });
  } catch (error) {
    console.error('Create event error:', error);
    res.status(500).json({ error: 'Failed to create the event' });
  }
}

async function editable(req: Request) {
  const id = String(req.params.eventId);
  const event = mongoose.isValidObjectId(id) ? await Event.findById(id) : null;
  if (!event) return null;
  const ctx = await memberOf(String(event.serverId), req.user!.userId);
  if (!ctx) return null;
  return { event, ctx };
}

/** PATCH /events/:eventId — the organiser or anyone with Manage Events. */
export async function updateEvent(req: Request, res: Response): Promise<void> {
  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  try {
    const r = await editable(req);
    if (!r) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    const { event, ctx } = r;
    if (String(event.createdBy) !== req.user!.userId && !ctx.access.can(Permissions.MANAGE_EVENTS)) {
      res.status(403).json({ error: 'Only the organiser or someone with Manage Events can change this' });
      return;
    }
    const b = parsed.data;
    if (b.channelId && !(await validVoiceChannel(b.channelId, String(event.serverId), ctx.access))) {
      res.status(400).json({ error: 'Pick one of this server’s voice channels' });
      return;
    }
    const moved = b.startsAt.getTime() !== event.startsAt.getTime();
    Object.assign(event, {
      title: b.title,
      description: b.description ?? '',
      channelId: b.channelId || null,
      place: b.channelId ? '' : (b.place ?? ''),
      startsAt: b.startsAt,
      endsAt: b.endsAt ?? null,
      // a new start time gets a new "starting now" notice
      ...(moved ? { startNoticeAt: null } : {}),
    });
    await event.save();
    announce(event.serverId);
    res.json({ ok: true });
  } catch (error) {
    console.error('Update event error:', error);
    res.status(500).json({ error: 'Failed to update the event' });
  }
}

/** DELETE /events/:eventId — cancel it (the organiser or Manage Events). */
export async function cancelEvent(req: Request, res: Response): Promise<void> {
  try {
    const r = await editable(req);
    if (!r) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    if (String(r.event.createdBy) !== req.user!.userId && !r.ctx.access.can(Permissions.MANAGE_EVENTS)) {
      res.status(403).json({ error: 'Only the organiser or someone with Manage Events can cancel this' });
      return;
    }
    await r.event.deleteOne();
    announce(r.event.serverId);
    res.json({ ok: true });
  } catch (error) {
    console.error('Cancel event error:', error);
    res.status(500).json({ error: 'Failed to cancel the event' });
  }
}

/** PUT / DELETE /events/:eventId/interest — any member. */
export async function setInterest(req: Request, res: Response): Promise<void> {
  try {
    const r = await editable(req);
    if (!r) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    const uid = new mongoose.Types.ObjectId(req.user!.userId);
    const on = req.method === 'PUT';
    const updated = await Event.findByIdAndUpdate(
      r.event._id,
      on ? { $addToSet: { interested: uid } } : { $pull: { interested: uid } },
      { returnDocument: 'after' }
    );
    announce(r.event.serverId);
    res.json({ interestedCount: updated?.interested.length ?? 0, meInterested: on });
  } catch (error) {
    console.error('Event interest error:', error);
    res.status(500).json({ error: 'Failed to save that' });
  }
}

/**
 * Every 30 s: events whose start has come get one notice to the people interested (a socket toast,
 * and a push on devices that turned it on); events long over are removed.
 */
export async function runEventNotices(): Promise<void> {
  {
    try {
      const now = new Date();
      const due = await Event.find({
        startNoticeAt: null,
        startsAt: { $lte: now, $gte: new Date(now.getTime() - 3600_000) },
      })
        .limit(50)
        .lean();
      for (const e of due) {
        const claimed = await Event.updateOne({ _id: e._id, startNoticeAt: null }, { startNoticeAt: now });
        if (!claimed.modifiedCount) continue; // another instance sent it
        const server = await Server.findById(e.serverId).select('name').lean();
        const payload = {
          eventId: String(e._id),
          serverId: String(e.serverId),
          title: e.title,
          serverName: server?.name ?? '',
        };
        for (const uid of e.interested)
          getIO()
            ?.to(`user:${String(uid)}`)
            .emit('eventStarting', payload);
        void sendPush(e.interested.map(String), {
          title: `Starting now: ${e.title}`,
          body: server?.name ? `In ${server.name}` : 'An event you’re interested in',
          url: `/channels/${e.serverId}`,
          tag: `event:${e._id}`,
        });
        announce(e.serverId);
      }
      await Event.deleteMany({
        $or: [
          { endsAt: { $lt: new Date(now.getTime() - KEEP_ENDED_MS) } },
          { endsAt: null, startsAt: { $lt: new Date(now.getTime() - KEEP_ENDED_MS - DEFAULT_LENGTH_MS) } },
        ],
      });
    } catch (error) {
      console.error('Event notices error:', error);
    }
  }
}

export function startEventNotices(): NodeJS.Timeout {
  return setInterval(() => void runEventNotices(), 30_000);
}
