import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/client.js';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';

const router = Router();

const historySchema = z.object({
  routeId: z.string().nullable().default(null),
  originLabel: z.string().min(1).max(200),
  destinationLabel: z.string().min(1).max(200),
  destinationLat: z.number().min(-90).max(90),
  destinationLng: z.number().min(-180).max(180),
  mode: z.enum([
    'DEAF',
    'BLIND',
    'NON_SPEAKING',
    'OTHER',
    'VISUALLY_IMPAIRED',
    'WHEELCHAIR',
    'MOBILITY_ASSISTANCE',
    'STANDARD',
  ]),
  routeProfile: z.enum(['SAFEST', 'FASTEST', 'BALANCED']),
  distanceMeters: z.number().int().min(0),
  durationSeconds: z.number().int().min(0),
  accessibilityScore: z.number().int().min(0).max(100),
  reroutedCount: z.number().int().min(0).default(0),
  completed: z.boolean().default(true),
});

const destinationSchema = z.object({
  label: z.string().min(1).max(120),
  address: z.string().min(1).max(240),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  category: z.string().min(1).max(40).default('CUSTOM'),
});

router.get('/', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const history = await db.listNavigationHistory(req.auth!.userId);
    res.json({ history });
  } catch (err) {
    next(err);
  }
});

router.post('/', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = historySchema.parse(req.body);
    const db = getDb();
    const entry = await db.createNavigationHistory({
      ...data,
      userId: req.auth!.userId,
    });
    res.status(201).json({ entry });
  } catch (err) {
    next(err);
  }
});

router.delete('/', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const deletedCount = await db.clearNavigationHistory(req.auth!.userId);
    res.json({ deleted: true, deletedCount });
  } catch (err) {
    next(err);
  }
});

router.get('/destinations', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const destinations = await db.listSavedDestinations(req.auth!.userId);
    res.json({ destinations });
  } catch (err) {
    next(err);
  }
});

router.post('/destinations', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = destinationSchema.parse(req.body);
    const db = getDb();
    const destination = await db.createSavedDestination({
      ...data,
      userId: req.auth!.userId,
    });
    res.status(201).json({ destination });
  } catch (err) {
    next(err);
  }
});

router.delete('/destinations/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const deleted = await db.deleteSavedDestination(
      String(req.params.id),
      req.auth!.userId
    );
    if (!deleted) {
      throw new HttpError(404, 'Saved destination not found.');
    }
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

export default router;
