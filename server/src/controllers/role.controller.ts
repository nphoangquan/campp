import { Request, Response } from 'express';
import { Server } from '../models/Server';
import { Role } from '../models/Role';
import { AuditLog } from '../models/AuditLog';
import {
  ADMIN_PERMISSIONS,
  ALL_PERMISSIONS,
  MODERATOR_PERMISSIONS,
  MEMBER_PERMISSIONS,
  Permissions,
} from '../utils/permissions';
import type { MemberRole } from '../models/Server';
import { getMemberAccess, notifyPermissionsChanged, outranks, type MemberAccess } from '../utils/memberPermissions';
import { LIMITS } from '../utils/limits';

/** Permission bits this person may hand out: their own, never Administrator unless they own the server. */
export function grantable(access: MemberAccess): number {
  return access.isOwner ? ALL_PERMISSIONS : access.perms & ~Permissions.ADMINISTRATOR;
}

export async function getRoles(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const isMember = server.members.some((m) => String(m.userId) === userId);
    if (!isMember) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }

    const sid = String(server._id);
    let roles = await Role.find({ serverId: sid }).sort('position');
    if (roles.length === 0) {
      const roleIds = await initDefaultRoles(sid);
      server.roles = roleIds as any;
      await server.save();
      roles = await Role.find({ serverId: sid }).sort('position');
    }
    res.json({ roles });
  } catch (error) {
    console.error('Get roles error:', error);
    res.status(500).json({ error: 'Failed to get roles' });
  }
}

export async function createRole(req: Request, res: Response): Promise<void> {
  const serverIdParam = req.params.serverId;
  const serverIdStr = Array.isArray(serverIdParam) ? serverIdParam[0] : serverIdParam;
  const userId = req.user!.userId;
  const { name, color, permissions } = req.body;

  try {
    const server = await Server.findById(serverIdStr);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }

    const sid = String(server._id);
    const access = await getMemberAccess(server, userId);
    if (!access.can(Permissions.MANAGE_ROLES)) {
      res.status(403).json({ error: 'You need Manage Roles to create roles' });
      return;
    }
    if ((await Role.countDocuments({ serverId: sid })) >= LIMITS.ROLES_PER_SERVER) {
      res.status(400).json({ error: `A server can have up to ${LIMITS.ROLES_PER_SERVER} roles.` });
      return;
    }

    // Nobody can grant a permission they don't hold, and only the owner can grant Administrator.
    const rolePerms = (permissions ?? MEMBER_PERMISSIONS) & grantable(access);

    const maxPos = await Role.findOne({ serverId: sid }).sort('-position');
    const position = (maxPos?.position ?? 0) + 1;

    const role = await Role.create({
      name: (name || 'new role').trim(),
      type: 'member',
      color: color || '#5f646a',
      permissions: rolePerms,
      position,
      serverId: sid,
      isSystemRole: false,
    });

    await AuditLog.create({
      serverId: sid,
      action: 'ROLE_CREATE',
      moderatorId: userId,
      metadata: { roleName: role.name },
    });

    res.status(201).json({ role });
  } catch (error) {
    console.error('Create role error:', error);
    res.status(500).json({ error: 'Failed to create role' });
  }
}

export async function updateRole(req: Request, res: Response): Promise<void> {
  const { roleId } = req.params;
  const userId = req.user!.userId;
  const { name, color, permissions } = req.body;

  try {
    const role = await Role.findById(roleId);
    if (!role) {
      res.status(404).json({ error: 'Role not found' });
      return;
    }

    const server = await Server.findById(role.serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }

    const access = await getMemberAccess(server, userId);
    if (!access.can(Permissions.MANAGE_ROLES)) {
      res.status(403).json({ error: 'You need Manage Roles to edit roles' });
      return;
    }
    if (!access.isOwner && role.type === 'admin') {
      res.status(403).json({ error: 'Only the server owner can edit the Admin role' });
      return;
    }

    if (name !== undefined) role.name = name.trim();
    if (color !== undefined) role.color = color;
    if (permissions !== undefined) {
      // Change only the bits this person may grant; bits they can't grant stay as they were.
      const can = grantable(access);
      role.permissions = (role.permissions & ~can) | (Number(permissions) & can);
    }
    await role.save();
    notifyPermissionsChanged(role.serverId);

    res.json({ role });
  } catch (error) {
    console.error('Update role error:', error);
    res.status(500).json({ error: 'Failed to update role' });
  }
}

export async function deleteRole(req: Request, res: Response): Promise<void> {
  const { roleId } = req.params;
  const userId = req.user!.userId;

  try {
    const role = await Role.findById(roleId);
    if (!role) {
      res.status(404).json({ error: 'Role not found' });
      return;
    }
    if (role.isSystemRole) {
      res.status(400).json({ error: 'Cannot delete system roles' });
      return;
    }

    const server = await Server.findById(role.serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const access = await getMemberAccess(server, userId);
    if (!access.can(Permissions.MANAGE_ROLES)) {
      res.status(403).json({ error: 'You need Manage Roles to delete roles' });
      return;
    }
    if ((role.permissions & ~grantable(access)) !== 0) {
      res.status(403).json({ error: "You can't delete a role with permissions you don't have" });
      return;
    }

    await Role.findByIdAndDelete(roleId);
    notifyPermissionsChanged(role.serverId);

    await AuditLog.create({
      serverId: role.serverId,
      action: 'ROLE_DELETE',
      moderatorId: userId,
      metadata: { roleName: role.name },
    });

    res.json({ message: 'Role deleted' });
  } catch (error) {
    console.error('Delete role error:', error);
    res.status(500).json({ error: 'Failed to delete role' });
  }
}

export async function assignRole(req: Request, res: Response): Promise<void> {
  const serverIdParam = req.params.serverId;
  const memberIdParam = req.params.memberId;
  const serverIdStr = Array.isArray(serverIdParam) ? serverIdParam[0] : serverIdParam;
  const memberIdStr = Array.isArray(memberIdParam) ? memberIdParam[0] : memberIdParam;
  const { role } = req.body;
  const userId = req.user!.userId;

  const validRoles: MemberRole[] = ['admin', 'moderator', 'member'];
  if (!validRoles.includes(role)) {
    res.status(400).json({ error: 'Invalid role. Must be: admin, moderator, or member' });
    return;
  }

  try {
    const server = await Server.findById(serverIdStr);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }

    const access = await getMemberAccess(server, userId);
    if (!access.can(Permissions.MANAGE_ROLES)) {
      res.status(403).json({ error: 'You need Manage Roles to change roles' });
      return;
    }
    if (!access.isOwner && role === 'admin') {
      res.status(403).json({ error: 'Only the server owner can assign the admin role' });
      return;
    }
    if (!outranks(access, server, memberIdStr)) {
      res.status(403).json({ error: 'You can only change the role of members ranked below you' });
      return;
    }

    const member = server.members.find((m) => String(m.userId) === memberIdStr);
    if (!member) {
      res.status(404).json({ error: 'Member not found' });
      return;
    }

    member.role = role;
    await server.save();
    notifyPermissionsChanged(server._id);

    await AuditLog.create({
      serverId: String(server._id),
      action: 'ROLE_ASSIGN',
      moderatorId: userId,
      targetId: memberIdStr,
      metadata: { role },
    });

    res.json({ message: `Role changed to ${role}`, member });
  } catch (error) {
    console.error('Assign role error:', error);
    res.status(500).json({ error: 'Failed to assign role' });
  }
}

export async function addCustomRoleToMember(req: Request, res: Response): Promise<void> {
  const serverIdStr = Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId;
  const memberIdStr = Array.isArray(req.params.memberId) ? req.params.memberId[0] : req.params.memberId;
  const roleIdStr = Array.isArray(req.params.roleId) ? req.params.roleId[0] : req.params.roleId;
  const userId = req.user!.userId;

  try {
    const role = await Role.findById(roleIdStr);
    if (!role) {
      res.status(404).json({ error: 'Role not found' });
      return;
    }
    if (role.isSystemRole) {
      res.status(400).json({ error: 'Cannot assign system role via this endpoint' });
      return;
    }
    if (String(role.serverId) !== serverIdStr) {
      res.status(400).json({ error: 'Role does not belong to this server' });
      return;
    }

    const server = await Server.findById(serverIdStr);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const access = await getMemberAccess(server, userId);
    if (!access.can(Permissions.MANAGE_ROLES)) {
      res.status(403).json({ error: 'You need Manage Roles to change roles' });
      return;
    }
    if (!outranks(access, server, memberIdStr)) {
      res.status(403).json({ error: 'You can only change the roles of members ranked below you' });
      return;
    }
    // Handing out a role is granting its permissions: only ones you hold yourself.
    if ((role.permissions & ~grantable(access)) !== 0) {
      res.status(403).json({ error: "You can't hand out a role with permissions you don't have" });
      return;
    }

    const member = server.members.find((m) => String(m.userId) === memberIdStr);
    if (!member) {
      res.status(404).json({ error: 'Member not found' });
      return;
    }

    if (!member.customRoleIds) member.customRoleIds = [];
    const roleIdObj = role._id;
    if (member.customRoleIds.some((id) => String(id) === String(roleIdObj))) {
      res.json({ message: 'Member already has this role', member });
      return;
    }
    member.customRoleIds.push(roleIdObj as any);
    await server.save();
    notifyPermissionsChanged(server._id);

    res.json({ message: 'Custom role added to member', member });
  } catch (error) {
    console.error('Add custom role to member error:', error);
    res.status(500).json({ error: 'Failed to add role to member' });
  }
}

export async function removeCustomRoleFromMember(req: Request, res: Response): Promise<void> {
  const serverIdStr = Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId;
  const memberIdStr = Array.isArray(req.params.memberId) ? req.params.memberId[0] : req.params.memberId;
  const roleIdStr = Array.isArray(req.params.roleId) ? req.params.roleId[0] : req.params.roleId;
  const userId = req.user!.userId;

  try {
    const role = await Role.findById(roleIdStr);
    if (!role) {
      res.status(404).json({ error: 'Role not found' });
      return;
    }
    if (role.isSystemRole) {
      res.status(400).json({ error: 'Cannot remove system role via this endpoint' });
      return;
    }

    const server = await Server.findById(serverIdStr);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const access = await getMemberAccess(server, userId);
    if (!access.can(Permissions.MANAGE_ROLES)) {
      res.status(403).json({ error: 'You need Manage Roles to change roles' });
      return;
    }
    if (!outranks(access, server, memberIdStr)) {
      res.status(403).json({ error: 'You can only change the roles of members ranked below you' });
      return;
    }
    // Handing out a role is granting its permissions: only ones you hold yourself.
    if ((role.permissions & ~grantable(access)) !== 0) {
      res.status(403).json({ error: "You can't hand out a role with permissions you don't have" });
      return;
    }

    const member = server.members.find((m) => String(m.userId) === memberIdStr);
    if (!member) {
      res.status(404).json({ error: 'Member not found' });
      return;
    }

    if (!member.customRoleIds) member.customRoleIds = [];
    const before = member.customRoleIds.length;
    member.customRoleIds = member.customRoleIds.filter((id) => String(id) !== String(roleIdStr));
    if (member.customRoleIds.length === before) {
      res.json({ message: 'Member did not have this role', member });
      return;
    }
    await server.save();
    notifyPermissionsChanged(server._id);

    res.json({ message: 'Custom role removed from member', member });
  } catch (error) {
    console.error('Remove custom role from member error:', error);
    res.status(500).json({ error: 'Failed to remove role from member' });
  }
}

export async function initDefaultRoles(serverId: string): Promise<string[]> {
  const roles = await Role.insertMany([
    {
      name: 'Admin',
      type: 'admin',
      color: '#6a35c9',
      permissions: ADMIN_PERMISSIONS,
      position: 2,
      serverId,
      isSystemRole: true,
    },
    {
      name: 'Moderator',
      type: 'moderator',
      color: '#0b6f63',
      permissions: MODERATOR_PERMISSIONS,
      position: 1,
      serverId,
      isSystemRole: true,
    },
    {
      name: 'Member',
      type: 'member',
      color: '#5f646a',
      permissions: MEMBER_PERMISSIONS,
      position: 0,
      serverId,
      isSystemRole: true,
    },
  ]);
  return roles.map((r) => String(r._id));
}
