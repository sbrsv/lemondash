import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth';

const router = Router();

// App is free — all features unlocked for everyone
router.get('/', authMiddleware, (_req: Request, res: Response) => {
  res.json({ isPremium: true });
});

router.post('/', authMiddleware, (_req: Request, res: Response) => {
  res.json({ isPremium: true });
});

export default router;
