import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { authenticate } from '../middleware/auth.js';
import { logAudit } from '../middleware/audit.js';
const router = Router();
const loginSchema = z.object({
    email: z.string().email(),
    password: z.string().min(1),
});
const registerSchema = z.object({
    name: z.string().min(2),
    email: z.string().email(),
    phone: z.string().optional(),
    password: z.string().min(6),
    accountType: z.enum(['customer', 'employee']).default('customer'),
    companyName: z.string().optional(),
});
function signToken(userId) {
    return jwt.sign({ userId }, env.jwtSecret, {
        expiresIn: env.jwtExpiresIn,
    });
}
router.post('/login', async (req, res, next) => {
    try {
        const { email, password } = loginSchema.parse(req.body);
        const user = await prisma.user.findUnique({
            where: { email },
            include: {
                userRoles: { include: { role: { include: { rolePermissions: { include: { permission: true } } } } } },
                employee: true,
                customer: true,
            },
        });
        if (!user) {
            return res.status(401).json({ error: 'Invalid email or password' });
        }
        // Support short password padding compatibility (e.g. '123' -> '123000')
        const candidate = password.length < 6 ? password.padEnd(6, '0') : password;
        const valid = (await bcrypt.compare(password, user.passwordHash)) || (await bcrypt.compare(candidate, user.passwordHash));
        if (!valid) {
            return res.status(401).json({ error: 'Invalid email or password' });
        }
        if (user.status !== 'active') {
            return res.status(403).json({ error: 'Account is inactive or suspended' });
        }
        const roles = user.userRoles.map((ur) => ur.role.name);
        const permissions = Array.from(new Set(user.userRoles.flatMap((ur) => ur.role.rolePermissions.map((rp) => rp.permission.permissionKey))));
        await logAudit({ userId: user.id, action: 'LOGIN', entityType: 'user', entityId: user.id });
        return res.json({
            token: signToken(user.id),
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                phone: user.phone,
                status: user.status,
                roles,
                permissions,
                employee: user.employee,
                customer: user.customer,
            },
        });
    }
    catch (err) {
        next(err);
    }
});
router.post('/register', async (req, res, next) => {
    try {
        const data = registerSchema.parse(req.body);
        const passwordHash = await bcrypt.hash(data.password, 10);
        const roleName = data.accountType === 'customer' ? 'customer' : 'employee';
        const role = await prisma.role.findUnique({ where: { name: roleName } });
        const user = await prisma.user.create({
            data: {
                name: data.name,
                email: data.email,
                phone: data.phone,
                passwordHash,
                userRoles: role ? { create: { roleId: role.id } } : undefined,
                customer: data.accountType === 'customer'
                    ? {
                        create: {
                            companyName: data.companyName || data.name,
                            contactPerson: data.name,
                            email: data.email,
                            phone: data.phone,
                        },
                    }
                    : undefined,
            },
            include: { employee: true, customer: true },
        });
        await logAudit({ userId: user.id, action: 'CREATE', entityType: 'user', entityId: user.id, details: 'Self registration' });
        return res.status(201).json({
            token: signToken(user.id),
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                phone: user.phone,
                roles: [roleName],
                permissions: [],
                employee: user.employee,
                customer: user.customer,
            },
        });
    }
    catch (err) {
        next(err);
    }
});
router.get('/me', authenticate, async (req, res, next) => {
    try {
        const user = await prisma.user.findUnique({
            where: { id: req.user.id },
            include: { employee: { include: { department: true } }, customer: true },
        });
        if (!user)
            return res.status(404).json({ error: 'User not found' });
        return res.json({
            id: user.id,
            name: user.name,
            email: user.email,
            phone: user.phone,
            status: user.status,
            roles: req.user.roles,
            permissions: req.user.permissions,
            employee: user.employee,
            customer: user.customer,
        });
    }
    catch (err) {
        next(err);
    }
});
router.post('/fcm-token', authenticate, async (req, res, next) => {
    try {
        const { fcmToken } = z.object({ fcmToken: z.string().min(1) }).parse(req.body);
        await prisma.user.update({
            where: { id: req.user.id },
            data: { fcmToken },
        });
        return res.json({ success: true });
    }
    catch (err) {
        next(err);
    }
});
export default router;
