import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requirePermission, requireRole } from '../middleware/rbac.js';
import { notifyUser } from '../config/firebase.js';
import { logAudit } from '../middleware/audit.js';
const router = Router();
router.use(authenticate);
// --- DEPARTMENTS ---
router.get('/departments', async (_req, res, next) => {
    try {
        const depts = await prisma.department.findMany({
            include: {
                manager: { include: { user: { select: { id: true, name: true } } } },
                _count: { select: { employees: true } },
            },
            orderBy: { departmentName: 'asc' },
        });
        res.json(depts);
    }
    catch (err) {
        next(err);
    }
});
router.post('/departments', requireRole('admin', 'manager'), async (req, res, next) => {
    try {
        const data = z.object({ departmentName: z.string().min(2), managerId: z.string().uuid().optional() }).parse(req.body);
        const dept = await prisma.department.create({ data });
        await logAudit({ userId: req.user.id, action: 'CREATE', entityType: 'department', entityId: dept.id });
        res.status(201).json(dept);
    }
    catch (err) {
        next(err);
    }
});
// --- EMPLOYEES ---
router.get('/employees', requirePermission('employees.view'), async (_req, res, next) => {
    try {
        const employees = await prisma.employee.findMany({
            include: {
                user: { select: { id: true, name: true, email: true, phone: true, status: true } },
                department: true,
            },
            orderBy: { employeeCode: 'asc' },
        });
        res.json(employees);
    }
    catch (err) {
        next(err);
    }
});
router.post('/employees', requirePermission('employees.manage'), async (req, res, next) => {
    try {
        const schema = z.object({
            name: z.string().min(2),
            email: z.string().email(),
            phone: z.string().optional(),
            password: z.string().min(6).default('123000'),
            roleName: z.enum(['admin', 'manager', 'employee', 'intern']).default('employee'),
            employeeCode: z.string().min(2),
            departmentId: z.string().uuid().optional(),
            designation: z.string().optional(),
            joiningDate: z.string().optional(),
            salary: z.number().nonnegative().default(0),
            employmentStatus: z.enum(['active', 'on_leave', 'terminated', 'intern']).default('active'),
        });
        const data = schema.parse(req.body);
        const passwordHash = await bcrypt.hash(data.password, 10);
        const role = await prisma.role.findUnique({ where: { name: data.roleName } });
        const result = await prisma.$transaction(async (tx) => {
            const user = await tx.user.create({
                data: {
                    name: data.name,
                    email: data.email,
                    phone: data.phone,
                    passwordHash,
                    userRoles: role ? { create: { roleId: role.id } } : undefined,
                },
            });
            const employee = await tx.employee.create({
                data: {
                    userId: user.id,
                    employeeCode: data.employeeCode,
                    departmentId: data.departmentId,
                    designation: data.designation,
                    joiningDate: data.joiningDate ? new Date(data.joiningDate) : new Date(),
                    salary: data.salary,
                    employmentStatus: data.employmentStatus,
                },
                include: { user: { select: { id: true, name: true, email: true, phone: true, status: true } }, department: true },
            });
            return employee;
        });
        await logAudit({ userId: req.user.id, action: 'CREATE', entityType: 'employee', entityId: result.id });
        res.status(201).json(result);
    }
    catch (err) {
        next(err);
    }
});
router.patch('/employees/:id', requirePermission('employees.manage'), async (req, res, next) => {
    try {
        const schema = z.object({
            departmentId: z.string().uuid().nullable().optional(),
            designation: z.string().optional(),
            salary: z.number().nonnegative().optional(),
            employmentStatus: z.enum(['active', 'on_leave', 'terminated', 'intern']).optional(),
        });
        const data = schema.parse(req.body);
        const updated = await prisma.employee.update({
            where: { id: req.params.id },
            data,
            include: { user: { select: { id: true, name: true, email: true, phone: true } }, department: true },
        });
        await logAudit({ userId: req.user.id, action: 'UPDATE', entityType: 'employee', entityId: updated.id });
        res.json(updated);
    }
    catch (err) {
        next(err);
    }
});
// --- ATTENDANCE ---
router.get('/attendance', async (req, res, next) => {
    try {
        const isPrivileged = req.user.roles.some((r) => ['admin', 'manager'].includes(r));
        const where = {};
        if (!isPrivileged) {
            if (!req.user.employeeId)
                return res.json([]);
            where.employeeId = req.user.employeeId;
        }
        else if (req.query.employeeId) {
            where.employeeId = String(req.query.employeeId);
        }
        const records = await prisma.attendance.findMany({
            where,
            include: { employee: { include: { user: { select: { name: true } } } } },
            orderBy: { attendanceDate: 'desc' },
            take: 100,
        });
        res.json(records);
    }
    catch (err) {
        next(err);
    }
});
router.post('/attendance/check-in', async (req, res, next) => {
    try {
        const employeeId = req.user.employeeId;
        if (!employeeId)
            return res.status(400).json({ error: 'User is not linked to an employee profile' });
        const today = new Date();
        today.setUTCHours(0, 0, 0, 0);
        const record = await prisma.attendance.upsert({
            where: { employeeId_attendanceDate: { employeeId, attendanceDate: today } },
            update: { checkIn: new Date(), status: 'present' },
            create: { employeeId, attendanceDate: today, checkIn: new Date(), status: 'present' },
        });
        res.json(record);
    }
    catch (err) {
        next(err);
    }
});
router.post('/attendance/check-out', async (req, res, next) => {
    try {
        const employeeId = req.user.employeeId;
        if (!employeeId)
            return res.status(400).json({ error: 'User is not linked to an employee profile' });
        const today = new Date();
        today.setUTCHours(0, 0, 0, 0);
        const record = await prisma.attendance.update({
            where: { employeeId_attendanceDate: { employeeId, attendanceDate: today } },
            data: { checkOut: new Date() },
        });
        res.json(record);
    }
    catch (err) {
        next(err);
    }
});
// --- LEAVE REQUESTS ---
router.get('/leaves', async (req, res, next) => {
    try {
        const isPrivileged = req.user.roles.some((r) => ['admin', 'manager'].includes(r));
        const where = {};
        if (!isPrivileged) {
            if (!req.user.employeeId)
                return res.json([]);
            where.employeeId = req.user.employeeId;
        }
        const leaves = await prisma.leaveRequest.findMany({
            where,
            include: {
                employee: { include: { user: { select: { name: true, email: true } } } },
                approver: { include: { user: { select: { name: true } } } },
            },
            orderBy: { startDate: 'desc' },
        });
        res.json(leaves);
    }
    catch (err) {
        next(err);
    }
});
router.post('/leaves', async (req, res, next) => {
    try {
        const employeeId = req.user.employeeId;
        if (!employeeId)
            return res.status(400).json({ error: 'Employee profile required' });
        const data = z
            .object({
            leaveType: z.enum(['sick', 'casual', 'earned', 'unpaid']),
            startDate: z.string(),
            endDate: z.string(),
            reason: z.string().optional(),
        })
            .parse(req.body);
        const leave = await prisma.leaveRequest.create({
            data: {
                employeeId,
                leaveType: data.leaveType,
                startDate: new Date(data.startDate),
                endDate: new Date(data.endDate),
                reason: data.reason,
            },
        });
        res.status(201).json(leave);
    }
    catch (err) {
        next(err);
    }
});
router.patch('/leaves/:id/status', requirePermission('leaves.approve'), async (req, res, next) => {
    try {
        const { status } = z.object({ status: z.enum(['approved', 'rejected']) }).parse(req.body);
        const leave = await prisma.leaveRequest.update({
            where: { id: req.params.id },
            data: { status, approvedBy: req.user.employeeId || null },
            include: { employee: true },
        });
        await notifyUser({
            userId: leave.employee.userId,
            title: `Leave Request ${status.toUpperCase()}`,
            message: `Your ${leave.leaveType} leave request has been ${status}.`,
            notificationType: 'leave',
        });
        await logAudit({ userId: req.user.id, action: 'STATUS_CHANGE', entityType: 'leave_request', entityId: leave.id, details: status });
        res.json(leave);
    }
    catch (err) {
        next(err);
    }
});
export default router;
