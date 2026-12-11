import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/client.js';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';

const router = Router();

router.use(requireAuth);

const contactSchema = z.object({
  contactName: z.string().min(2).max(100),
  contactDetails: z.string().min(3).max(160),
  relationship: z.string().min(2).max(60).default('Trusted Contact'),
  permissionSettings: z
    .object({
      shareLocation: z.boolean().default(true),
      allowEmergencyAlerts: z.boolean().default(true),
    })
    .default({ shareLocation: true, allowEmergencyAlerts: true }),
});

const sosSchema = z.object({
  method: z.enum(['TEXT', 'VOICE', 'ONE_TAP']).default('ONE_TAP'),
  message: z.string().min(3).max(500),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  locationShared: z.boolean().default(false),
});

router.get('/contacts', async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const contacts = await db.listTrustedContacts(req.auth!.userId);
    res.json({ contacts });
  } catch (err) {
    next(err);
  }
});

router.post('/contacts', async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = contactSchema.parse(req.body);
    const db = getDb();
    const contact = await db.createTrustedContact({
      userId: req.auth!.userId,
      contactName: data.contactName,
      contactDetails: data.contactDetails,
      relationship: data.relationship,
      permissionSettings: data.permissionSettings,
    });
    res.status(201).json({ contact });
  } catch (err) {
    next(err);
  }
});

router.delete('/contacts/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const deleted = await db.deleteTrustedContact(
      String(req.params.id),
      req.auth!.userId
    );
    if (!deleted) {
      throw new HttpError(404, 'Trusted contact not found.');
    }
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

router.get('/events', async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const events = await db.listEmergencyEvents(req.auth!.userId);
    res.json({ events });
  } catch (err) {
    next(err);
  }
});

router.post('/sos', async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = sosSchema.parse(req.body);
    const db = getDb();
    const contacts = await db.listTrustedContacts(req.auth!.userId);
    const eligibleContacts = contacts
      .filter((c) => c.permissionSettings.allowEmergencyAlerts)
      .map((c) => ({
        contactName: c.contactName,
        contactDetails: c.contactDetails,
      }));

    const event = await db.createEmergencyEvent({
      userId: req.auth!.userId,
      status: 'SENT',
      method: data.method,
      message: data.message,
      latitude: data.locationShared ? (data.latitude ?? null) : null,
      longitude: data.locationShared ? (data.longitude ?? null) : null,
      locationShared: data.locationShared,
      contactsNotified: eligibleContacts,
    });

    res.status(201).json({
      event,
      deliveryNotice:
        eligibleContacts.length > 0
          ? `Emergency alert logged for ${eligibleContacts.length} trusted contact(s). Use your device dialer or SMS/email app below if immediate dispatch is needed—NAVIGUIDE AI does not automatically contact 911.`
          : 'Emergency alert logged locally. No trusted contacts with alert permission are configured yet; use local emergency services directly if in immediate danger.',
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/sos/:id/cancel', async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const updated = await db.updateEmergencyEventStatus(
      String(req.params.id),
      req.auth!.userId,
      'CANCELLED'
    );
    if (!updated) {
      throw new HttpError(404, 'Emergency event not found.');
    }
    res.json({ event: updated });
  } catch (err) {
    next(err);
  }
});

export default router;
