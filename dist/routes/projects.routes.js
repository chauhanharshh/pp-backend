import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requirePermission } from '../middleware/rbac.js';
import { notifyUser } from '../config/firebase.js';
import { logAudit } from '../middleware/audit.js';
const router = Router();
router.use(authenticate);
// --- PROJECTS ---
router.get('/projects', async (req, res, next) => {
    try {
        const where = {};
        if (req.user.roles.includes('customer') && !req.user.roles.includes('admin')) {
            where.customerId = req.user.customerId || '__none__';
        }
        const projects = await prisma.project.findMany({
            where,
            include: {
                customer: { select: { id: true, companyName: true, contactPerson: true } },
                members: { include: { employee: { include: { user: { select: { id: true, name: true } } } } } },
                _count: { select: { tasks: true, invoices: true } },
            },
            orderBy: { projectCode: 'desc' },
        });
        res.json(projects);
    }
    catch (err) {
        next(err);
    }
});
router.post('/projects', requirePermission('projects.manage'), async (req, res, next) => {
    try {
        const data = z
            .object({
            customerId: z.string().uuid(),
            enquiryId: z.string().uuid().optional(),
            projectName: z.string().min(2),
            startDate: z.string().optional(),
            deadline: z.string().optional(),
            budget: z.number().nonnegative().default(0),
            memberIds: z.array(z.string().uuid()).optional(),
        })
            .parse(req.body);
        const projectCode = `PRJ-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
        const project = await prisma.project.create({
            data: {
                customerId: data.customerId,
                enquiryId: data.enquiryId,
                projectName: data.projectName,
                projectCode,
                startDate: data.startDate ? new Date(data.startDate) : new Date(),
                deadline: data.deadline ? new Date(data.deadline) : undefined,
                budget: data.budget,
                status: 'active',
                members: data.memberIds?.length
                    ? { create: data.memberIds.map((employeeId) => ({ employeeId, projectRole: 'member' })) }
                    : undefined,
            },
            include: { customer: true, members: true },
        });
        await logAudit({ userId: req.user.id, action: 'CREATE', entityType: 'project', entityId: project.id });
        res.status(201).json(project);
    }
    catch (err) {
        next(err);
    }
});
// --- TASKS ---
router.get('/tasks', async (req, res, next) => {
    try {
        const where = {};
        if (req.query.projectId)
            where.projectId = String(req.query.projectId);
        const isPrivileged = req.user.roles.some((r) => ['admin', 'manager'].includes(r));
        if (!isPrivileged && req.user.employeeId) {
            where.assignedTo = req.user.employeeId;
        }
        const tasks = await prisma.task.findMany({
            where,
            include: {
                project: { select: { id: true, projectName: true, projectCode: true } },
                assignee: { include: { user: { select: { id: true, name: true } } } },
                creator: { select: { id: true, name: true } },
                comments: {
                    include: { user: { select: { id: true, name: true } } },
                    orderBy: { createdAt: 'asc' },
                },
            },
            orderBy: { dueDate: 'asc' },
        });
        res.json(tasks);
    }
    catch (err) {
        next(err);
    }
});
router.post('/tasks', requirePermission('projects.manage'), async (req, res, next) => {
    try {
        const data = z
            .object({
            projectId: z.string().uuid(),
            assignedTo: z.string().uuid().optional(),
            title: z.string().min(2),
            description: z.string().optional(),
            priority: z.enum(['low', 'medium', 'high']).default('medium'),
            dueDate: z.string().optional(),
        })
            .parse(req.body);
        const task = await prisma.task.create({
            data: {
                projectId: data.projectId,
                assignedTo: data.assignedTo,
                createdBy: req.user.id,
                title: data.title,
                description: data.description,
                priority: data.priority,
                dueDate: data.dueDate ? new Date(data.dueDate) : undefined,
            },
            include: { assignee: true, project: true },
        });
        if (task.assignee) {
            await notifyUser({
                userId: task.assignee.userId,
                title: 'New Task Assigned',
                message: `${task.title} (${task.project.projectName})`,
                notificationType: 'task',
            });
        }
        await logAudit({ userId: req.user.id, action: 'CREATE', entityType: 'task', entityId: task.id });
        res.status(201).json(task);
    }
    catch (err) {
        next(err);
    }
});
router.patch('/tasks/:id', async (req, res, next) => {
    try {
        const data = z
            .object({
            status: z.enum(['todo', 'in_progress', 'review', 'approved', 'rejected', 'completed']).optional(),
            priority: z.enum(['low', 'medium', 'high']).optional(),
            assignedTo: z.string().uuid().nullable().optional(),
        })
            .parse(req.body);
        const task = await prisma.task.update({
            where: { id: req.params.id },
            data,
            include: { assignee: true, project: true },
        });
        await logAudit({ userId: req.user.id, action: 'UPDATE', entityType: 'task', entityId: task.id, details: data.status });
        res.json(task);
    }
    catch (err) {
        next(err);
    }
});
router.post('/tasks/:id/comments', async (req, res, next) => {
    try {
        const { comment } = z.object({ comment: z.string().min(1) }).parse(req.body);
        const created = await prisma.taskComment.create({
            data: {
                taskId: req.params.id,
                userId: req.user.id,
                comment,
            },
            include: { user: { select: { id: true, name: true } } },
        });
        res.status(201).json(created);
    }
    catch (err) {
        next(err);
    }
});
export default router;
