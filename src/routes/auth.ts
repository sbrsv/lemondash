import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import { prisma } from '../lib/prisma';
import { encrypt } from '../lib/encryption';
import * as lemonService from '../services/lemonService';
import { authMiddleware } from '../middleware/auth';
import { asyncHandler } from '../middleware/asyncHandler';
import { authLimiter } from '../middleware/rateLimiter';
import { validateBody } from '../middleware/validateRequest';
import { AppError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';
import { formatCurrency } from '../utils/helpers';

const router = Router();

const registerSchema = z.object({
  apiToken: z.string().min(1, 'API token is required'),
});

// POST /auth/register — register device with LS API token
router.post(
  '/register',
  authLimiter,
  validateBody(registerSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { apiToken } = req.body;

    // 1. Verify token
    logger.info('Verifying LS API token...');
    try {
      await lemonService.verifyApiToken(apiToken);
    } catch (error: any) {
      logger.error({ status: error.response?.status, data: error.response?.data }, 'Token verification failed');
      if (error.response?.status === 401) {
        throw new AppError(401, 'INVALID_TOKEN', 'Invalid Lemon Squeezy API token');
      }
      throw new AppError(502, 'UPSTREAM_ERROR', 'Failed to connect to Lemon Squeezy API');
    }

    // 2. Get store
    logger.info('Fetching store info...');
    let store: any;
    try {
      store = await lemonService.getStore(apiToken);
    } catch (error: any) {
      logger.error({ status: error.response?.status, data: error.response?.data }, 'Failed to get store');
      throw new AppError(502, 'UPSTREAM_ERROR', 'Failed to get store from Lemon Squeezy');
    }
    const storeId = String(store.id);

    // 3. Generate device token
    const deviceToken = uuidv4();

    // 4. Encrypt LS API token
    const { encrypted, iv } = encrypt(apiToken);

    // 5. Check if another device already has a webhook for this store
    const existingDevice = await prisma.device.findFirst({
      where: { lsStoreId: storeId, webhookSecret: { not: null } },
    });

    let webhookId: string | null = null;
    let webhookSecret: string | null = null;

    if (existingDevice) {
      logger.info({ storeId }, 'Reusing existing webhook for store');
      webhookSecret = existingDevice.webhookSecret;
      webhookId = existingDevice.lsWebhookId;
    } else {
      // 6. Create webhook on the user's LS store
      logger.info({ storeId }, 'Creating webhook on LS store...');
      try {
        const webhook = await lemonService.createWebhook(apiToken, storeId);
        webhookId = webhook.webhookId;
        webhookSecret = webhook.secret;
      } catch (error: any) {
        logger.error({
          status: error.response?.status,
          data: error.response?.data,
          message: error.message,
        }, 'Failed to create webhook');
        // Don't block registration if webhook creation fails — user can still browse data
        logger.warn('Proceeding without webhook — push notifications will not work');
      }
    }

    // 7. Create device record
    await prisma.device.create({
      data: {
        deviceToken,
        lsApiToken: encrypted,
        lsApiTokenIv: iv,
        lsStoreId: storeId,
        storeName: store.name || '',
        lsWebhookId: webhookId,
        webhookSecret,
      },
    });

    logger.info({ storeId, storeName: store.name }, 'New device registered');

    res.json({
      deviceToken,
      isPremium: false,
      store: {
        id: storeId,
        name: store.name,
        slug: store.slug,
        url: store.url,
        avatarUrl: store.avatar_url || null,
        totalRevenue: formatCurrency(store.total_revenue || 0),
        totalSales: store.total_sales || 0,
      },
    });
  })
);

// POST /auth/verify — verify stored token is still valid
router.post('/verify', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  try {
    await lemonService.verifyApiToken(req.lsApiToken!);
    res.json({
      valid: true,
      store: { name: req.device!.storeName },
    });
  } catch (error: any) {
    if (error.response?.status === 401) {
      res.json({ valid: false, reason: 'Token may have been revoked' });
      return;
    }
    throw new AppError(502, 'UPSTREAM_ERROR', 'Failed to verify token with Lemon Squeezy');
  }
}));

// DELETE /auth/device — disconnect device
router.delete('/device', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const device = await prisma.device.findUnique({
    where: { id: req.device!.id },
  });

  if (device) {
    const otherDevices = await prisma.device.count({
      where: { lsStoreId: device.lsStoreId, id: { not: device.id } },
    });

    if (otherDevices === 0 && device.lsWebhookId) {
      await lemonService.deleteWebhook(req.lsApiToken!, device.lsWebhookId);
    }

    await prisma.device.delete({ where: { id: device.id } });
  }

  logger.info({ deviceId: req.device!.id }, 'Device disconnected');
  res.json({ ok: true });
}));

export default router;
