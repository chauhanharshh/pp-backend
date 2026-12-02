import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { logAudit } from '../middleware/audit.js';
const router = Router();
router.use(authenticate);
// List all users with roles
router.get('/users', requireRole('admin', 'manager'), async (_req, res, next) => {
    try {
        const users = await prisma.user.findMany({
            select: {
                id: true,
                name: true,
                email: true,
                phone: true,
                status: true,
                createdAt: true,
                userRoles: { include: { role: true } },
                employee: { select: { id: true, employeeCode: true, designation: true } },
                customer: { select: { id: true, companyName: true } },
            },
            orderBy: { createdAt: 'desc' },
        });
        res.json(users);
    }
    catch (err) {
        next(err);
    }
});
// List roles & permissions
router.get('/roles', requireRole('admin', 'manager'), async (_req, res, next) => {
    try {
        const roles = await prisma.role.findMany({
            include: { rolePermissions: { include: { permission: true } } },
        });
        res.json(roles);
    }
    catch (err) {
        next(err);
    }
});
router.get('/permissions', requireRole('admin'), async (_req, res, next) => {
    try {
        const permissions = await prisma.permission.findMany({ orderBy: { module: 'asc' } });
        res.json(permissions);
    }
    catch (err) {
        next(err);
    }
});
// Assign role to user
router.post('/users/:userId/roles', requireRole('admin'), async (req, res, next) => {
    try {
        const { roleId } = z.object({ roleId: z.string().uuid() }).parse(req.body);
        const link = await prisma.userRole.upsert({
            where: { userId_roleId: { userId: req.params.userId, roleId } },
            update: {},
            create: { userId: req.params.userId, roleId },
        });
        await logAudit({ userId: req.user.id, action: 'UPDATE', entityType: 'user_roles', entityId: link.id });
        res.status(201).json(link);
    }
    catch (err) {
        next(err);
    }
});
// Toggle role permission
router.post('/roles/:roleId/permissions', requireRole('admin'), async (req, res, next) => {
    try {
        const { permissionId } = z.object({ permissionId: z.string().uuid() }).parse(req.body);
        const rp = await prisma.rolePermission.upsert({
            where: { roleId_permissionId: { roleId: req.params.roleId, permissionId } },
            update: {},
            create: { roleId: req.params.roleId, permissionId },
        });
        await logAudit({ userId: req.user.id, action: 'UPDATE', entityType: 'user_permissions', entityId: rp.id });
        res.status(201).json(rp);
    }
    catch (err) {
        next(err);
    }
});
export default router;
