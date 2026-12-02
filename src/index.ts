import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import { uploadsDir } from './config/storage.js';
import { errorHandler } from './middleware/errorHandler.js';

import authRoutes from './routes/auth.routes.js';
import usersRoutes from './routes/users.routes.js';
import hrRoutes from './routes/hr.routes.js';
import crmRoutes from './routes/crm.routes.js';
import salesRoutes from './routes/sales.routes.js';
import projectsRoutes from './routes/projects.routes.js';
import billingRoutes from './routes/billing.routes.js';
import systemRoutes from './routes/system.routes.js';

const app = express();

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: env.corsOrigin === '*' ? true : env.corsOrigin.split(','), credentials: true }));
app.use(morgan('dev'));
app.use(express.json({ limit: '10mb' }));
app.use('/uploads', express.static(uploadsDir));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'promopartners-crm-api', timestamp: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api', usersRoutes);
app.use('/api', hrRoutes);
app.use('/api', crmRoutes);
app.use('/api', salesRoutes);
app.use('/api', projectsRoutes);
app.use('/api', billingRoutes);
app.use('/api', systemRoutes);

app.use(errorHandler);

app.listen(env.port, () => {
  console.log(`PromoPartners CRM & Portal API running on http://localhost:${env.port}`);
});
