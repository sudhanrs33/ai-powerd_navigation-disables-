import {
  AccessibilityFacility,
  AccessibilityMode,
  AccessibilityReport,
  ProvenanceTag,
  RouteFactorBreakdown,
  RouteStep,
  ScoredRouteOption,
  UserPreferences,
} from '../types/domain.js';
import { distancePointToPolylineMeters } from '../utils/geo.js';

export interface CandidateRouteGeometry {
  profile: 'SAFEST' | 'FASTEST' | 'BALANCED';
  coordinates: Array<[number, number]>; // [lat, lng]
  distanceMeters: number;
  durationSeconds: number;
  steps: RouteStep[];
  dataSource: 'OSM_OSRM' | 'FALLBACK_ESTIMATE';
  osmTags?: {
    stairsCount: number | null;
    rampsCount: number | null;
    surfaceCondition: 'SMOOTH' | 'MODERATE' | 'ROUGH' | 'UNKNOWN';
    maxSlopePercent: number | null;
    accessibleCrossingsCount: number | null;
  };
}

export interface ScoringContext {
  mode: AccessibilityMode;
  preferences?: Partial<UserPreferences>;
  reports: AccessibilityReport[];
  facilities: AccessibilityFacility[];
}

const OBSTACLE_MATCH_RADIUS_METERS = 55;
const FACILITY_MATCH_RADIUS_METERS = 120;

export function scoreCandidateRoute(
  candidate: CandidateRouteGeometry,
  context: ScoringContext,
  routeId: string
): ScoredRouteOption {
  const { mode, preferences, reports, facilities } = context;

  const activeBarriers = reports.filter(
    (rep) =>
      (rep.verificationStatus === 'VERIFIED' || rep.verificationStatus === 'PENDING') &&
      distancePointToPolylineMeters(rep.latitude, rep.longitude, candidate.coordinates) <=
        OBSTACLE_MATCH_RADIUS_METERS
  );

  const nearbyFacilities = facilities.filter(
    (fac) =>
      fac.verificationStatus !== 'REJECTED' &&
      distancePointToPolylineMeters(fac.latitude, fac.longitude, candidate.coordinates) <=
        FACILITY_MATCH_RADIUS_METERS
  );

  const stairsCount = candidate.osmTags?.stairsCount ?? null;
  const rampsFromFacilities = nearbyFacilities.filter(
    (f) => f.category === 'RAMP' || f.category === 'ELEVATOR' || f.category === 'WHEELCHAIR_ENTRANCE'
  ).length;
  const rampsAvailable =
    candidate.osmTags?.rampsCount !== null && candidate.osmTags?.rampsCount !== undefined
      ? candidate.osmTags.rampsCount + rampsFromFacilities
      : rampsFromFacilities > 0
        ? rampsFromFacilities
        : null;

  const surfaceCondition = candidate.osmTags?.surfaceCondition ?? 'UNKNOWN';
  const maxSlopePercent = candidate.osmTags?.maxSlopePercent ?? null;
  const accessibleCrossingsCount = candidate.osmTags?.accessibleCrossingsCount ?? null;

  const stairsSource: ProvenanceTag = stairsCount !== null ? 'OSM_DATA' : 'UNKNOWN';
  const rampsSource: ProvenanceTag =
    candidate.osmTags?.rampsCount !== null && candidate.osmTags?.rampsCount !== undefined
      ? 'OSM_DATA'
      : rampsFromFacilities > 0
        ? 'VERIFIED_REPORT'
        : 'UNKNOWN';
  const surfaceSource: ProvenanceTag =
    surfaceCondition !== 'UNKNOWN' ? 'OSM_DATA' : 'UNKNOWN';
  const slopeSource: ProvenanceTag = maxSlopePercent !== null ? 'OSM_DATA' : 'UNKNOWN';
  const crossingsSource: ProvenanceTag =
    accessibleCrossingsCount !== null ? 'OSM_DATA' : 'UNKNOWN';
  const obstaclesSource: ProvenanceTag =
    activeBarriers.some((b) => b.verificationStatus === 'VERIFIED')
      ? 'VERIFIED_REPORT'
      : activeBarriers.length > 0
        ? 'ESTIMATED'
        : 'VERIFIED_REPORT';

  // Base score starts at 88 for live OSM data or 68 for fallback estimates (never overstate unknown paths)
  let score = candidate.dataSource === 'OSM_OSRM' ? 88 : 68;

  const avoidStairs = preferences?.avoidStairs ?? mode === 'WHEELCHAIR';
  const avoidSlopes = preferences?.avoidSteepSlopes ?? mode === 'WHEELCHAIR';
  const preferRamps = preferences?.preferRampsElevators ?? mode !== 'STANDARD';

  // Penalize stairs heavily for wheelchair & mobility users
  if (stairsCount !== null && stairsCount > 0) {
    if (mode === 'WHEELCHAIR' || avoidStairs) {
      score -= Math.min(55, stairsCount * 22);
    } else if (mode === 'MOBILITY_ASSISTANCE') {
      score -= Math.min(35, stairsCount * 12);
    } else if (mode === 'VISUALLY_IMPAIRED' || mode === 'BLIND') {
      score -= Math.min(18, stairsCount * 6);
    }
  }

  // Penalize steep slopes
  if (maxSlopePercent !== null && maxSlopePercent > 5) {
    const excess = maxSlopePercent - 5;
    if (mode === 'WHEELCHAIR' || avoidSlopes) {
      score -= Math.min(28, Math.round(excess * 4));
    } else if (mode === 'MOBILITY_ASSISTANCE') {
      score -= Math.min(18, Math.round(excess * 2.5));
    }
  }

  // Surface condition impact
  if (surfaceCondition === 'ROUGH') {
    score -= mode === 'WHEELCHAIR' ? 20 : 10;
  } else if (surfaceCondition === 'MODERATE') {
    score -= mode === 'WHEELCHAIR' ? 7 : 3;
  } else if (surfaceCondition === 'SMOOTH') {
    score += 4;
  }

  // Penalize verified and pending community obstacle reports along route
  for (const barrier of activeBarriers) {
    const weight = barrier.verificationStatus === 'VERIFIED' ? 18 : 10;
    if (
      (mode === 'WHEELCHAIR' &&
        (barrier.category === 'BROKEN_RAMP' ||
          barrier.category === 'NON_FUNCTIONAL_ELEVATOR' ||
          barrier.category === 'BLOCKED_PATHWAY')) ||
      ((mode === 'VISUALLY_IMPAIRED' || mode === 'BLIND') &&
        (barrier.category === 'UNSAFE_CROSSING' ||
          barrier.category === 'CONSTRUCTION_BARRIER' ||
          barrier.category === 'DAMAGED_FOOTPATH')) ||
      (mode === 'DEAF' && barrier.category === 'UNSAFE_CROSSING')
    ) {
      score -= weight + 6;
    } else {
      score -= weight;
    }
  }

  // Reward available accessible facilities & crossings
  if (preferRamps && rampsAvailable !== null && rampsAvailable > 0) {
    score += Math.min(8, rampsAvailable * 3);
  }
  if (accessibleCrossingsCount !== null && accessibleCrossingsCount > 0) {
    score += Math.min(6, accessibleCrossingsCount * 2);
  }

  // Slight distance/time efficiency adjustment for FASTEST vs SAFEST
  if (candidate.profile === 'FASTEST' && candidate.durationSeconds > 900) {
    score -= 2;
  }

  const clampedScore = Math.max(5, Math.min(99, Math.round(score)));

  const factors: RouteFactorBreakdown = {
    stairsCount,
    stairsSource,
    rampsAvailable,
    rampsSource,
    surfaceCondition,
    surfaceSource,
    maxSlopePercent,
    slopeSource,
    reportedObstaclesCount: activeBarriers.length,
    obstaclesSource,
    accessibleCrossingsCount,
    crossingsSource,
  };

  const explanationParts: string[] = [];
  if (candidate.dataSource === 'FALLBACK_ESTIMATE') {
    explanationParts.push(
      'Estimated fallback path (live OpenStreetMap routing was unavailable). Unknown street infrastructure is marked as Unknown.'
    );
  } else {
    explanationParts.push(
      'Scored using OpenStreetMap pedestrian geometry, infrastructure tags, and live community barrier reports.'
    );
  }

  if (activeBarriers.length === 0) {
    explanationParts.push('No reported barriers within 55m of this path.');
  } else {
    const verifiedCount = activeBarriers.filter((b) => b.verificationStatus === 'VERIFIED').length;
    explanationParts.push(
      `${activeBarriers.length} barrier(s) nearby (${verifiedCount} verified, ${activeBarriers.length - verifiedCount} pending review).`
    );
  }

  if (stairsCount === null) {
    explanationParts.push('Stair presence: Unknown from available map tags.');
  } else if (stairsCount === 0) {
    explanationParts.push('Step-free along mapped segments (OSM data).');
  } else {
    explanationParts.push(`${stairsCount} stair segment(s) detected in OSM tags.`);
  }

  if (nearbyFacilities.length > 0) {
    explanationParts.push(`${nearbyFacilities.length} accessible facility point(s) within 120m.`);
  }

  const knownTagCount = [
    stairsSource !== 'UNKNOWN',
    rampsSource !== 'UNKNOWN',
    surfaceSource !== 'UNKNOWN',
    slopeSource !== 'UNKNOWN',
    crossingsSource !== 'UNKNOWN',
  ].filter(Boolean).length;

  let accessibilityVerification: 'VERIFIED' | 'ESTIMATED' | 'UNKNOWN' = 'UNKNOWN';
  if (candidate.dataSource === 'OSM_OSRM' && (stairsCount !== null || rampsAvailable !== null) && knownTagCount >= 2) {
    accessibilityVerification = 'VERIFIED';
  } else if (candidate.dataSource === 'OSM_OSRM' && (knownTagCount >= 1 || nearbyFacilities.length > 0 || activeBarriers.length > 0)) {
    accessibilityVerification = 'ESTIMATED';
  } else if (candidate.dataSource === 'FALLBACK_ESTIMATE' && (nearbyFacilities.length > 0 || activeBarriers.length > 0)) {
    accessibilityVerification = 'ESTIMATED';
  }

  let accessibilityWarning: string | undefined;
  if (accessibilityVerification === 'UNKNOWN') {
    accessibilityWarning =
      mode === 'WHEELCHAIR' || avoidStairs
        ? 'Normal pedestrian route — step-free wheelchair ramps, stairs, and surface tags are UNKNOWN in OpenStreetMap for this street.'
        : 'Accessibility attributes are currently unmapped in OpenStreetMap for this path.';
  } else if (accessibilityVerification === 'ESTIMATED') {
    accessibilityWarning =
      mode === 'WHEELCHAIR' || avoidStairs
        ? 'Partial accessibility metadata only — verify ramps, curb cuts, and surface conditions on site before proceeding.'
        : undefined;
  }

  const profileTitles: Record<ScoredRouteOption['profile'], string> = {
    SAFEST:
      accessibilityVerification === 'VERIFIED'
        ? 'Safest Verified Accessible Route'
        : mode === 'WHEELCHAIR' || avoidStairs
          ? 'Lowest-Risk Pedestrian Route (Access Unverified)'
          : 'Safest Recommended Route',
    FASTEST: 'Fastest Pedestrian Route',
    BALANCED: 'Balanced Pedestrian Route',
  };

  return {
    id: routeId,
    profile: candidate.profile,
    title: profileTitles[candidate.profile],
    distanceMeters: Math.round(candidate.distanceMeters),
    durationSeconds: Math.round(candidate.durationSeconds),
    accessibilityScore: clampedScore,
    coordinates: candidate.coordinates,
    steps: candidate.steps,
    knownBarriers: activeBarriers.map((b) => ({
      id: b.id,
      category: b.category,
      description: b.description,
      latitude: b.latitude,
      longitude: b.longitude,
      verificationStatus: b.verificationStatus,
      provenance: b.verificationStatus === 'VERIFIED' ? 'VERIFIED_REPORT' : 'ESTIMATED',
    })),
    availableFacilities: nearbyFacilities.map((f) => ({
      id: f.id,
      name: f.name,
      category: f.category,
      latitude: f.latitude,
      longitude: f.longitude,
      verificationStatus: f.verificationStatus,
    })),
    factors,
    explanation: explanationParts.join(' '),
    accessibilityVerification,
    accessibilityWarning,
    dataSource: candidate.dataSource,
    isFallbackEstimate: candidate.dataSource === 'FALLBACK_ESTIMATE',
  };
}
