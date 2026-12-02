import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requirePermission } from '../middleware/rbac.js';
import { notifyUser } from '../config/firebase.js';
import { logAudit } from '../middleware/audit.js';
const router = Router();
router.use(authenticate);
// --- INVOICES ---
router.get('/invoices', async (req, res, next) => {
    try {
        const where = {};
        if (req.user.roles.includes('customer') && !req.user.roles.includes('admin')) {
            where.customerId = req.user.customerId || '__none__';
        }
        const invoices = await prisma.invoice.findMany({
            where,
            include: {
                customer: true,
                project: { select: { id: true, projectName: true, projectCode: true } },
                items: true,
                payments: { orderBy: { paymentDate: 'desc' } },
            },
            orderBy: { createdAt: 'desc' },
        });
        res.json(invoices);
    }
    catch (err) {
        next(err);
    }
});
router.post('/invoices', requirePermission('billing.manage'), async (req, res, next) => {
    try {
        const schema = z.object({
            customerId: z.string().uuid(),
            projectId: z.string().uuid().optional(),
            taxRatePercent: z.number().min(0).max(100).default(18),
            dueDate: z.string().optional(),
            items: z
                .array(z.object({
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
        const subtotal = itemsWithTotal.reduce((sum, i) => sum + i.total, 0);
        const taxAmount = Number(((subtotal * data.taxRatePercent) / 100).toFixed(2));
        const totalAmount = subtotal + taxAmount;
        const invoiceNumber = `INV-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
        const invoice = await prisma.invoice.create({
            data: {
                customerId: data.customerId,
                projectId: data.projectId,
                invoiceNumber,
                subtotal,
                taxAmount,
                totalAmount,
                status: 'sent',
                dueDate: data.dueDate ? new Date(data.dueDate) : undefined,
                items: { create: itemsWithTotal },
            },
            include: { customer: true, items: true },
        });
        if (invoice.customer.userId) {
            await notifyUser({
                userId: invoice.customer.userId,
                title: `New Invoice ${invoice.invoiceNumber}`,
                message: `Amount due: ₹${totalAmount.toLocaleString('en-IN')}`,
                notificationType: 'invoice',
            });
        }
        await logAudit({ userId: req.user.id, action: 'CREATE', entityType: 'invoice', entityId: invoice.id });
        res.status(201).json(invoice);
    }
    catch (err) {
        next(err);
    }
});
// --- PAYMENTS ---
router.post('/payments', requirePermission('billing.manage'), async (req, res, next) => {
    try {
        const data = z
            .object({
            invoiceId: z.string().uuid(),
            amount: z.number().positive(),
            paymentMethod: z.enum(['upi', 'bank_transfer', 'card', 'cash', 'razorpay']),
            transactionId: z.string().optional(),
        })
            .parse(req.body);
        const result = await prisma.$transaction(async (tx) => {
            const payment = await tx.payment.create({
                data: {
                    invoiceId: data.invoiceId,
                    amount: data.amount,
                    paymentMethod: data.paymentMethod,
                    transactionId: data.transactionId,
                    status: 'completed',
                },
            });
            const invoice = await tx.invoice.findUnique({
                where: { id: data.invoiceId },
                include: { payments: true },
            });
            if (invoice) {
                const paidTotal = invoice.payments
                    .filter((p) => p.status === 'completed')
                    .reduce((sum, p) => sum + Number(p.amount), 0);
                const totalAmt = Number(invoice.totalAmount);
                const newStatus = paidTotal >= totalAmt ? 'paid' : paidTotal > 0 ? 'partial' : invoice.status;
                await tx.invoice.update({
                    where: { id: invoice.id },
                    data: { status: newStatus },
                });
            }
            return payment;
        });
        await logAudit({ userId: req.user.id, action: 'CREATE', entityType: 'payment', entityId: result.id });
        res.status(201).json(result);
    }
    catch (err) {
        next(err);
    }
});
export default router;
