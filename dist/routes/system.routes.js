import { Router } from 'express';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { uploadMiddleware, uploadFile } from '../config/storage.js';
const router = Router();
router.use(authenticate);
// --- ATTACHMENTS ---
router.get('/attachments', async (req, res, next) => {
    try {
        const where = {};
        if (req.query.enquiryId)
            where.enquiryId = String(req.query.enquiryId);
        if (req.query.projectId)
            where.projectId = String(req.query.projectId);
        if (req.query.taskId)
            where.taskId = String(req.query.taskId);
        if (req.query.invoiceId)
            where.invoiceId = String(req.query.invoiceId);
        const files = await prisma.attachment.findMany({
            where,
            include: { uploader: { select: { id: true, name: true } } },
            orderBy: { createdAt: 'desc' },
        });
        res.json(files);
    }
    catch (err) {
        next(err);
    }
});
router.post('/attachments', uploadMiddleware.single('file'), async (req, res, next) => {
    try {
        if (!req.file)
            return res.status(400).json({ error: 'No file uploaded' });
        const uploaded = await uploadFile(req.file);
        const attachment = await prisma.attachment.create({
            data: {
                uploadedBy: req.user.id,
                enquiryId: req.body.enquiryId || null,
                projectId: req.body.projectId || null,
                taskId: req.body.taskId || null,
                invoiceId: req.body.invoiceId || null,
                fileName: uploaded.fileName,
                fileUrl: uploaded.url,
                mimeType: uploaded.mimeType,
            },
        });
        res.status(201).json(attachment);
    }
    catch (err) {
        next(err);
    }
});
// --- NOTIFICATIONS ---
router.get('/notifications', async (req, res, next) => {
    try {
        const list = await prisma.notification.findMany({
            where: { userId: req.user.id },
            orderBy: { createdAt: 'desc' },
            take: 40,
        });
        res.json(list);
    }
    catch (err) {
        next(err);
    }
});
router.patch('/notifications/:id/read', async (req, res, next) => {
    try {
        const updated = await prisma.notification.update({
            where: { id: req.params.id, userId: req.user.id },
            data: { isRead: true },
        });
        res.json(updated);
    }
    catch (err) {
        next(err);
    }
});
// --- AUDIT LOGS ---
router.get('/audit-logs', requireRole('admin', 'manager'), async (_req, res, next) => {
    try {
        const logs = await prisma.auditLog.findMany({
            include: { user: { select: { id: true, name: true, email: true } } },
            orderBy: { createdAt: 'desc' },
            take: 100,
        });
        res.json(logs);
    }
    catch (err) {
        next(err);
    }
});
// --- ROLE-BASED DASHBOARD SUMMARY ---
router.get('/dashboard', async (req, res, next) => {
    try {
        const [employeesCount, customersCount, openEnquiries, activeProjects, pendingLeaves, invoices] = await Promise.all([
            prisma.employee.count(),
            prisma.customer.count(),
            prisma.enquiry.count({ where: { status: { notIn: ['converted', 'lost'] } } }),
            prisma.project.count({ where: { status: 'active' } }),
            prisma.leaveRequest.count({ where: { status: 'pending' } }),
            prisma.invoice.findMany({ select: { totalAmount: true, status: true } }),
        ]);
        const totalRevenue = invoices
            .filter((i) => i.status === 'paid')
            .reduce((sum, i) => sum + Number(i.totalAmount), 0);
        const pendingReceivables = invoices
            .filter((i) => ['sent', 'partial', 'overdue'].includes(i.status))
            .reduce((sum, i) => sum + Number(i.totalAmount), 0);
        res.json({
            employeesCount,
            customersCount,
            openEnquiries,
            activeProjects,
            pendingLeaves,
            totalRevenue,
            pendingReceivables,
            roles: req.user.roles,
        });
    }
    catch (err) {
        next(err);
    }
});
export default router;
