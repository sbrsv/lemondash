import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth';
import { asyncHandler } from '../middleware/asyncHandler';
import { validateQuery } from '../middleware/validateRequest';
import * as lemonService from '../services/lemonService';
import { cacheGet, cacheSet, CacheTTL } from '../lib/cache';
import { AppError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

const router = Router();

const querySchema = z.object({
  page: z.coerce.number().min(1).default(1),
  perPage: z.coerce.number().min(1).max(50).default(20),
  status: z.enum(['active', 'expired', 'cancelled', 'past_due', 'paused']).optional(),
});

router.get('/', authMiddleware, validateQuery(querySchema), asyncHandler(async (req: Request, res: Response) => {
  const { page, perPage, status } = req.query as unknown as z.infer<typeof querySchema>;
  const cacheKey = `${req.device!.lsStoreId}:subscriptions:${page}:${perPage}:${status || 'all'}`;

  const cached = cacheGet(cacheKey);
  if (cached) { res.json(cached); return; }

  try {
    const result = await lemonService.getSubscriptions(req.lsApiToken!, req.device!.lsStoreId, { page, perPage, status });
    cacheSet(cacheKey, result, CacheTTL.ORDERS);
    res.json(result);
  } catch (error: any) {
    const lsStatus = error.response?.status;
    if (lsStatus === 401) throw new AppError(502, 'LS_TOKEN_REVOKED', 'API key may have been revoked');
    logger.error({ lsStatus: lsStatus, lsErrors: error.response?.data }, 'Subscriptions fetch failed');
    throw new AppError(502, 'UPSTREAM_ERROR', `Lemon Squeezy API error: ${lsStatus || 'unknown'}`);
  }
}));

export default router;
