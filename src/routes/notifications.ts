import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { sendPush } from '../lib/push';
import { authMiddleware } from '../middleware/auth';
import { asyncHandler } from '../middleware/asyncHandler';
import { validateBody } from '../middleware/validateRequest';
import { notificationLimiter } from '../middleware/rateLimiter';
import { AppError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

const router = Router();

const registerSchema = z.object({
  fcmToken: z.string().min(1, 'Push token is required'),
});

// Register push token (Expo or FCM)
router.post('/register', authMiddleware, validateBody(registerSchema), asyncHandler(async (req: Request, res: Response) => {
  const { fcmToken } = req.body;
  await prisma.device.update({ where: { id: req.device!.id }, data: { fcmToken } });
  logger.info({ deviceId: req.device!.id, tokenType: fcmToken.startsWith('Expo') ? 'expo' : 'fcm' }, 'Push token registered');
  res.json({ ok: true });
}));

// Send test notification
router.post('/test', authMiddleware, notificationLimiter, asyncHandler(async (req: Request, res: Response) => {
  // Re-fetch device to get latest token
  const device = await prisma.device.findUnique({ where: { id: req.device!.id } });
  if (!device?.fcmToken) {
    throw new AppError(400, 'NO_PUSH_TOKEN', 'No push token registered. Enable notifications first.');
  }

  // Random whole dollar amount between $5 and $99
  const amount = Math.floor(Math.random() * 95) + 5;
  const formatted = `$${amount}.00`;

  const messageId = await sendPush(
    device.fcmToken,
    '🍋🎉 Woohoo! You made a sale!',
    `Someone just purchased for ${formatted}`,
    { type: 'test' }
  );

  if (!messageId) throw new AppError(502, 'PUSH_ERROR', 'Failed to send test notification');
  res.json({ ok: true, messageId });
}));

export default router;
