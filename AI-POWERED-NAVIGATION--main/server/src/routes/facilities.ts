import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/client.js';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { FacilityCategory } from '../types/domain.js';
import { env } from '../config/env.js';

const router = Router();

const categoryEnum = z.enum([
  'WHEELCHAIR_ENTRANCE',
  'RAMP',
  'ELEVATOR',
  'ACCESSIBLE_RESTROOM',
  'PUBLIC_TOILET',
  'HOSPITAL',
  'PHARMACY',
  'BUS_STOP',
  'RAILWAY_STATION',
  'COLLEGE',
  'RESTAURANT',
  'EMERGENCY_SERVICE',
  'ACCESSIBLE_PARKING',
  'TRANSIT_STATION',
  'PEDESTRIAN_CROSSING',
]);

const createFacilitySchema = z.object({
  name: z.string().min(3).max(140),
  category: categoryEnum,
  address: z.string().min(3).max(200),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  details: z.string().min(5).max(600),
});

const reviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().min(3).max(500),
});

router.get('/', async (req, res, next) => {
  try {
    const db = getDb();
    const category = req.query.category
      ? categoryEnum.parse(String(req.query.category))
      : undefined;
    const lat = req.query.lat ? Number(req.query.lat) : undefined;
    const lng = req.query.lng ? Number(req.query.lng) : undefined;
    const radiusMeters = req.query.radius ? Number(req.query.radius) : undefined;

    const facilities = await db.listFacilities({
      category: category as FacilityCategory | undefined,
      lat: Number.isFinite(lat) ? lat : undefined,
      lng: Number.isFinite(lng) ? lng : undefined,
      radiusMeters: Number.isFinite(radiusMeters) ? radiusMeters : undefined,
    });
    res.json({ facilities });
  } catch (err) {
    next(err);
  }
});

router.post('/', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = createFacilitySchema.parse(req.body);
    const db = getDb();
    const facility = await db.createFacility({
      ...data,
      submittedById: req.auth!.userId,
    });
    res.status(201).json({ facility });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/reviews', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = reviewSchema.parse(req.body);
    const db = getDb();
    const user = await db.getUserById(req.auth!.userId);
    const updated = await db.addFacilityReview(String(req.params.id), {
      authorName: user?.fullName ?? 'Community Member',
      rating: data.rating,
      comment: data.comment,
    });
    if (!updated) {
      throw new HttpError(404, 'Facility not found.');
    }
    res.json({ facility: updated });
  } catch (err) {
    next(err);
  }
});

router.post('/osm-nearby', async (req, res, next) => {
  try {
    const { lat, lng, radius = 2000, category } = z
      .object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        radius: z.number().min(200).max(8000).optional(),
        category: categoryEnum.optional(),
      })
      .parse(req.body);

    const r = Math.round(radius);

    try {
      const query = `
        [out:json][timeout:10];
        (
          nwr(around:${r},${lat},${lng})["amenity"~"hospital|clinic|pharmacy|toilets|college|university|restaurant|cafe|police|fire_station"];
          nwr(around:${r},${lat},${lng})["highway"~"bus_stop|elevator"];
          nwr(around:${r},${lat},${lng})["railway"~"station|halt"];
          nwr(around:${r},${lat},${lng})["public_transport"~"station|platform"];
          nwr(around:${r},${lat},${lng})["wheelchair"="yes"];
        );
        out center 60;
      `;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      const resp = await fetch(env.overpassBaseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'NaviGuideAI/1.0 (https://ai-powered-navigation.vercel.app)',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!resp.ok) {
        res.json({
          osmFacilities: [],
          available: false,
          message:
            resp.status === 429
              ? 'OpenStreetMap Overpass API is rate-limited right now. Please try again in a moment.'
              : `OpenStreetMap Overpass API returned status ${resp.status}.`,
        });
        return;
      }

      const json = (await resp.json()) as {
        elements?: Array<{
          id: number;
          type?: string;
          lat?: number;
          lon?: number;
          center?: { lat: number; lon: number };
          tags?: Record<string, string>;
        }>;
      };

      const osmFacilities = (json.elements ?? [])
        .map((el) => {
          const elLat = el.lat ?? el.center?.lat;
          const elLng = el.lon ?? el.center?.lon;
          if (!Number.isFinite(elLat) || !Number.isFinite(elLng)) return null;

          const tags = el.tags ?? {};
          let mappedCat: FacilityCategory = 'WHEELCHAIR_ENTRANCE';
          if (tags.amenity === 'hospital' || tags.amenity === 'clinic') {
            mappedCat = 'HOSPITAL';
          } else if (tags.amenity === 'pharmacy') {
            mappedCat = 'PHARMACY';
          } else if (tags.amenity === 'toilets') {
            mappedCat =
              tags.wheelchair === 'yes' ? 'ACCESSIBLE_RESTROOM' : 'PUBLIC_TOILET';
          } else if (tags.highway === 'bus_stop' || tags.public_transport === 'platform') {
            mappedCat = 'BUS_STOP';
          } else if (
            tags.railway === 'station' ||
            tags.railway === 'halt' ||
            tags.public_transport === 'station'
          ) {
            mappedCat = 'RAILWAY_STATION';
          } else if (tags.amenity === 'college' || tags.amenity === 'university') {
            mappedCat = 'COLLEGE';
          } else if (tags.amenity === 'restaurant' || tags.amenity === 'cafe') {
            mappedCat = 'RESTAURANT';
          } else if (tags.amenity === 'police' || tags.amenity === 'fire_station') {
            mappedCat = 'EMERGENCY_SERVICE';
          } else if (tags.highway === 'elevator') {
            mappedCat = 'ELEVATOR';
          } else if (tags.ramp === 'yes') {
            mappedCat = 'RAMP';
          }

          if (category && mappedCat !== category) return null;

          const streetAddr = [tags['addr:housenumber'], tags['addr:street']]
            .filter(Boolean)
            .join(' ');
          const cityAddr = [
            tags['addr:suburb'] || tags['addr:neighbourhood'],
            tags['addr:city'] || tags['addr:town'],
            tags['addr:postcode'],
          ]
            .filter(Boolean)
            .join(', ');
          const formattedAddress =
            [streetAddr, cityAddr].filter(Boolean).join(', ') ||
            tags['addr:full'] ||
            `Near (${elLat!.toFixed(4)}, ${elLng!.toFixed(4)}) — address unmapped in OSM`;

          const wc = tags.wheelchair;
          let accessibilityStatus: 'VERIFIED' | 'ESTIMATED' | 'UNKNOWN' = 'UNKNOWN';
          let accessibilitySummary =
            'Accessibility unknown: wheelchair and step-free access tags are not mapped in OpenStreetMap.';
          let verificationStatus: 'VERIFIED' | 'PENDING' = 'PENDING';

          if (wc === 'yes' || wc === 'designated') {
            accessibilityStatus = 'VERIFIED';
            accessibilitySummary = `Wheelchair accessible (${wc}) in OpenStreetMap tags${tags['wheelchair:description'] ? `: ${tags['wheelchair:description']}` : ''}.`;
            verificationStatus = 'VERIFIED';
          } else if (wc === 'limited') {
            accessibilityStatus = 'ESTIMATED';
            accessibilitySummary = `Limited wheelchair access reported in OpenStreetMap${tags['wheelchair:description'] ? `: ${tags['wheelchair:description']}` : ''}.`;
            verificationStatus = 'VERIFIED';
          } else if (wc === 'no') {
            accessibilityStatus = 'VERIFIED';
            accessibilitySummary = 'Marked NOT wheelchair accessible in OpenStreetMap.';
            verificationStatus = 'VERIFIED';
          } else if (tags.tactile_paving === 'yes' || tags.ramp === 'yes') {
            accessibilityStatus = 'ESTIMATED';
            accessibilitySummary = `Partial OSM tags mapped (tactile_paving=${tags.tactile_paving ?? 'unknown'}, ramp=${tags.ramp ?? 'unknown'}); general step-free access unverified.`;
          }

          const readableCat = mappedCat.replace(/_/g, ' ').toLowerCase();
          return {
            id: `osm-${el.type ?? 'node'}-${el.id}`,
            name: tags.name || `Unnamed ${readableCat}`,
            category: mappedCat,
            address: formattedAddress,
            latitude: elLat!,
            longitude: elLng!,
            details: accessibilitySummary,
            accessibilityStatus,
            accessibilitySummary,
            verificationStatus,
            source: 'OSM' as const,
            reviews: [],
            submittedById: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      res.json({ osmFacilities, available: true });
    } catch {
      res.json({
        osmFacilities: [],
        available: false,
        message: 'Live OpenStreetMap Overpass query timed out or failed.',
      });
    }
  } catch (err) {
    next(err);
  }
});

export default router;
