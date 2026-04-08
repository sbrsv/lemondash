import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth';
import { asyncHandler } from '../middleware/asyncHandler';
import { getDashboard } from '../services/dashboardService';
import { AppError } from '../middleware/errorHandler';

const router = Router();

router.get('/', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  try {
    const data = await getDashboard(req.lsApiToken!, req.device!.lsStoreId);
    res.json(data);
  } catch (error: unknown) {
    const lsError = error as { response?: { status?: number } };
    if (lsError.response?.status === 401) {
      throw new AppError(502, 'LS_TOKEN_REVOKED', 'Your Lemon Squeezy API key may have been revoked');
    }
    throw error;
  }
}));

export default router;
