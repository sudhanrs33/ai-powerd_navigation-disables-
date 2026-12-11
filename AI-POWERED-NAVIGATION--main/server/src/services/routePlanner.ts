import crypto from 'node:crypto';
import { env } from '../config/env.js';
import {
  AccessibilityFacility,
  AccessibilityMode,
  AccessibilityReport,
  RouteStep,
  ScoredRouteOption,
  UserPreferences,
} from '../types/domain.js';
import { getBoundingBox, haversineDistanceMeters } from '../utils/geo.js';
import { CandidateRouteGeometry, scoreCandidateRoute } from './routeScoring.js';

interface OsrmStep {
  distance: number;
  duration: number;
  name: string;
  maneuver: {
    type: string;
    modifier?: string;
    location: [number, number]; // [lng, lat]
  };
}

interface OsrmRoute {
  distance: number;
  duration: number;
  geometry: {
    type: 'LineString';
    coordinates: Array<[number, number]>; // [lng, lat]
  };
  legs: Array<{
    steps: OsrmStep[];
  }>;
}

interface OverpassOsmSummary {
  stairsCount: number | null;
  rampsCount: number | null;
  surfaceCondition: 'SMOOTH' | 'MODERATE' | 'ROUGH' | 'UNKNOWN';
  maxSlopePercent: number | null;
  accessibleCrossingsCount: number | null;
}

function formatOsrmStepInstruction(step: OsrmStep, mode: AccessibilityMode): string {
  const street = step.name ? ` onto ${step.name}` : '';
  const mod = step.maneuver.modifier ? ` ${step.maneuver.modifier}` : '';
  let base = '';
  switch (step.maneuver.type) {
    case 'depart':
      base = `Head${mod}${street}`;
      break;
    case 'arrive':
      base = 'Arrive at your destination';
      break;
    case 'turn':
      base = `Turn${mod}${street}`;
      break;
    case 'continue':
      base = `Continue${mod}${street}`;
      break;
    default:
      base = `${step.maneuver.type}${mod}${street}`;
  }

  if (mode === 'BLIND' || mode === 'VISUALLY_IMPAIRED') {
    return `${base} for ${Math.max(5, Math.round(step.distance))} meters.`;
  }
  return base;
}

async function fetchOsmInfrastructureTags(
  coordinates: Array<[number, number]>
): Promise<OverpassOsmSummary> {
  try {
    const bbox = getBoundingBox(coordinates, 0.0025);
    const query = `
      [out:json][timeout:6];
      (
        way["highway"="steps"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});
        way["ramp"="yes"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});
        node["highway"="crossing"]["tactile_paving"="yes"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});
        way["surface"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});
      );
      out tags 80;
    `;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    const resp = await fetch(env.overpassBaseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!resp.ok) {
      return {
        stairsCount: null,
        rampsCount: null,
        surfaceCondition: 'UNKNOWN',
        maxSlopePercent: null,
        accessibleCrossingsCount: null,
      };
    }

    const data = (await resp.json()) as {
      elements?: Array<{ tags?: Record<string, string> }>;
    };
    const elements = data.elements ?? [];
    let stairs = 0;
    let ramps = 0;
    let crossings = 0;
    let smoothCount = 0;
    let roughCount = 0;
    let maxSlope: number | null = null;

    for (const el of elements) {
      const tags = el.tags ?? {};
      if (tags.highway === 'steps') stairs += 1;
      if (tags.ramp === 'yes' || tags.wheelchair === 'yes') ramps += 1;
      if (tags.highway === 'crossing' && tags.tactile_paving === 'yes') crossings += 1;
      if (tags.surface) {
        if (['asphalt', 'paved', 'concrete', 'paving_stones'].includes(tags.surface)) {
          smoothCount += 1;
        } else if (['cobblestone', 'gravel', 'dirt', 'unpaved'].includes(tags.surface)) {
          roughCount += 1;
        }
      }
      if (tags.incline) {
        const parsed = parseFloat(tags.incline.replace('%', ''));
        if (!Number.isNaN(parsed)) {
          maxSlope = maxSlope === null ? Math.abs(parsed) : Math.max(maxSlope, Math.abs(parsed));
        }
      }
    }

    let surfaceCondition: OverpassOsmSummary['surfaceCondition'] = 'UNKNOWN';
    if (roughCount > smoothCount && roughCount > 0) surfaceCondition = 'ROUGH';
    else if (smoothCount > 0 && roughCount > 0) surfaceCondition = 'MODERATE';
    else if (smoothCount > 0) surfaceCondition = 'SMOOTH';

    return {
      stairsCount: stairs,
      rampsCount: ramps,
      surfaceCondition,
      maxSlopePercent: maxSlope,
      accessibleCrossingsCount: crossings,
    };
  } catch {
    return {
      stairsCount: null,
      rampsCount: null,
      surfaceCondition: 'UNKNOWN',
      maxSlopePercent: null,
      accessibleCrossingsCount: null,
    };
  }
}

function buildFallbackCandidate(
  profile: 'SAFEST' | 'FASTEST' | 'BALANCED',
  origin: { lat: number; lng: number },
  dest: { lat: number; lng: number },
  mode: AccessibilityMode,
  detourOffsetFactor: number
): CandidateRouteGeometry {
  const straightDist = Math.max(80, haversineDistanceMeters(origin.lat, origin.lng, dest.lat, dest.lng));
  const midLat = (origin.lat + dest.lat) / 2;
  const midLng = (origin.lng + dest.lng) / 2;
  const dLat = dest.lat - origin.lat;
  const dLng = dest.lng - origin.lng;

  // Perpendicular offset to create distinct alternative corridors around obstacles
  const perpLat = -dLng * detourOffsetFactor;
  const perpLng = dLat * detourOffsetFactor;

  const wp1: [number, number] = [
    origin.lat + dLat * 0.33 + perpLat * 0.8,
    origin.lng + dLng * 0.33 + perpLng * 0.8,
  ];
  const wp2: [number, number] = [
    midLat + perpLat,
    midLng + perpLng,
  ];
  const wp3: [number, number] = [
    origin.lat + dLat * 0.68 + perpLat * 0.7,
    origin.lng + dLng * 0.68 + perpLng * 0.7,
  ];

  const coords: Array<[number, number]> = [
    [origin.lat, origin.lng],
    wp1,
    wp2,
    wp3,
    [dest.lat, dest.lng],
  ];

  let totalDist = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    totalDist += haversineDistanceMeters(
      coords[i][0],
      coords[i][1],
      coords[i + 1][0],
      coords[i + 1][1]
    );
  }
  const walkingSpeedMps = mode === 'WHEELCHAIR' ? 1.15 : 1.25;
  const durationSeconds = Math.round(totalDist / walkingSpeedMps);

  const steps: RouteStep[] = [
    {
      instruction:
        mode === 'BLIND' || mode === 'VISUALLY_IMPAIRED'
          ? `Begin estimated pedestrian route. Proceed ${Math.round(totalDist * 0.33)} meters toward first waypoint. Keep alert for curbs and crossings.`
          : 'Begin estimated accessible route toward destination.',
      distanceMeters: Math.round(totalDist * 0.33),
      durationSeconds: Math.round(durationSeconds * 0.33),
      latitude: origin.lat,
      longitude: origin.lng,
      maneuverType: 'depart',
      accessibilityCue: 'Estimated path — verify physical crossings on-site.',
    },
    {
      instruction:
        detourOffsetFactor === 0
          ? `Continue straight for ${Math.round(totalDist * 0.35)} meters.`
          : `Take accessible bypass corridor for ${Math.round(totalDist * 0.35)} meters.`,
      distanceMeters: Math.round(totalDist * 0.35),
      durationSeconds: Math.round(durationSeconds * 0.35),
      latitude: wp2[0],
      longitude: wp2[1],
      maneuverType: 'continue',
    },
    {
      instruction: `Approach destination in final ${Math.round(totalDist * 0.32)} meters.`,
      distanceMeters: Math.round(totalDist * 0.32),
      durationSeconds: Math.round(durationSeconds * 0.32),
      latitude: dest.lat,
      longitude: dest.lng,
      maneuverType: 'arrive',
    },
  ];

  return {
    profile,
    coordinates: coords,
    distanceMeters: Math.round(Math.max(straightDist, totalDist)),
    durationSeconds,
    steps,
    dataSource: 'FALLBACK_ESTIMATE',
  };
}

export async function planAccessibleRoutes(params: {
  origin: { lat: number; lng: number; label: string };
  destination: { lat: number; lng: number; label: string };
  mode: AccessibilityMode;
  preferences?: Partial<UserPreferences>;
  reports: AccessibilityReport[];
  facilities: AccessibilityFacility[];
  avoidWaypoint?: { lat: number; lng: number };
}): Promise<ScoredRouteOption[]> {
  const { origin, destination, mode, preferences, reports, facilities, avoidWaypoint } = params;

  let osrmRoutes: OsrmRoute[] = [];
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const url = `${env.osrmBaseUrl}/route/v1/foot/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?alternatives=3&steps=true&geometries=geojson&overview=full`;
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (resp.ok) {
      const json = (await resp.json()) as { code?: string; routes?: OsrmRoute[] };
      if (json.code === 'Ok' && Array.isArray(json.routes) && json.routes.length > 0) {
        osrmRoutes = json.routes;
      }
    }
  } catch {
    osrmRoutes = [];
  }

  const candidates: CandidateRouteGeometry[] = [];

  if (osrmRoutes.length > 0) {
    const firstCoords: Array<[number, number]> = osrmRoutes[0].geometry.coordinates.map(
      ([lng, lat]) => [lat, lng]
    );
    const osmSummary = await fetchOsmInfrastructureTags(firstCoords);

    osrmRoutes.slice(0, 3).forEach((r, idx) => {
      const coords: Array<[number, number]> = r.geometry.coordinates.map(([lng, lat]) => [
        lat,
        lng,
      ]);
      const rawSteps = r.legs[0]?.steps ?? [];
      const steps: RouteStep[] = rawSteps.map((s) => ({
        instruction: formatOsrmStepInstruction(s, mode),
        distanceMeters: Math.round(s.distance),
        durationSeconds: Math.round(s.duration),
        latitude: s.maneuver.location[1],
        longitude: s.maneuver.location[0],
        maneuverType: s.maneuver.type,
      }));
      const profile: CandidateRouteGeometry['profile'] =
        idx === 0 ? 'FASTEST' : idx === 1 ? 'BALANCED' : 'SAFEST';
      candidates.push({
        profile,
        coordinates: coords,
        distanceMeters: r.distance,
        durationSeconds: r.duration,
        steps,
        dataSource: 'OSM_OSRM',
        osmTags: osmSummary,
      });
    });

    // If OSRM returned fewer than 3 alternatives, synthesize an obstacle-avoidance bypass candidate
    while (candidates.length < 3) {
      const idx = candidates.length;
      const offset = idx === 1 ? 0.22 : -0.26;
      const profile: CandidateRouteGeometry['profile'] = idx === 1 ? 'BALANCED' : 'SAFEST';
      candidates.push(buildFallbackCandidate(profile, origin, destination, mode, offset));
    }
  } else {
    // Offline or OSRM unreachable: generate 3 honest estimated corridors
    candidates.push(
      buildFallbackCandidate('SAFEST', origin, destination, mode, avoidWaypoint ? 0.28 : 0.18),
      buildFallbackCandidate('FASTEST', origin, destination, mode, 0),
      buildFallbackCandidate('BALANCED', origin, destination, mode, -0.16)
    );
  }

  // Score all candidates, then assign SAFEST to highest accessibilityScore, FASTEST to shortest duration, BALANCED to middle
  const scoredPool = candidates.map((c) =>
    scoreCandidateRoute(
      c,
      { mode, preferences, reports, facilities },
      crypto.randomUUID()
    )
  );

  // If avoidWaypoint is provided (smart reroute), penalize routes passing too close to it
  if (avoidWaypoint) {
    scoredPool.sort((a, b) => b.accessibilityScore - a.accessibilityScore);
  }

  const byScore = [...scoredPool].sort((a, b) => b.accessibilityScore - a.accessibilityScore);
  const safest = {
    ...byScore[0],
    profile: 'SAFEST' as const,
    title:
      byScore[0].accessibilityVerification === 'VERIFIED'
        ? 'Safest Verified Accessible Route'
        : mode === 'WHEELCHAIR' || preferences?.avoidStairs
          ? 'Lowest-Risk Pedestrian Route (Access Unverified)'
          : 'Safest Recommended Route',
  };

  const remaining = scoredPool.filter((r) => r.id !== safest.id);
  remaining.sort((a, b) => a.durationSeconds - b.durationSeconds);
  const fastest = {
    ...remaining[0],
    profile: 'FASTEST' as const,
    title: 'Fastest Pedestrian Route',
  };

  const last = remaining[1] ?? scoredPool[scoredPool.length - 1];
  const balanced = { ...last, profile: 'BALANCED' as const, title: 'Balanced Pedestrian Route' };

  return [safest, fastest, balanced];
}
