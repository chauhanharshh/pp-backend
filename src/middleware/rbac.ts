import { Request, Response, NextFunction } from 'express';

export function requireRole(...allowedRoles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const hasRole = req.user.roles.some((r) => allowedRoles.includes(r));
    if (!hasRole) {
      return res.status(403).json({ error: 'Forbidden: insufficient role' });
    }
    next();
  };
}

export function requirePermission(...requiredPerms: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (req.user.roles.includes('admin')) {
      return next();
    }
    const hasAll = requiredPerms.every((p) => req.user!.permissions.includes(p));
    if (!hasAll) {
      return res.status(403).json({ error: 'Forbidden: missing permission' });
    }
    next();
  };
}
