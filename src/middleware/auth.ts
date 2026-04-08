import { Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma';
import { decrypt } from '../lib/encryption';
import { logger } from '../utils/logger';

// Augment Express Request
declare global {
  namespace Express {
    interface Request {
      device?: {
        id: string;
        deviceToken: string;
        lsStoreId: string;
        storeName: string;
        fcmToken: string | null;
        isPremium: boolean;
      };
      lsApiToken?: string;
    }
  }
}

/** Express middleware that authenticates requests using a device token and attaches decrypted LS API credentials. */
export async function authMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing authorization token', code: 'UNAUTHORIZED' });
      return;
    }

    const deviceToken = authHeader.slice(7);

    const device = await prisma.device.findUnique({
      where: { deviceToken },
    });

    if (!device) {
      res.status(401).json({ error: 'Invalid device token', code: 'UNAUTHORIZED' });
      return;
    }

    // Decrypt the LS API token
    const lsApiToken = decrypt(device.lsApiToken, device.lsApiTokenIv);

    req.device = {
      id: device.id,
      deviceToken: device.deviceToken,
      lsStoreId: device.lsStoreId,
      storeName: device.storeName,
      fcmToken: device.fcmToken,
      isPremium: device.isPremium,
    };
    req.lsApiToken = lsApiToken;

    next();
  } catch (error) {
    logger.error({ error }, 'Authentication middleware error');
    res.status(500).json({ error: 'Authentication failed', code: 'INTERNAL_ERROR' });
  }
}
