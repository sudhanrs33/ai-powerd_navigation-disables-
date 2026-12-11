import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/client.js';
import { AuthenticatedRequest, optionalAuth } from '../middleware/auth.js';
import { VerificationStatus } from '../types/domain.js';

const router = Router();

const reportCategoryEnum = z.enum([
  'BLOCKED_PATHWAY',
  'BROKEN_RAMP',
  'MISSING_FACILITY',
  'CONSTRUCTION_BARRIER',
  'DAMAGED_FOOTPATH',
  'UNSAFE_CROSSING',
  'NON_FUNCTIONAL_ELEVATOR',
]);

const createReportSchema = z.object({
  category: reportCategoryEnum,
  description: z.string().min(5, 'Please describe the accessibility barrier').max(800),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  address: z.string().max(200).optional(),
  photo: z
    .object({
      mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
      dataUrl: z
        .string()
        .max(2_500_000, 'Image exceeds 2MB limit')
        .refine((v) => v.startsWith('data:image/'), 'Invalid image data format'),
    })
    .optional(),
});

router.get('/', async (req, res, next) => {
  try {
    const db = getDb();
    const status = req.query.status
      ? (z
          .enum(['PENDING', 'VERIFIED', 'RESOLVED', 'REJECTED'])
          .parse(String(req.query.status)) as VerificationStatus)
      : undefined;
    const lat = req.query.lat ? Number(req.query.lat) : undefined;
    const lng = req.query.lng ? Number(req.query.lng) : undefined;
    const radiusMeters = req.query.radius ? Number(req.query.radius) : undefined;

    const reports = await db.listReports({
      status,
      lat: Number.isFinite(lat) ? lat : undefined,
      lng: Number.isFinite(lng) ? lng : undefined,
      radiusMeters: Number.isFinite(radiusMeters) ? radiusMeters : undefined,
    });
    res.json({ reports });
  } catch (err) {
    next(err);
  }
});

router.post('/', optionalAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = createReportSchema.parse(req.body);
    const db = getDb();
    const report = await db.createReport({
      userId: req.auth?.userId ?? null,
      category: data.category,
      description: data.description,
      latitude: data.latitude,
      longitude: data.longitude,
      address: data.address,
      photo: data.photo,
    });
    res.status(201).json({ report });
  } catch (err) {
    next(err);
  }
});

router.post('/sync', optionalAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const items = z.array(createReportSchema).max(25).parse(req.body.reports ?? []);
    const db = getDb();
    const synced = [];
    for (const item of items) {
      const report = await db.createReport({
        userId: req.auth?.userId ?? null,
        category: item.category,
        description: item.description,
        latitude: item.latitude,
        longitude: item.longitude,
        address: item.address,
        photo: item.photo,
      });
      synced.push(report);
    }
    res.status(201).json({ synced, count: synced.length });
  } catch (err) {
    next(err);
  }
});

export default router;
