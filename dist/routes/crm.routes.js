import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requirePermission } from '../middleware/rbac.js';
import { notifyUser } from '../config/firebase.js';
import { logAudit } from '../middleware/audit.js';
const router = Router();
// PUBLIC WEBSITE ENQUIRY ENDPOINT (System Flow: Website Contact Form -> API -> Enquiries Table -> App Notification)
router.post('/website-enquiry', async (req, res, next) => {
    try {
        const schema = z.object({
            name: z.string().min(2),
            email: z.string().email(),
            phone: z.string().optional(),
            companyName: z.string().optional(),
            serviceId: z.string().uuid().optional(),
            subject: z.string().min(2),
            message: z.string().min(5),
        });
        const data = schema.parse(req.body);
        const enquiryNumber = `ENQ-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
        const result = await prisma.$transaction(async (tx) => {
            let customer = await tx.customer.findFirst({ where: { email: data.email } });
            if (!customer) {
                customer = await tx.customer.create({
                    data: {
                        companyName: data.companyName || data.name,
                        contactPerson: data.name,
                        email: data.email,
                        phone: data.phone,
                    },
                });
            }
            const enquiry = await tx.enquiry.create({
                data: {
                    enquiryNumber,
                    customerId: customer.id,
                    serviceId: data.serviceId,
                    source: 'website',
                    subject: data.subject,
                    message: data.message,
                    status: 'new',
                    priority: 'medium',
                },
            });
            return { enquiry, customer };
        });
        // Notify all admins of new website lead
        const admins = await prisma.user.findMany({
            where: { userRoles: { some: { role: { name: 'admin' } } } },
            select: { id: true },
        });
        await Promise.all(admins.map((a) => notifyUser({
            userId: a.id,
            title: 'New Website Lead',
            message: `${data.name} submitted an enquiry: ${data.subject}`,
            notificationType: 'enquiry',
        })));
        res.status(201).json(result.enquiry);
    }
    catch (err) {
        next(err);
    }
});
// Public services catalog (useful for website enquiry form)
router.get('/services', async (_req, res, next) => {
    try {
        const services = await prisma.service.findMany({
            where: { isActive: true },
            orderBy: { serviceName: 'asc' },
        });
        res.json(services);
    }
    catch (err) {
        next(err);
    }
});
// Protected CRM routes below
router.use(authenticate);
router.post('/services', requirePermission('crm.manage'), async (req, res, next) => {
    try {
        const data = z
            .object({
            serviceName: z.string().min(2),
            description: z.string().optional(),
            basePrice: z.number().nonnegative(),
        })
            .parse(req.body);
        const service = await prisma.service.create({ data });
        res.status(201).json(service);
    }
    catch (err) {
        next(err);
    }
});
// --- CUSTOMERS ---
router.get('/customers', async (req, res, next) => {
    try {
        const isCustomerOnly = req.user.roles.includes('customer') && req.user.roles.length === 1;
        const where = isCustomerOnly ? { userId: req.user.id } : {};
        const customers = await prisma.customer.findMany({
            where,
            include: { _count: { select: { enquiries: true, projects: true, invoices: true } } },
            orderBy: { createdAt: 'desc' },
        });
        res.json(customers);
    }
    catch (err) {
        next(err);
    }
});
router.post('/customers', requirePermission('crm.manage'), async (req, res, next) => {
    try {
        const data = z
            .object({
            companyName: z.string().min(2),
            contactPerson: z.string().min(2),
            email: z.string().email().optional(),
            phone: z.string().optional(),
            gstNumber: z.string().optional(),
            billingAddress: z.string().optional(),
        })
            .parse(req.body);
        const customer = await prisma.customer.create({ data });
        await logAudit({ userId: req.user.id, action: 'CREATE', entityType: 'customer', entityId: customer.id });
        res.status(201).json(customer);
    }
    catch (err) {
        next(err);
    }
});
// --- ENQUIRIES ---
router.get('/enquiries', async (req, res, next) => {
    try {
        const where = {};
        if (req.user.roles.includes('customer') && !req.user.roles.includes('admin')) {
            where.customerId = req.user.customerId || '__none__';
        }
        const enquiries = await prisma.enquiry.findMany({
            where,
            include: {
                customer: true,
                service: true,
                assignee: { include: { user: { select: { name: true } } } },
                activities: { include: { user: { select: { name: true } } }, orderBy: { createdAt: 'desc' } },
            },
            orderBy: { createdAt: 'desc' },
        });
        res.json(enquiries);
    }
    catch (err) {
        next(err);
    }
});
router.post('/enquiries', requirePermission('crm.manage'), async (req, res, next) => {
    try {
        const data = z
            .object({
            customerId: z.string().uuid().optional(),
            serviceId: z.string().uuid().optional(),
            assignedTo: z.string().uuid().optional(),
            source: z.string().default('phone'),
            subject: z.string().min(2),
            message: z.string().min(2),
            priority: z.enum(['low', 'medium', 'high']).default('medium'),
        })
            .parse(req.body);
        const enquiryNumber = `ENQ-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
        const enquiry = await prisma.enquiry.create({
            data: {
                ...data,
                enquiryNumber,
                status: data.assignedTo ? 'assigned' : 'new',
            },
            include: { customer: true, service: true },
        });
        await logAudit({ userId: req.user.id, action: 'CREATE', entityType: 'enquiry', entityId: enquiry.id });
        res.status(201).json(enquiry);
    }
    catch (err) {
        next(err);
    }
});
router.patch('/enquiries/:id', requirePermission('crm.view'), async (req, res, next) => {
    try {
        const data = z
            .object({
            status: z.enum(['new', 'assigned', 'contacted', 'proposal_sent', 'converted', 'lost']).optional(),
            priority: z.enum(['low', 'medium', 'high']).optional(),
            assignedTo: z.string().uuid().nullable().optional(),
        })
            .parse(req.body);
        const enquiry = await prisma.enquiry.update({
            where: { id: req.params.id },
            data,
            include: { assignee: true },
        });
        if (data.assignedTo && enquiry.assignee) {
            await notifyUser({
                userId: enquiry.assignee.userId,
                title: 'Lead Assigned to You',
                message: `Enquiry ${enquiry.enquiryNumber}: ${enquiry.subject}`,
                notificationType: 'enquiry',
            });
        }
        await logAudit({ userId: req.user.id, action: 'UPDATE', entityType: 'enquiry', entityId: enquiry.id });
        res.json(enquiry);
    }
    catch (err) {
        next(err);
    }
});
router.post('/enquiries/:id/activities', async (req, res, next) => {
    try {
        const data = z
            .object({
            activityType: z.enum(['call', 'email', 'meeting', 'note', 'status_change']),
            description: z.string().min(2),
        })
            .parse(req.body);
        const activity = await prisma.enquiryActivity.create({
            data: {
                enquiryId: req.params.id,
                userId: req.user.id,
                activityType: data.activityType,
                description: data.description,
            },
            include: { user: { select: { name: true } } },
        });
        res.status(201).json(activity);
    }
    catch (err) {
        next(err);
    }
});
export default router;
