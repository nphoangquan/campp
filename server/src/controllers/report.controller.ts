import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Message } from '../models/Message';
import { Channel, type IChannel } from '../models/Channel';
import { Server, type IServer } from '../models/Server';
import { Report, REPORT_REASONS, type IReport } from '../models/Report';
import { getMemberAccess, channelPermsFor, Permissions } from '../utils/memberPermissions';
import { hasChannelPermission } from '../utils/channelPermission';
import { beforeFilter } from '../utils/paging';
import { getIO } from '../socket';

/** Who handles reports: anyone who can delete messages, kick or ban. */
const MOD_PERMS = [Permissions.MANAGE_MESSAGES, Permissions.KICK_MEMBERS, Permissions.BAN_MEMBERS];

const createSchema = z.object({
  messageId: z.string().refine((v) => mongoose.isValidObjectId(v), 'Invalid message'),
  reason: z.enum(REPORT_REASONS),
  details: z.string().trim().max(500).optional(),
});

/** Report a message you can read to that server's moderators. */
export async function createReport(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  try {
    const message = await Message.findById(parsed.data.messageId);
    if (!message || message.deleted) {
      res.status(404).json({ error: 'That message no longer exists' });
      return;
    }
    if (String(message.authorId) === userId) {
      res.status(400).json({ error: "You can't report your own message" });
      return;
    }
    const [channel, server] = await Promise.all([
      Channel.findById(message.channelId),
      Server.findById(message.serverId),
    ]);
    const access = server ? await getMemberAccess(server, userId) : null;
    if (
      !channel ||
      !server ||
      !access?.isMember ||
      !hasChannelPermission(channelPermsFor(access, channel), Permissions.READ_MESSAGES)
    ) {
      res.status(404).json({ error: 'That message no longer exists' });
      return;
    }
    if (await Report.exists({ messageId: message._id, reporterId: userId, status: 'open' })) {
      res.status(409).json({ error: "You've already reported this message. The moderators will look at it." });
      return;
    }
    const report = await Report.create({
      serverId: server._id,
      channelId: channel._id,
      messageId: message._id,
      reporterId: userId,
      targetUserId: message.authorId,
      reason: parsed.data.reason,
      details: parsed.data.details ?? '',
      snapshot: message.content,
    });
    // Moderators' report count refreshes live; the reporter stays anonymous to the reported person
    getIO()
      ?.to(`server:${server._id}`)
      .emit('reportsChanged', { serverId: String(server._id) });
    // …and every moderator who can see that channel is told right away (a toast with "Review")
    const io = getIO();
    if (io) {
      const payload = {
        serverId: String(server._id),
        serverName: server.name,
        channelName: channel.name,
        reason: parsed.data.reason,
      };
      for (const id of await moderatorsOf(server, channel)) {
        if (id !== userId) io.to(`user:${id}`).emit('reportCreated', payload);
      }
    }
    res.status(201).json({ id: report._id });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      res.status(409).json({ error: "You've already reported this message. The moderators will look at it." });
      return;
    }
    console.error('Create report error:', error);
    res.status(500).json({ error: 'Failed to send the report' });
  }
}

/** Members who handle reports (MOD_PERMS) and can read the channel; capped for huge servers. */
export async function moderatorsOf(server: IServer, channel: IChannel): Promise<string[]> {
  const candidates = server.members
    .filter(
      (m) => m.role !== 'member' || (m.customRoleIds?.length ?? 0) > 0 || String(m.userId) === String(server.ownerId)
    )
    .slice(0, 300);
  const out: string[] = [];
  for (const m of candidates) {
    const access = await getMemberAccess(server, String(m.userId));
    if (!MOD_PERMS.some((p) => access.can(p))) continue;
    if (!hasChannelPermission(channelPermsFor(access, channel), Permissions.READ_MESSAGES)) continue;
    out.push(String(m.userId));
  }
  return out;
}

/** GET /servers/:serverId/reports/open-count — 0 for people who don't handle reports. */
export async function openReportCount(req: Request, res: Response): Promise<void> {
  try {
    const server = await moderatorOf(String(req.params.serverId), req.user!.userId);
    res.json({ count: server ? await Report.countDocuments({ serverId: server._id, status: 'open' }) : 0 });
  } catch (error) {
    console.error('Report count error:', error);
    res.status(500).json({ error: 'Failed to count reports' });
  }
}

async function moderatorOf(serverId: string, userId: string) {
  const server = mongoose.isValidObjectId(serverId) ? await Server.findById(serverId) : null;
  if (!server) return null;
  const access = await getMemberAccess(server, userId);
  return MOD_PERMS.some((p) => access.can(p)) ? server : null;
}

/** The server's reports, newest first; ?status=open|resolved|dismissed, ?before=<id>. */
export async function listReports(req: Request, res: Response): Promise<void> {
  const serverId = String(req.params.serverId);
  try {
    if (!(await moderatorOf(serverId, req.user!.userId))) {
      res.status(403).json({ error: 'Only moderators can see reports' });
      return;
    }
    const status: IReport['status'] = ['resolved', 'dismissed'].includes(String(req.query.status))
      ? (String(req.query.status) as IReport['status'])
      : 'open';
    const limit = 25;
    const reports = await Report.find({ serverId, status, ...beforeFilter(req.query.before) })
      .sort({ _id: -1 })
      .limit(limit)
      .populate('reporterId', 'username displayName avatar')
      .populate('targetUserId', 'username displayName avatar')
      .populate('handledBy', 'username displayName')
      .populate('channelId', 'name')
      .lean();
    const openCount = await Report.countDocuments({ serverId, status: 'open' });
    res.json({ reports, hasMore: reports.length === limit, openCount });
  } catch (error) {
    console.error('List reports error:', error);
    res.status(500).json({ error: 'Failed to load reports' });
  }
}

/** Close a report as resolved (action taken) or dismissed (nothing wrong). */
export async function updateReport(req: Request, res: Response): Promise<void> {
  const status = req.body?.status;
  if (status !== 'resolved' && status !== 'dismissed') {
    res.status(400).json({ error: 'Status must be resolved or dismissed' });
    return;
  }
  try {
    const report = mongoose.isValidObjectId(req.params.reportId) ? await Report.findById(req.params.reportId) : null;
    if (!report || !(await moderatorOf(String(report.serverId), req.user!.userId))) {
      res.status(404).json({ error: 'Report not found' });
      return;
    }
    report.status = status;
    report.handledBy = new mongoose.Types.ObjectId(req.user!.userId);
    report.handledAt = new Date();
    await report.save();
    getIO()
      ?.to(`server:${report.serverId}`)
      .emit('reportsChanged', { serverId: String(report.serverId) });
    // The person who reported it hears back (not who handled it, nor the outcome details)
    const srv = await Server.findById(report.serverId).select('name').lean();
    getIO()
      ?.to(`user:${String(report.reporterId)}`)
      .emit('reportReviewed', { serverName: srv?.name ?? 'the server', status: report.status });
    res.json({ ok: true });
  } catch (error) {
    console.error('Update report error:', error);
    res.status(500).json({ error: 'Failed to update the report' });
  }
}
