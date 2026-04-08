import express from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { corsConfig } from './config/cors';
import { generalLimiter } from './middleware/rateLimiter';
import { errorHandler } from './middleware/errorHandler';
import { initFirebase } from './lib/firebase';
import { logger } from './utils/logger';

// Route imports
import authRoutes from './routes/auth';
import dashboardRoutes from './routes/dashboard';
import ordersRoutes from './routes/orders';
import subscriptionsRoutes from './routes/subscriptions';
import analyticsRoutes from './routes/analytics';
import webhookRoutes from './routes/webhooks';
import notificationRoutes from './routes/notifications';
import premiumRoutes from './routes/premium';

const app = express();

// ─── Trust proxy (Railway/Render behind reverse proxy + Cloudflare) ───
app.set('trust proxy', 1);

// ─── CRITICAL: Raw body for webhooks MUST come BEFORE json parser ───
app.use('/webhooks', express.raw({ type: 'application/json', limit: '1mb' }));

// ─── Standard middleware ───
app.use(express.json({ limit: '100kb' }));    // Prevent large payload abuse
app.use(express.urlencoded({ extended: false, limit: '100kb' }));
app.use(helmet());
app.use(corsConfig);
app.use(generalLimiter);

// ─── Block common attack paths ───
app.use((req, res, next) => {
  const blocked = ['.php', '.env', '.git', 'wp-admin', 'wp-login', '.asp'];
  if (blocked.some((b) => req.path.toLowerCase().includes(b))) {
    res.status(404).end();
    return;
  }
  next();
});

// ─── Health check ───
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', uptime: Math.round(process.uptime()) });
});

// ─── Routes ───
app.use('/auth', authRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/orders', ordersRoutes);
app.use('/api/subscriptions', subscriptionsRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/webhooks', webhookRoutes);
app.use('/notifications', notificationRoutes);
app.use('/api/premium', premiumRoutes);

// ─── 404 for unmatched routes ───
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
});

// ─── Global error handler (must be last) ───
app.use(errorHandler);

// ─── Start ───
async function start() {
  initFirebase();

  const server = app.listen(env.PORT, () => {
    logger.info(`Server running on port ${env.PORT} (${env.NODE_ENV})`);
  });

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    logger.info(`${signal} received — shutting down gracefully`);
    server.close(async () => {
      const { prisma } = await import('./lib/prisma');
      await prisma.$disconnect();
      logger.info('Server closed');
      process.exit(0);
    });
    // Force exit after 10s if connections don't drain
    setTimeout(() => process.exit(1), 10_000);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

start().catch((err) => {
  logger.error({ err }, 'Failed to start server');
  process.exit(1);
});
