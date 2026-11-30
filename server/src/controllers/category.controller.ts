import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Role } from '../models/Role';
import { cleanOverrides, copyOverrides, sameOverrides } from '../utils/overrides';
import { Server } from '../models/Server';
import { Category } from '../models/Category';
import { Channel } from '../models/Channel';
import { getMemberAccess, notifyPermissionsChanged, Permissions } from '../utils/memberPermissions';
import { createCategorySchema, updateCategorySchema } from '../validators/server.validator';

export async function createCategory(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  const result = createCategorySchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (!(await getMemberAccess(server, userId)).can(Permissions.MANAGE_CHANNELS)) {
      res.status(403).json({ error: 'You need Manage Channels to create categories' });
      return;
    }

    // Private: the Member role (everyone) can't see it; moderators can. Fine-tune in Permissions.
    const overrides: { roleId: string; allow: number; deny: number }[] = [];
    if (result.data.private) {
      const roles = await Role.find({ serverId, isSystemRole: true }).select('_id type').lean();
      const member = roles.find((r) => r.type === 'member');
      const mod = roles.find((r) => r.type === 'moderator');
      if (member) overrides.push({ roleId: String(member._id), allow: 0, deny: Permissions.READ_MESSAGES });
      if (mod) overrides.push({ roleId: String(mod._id), allow: Permissions.READ_MESSAGES, deny: 0 });
    }

    const position = server.categories.length;
    const category = await Category.create({
      name: result.data.name,
      emoji: result.data.emoji ?? '',
      serverId,
      position,
      permissionOverrides: overrides,
    });

    // Channels picked in the dialog move in and take the category's permissions (synced)
    const moveIds = (result.data.channelIds ?? []).filter((id) => mongoose.isValidObjectId(id));
    if (moveIds.length) {
      const moving = await Channel.find({ _id: { $in: moveIds }, serverId, type: { $ne: 'thread' } });
      for (const [i, ch] of moving.entries()) {
        if (ch.categoryId) await Category.updateOne({ _id: ch.categoryId }, { $pull: { channels: ch._id } });
        ch.categoryId = category._id as never;
        ch.position = i;
        ch.permissionOverrides = copyOverrides(overrides) as never;
        await ch.save();
        await Channel.updateMany({ parentId: ch._id }, { permissionOverrides: copyOverrides(overrides) });
      }
      category.channels = moving.map((c) => c._id) as never;
      await category.save();
    }

    server.categories.push(category._id as any);
    await server.save();
    if (overrides.length || moveIds.length) notifyPermissionsChanged(server._id);

    res.status(201).json({ category });
  } catch (error) {
    console.error('Create category error:', error);
    res.status(500).json({ error: 'Failed to create category' });
  }
}

export async function updateCategory(req: Request, res: Response): Promise<void> {
  const { categoryId } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  const result = updateCategorySchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  try {
    const category = await Category.findById(categoryId);
    if (!category) {
      res.status(404).json({ error: 'Category not found' });
      return;
    }

    const server = await Server.findById(category.serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (!(await getMemberAccess(server, userId)).can(Permissions.MANAGE_CHANNELS)) {
      res.status(403).json({ error: 'You need Manage Channels to update categories' });
      return;
    }

    if (result.data.name !== undefined) category.name = result.data.name;
    if (result.data.emoji !== undefined) category.emoji = result.data.emoji;
    await category.save();

    res.json({ category });
  } catch (error) {
    console.error('Update category error:', error);
    res.status(500).json({ error: 'Failed to update category' });
  }
}

export async function deleteCategory(req: Request, res: Response): Promise<void> {
  const { categoryId } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  try {
    const category = await Category.findById(categoryId);
    if (!category) {
      res.status(404).json({ error: 'Category not found' });
      return;
    }

    const server = await Server.findById(category.serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (!(await getMemberAccess(server, userId)).can(Permissions.MANAGE_CHANNELS)) {
      res.status(403).json({ error: 'You need Manage Channels to delete categories' });
      return;
    }

    // Channels trong category chuyển về không có category
    await Channel.updateMany({ categoryId }, { categoryId: null });

    await Server.findByIdAndUpdate(category.serverId, {
      $pull: { categories: categoryId },
    });
    await Category.findByIdAndDelete(categoryId);

    res.json({ message: 'Category deleted' });
  } catch (error) {
    console.error('Delete category error:', error);
    res.status(500).json({ error: 'Failed to delete category' });
  }
}

/** Set the category order. Body: { order: string[] }, exactly this server's categories, reordered. */
export async function reorderCategories(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params as Record<string, string>;
  const userId = req.user!.userId;
  const { order } = req.body ?? {};

  if (!Array.isArray(order)) {
    res.status(400).json({ error: 'Order must be an array of category IDs' });
    return;
  }

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (!(await getMemberAccess(server, userId)).can(Permissions.MANAGE_CHANNELS)) {
      res.status(403).json({ error: 'You need Manage Channels to reorder categories' });
      return;
    }

    // Must be a reordering of exactly this server's categories: nothing added, nothing dropped.
    const ids = order.map(String);
    const current = (await Category.find({ serverId: server._id }).select('_id').lean()).map((c) => String(c._id));
    const sameSet =
      ids.length === current.length && new Set(ids).size === ids.length && ids.every((id) => current.includes(id));
    if (!sameSet) {
      res.status(400).json({ error: "The order must list each of this server's categories exactly once" });
      return;
    }

    await Category.bulkWrite(
      ids.map((id, i) => ({
        updateOne: { filter: { _id: id, serverId: server._id }, update: { $set: { position: i } } },
      }))
    );
    server.categories = ids as never;
    await server.save();

    notifyPermissionsChanged(server._id);
    res.json({ message: 'Categories reordered' });
  } catch (error) {
    console.error('Reorder categories error:', error);
    res.status(500).json({ error: 'Failed to reorder categories' });
  }
}

/**
 * PATCH /servers/categories/:categoryId/permissions { permissionOverrides } — needs Manage Roles.
 * Channels that were synced (same overrides as the category before the change) follow the new ones;
 * channels with their own overrides keep them. Threads follow their channel.
 */
export async function updateCategoryPermissions(req: Request, res: Response): Promise<void> {
  const { categoryId } = req.params as Record<string, string>;
  const userId = req.user!.userId;
  try {
    const category = mongoose.isValidObjectId(categoryId) ? await Category.findById(categoryId) : null;
    const server = category ? await Server.findById(category.serverId) : null;
    if (!category || !server) {
      res.status(404).json({ error: 'Category not found' });
      return;
    }
    if (!(await getMemberAccess(server, userId)).can(Permissions.MANAGE_ROLES)) {
      res.status(403).json({ error: 'You need Manage Roles to change category permissions' });
      return;
    }
    const cleaned = await cleanOverrides(req.body?.permissionOverrides, server._id);
    if (!cleaned.ok) {
      res.status(400).json({ error: cleaned.error });
      return;
    }
    const before = copyOverrides(category.permissionOverrides);
    category.permissionOverrides = cleaned.overrides as never;
    await category.save();

    const channels = await Channel.find({ categoryId: category._id });
    let synced = 0;
    for (const ch of channels) {
      if (!sameOverrides(ch.permissionOverrides, before)) continue;
      ch.permissionOverrides = copyOverrides(cleaned.overrides) as never;
      await ch.save();
      await Channel.updateMany({ parentId: ch._id }, { permissionOverrides: copyOverrides(cleaned.overrides) });
      synced++;
    }
    notifyPermissionsChanged(server._id);
    res.json({ category, syncedChannels: synced });
  } catch (error) {
    console.error('Update category permissions error:', error);
    res.status(500).json({ error: 'Failed to update category permissions' });
  }
}

/** POST /servers/channels/:channelId/permissions/sync — give a channel its category's permissions. */
export async function syncChannelWithCategory(req: Request, res: Response): Promise<void> {
  const { channelId } = req.params as Record<string, string>;
  const userId = req.user!.userId;
  try {
    const channel = mongoose.isValidObjectId(channelId) ? await Channel.findById(channelId) : null;
    const category = channel?.categoryId ? await Category.findById(channel.categoryId) : null;
    const server = channel ? await Server.findById(channel.serverId) : null;
    if (!channel || !server) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }
    if (!category) {
      res.status(400).json({ error: 'This channel is not in a category' });
      return;
    }
    if (!(await getMemberAccess(server, userId)).can(Permissions.MANAGE_ROLES)) {
      res.status(403).json({ error: 'You need Manage Roles to change channel permissions' });
      return;
    }
    channel.permissionOverrides = copyOverrides(category.permissionOverrides) as never;
    await channel.save();
    await Channel.updateMany(
      { parentId: channel._id },
      { permissionOverrides: copyOverrides(category.permissionOverrides) }
    );
    notifyPermissionsChanged(server._id, channelId);
    res.json({ channel });
  } catch (error) {
    console.error('Sync channel permissions error:', error);
    res.status(500).json({ error: 'Failed to sync permissions' });
  }
}
