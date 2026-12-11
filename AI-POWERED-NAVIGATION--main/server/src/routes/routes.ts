import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/client.js';
import { AuthenticatedRequest, optionalAuth } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { reverseGeocodeCoords, searchPlaces } from '../services/geocoding.js';
import { planAccessibleRoutes } from '../services/routePlanner.js';
import { distancePointToPolylineMeters } from '../utils/geo.js';

const router = Router();

const geocodeLimiter = createRateLimiter({
  name: 'geocode',
  windowMs: 60_000,
  maxRequests: 60,
  message: 'Too many location search requests. Please pause briefly and tap Retry.',
});

const planSchema = z.object({
  origin: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    label: z.string().min(1).max(200),
  }),
  destination: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    label: z.string().min(1).max(200),
  }),
  mode: z
    .enum([
      'DEAF',
      'BLIND',
      'NON_SPEAKING',
      'OTHER',
      'VISUALLY_IMPAIRED',
      'WHEELCHAIR',
      'MOBILITY_ASSISTANCE',
      'STANDARD',
    ])
    .default('WHEELCHAIR'),
  preferences: z
    .object({
      avoidStairs: z.boolean().optional(),
      avoidSteepSlopes: z.boolean().optional(),
      preferRampsElevators: z.boolean().optional(),
    })
    .optional(),
});

const rerouteSchema = planSchema.extend({
  blockedPoint: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    reason: z.string().min(3).max(300),
    category: z
      .enum([
        'BLOCKED_PATHWAY',
        'BROKEN_RAMP',
        'MISSING_FACILITY',
        'CONSTRUCTION_BARRIER',
        'DAMAGED_FOOTPATH',
        'UNSAFE_CROSSING',
        'NON_FUNCTIONAL_ELEVATOR',
      ])
      .default('BLOCKED_PATHWAY'),
  }),
  currentRouteCoordinates: z.array(z.tuple([z.number(), z.number()])).optional(),
});

router.post('/plan', optionalAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = planSchema.parse(req.body);
    const db = getDb();
    const [reports, facilities] = await Promise.all([
      db.listReports(),
      db.listFacilities(),
    ]);

    const routes = await planAccessibleRoutes({
      origin: data.origin,
      destination: data.destination,
      mode: data.mode,
      preferences: data.preferences,
      reports,
      facilities,
    });

    if (routes[0]) {
      await db.saveRouteRecord({
        userId: req.auth?.userId ?? null,
        originLabel: data.origin.label,
        originLat: data.origin.lat,
        originLng: data.origin.lng,
        destinationLabel: data.destination.label,
        destinationLat: data.destination.lat,
        destinationLng: data.destination.lng,
        mode: data.mode,
        routeProfile: routes[0].profile,
        distanceMeters: routes[0].distanceMeters,
        durationSeconds: routes[0].durationSeconds,
        accessibilityScore: routes[0].accessibilityScore,
        geometryJson: JSON.stringify(routes[0].coordinates),
        stepsJson: JSON.stringify(routes[0].steps),
        explanation: routes[0].explanation,
        dataSource: routes[0].dataSource,
      });
    }

    res.json({ routes });
  } catch (err) {
    next(err);
  }
});

router.post('/reroute', optionalAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = rerouteSchema.parse(req.body);
    const db = getDb();

    const affectedDistance = data.currentRouteCoordinates
      ? distancePointToPolylineMeters(
          data.blockedPoint.lat,
          data.blockedPoint.lng,
          data.currentRouteCoordinates
        )
      : 0;

    // Persist the newly reported obstacle so future route scoring accounts for it
    const createdReport = await db.createReport({
      userId: req.auth?.userId ?? null,
      category: data.blockedPoint.category,
      description: data.blockedPoint.reason,
      latitude: data.blockedPoint.lat,
      longitude: data.blockedPoint.lng,
      address: 'Reported during live navigation',
    });

    const [reports, facilities] = await Promise.all([
      db.listReports(),
      db.listFacilities(),
    ]);

    const alternatives = await planAccessibleRoutes({
      origin: data.origin,
      destination: data.destination,
      mode: data.mode,
      preferences: data.preferences,
      reports,
      facilities,
      avoidWaypoint: { lat: data.blockedPoint.lat, lng: data.blockedPoint.lng },
    });

    const recommendedRoute = alternatives[0];
    const voiceWarning =
      'Your current route contains a reported blocked pathway. An alternative accessible route is available.';
    const rerouteReason = `Segment within ${Math.round(affectedDistance)}m of reported ${data.blockedPoint.category.toLowerCase().replace(/_/g, ' ')} ("${data.blockedPoint.reason}") was avoided. Accessibility score recalculated to ${recommendedRoute.accessibilityScore}/100.`;

    res.json({
      affectedSegmentDetected: affectedDistance <= 120 || !data.currentRouteCoordinates,
      report: createdReport,
      recommendedRoute,
      alternatives,
      voiceWarning,
      rerouteReason,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/geocode', geocodeLimiter, async (req, res, next) => {
  try {
    const q = String(req.query.q ?? '').trim();
    if (q.length < 2) {
      res.json({
        results: [],
        source: 'NONE',
        providerStatus: 'OK',
        approximateSuggestionsOnly: false,
      });
      return;
    }

    const rawLat = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
    const rawLng = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;

    const db = getDb();
    const facilities = await db.listFacilities();

    const searchRes = await searchPlaces({
      query: q,
      biasLat:
        rawLat !== undefined && Number.isFinite(rawLat) && rawLat >= -90 && rawLat <= 90
          ? rawLat
          : undefined,
      biasLng:
        rawLng !== undefined && Number.isFinite(rawLng) && rawLng >= -180 && rawLng <= 180
          ? rawLng
          : undefined,
      limit:
        rawLimit !== undefined && Number.isFinite(rawLimit)
          ? Math.max(1, Math.min(10, Math.round(rawLimit)))
          : 8,
      facilities,
    });

    if (searchRes.providerStatus === 'RATE_LIMITED' && searchRes.results.length === 0) {
      res.status(429).json({
        error:
          searchRes.message ??
          'Location search is temporarily rate-limited. Please wait and retry.',
        retryable: true,
        ...searchRes,
      });
      return;
    }

    if (searchRes.providerStatus === 'UNAVAILABLE' && searchRes.results.length === 0) {
      res.status(503).json({
        error:
          searchRes.message ??
          'Location search service is temporarily unreachable. Please retry or select on the map.',
        retryable: true,
        ...searchRes,
      });
      return;
    }

    res.json(searchRes);
  } catch (err) {
    next(err);
  }
});

router.get('/reverse-geocode', geocodeLimiter, async (req, res, next) => {
  try {
    const querySchema = z.object({
      lat: z.coerce.number().min(-90).max(90),
      lng: z.coerce.number().min(-180).max(180),
    });
    const { lat, lng } = querySchema.parse(req.query);
    const result = await reverseGeocodeCoords({ lat, lng });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
