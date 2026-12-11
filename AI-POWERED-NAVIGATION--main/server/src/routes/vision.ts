import { Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest, optionalAuth, requireAuth } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import {
  analyzePythonHands,
  analyzePythonObstacles,
  checkPythonVisionHealth,
  describePythonScene,
  PythonVisionServiceError,
  resetPythonVisionSession,
} from '../services/pythonVisionClient.js';

const router = Router();

const pythonVisionLimiter = createRateLimiter({
  name: 'python-vision-frames',
  windowMs: 60_000,
  maxRequests: 240,
  keyByUser: true,
  message: 'Python CV frame rate limit reached briefly. Pause scanning or use Browser On-Device mode.',
});

const pythonSceneLimiter = createRateLimiter({
  name: 'python-vision-scene',
  windowMs: 60_000,
  maxRequests: 20,
  keyByUser: true,
  message: 'Please wait a few seconds before requesting another scene description.',
});

const frameSchema = z.object({
  imageBase64: z.string().min(32).max(2_400_000),
  specializedScan: z.boolean().optional(),
  motionSpanX: z.number().min(0).max(2).optional(),
  includeExpressionCues: z.boolean().optional(),
  sessionId: z.string().min(1).max(64).optional(),
});

const resetSchema = z.object({
  sessionId: z.string().min(1).max(64).optional(),
});

const describeSceneSchema = z.object({
  imageBase64: z.string().min(32).max(2_400_000),
  question: z.string().max(300).optional(),
  sessionId: z.string().min(1).max(64).optional(),
  userConsentConfirmed: z.literal(true),
});

router.get('/python-status', optionalAuth, async (_req: AuthenticatedRequest, res) => {
  const status = await checkPythonVisionHealth();
  res.json(status);
});

router.use(requireAuth);

router.post(
  '/python-obstacles',
  pythonVisionLimiter,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = frameSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid camera frame.' });
        return;
      }

      const sessionKey =
        parsed.data.sessionId ?? (req.auth?.userId ? `user_${req.auth.userId}` : 'guest_default');
      const result = await analyzePythonObstacles({
        imageBase64: parsed.data.imageBase64,
        specializedScan: parsed.data.specializedScan,
        sessionId: sessionKey,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof PythonVisionServiceError) {
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
          retryable: err.retryable,
        });
        return;
      }
      next(err);
    }
  }
);

router.post('/python-reset', async (req: AuthenticatedRequest, res, next) => {
  try {
    const parsed = resetSchema.safeParse(req.body ?? {});
    const sessionKey = parsed.success
      ? parsed.data.sessionId ?? (req.auth?.userId ? `user_${req.auth.userId}` : 'guest_default')
      : 'guest_default';
    const result = await resetPythonVisionSession(sessionKey);
    res.json(result);
  } catch (err) {
    if (err instanceof PythonVisionServiceError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    next(err);
  }
});

router.post(
  '/python-describe-scene',
  pythonSceneLimiter,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = describeSceneSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error:
            parsed.error.issues[0]?.message ??
            'Explicit permission confirmation and valid image frame are required.',
        });
        return;
      }

      const sessionKey =
        parsed.data.sessionId ?? (req.auth?.userId ? `user_${req.auth.userId}` : 'guest_default');
      const result = await describePythonScene({
        imageBase64: parsed.data.imageBase64,
        question: parsed.data.question,
        sessionId: sessionKey,
        userConsentConfirmed: true,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof PythonVisionServiceError) {
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
          retryable: err.retryable,
        });
        return;
      }
      next(err);
    }
  }
);

router.post(
  '/python-hands',
  pythonVisionLimiter,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = frameSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid hand camera frame.' });
        return;
      }

      const result = await analyzePythonHands({
        imageBase64: parsed.data.imageBase64,
        motionSpanX: parsed.data.motionSpanX,
        includeExpressionCues: parsed.data.includeExpressionCues,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof PythonVisionServiceError) {
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
          retryable: err.retryable,
        });
        return;
      }
      next(err);
    }
  }
);

export default router;
