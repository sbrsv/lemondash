import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth';
import { asyncHandler } from '../middleware/asyncHandler';
import { validateQuery } from '../middleware/validateRequest';
import { getAnalytics } from '../services/analyticsService';
import { AppError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

const router = Router();

const querySchema = z.object({
  period: z.enum(['7d', '30d', '90d', '12m']).default('30d'),
  metric: z.enum(['revenue', 'mrr', 'orders', 'subscriptions']).default('revenue'),
});

router.get('/', authMiddleware, validateQuery(querySchema), asyncHandler(async (req: Request, res: Response) => {
  const { period, metric } = req.query as z.infer<typeof querySchema>;
  try {
    const data = await getAnalytics(req.lsApiToken!, req.device!.lsStoreId, metric, period);
    res.json(data);
  } catch (error: any) {
    const status = error.response?.status;
    if (status === 401) throw new AppError(502, 'LS_TOKEN_REVOKED', 'API key may have been revoked');
    logger.error({ lsStatus: status, lsErrors: error.response?.data, metric, period }, 'Analytics fetch failed');
    throw new AppError(502, 'UPSTREAM_ERROR', `Lemon Squeezy API error: ${status || 'unknown'}`);
  }
}));

export default router;
