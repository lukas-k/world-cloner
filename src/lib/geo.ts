export interface Bbox {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** Metres one block stands for. */
export type Scale = 1 | 2 | 5 | 10;
export const SCALES: readonly Scale[] = [1, 2, 5, 10];

/** Longest side of a world, in blocks. Keeps generation and download sane. */
export const MAX_BLOCKS = 2048;
export const MIN_BLOCKS = 48;

export function metersPerDegree(lat: number): { lat: number; lon: number } {
  const p = (lat * Math.PI) / 180;
  return {
    lat: 111132.92 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p),
    lon: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p),
  };
}

export function bboxSizeMeters(b: Bbox): { width: number; height: number } {
  const m = metersPerDegree((b.south + b.north) / 2);
  return { width: (b.east - b.west) * m.lon, height: (b.north - b.south) * m.lat };
}

export function gridSize(b: Bbox, scale: number): { w: number; h: number } {
  const size = bboxSizeMeters(b);
  return { w: Math.max(1, Math.round(size.width / scale)), h: Math.max(1, Math.round(size.height / scale)) };
}

/** Finest scale at which the area still fits into MAX_BLOCKS, or null if none does. */
export function finestScaleFor(b: Bbox): Scale | null {
  for (const s of SCALES) if (fitsScale(b, s)) return s;
  return null;
}

export function fitsScale(b: Bbox, scale: number): boolean {
  const size = bboxSizeMeters(b);
  // A hair of tolerance so an area clamped to exactly the limit still passes.
  return Math.max(size.width, size.height) / scale <= MAX_BLOCKS + 0.5;
}

/** Shrink a box around an anchor corner so neither side exceeds `maxMeters`. */
export function clampBboxFromAnchor(anchor: { lng: number; lat: number }, corner: { lng: number; lat: number }, maxMeters: number) {
  const m = metersPerDegree((anchor.lat + corner.lat) / 2);
  const maxLon = maxMeters / m.lon;
  const maxLat = maxMeters / m.lat;
  const dLon = Math.max(-maxLon, Math.min(maxLon, corner.lng - anchor.lng));
  const dLat = Math.max(-maxLat, Math.min(maxLat, corner.lat - anchor.lat));
  return { lng: anchor.lng + dLon, lat: anchor.lat + dLat };
}

export function bboxFromCorners(a: { lng: number; lat: number }, b: { lng: number; lat: number }): Bbox {
  return {
    west: Math.min(a.lng, b.lng),
    east: Math.max(a.lng, b.lng),
    south: Math.min(a.lat, b.lat),
    north: Math.max(a.lat, b.lat),
  };
}

export function bboxAround(center: { lng: number; lat: number }, widthMeters: number, heightMeters: number): Bbox {
  const m = metersPerDegree(center.lat);
  const dLon = widthMeters / m.lon / 2;
  const dLat = heightMeters / m.lat / 2;
  return { west: center.lng - dLon, east: center.lng + dLon, south: center.lat - dLat, north: center.lat + dLat };
}

export function formatDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m)} m`;
}

/** The box grown by so many metres on every side. */
export function expandBbox(b: Bbox, meters: number): Bbox {
  const m = metersPerDegree((b.south + b.north) / 2);
  return { west: b.west - meters / m.lon, east: b.east + meters / m.lon, south: Math.max(-85, b.south - meters / m.lat), north: Math.min(85, b.north + meters / m.lat) };
}

/**
 * How many blocks of surrounding land a world gets beyond the chosen area, so
 * that its edge is not a cliff into nothing. About as far as the game draws;
 * less round large worlds, which are heavy enough as they are.
 */
export function ringBlocks(b: Bbox, scale: number): number {
  const size = bboxSizeMeters(b);
  const longest = Math.max(size.width, size.height) / scale;
  if (scale >= 5) return 96;
  return longest > 1536 ? 128 : scale === 1 ? 256 : 192;
}
