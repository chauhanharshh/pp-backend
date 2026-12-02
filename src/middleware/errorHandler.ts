import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';

export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: 'Validation error',
      details: err.errors.map((e) => ({ path: e.path.join('.'), message: e.message })),
    });
  }

  if (err?.code === 'P2002') {
    return res.status(409).json({
      error: 'Duplicate record',
      target: err.meta?.target,
    });
  }

  if (err?.code === 'P2025') {
    return res.status(404).json({ error: 'Record not found' });
  }

  console.error('[API Error]', err);
  return res.status(err?.status || 500).json({
    error: err?.message || 'Internal server error',
  });
}
