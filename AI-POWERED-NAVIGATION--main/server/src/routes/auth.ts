import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/client.js';
import {
  AuthenticatedRequest,
  requireAuth,
  signAuthToken,
} from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { buildServerAccessibilityConfig } from '../services/accessibilityConfig.js';
import { verifyPassword } from '../utils/password.js';

const router = Router();

const authLimiter = createRateLimiter({
  name: 'auth-attempt',
  windowMs: 60_000,
  maxRequests: 30,
  message: 'Too many authentication attempts. Please wait a minute and try again.',
});

const accessibilityModeEnum = z.enum([
  'DEAF',
  'BLIND',
  'NON_SPEAKING',
  'OTHER',
  'VISUALLY_IMPAIRED',
  'WHEELCHAIR',
  'MOBILITY_ASSISTANCE',
  'STANDARD',
]);

const registerSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address (e.g. name@example.com).'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password must be 128 characters or fewer.'),
  fullName: z
    .string()
    .trim()
    .min(2, 'Full name must be at least 2 characters.')
    .max(80, 'Full name must be 80 characters or fewer.'),
  modes: z.array(accessibilityModeEnum).optional(),
  onboarded: z.boolean().optional(),
  onboardingStatus: z.enum(['PENDING', 'COMPLETED', 'SKIPPED']).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.'),
  password: z.string().min(1, 'Please enter your password.'),
});

const preferencesSchema = z.object({
  fullName: z.string().min(2).max(80).optional(),
  onboarded: z.boolean().optional(),
  modes: z.array(accessibilityModeEnum).min(1).optional(),
  voiceInstructions: z.boolean().optional(),
  highContrast: z.boolean().optional(),
  largeText: z.boolean().optional(),
  textSize: z.enum(['normal', 'large', 'xlarge']).optional(),
  reducedMotion: z.boolean().optional(),
  theme: z.enum(['light', 'dark']).optional(),
  preferredLanguage: z.string().min(2).max(15).optional(),
  alertVolume: z.number().int().min(0).max(100).optional(),
  avoidStairs: z.boolean().optional(),
  avoidSteepSlopes: z.boolean().optional(),
  preferRampsElevators: z.boolean().optional(),
  hearingPreferences: z
    .object({
      level: z.enum(['COMPLETELY_DEAF', 'HARD_OF_HEARING', 'UNSPECIFIED']),
      visualAlerts: z.boolean(),
      vibrationAlerts: z.boolean(),
      usesSignLanguage: z.boolean(),
      speechToText: z.boolean(),
      preferredLanguage: z.string().min(2).max(15),
    })
    .optional(),
  visionPreferences: z
    .object({
      level: z.enum(['COMPLETELY_BLIND', 'LOW_VISION', 'UNSPECIFIED']),
      voiceInstructions: z.boolean(),
      screenReader: z.boolean(),
      autoObstacleWarnings: z.boolean(),
      vibrationAlerts: z.boolean(),
      preferredLanguage: z.string().min(2).max(15),
    })
    .optional(),
  speechPreferences: z
    .object({
      hearsNormally: z.boolean().nullable(),
      seesNormally: z.boolean().nullable(),
      commMethod: z.enum(['TYPING', 'PICTURES', 'BOTH']),
      typedToSpeech: z.boolean(),
      quickCommButtons: z.boolean(),
      preferredLanguage: z.string().min(2).max(15),
    })
    .optional(),
  communicationPreferences: z
    .object({
      speechRate: z.number().min(0.5).max(2),
      voiceName: z.string().max(120),
      storeTranscripts: z.boolean(),
    })
    .optional(),
  alertSettings: z
    .object({
      visualAlerts: z.boolean(),
      vibrationAlerts: z.boolean(),
      audioAlerts: z.boolean(),
      flashBanner: z.boolean(),
    })
    .optional(),
  assistantPreferences: z
    .object({
      naviEnabled: z.boolean().optional(),
      wakeWordEnabled: z.boolean().optional(),
      wakePhrase: z.string().min(2).max(40).optional(),
      wakeSensitivity: z.enum(['low', 'normal', 'high']).optional(),
      voiceResponseEnabled: z.boolean().optional(),
      voiceLanguage: z.string().min(2).max(20).optional(),
      speechSpeed: z.number().min(0.5).max(2).optional(),
      voiceName: z.string().max(120).optional(),
      cameraAssistanceEnabled: z.boolean().optional(),
      allowGeminiVision: z.boolean().optional(),
      gestureCommunicationEnabled: z.boolean().optional(),
      hapticAlerts: z.boolean().optional(),
      privacyConsentAccepted: z.boolean().optional(),
    })
    .optional(),
  otherRequirementsNote: z.string().max(400).optional(),
  activeExperience: z
    .enum(['AUTO', 'DEAF', 'BLIND', 'NON_SPEAKING', 'COMBINED'])
    .optional(),
  onboardingStatus: z.enum(['PENDING', 'COMPLETED', 'SKIPPED']).optional(),
});

const profileUpdateSchema = z.object({
  modes: z.array(accessibilityModeEnum).min(1, 'Select at least one profile or STANDARD.'),
  activeExperience: z
    .enum(['AUTO', 'DEAF', 'BLIND', 'NON_SPEAKING', 'COMBINED'])
    .optional(),
  onboarded: z.boolean().optional(),
  onboardingStatus: z.enum(['PENDING', 'COMPLETED', 'SKIPPED']).optional(),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters'),
});

function assertOwnershipIfBodyContainsUserId(
  body: unknown,
  authUserId: string
): void {
  if (
    body &&
    typeof body === 'object' &&
    'userId' in body &&
    typeof (body as { userId?: unknown }).userId === 'string' &&
    (body as { userId: string }).userId !== authUserId
  ) {
    throw new HttpError(
      403,
      'You are not authorized to modify another user’s accessibility preferences.'
    );
  }
}

router.post('/register', authLimiter, async (req, res, next) => {
  try {
    const data = registerSchema.parse(req.body);
    const db = getDb();
    const existing = await db.findUserByEmail(data.email);
    if (existing) {
      throw new HttpError(409, 'An account with this email already exists. Please sign in instead.');
    }
    const normalizedModes =
      data.modes && data.modes.length > 0 ? data.modes : (['STANDARD'] as const);
    const user = await db.createUser({
      email: data.email,
      password: data.password,
      fullName: data.fullName,
      modes: [...normalizedModes],
      onboarded: data.onboarded,
      onboardingStatus: data.onboardingStatus,
    });
    const token = signAuthToken({
      userId: user.id,
      email: user.email,
      role: user.role,
    });
    res.status(201).json({ user, token });
  } catch (err) {
    next(err);
  }
});

router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const data = loginSchema.parse(req.body);
    const db = getDb();
    const stored = await db.findUserByEmail(data.email);
    if (!stored || !verifyPassword(data.password, stored.passwordHash)) {
      throw new HttpError(401, 'Invalid email or password.');
    }
    const { passwordHash: _ignored, ...user } = stored;
    const token = signAuthToken({
      userId: user.id,
      email: user.email,
      role: user.role,
    });
    res.json({ user, token });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const user = await db.getUserById(req.auth!.userId);
    if (!user) {
      throw new HttpError(404, 'User account not found.');
    }
    res.json({ user });
  } catch (err) {
    next(err);
  }
});

router.get('/preferences', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const user = await db.getUserById(req.auth!.userId);
    if (!user) {
      throw new HttpError(404, 'User account not found.');
    }
    res.json({
      userId: user.id,
      onboarded: user.onboarded,
      onboardingStatus:
        user.preferences.onboardingStatus ?? (user.onboarded ? 'COMPLETED' : 'PENDING'),
      preferences: user.preferences,
      updatedAt: user.preferencesUpdatedAt ?? user.createdAt,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/preferences/config', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const user = await db.getUserById(req.auth!.userId);
    if (!user) {
      throw new HttpError(404, 'User account not found.');
    }
    res.json({
      userId: user.id,
      onboarded: user.onboarded,
      onboardingStatus:
        user.preferences.onboardingStatus ?? (user.onboarded ? 'COMPLETED' : 'PENDING'),
      preferences: user.preferences,
      profileConfig: buildServerAccessibilityConfig(user.preferences),
      updatedAt: user.preferencesUpdatedAt ?? user.createdAt,
    });
  } catch (err) {
    next(err);
  }
});

async function handleUpdatePreferences(
  req: AuthenticatedRequest,
  res: import('express').Response,
  next: import('express').NextFunction
) {
  try {
    assertOwnershipIfBodyContainsUserId(req.body, req.auth!.userId);
    const data = preferencesSchema.parse(req.body);
    const db = getDb();
    const { fullName, onboarded, ...prefs } = data;
    const updated = await db.updateUserPreferences(req.auth!.userId, prefs, {
      fullName,
      onboarded,
    });
    if (!updated) {
      throw new HttpError(404, 'User not found.');
    }
    res.json({
      user: updated,
      preferences: updated.preferences,
      profileConfig: buildServerAccessibilityConfig(updated.preferences),
      updatedAt: updated.preferencesUpdatedAt ?? updated.createdAt,
    });
  } catch (err) {
    next(err);
  }
}

router.put('/preferences', requireAuth, handleUpdatePreferences);
router.patch('/preferences', requireAuth, handleUpdatePreferences);

router.patch(
  '/preferences/profiles',
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      assertOwnershipIfBodyContainsUserId(req.body, req.auth!.userId);
      const data = profileUpdateSchema.parse(req.body);
      const db = getDb();
      const updated = await db.updateUserPreferences(
        req.auth!.userId,
        {
          modes: data.modes,
          ...(data.activeExperience ? { activeExperience: data.activeExperience } : {}),
          ...(data.onboardingStatus ? { onboardingStatus: data.onboardingStatus } : {}),
        },
        data.onboarded !== undefined ? { onboarded: data.onboarded } : undefined
      );
      if (!updated) {
        throw new HttpError(404, 'User not found.');
      }
      res.json({
        user: updated,
        preferences: updated.preferences,
        profileConfig: buildServerAccessibilityConfig(updated.preferences),
        updatedAt: updated.preferencesUpdatedAt ?? updated.createdAt,
      });
    } catch (err) {
      next(err);
    }
  }
);

router.put('/password', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = changePasswordSchema.parse(req.body);
    const db = getDb();
    const stored = await db.findUserByEmail(req.auth!.email);
    if (!stored || stored.id !== req.auth!.userId) {
      throw new HttpError(404, 'User account not found.');
    }
    if (!verifyPassword(data.currentPassword, stored.passwordHash)) {
      throw new HttpError(401, 'Current password is incorrect.');
    }
    await db.updateUserPassword(req.auth!.userId, data.newPassword);
    res.json({ updated: true });
  } catch (err) {
    next(err);
  }
});

export default router;
