import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requirePermission } from '../middleware/rbac.js';
import { logAudit } from '../middleware/audit.js';
const router = Router();
router.use(authenticate);
router.get('/proposals', async (req, res, next) => {
    try {
        const where = {};
        if (req.user.roles.includes('customer') && !req.user.roles.includes('admin')) {
            where.customerId = req.user.customerId || '__none__';
        }
        const proposals = await prisma.proposal.findMany({
            where,
            include: {
                customer: true,
                enquiry: true,
                items: { include: { service: true } },
                project: { select: { id: true, projectCode: true, projectName: true } },
            },
            orderBy: { createdAt: 'desc' },
        });
        res.json(proposals);
    }
    catch (err) {
        next(err);
    }
});
router.post('/proposals', requirePermission('crm.manage'), async (req, res, next) => {
    try {
        const schema = z.object({
            enquiryId: z.string().uuid().optional(),
            customerId: z.string().uuid(),
            validUntil: z.string().optional(),
            items: z
                .array(z.object({
                serviceId: z.string().uuid().optional(),
                description: z.string().min(2),
                quantity: z.number().int().positive(),
                unitPrice: z.number().nonnegative(),
            }))
                .min(1),
        });
        const data = schema.parse(req.body);
        const itemsWithTotal = data.items.map((item) => ({
            ...item,
            total: item.quantity * item.unitPrice,
        }));
        const totalAmount = itemsWithTotal.reduce((sum, i) => sum + i.total, 0);
        const proposalNumber = `PROP-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
        const proposal = await prisma.proposal.create({
            data: {
                enquiryId: data.enquiryId,
                customerId: data.customerId,
                proposalNumber,
                totalAmount,
                status: 'sent',
                validUntil: data.validUntil ? new Date(data.validUntil) : undefined,
                items: { create: itemsWithTotal },
            },
            include: { customer: true, items: true },
        });
        if (data.enquiryId) {
            await prisma.enquiry.update({
                where: { id: data.enquiryId },
                data: { status: 'proposal_sent' },
            });
        }
        await logAudit({ userId: req.user.id, action: 'CREATE', entityType: 'proposal', entityId: proposal.id });
        res.status(201).json(proposal);
    }
    catch (err) {
        next(err);
    }
});
router.patch('/proposals/:id/status', async (req, res, next) => {
    try {
        const { status } = z.object({ status: z.enum(['draft', 'sent', 'accepted', 'rejected', 'expired']) }).parse(req.body);
        const proposal = await prisma.proposal.update({
            where: { id: req.params.id },
            data: { status },
            include: { customer: true, items: true },
        });
        await logAudit({ userId: req.user.id, action: 'STATUS_CHANGE', entityType: 'proposal', entityId: proposal.id, details: status });
        res.json(proposal);
    }
    catch (err) {
        next(err);
    }
});
// Convert accepted proposal into a Project
router.post('/proposals/:id/convert', requirePermission('projects.manage'), async (req, res, next) => {
    try {
        const proposal = await prisma.proposal.findUnique({
            where: { id: req.params.id },
            include: { project: true },
        });
        if (!proposal)
            return res.status(404).json({ error: 'Proposal not found' });
        if (proposal.project)
            return res.status(409).json({ error: 'Project already created from this proposal' });
        const { projectName, deadline } = z
            .object({
            projectName: z.string().min(2),
            deadline: z.string().optional(),
        })
            .parse(req.body);
        const projectCode = `PRJ-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
        const project = await prisma.$transaction(async (tx) => {
            await tx.proposal.update({ where: { id: proposal.id }, data: { status: 'accepted' } });
            if (proposal.enquiryId) {
                await tx.enquiry.update({ where: { id: proposal.enquiryId }, data: { status: 'converted' } });
            }
            return tx.project.create({
                data: {
                    customerId: proposal.customerId,
                    enquiryId: proposal.enquiryId,
                    proposalId: proposal.id,
                    projectName,
                    projectCode,
                    startDate: new Date(),
                    deadline: deadline ? new Date(deadline) : undefined,
                    budget: proposal.totalAmount,
                    status: 'active',
                },
            });
        });
        await logAudit({ userId: req.user.id, action: 'CREATE', entityType: 'project', entityId: project.id, details: `Converted from ${proposal.proposalNumber}` });
        res.status(201).json(project);
    }
    catch (err) {
        next(err);
    }
});
export default router;
