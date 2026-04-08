import { Router, Request, Response } from 'express';
import { verifyAndProcessWebhook } from '../services/webhookService';
import { webhookLimiter } from '../middleware/rateLimiter';
import { logger } from '../utils/logger';

const router = Router();

// POST /webhooks/lemon — receive LS webhook events from any user's store
// NOTE: This route MUST use express.raw() middleware (set up in server.ts)
router.post('/lemon', webhookLimiter, async (req: Request, res: Response) => {
  try {
    const signature = req.headers['x-signature'] as string;
    if (!signature) {
      logger.warn('Webhook received without X-Signature header');
      res.status(401).json({ error: 'Missing signature', code: 'MISSING_SIGNATURE' });
      return;
    }

    const rawBody = req.body as Buffer;
    const verified = await verifyAndProcessWebhook(rawBody, signature);

    if (!verified) {
      logger.warn('Webhook signature verification failed');
      res.status(401).json({ error: 'Invalid signature', code: 'INVALID_SIGNATURE' });
      return;
    }

    res.json({ ok: true });
  } catch (error) {
    logger.error({ error }, 'Webhook handler error');
    // Always return 200 to prevent LS retries on our errors
    res.json({ ok: true });
  }
});

export default router;
