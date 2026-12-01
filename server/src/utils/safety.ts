import { Server as ServerModel, type IServer } from '../models/Server';
import { AuditLog } from '../models/AuditLog';
import { getMemberAccess } from './memberPermissions';
import { Permissions } from './permissions';
import { getIO } from '../socket';

/** Joins are paused (raid protection or by hand): when they open again, else null. */
export function joinsPausedUntil(server: Pick<IServer, 'safety'>, now = Date.now()): Date | null {
  const until = server.safety?.joinsPausedUntil;
  return until && new Date(until).getTime() > now ? new Date(until) : null;
}

export const pausedMessage = (until: Date) =>
  `This server isn't taking new members right now. Try again after ${until.toISOString().slice(11, 16)} UTC.`;

/** People who should hear about a raid: anyone who can kick, ban or manage the server. */
async function staffOf(server: IServer): Promise<string[]> {
  const out: string[] = [];
  const candidates = server.members
    .filter((m) => m.role !== 'member' || (m.customRoleIds?.length ?? 0) > 0)
    .slice(0, 300)
    .map((m) => String(m.userId));
  for (const id of new Set([String(server.ownerId), ...candidates])) {
    const a = await getMemberAccess(server, id);
    if (a.can(Permissions.KICK_MEMBERS) || a.can(Permissions.BAN_MEMBERS) || a.can(Permissions.MANAGE_SERVER))
      out.push(id);
  }
  return out;
}

/**
 * After a join: with raid protection on, too many joins in the last minute pauses joins for a
 * while, writes it to the audit log and alerts the staff. Fire-and-forget.
 */
export async function checkRaid(serverId: unknown): Promise<void> {
  try {
    const server = await ServerModel.findById(serverId);
    const s = server?.safety;
    if (!server || !s?.raidProtection || joinsPausedUntil(server)) return;
    const since = Date.now() - 60_000;
    const recent = server.members.filter((m) => m.joinedAt && new Date(m.joinedAt).getTime() >= since).length;
    if (recent < Math.max(2, s.raidJoinsPerMinute || 10)) return;
    const until = new Date(Date.now() + Math.max(1, s.raidPauseMinutes || 30) * 60_000);
    // only the first one to see the spike pauses (and alerts)
    const res = await ServerModel.updateOne(
      {
        _id: server._id,
        $or: [{ 'safety.joinsPausedUntil': null }, { 'safety.joinsPausedUntil': { $lte: new Date() } }],
      },
      { $set: { 'safety.joinsPausedUntil': until } }
    );
    if (!res.modifiedCount) return;
    await AuditLog.create({
      serverId: server._id,
      action: 'RAID_PAUSE',
      moderatorId: server.ownerId,
      reason: `${recent} joins in a minute`,
      metadata: { joins: recent, until },
    });
    const io = getIO();
    const payload = { serverId: String(server._id), serverName: server.name, joins: recent, until };
    for (const id of await staffOf(server)) io?.to(`user:${id}`).emit('raidAlert', payload);
  } catch (error) {
    console.error('Raid check error:', error);
  }
}
