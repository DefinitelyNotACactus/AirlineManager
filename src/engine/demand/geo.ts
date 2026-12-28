const EARTH_RADIUS_KM = 6_371;
const DEG_TO_RAD = Math.PI / 180;
const ZERO_DISTANCE_RADIANS = 1e-9;

export interface GeoPoint {
  readonly lat: number;
  readonly lon: number;
}

export function computeDistanceKm(origin: GeoPoint, destination: GeoPoint): number {
  const lat1 = origin.lat * DEG_TO_RAD;
  const lat2 = destination.lat * DEG_TO_RAD;
  const deltaLat = (destination.lat - origin.lat) * DEG_TO_RAD;
  const deltaLon = (destination.lon - origin.lon) * DEG_TO_RAD;

  const sinHalfLat = Math.sin(deltaLat / 2);
  const sinHalfLon = Math.sin(deltaLon / 2);

  const a = sinHalfLat * sinHalfLat + Math.cos(lat1) * Math.cos(lat2) * sinHalfLon * sinHalfLon;
  const clampedA = Math.min(1, Math.max(0, a));
  const angularSeparation = 2 * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA));

  if (angularSeparation < ZERO_DISTANCE_RADIANS) {
    return 0;
  }

  const haversineKm = EARTH_RADIUS_KM * angularSeparation;
  return Math.max(1, Math.round(haversineKm));
}
