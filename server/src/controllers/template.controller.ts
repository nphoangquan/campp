import { Request, Response } from 'express';
import { z } from 'zod';
import { Server } from '../models/Server';
import { ServerTemplate, type IServerTemplate } from '../models/ServerTemplate';
import { User } from '../models/User';
import { getMemberAccess } from '../utils/memberPermissions';
import { Permissions } from '../utils/permissions';
import { snapshotOf, type ServerSnapshot } from '../services/serverBuilder';

const bodySchema = z.object({
  name: z.string().trim().min(1, 'Give the template a name').max(100),
  description: z.string().trim().max(300).optional().default(''),
});

async function managed(req: Request, res: Response) {
  const server = await Server.findById(req.params.serverId);
  if (!server) {
    res.status(404).json({ error: 'Server not found' });
    return null;
  }
  if (!(await getMemberAccess(server, req.user!.userId)).can(Permissions.MANAGE_SERVER)) {
    res.status(403).json({ error: 'You need Manage Server to do that' });
    return null;
  }
  return server;
}

/** What a template gives you, in counts and names (for the preview before using it). */
export function summarize(s: ServerSnapshot) {
  const channels = [...s.categories.flatMap((c) => c.channels), ...s.loose];
  return {
    roles: s.roles.map((r) => ({ name: r.name, color: r.color })),
    categories: s.categories.map((c) => ({
      name: c.name,
      emoji: c.emoji,
      channels: c.channels.map((ch) => ({ name: ch.name, type: ch.type })),
    })),
    loose: s.loose.map((ch) => ({ name: ch.name, type: ch.type })),
    counts: {
      text: channels.filter((c) => c.type === 'text').length,
      voice: channels.filter((c) => c.type === 'voice').length,
      roles: s.roles.length,
    },
  };
}

const dto = (t: IServerTemplate) => ({
  code: t.code,
  name: t.name,
  description: t.description,
  uses: t.uses,
  syncedAt: t.syncedAt,
  preview: summarize(t.snapshot),
});

const MISSING = "That template code doesn't exist (it may have been deleted)";

/** GET /servers/:serverId/template — this server's template, if it has one. */
export async function getServerTemplate(req: Request, res: Response): Promise<void> {
  try {
    if (!(await managed(req, res))) return;
    const t = await ServerTemplate.findOne({ serverId: req.params.serverId });
    res.json({ template: t ? dto(t) : null });
  } catch (error) {
    console.error('Get template error:', error);
    res.status(500).json({ error: 'Failed to load the template' });
  }
}

/** PUT /servers/:serverId/template — create it, or rename it and sync it to the server now. */
export async function saveServerTemplate(req: Request, res: Response): Promise<void> {
  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  try {
    const server = await managed(req, res);
    if (!server) return;
    const snapshot = await snapshotOf(server);
    const t = await ServerTemplate.findOneAndUpdate(
      { serverId: server._id },
      {
        $set: { ...parsed.data, snapshot, syncedAt: new Date() },
        $setOnInsert: { creatorId: req.user!.userId, serverId: server._id },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
    res.json({ template: dto(t!) });
  } catch (error) {
    console.error('Save template error:', error);
    res.status(500).json({ error: 'Failed to save the template' });
  }
}

/** DELETE /servers/:serverId/template — the code stops working. */
export async function deleteServerTemplate(req: Request, res: Response): Promise<void> {
  try {
    if (!(await managed(req, res))) return;
    await ServerTemplate.deleteOne({ serverId: req.params.serverId });
    res.json({ ok: true });
  } catch (error) {
    console.error('Delete template error:', error);
    res.status(500).json({ error: 'Failed to delete the template' });
  }
}

/** GET /templates/:code — preview a template someone shared (structure only). */
export async function previewTemplate(req: Request, res: Response): Promise<void> {
  try {
    const t = await ServerTemplate.findOne({ code: String(req.params.code) });
    if (!t) {
      res.status(404).json({ error: MISSING });
      return;
    }
    const creator = await User.findById(t.creatorId).select('displayName').lean();
    res.json({ template: { ...dto(t), creatorName: creator?.displayName ?? 'Someone' } });
  } catch (error) {
    console.error('Preview template error:', error);
    res.status(500).json({ error: 'Failed to load the template' });
  }
}

export const TEMPLATE_MISSING = MISSING;
