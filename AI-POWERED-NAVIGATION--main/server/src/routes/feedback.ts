import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/client.js';
import { AuthenticatedRequest, optionalAuth, requireAuth } from '../middleware/auth.js';

const router = Router();

const feedbackSchema = z.object({
  category: z.enum(['EXPERIENCE', 'BUG', 'ACCESSIBILITY', 'SUGGESTION']).default('EXPERIENCE'),
  message: z.string().min(5).max(800),
  rating: z.number().int().min(1).max(5).default(5),
});

router.get('/', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const allFeedback = await db.listFeedback();
    const feedback =
      req.auth!.role === 'ADMIN'
        ? allFeedback
        : allFeedback.filter((f) => f.userId === req.auth!.userId);
    res.json({ feedback });
  } catch (err) {
    next(err);
  }
});

router.post('/', optionalAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = feedbackSchema.parse(req.body);
    const db = getDb();
    const created = await db.createFeedback({
      userId: req.auth?.userId ?? null,
      category: data.category,
      message: data.message,
      rating: data.rating,
    });
    res.status(201).json({ feedback: created });
  } catch (err) {
    next(err);
  }
});

export default router;
