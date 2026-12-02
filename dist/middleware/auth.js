import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
export async function authenticate(req, res, next) {
    try {
        const header = req.headers.authorization;
        if (!header?.startsWith('Bearer ')) {
            return res.status(401).json({ error: 'Authentication required' });
        }
        const token = header.slice(7);
        const decoded = jwt.verify(token, env.jwtSecret);
        const user = await prisma.user.findUnique({
            where: { id: decoded.userId },
            include: {
                userRoles: {
                    include: {
                        role: {
                            include: {
                                rolePermissions: {
                                    include: { permission: true },
                                },
                            },
                        },
                    },
                },
                employee: { select: { id: true } },
                customer: { select: { id: true } },
            },
        });
        if (!user || user.status !== 'active') {
            return res.status(401).json({ error: 'User account inactive or not found' });
        }
        const roles = user.userRoles.map((ur) => ur.role.name);
        const permSet = new Set();
        for (const ur of user.userRoles) {
            for (const rp of ur.role.rolePermissions) {
                permSet.add(rp.permission.permissionKey);
            }
        }
        req.user = {
            id: user.id,
            email: user.email,
            name: user.name,
            roles,
            permissions: Array.from(permSet),
            employeeId: user.employee?.id,
            customerId: user.customer?.id,
        };
        next();
    }
    catch {
        return res.status(401).json({ error: 'Invalid or expired token' });
    }
}
