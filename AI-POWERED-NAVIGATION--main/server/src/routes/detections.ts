import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/client.js';
import { AuthenticatedRequest, optionalAuth } from '../middleware/auth.js';

const router = Router();

const detectionSchema = z.object({
  label: z.string().min(1).max(80),
  confidence: z.number().min(0).max(1),
  position: z.enum(['LEFT', 'CENTER', 'RIGHT']),
  source: z.enum(['TFJS_COCO_SSD', 'SIMULATED_DEMO']),
  latitude: z.number().min(-90).max(90).nullable().default(null),
  longitude: z.number().min(-180).max(180).nullable().default(null),
  snapshotNote: z.string().max(240).nullable().default(null),
});

router.get('/', optionalAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (!req.auth?.userId) {
      res.json({ detections: [] });
      return;
    }
    const db = getDb();
    const detections = await db.listDetections(req.auth.userId);
    res.json({ detections });
  } catch (err) {
    next(err);
  }
});

router.post('/', optionalAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = detectionSchema.parse(req.body);
    const db = getDb();
    const detection = await db.logDetection({
      ...data,
      userId: req.auth?.userId ?? null,
    });
    res.status(201).json({ detection });
  } catch (err) {
    next(err);
  }
});

export default router;
