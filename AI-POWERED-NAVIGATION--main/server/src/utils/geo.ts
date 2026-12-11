const EARTH_RADIUS_M = 6371000;

export function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

/**
 * Minimum distance in meters from point (lat, lng) to a polyline of [lat, lng] coordinates.
 */
export function distancePointToPolylineMeters(
  lat: number,
  lng: number,
  polyline: Array<[number, number]>
): number {
  if (polyline.length === 0) return Infinity;
  if (polyline.length === 1) {
    return haversineDistanceMeters(lat, lng, polyline[0][0], polyline[0][1]);
  }

  let minDistance = Infinity;
  // Convert locally to flat meters near point for accurate segment projection
  const cosLat = Math.cos(toRadians(lat));
  const metersPerDegLat = 111132.92;
  const metersPerDegLng = 111412.84 * cosLat;

  const px = lng * metersPerDegLng;
  const py = lat * metersPerDegLat;

  for (let i = 0; i < polyline.length - 1; i++) {
    const [latA, lngA] = polyline[i];
    const [latB, lngB] = polyline[i + 1];
    const ax = lngA * metersPerDegLng;
    const ay = latA * metersPerDegLat;
    const bx = lngB * metersPerDegLng;
    const by = latB * metersPerDegLat;

    const abx = bx - ax;
    const aby = by - ay;
    const lenSq = abx * abx + aby * aby;
    let t = 0;
    if (lenSq > 0) {
      t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
    }
    const projX = ax + t * abx;
    const projY = ay + t * aby;
    const dist = Math.hypot(px - projX, py - projY);
    if (dist < minDistance) {
      minDistance = dist;
    }
  }
  return minDistance;
}

export function getBoundingBox(
  points: Array<[number, number]>,
  paddingDegrees = 0.01
): { south: number; west: number; north: number; east: number } {
  let south = Infinity;
  let west = Infinity;
  let north = -Infinity;
  let east = -Infinity;
  for (const [lat, lng] of points) {
    if (lat < south) south = lat;
    if (lat > north) north = lat;
    if (lng < west) west = lng;
    if (lng > east) east = lng;
  }
  return {
    south: south - paddingDegrees,
    west: west - paddingDegrees,
    north: north + paddingDegrees,
    east: east + paddingDegrees,
  };
}
