import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/client.js';
import {
  AuthenticatedRequest,
  requireAdmin,
  requireAuth,
} from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';

const router = Router();

router.use(requireAuth, requireAdmin);

const moderationSchema = z.object({
  status: z.enum(['PENDING', 'VERIFIED', 'RESOLVED', 'REJECTED']),
  adminNote: z.string().max(500).optional(),
});

const roleSchema = z.object({
  role: z.enum(['USER', 'ADMIN']),
});

const feedbackModerationSchema = z.object({
  status: z.enum(['OPEN', 'REVIEWED', 'RESOLVED']),
  adminNote: z.string().max(500).optional(),
});

router.get('/stats', async (_req, res, next) => {
  try {
    const db = getDb();
    const [stats, reports, facilities, users, feedback] = await Promise.all([
      db.getAdminDashboardStats(),
      db.listReports(),
      db.listFacilities(),
      db.listUsersForAdmin(),
      db.listFeedback(),
    ]);
    res.json({ stats, reports, facilities, users, feedback });
  } catch (err) {
    next(err);
  }
});

router.get('/users', async (_req, res, next) => {
  try {
    const db = getDb();
    const users = await db.listUsersForAdmin();
    res.json({ users });
  } catch (err) {
    next(err);
  }
});

router.patch('/users/:id/role', async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = roleSchema.parse(req.body);
    const db = getDb();
    const updated = await db.updateUserRole(String(req.params.id), data.role);
    if (!updated) {
      throw new HttpError(404, 'User not found.');
    }
    await db.logAdminAction({
      adminId: req.auth!.userId,
      action: `USER_ROLE_${data.role}`,
      targetType: 'USER',
      targetId: updated.id,
      note: null,
    });
    res.json({ user: updated });
  } catch (err) {
    next(err);
  }
});

router.patch('/feedback/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = feedbackModerationSchema.parse(req.body);
    const db = getDb();
    const updated = await db.updateFeedbackStatus(
      String(req.params.id),
      data.status,
      data.adminNote
    );
    if (!updated) {
      throw new HttpError(404, 'Feedback entry not found.');
    }
    await db.logAdminAction({
      adminId: req.auth!.userId,
      action: `FEEDBACK_${data.status}`,
      targetType: 'FEEDBACK',
      targetId: updated.id,
      note: data.adminNote ?? null,
    });
    res.json({ feedback: updated });
  } catch (err) {
    next(err);
  }
});

router.patch('/reports/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = moderationSchema.parse(req.body);
    const db = getDb();
    const updated = await db.updateReportStatus(
      String(req.params.id),
      data.status,
      data.adminNote
    );
    if (!updated) {
      throw new HttpError(404, 'Report not found.');
    }
    await db.logAdminAction({
      adminId: req.auth!.userId,
      action: `REPORT_${data.status}`,
      targetType: 'REPORT',
      targetId: updated.id,
      note: data.adminNote ?? null,
    });
    res.json({ report: updated });
  } catch (err) {
    next(err);
  }
});

router.patch('/facilities/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = moderationSchema.parse(req.body);
    const db = getDb();
    const updated = await db.updateFacilityStatus(String(req.params.id), data.status);
    if (!updated) {
      throw new HttpError(404, 'Facility not found.');
    }
    await db.logAdminAction({
      adminId: req.auth!.userId,
      action: `FACILITY_${data.status}`,
      targetType: 'FACILITY',
      targetId: updated.id,
      note: data.adminNote ?? null,
    });
    res.json({ facility: updated });
  } catch (err) {
    next(err);
  }
});

export default router;
