// How tall Swiss buildings are, and how tall their roofs: swissBUILDINGS3D by
// the Federal Office of Topography swisstopo, measured from aerial photographs
// and free to use with its name given (https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices).
//
// It is published as 3D Tiles. The shapes in them are packed in a way that
// needs a decoder of its own, but every tile also lists, in plain numbers, the
// ground, eaves and ridge height of each building in it. Those are read here;
// the shape of the roof stays a matter of the map and of custom.
import { type Bbox, metersPerDegree } from '../lib/geo';
import { type BuildingFeature, type Grid, ROOF } from './features';

export interface MeasuredHeight {
  lon: number;
  lat: number;
  /** From the ground to the very top, in metres. */
  heightM: number;
  /** From the eaves to the top, in metres: next to nothing for a flat roof. */
  roofM: number;
}

const ROOT = 'https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/tileset.json';
/** Tiles of buildings to read at most; more than a town's worth and the area keeps its guesses. */
const MOST_TILES = 400;

export function hasSwissHeights(bbox: Bbox): boolean {
  return bbox.south > 45.8 && bbox.north < 47.85 && bbox.west > 5.9 && bbox.east < 10.55;
}

interface Node {
  boundingVolume?: { region?: number[]; box?: number[] };
  content?: { uri?: string; url?: string };
  children?: Node[];
}

const DEG = 180 / Math.PI;

/** Longitude and latitude of a point given from the Earth's centre, in degrees (Bowring's formula; height is not needed). */
export function fromEarthCentred(x: number, y: number, z: number): { lon: number; lat: number } {
  const a = 6378137;
  const e2 = 0.00669437999014;
  const b = a * Math.sqrt(1 - e2);
  const p = Math.hypot(x, y);
  const theta = Math.atan2(z * a, p * b);
  const lat = Math.atan2(z + ((a * a - b * b) / b) * Math.sin(theta) ** 3, p - e2 * a * Math.cos(theta) ** 3);
  return { lon: Math.atan2(y, x) * DEG, lat: lat * DEG };
}

/** Whether what a node of the tree holds can lie in the area. */
function touches(node: Node, bbox: Bbox): boolean {
  const volume = node.boundingVolume;
  if (!volume) return true;
  if (volume.region) {
    const [west, south, east, north] = volume.region.map((v) => v * DEG);
    return west <= bbox.east && east >= bbox.west && south <= bbox.north && north >= bbox.south;
  }
  if (volume.box) {
    const [cx, cy, cz, ...axes] = volume.box;
    const centre = fromEarthCentred(cx, cy, cz);
    // No further from its middle than its three half-sides laid end to end.
    const reach = Math.hypot(axes[0], axes[1], axes[2]) + Math.hypot(axes[3], axes[4], axes[5]) + Math.hypot(axes[6], axes[7], axes[8]);
    const m = metersPerDegree(centre.lat);
    return (
      centre.lon - reach / m.lon <= bbox.east && centre.lon + reach / m.lon >= bbox.west && centre.lat - reach / m.lat <= bbox.north && centre.lat + reach / m.lat >= bbox.south
    );
  }
  return true;
}

/** The measured buildings listed in one tile. */
export function parseSwissTile(bytes: Uint8Array): MeasuredHeight[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 28 || view.getUint32(0, true) !== 0x6d643362) return [];
  const featureJson = view.getUint32(12, true);
  const featureBinary = view.getUint32(16, true);
  const batchJson = view.getUint32(20, true);
  if (batchJson === 0) return [];
  const start = 28 + featureJson + featureBinary;
  let table: Record<string, unknown>;
  try {
    table = JSON.parse(new TextDecoder().decode(bytes.subarray(start, start + batchJson)));
  } catch {
    return [];
  }
  const list = (key: string) => (Array.isArray(table[key]) ? (table[key] as unknown[]) : []);
  const lon = list('Longitude');
  const lat = list('Latitude');
  const top = list('DACH_MAX');
  const eaves = list('DACH_MIN');
  const ground = list('GELAENDEPUNKT');
  const out: MeasuredHeight[] = [];
  for (let k = 0; k < lon.length; k++) {
    const heightM = Number(top[k]) - Number(ground[k]);
    const roofM = Number(top[k]) - Number(eaves[k]);
    if (!Number.isFinite(heightM) || !Number.isFinite(roofM) || !Number.isFinite(Number(lon[k])) || !Number.isFinite(Number(lat[k]))) continue;
    // A height of nothing or of a skyscraper in a village is a slip of the survey.
    if (heightM < 2 || heightM > 300 || roofM < 0 || roofM > heightM) continue;
    out.push({ lon: Number(lon[k]), lat: Number(lat[k]), heightM, roofM });
  }
  return out;
}

/** The measured heights of the buildings in an area, or null where there are none to be had. */
export async function fetchSwissHeights(bbox: Bbox, signal?: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<MeasuredHeight[] | null> {
  if (!hasSwissHeights(bbox)) return null;
  const tiles: string[] = [];
  const walk = async (url: string): Promise<void> => {
    const response = await fetchImpl(url, { signal });
    if (!response.ok) throw new Error(`swisstopo ${response.status}`);
    const tileset = (await response.json()) as { root: Node };
    const further: string[] = [];
    const visit = (node: Node) => {
      if (!touches(node, bbox)) return;
      const uri = node.content?.uri ?? node.content?.url;
      if (uri) {
        const target = new URL(uri, url).href;
        if (uri.endsWith('.json')) further.push(target);
        else if (uri.endsWith('.b3dm')) tiles.push(target);
      }
      for (const child of node.children ?? []) visit(child);
    };
    visit(tileset.root);
    await Promise.all(further.map(walk));
  };
  await walk(ROOT);
  if (tiles.length === 0 || tiles.length > MOST_TILES) return null;
  const found: MeasuredHeight[] = [];
  for (let k = 0; k < tiles.length; k += 8) {
    const batch = await Promise.all(
      tiles.slice(k, k + 8).map(async (url) => {
        const response = await fetchImpl(url, { signal });
        return response.ok ? parseSwissTile(new Uint8Array(await response.arrayBuffer())) : [];
      }),
    );
    for (const list of batch) for (const item of list) if (item.lon >= bbox.west && item.lon <= bbox.east && item.lat >= bbox.south && item.lat <= bbox.north) found.push(item);
  }
  return found;
}

/**
 * Give each building the height measured for it: the one whose outline holds
 * the point the survey lists. A roof next to no taller than its eaves is flat;
 * a taller one on a building of ordinary size is pitched, whatever its kind
 * would have suggested. Returns how many buildings were matched.
 */
export function applyMeasuredHeights(buildings: BuildingFeature[], heights: MeasuredHeight[], grid: Grid): number {
  const { bbox, w, h, scale } = grid;
  const kx = w / (bbox.east - bbox.west);
  const kz = h / (bbox.north - bbox.south);
  const boxes = buildings.map((f) => {
    const ring = f.rings[0];
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (let k = 0; k + 1 < (ring?.length ?? 0); k += 2) {
      x0 = Math.min(x0, ring[k]);
      x1 = Math.max(x1, ring[k]);
      z0 = Math.min(z0, ring[k + 1]);
      z1 = Math.max(z1, ring[k + 1]);
    }
    return { x0, x1, z0, z1 };
  });
  let matched = 0;
  for (const height of heights) {
    const px = (height.lon - bbox.west) * kx;
    const pz = (bbox.north - height.lat) * kz;
    for (let b = 0; b < buildings.length; b++) {
      const box = boxes[b];
      if (px < box.x0 || px > box.x1 || pz < box.z0 || pz > box.z1) continue;
      const f = buildings[b];
      // Parts of a building carry their own heights; the survey's one number is for the whole.
      if (f.part) continue;
      const ring = f.rings[0];
      let inside = false;
      for (let k = 0, j = ring.length - 2; k < ring.length; j = k, k += 2) {
        if (ring[k + 1] > pz !== ring[j + 1] > pz && px < ((ring[j] - ring[k]) * (pz - ring[k + 1])) / (ring[j + 1] - ring[k + 1]) + ring[k]) inside = !inside;
      }
      if (!inside) continue;
      f.heightM = height.heightM;
      f.roofHeightM = height.roofM;
      if (f.roofShape === undefined) {
        const areaM2 = (box.x1 - box.x0) * (box.z1 - box.z0) * scale * scale;
        if (height.roofM < 1) f.roofShape = ROOF.FLAT;
        else if (height.roofM >= 1.5 && areaM2 <= 1500) f.roofShape = ROOF.GABLED;
      }
      matched++;
      break;
    }
  }
  return matched;
}
