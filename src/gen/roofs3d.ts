// Roofs as they were measured, where a country publishes its buildings in 3D.
//
// The Netherlands do: 3DBAG (https://3dbag.nl, TU Delft 3D geoinformation
// group, CC BY 4.0) holds every building of the country with its roof faces,
// reconstructed from the national laser survey. Its service speaks CityJSON in
// the Dutch national grid and may be asked from a web page.
import type { Bbox } from '../lib/geo';
import type { Grid } from './features';

/** One building's roof: flat faces in the air. */
export interface RoofModel {
  /** Height of the ground at the building, in metres above sea level. */
  groundM: number;
  /** Each face as a closed ring of longitude, latitude and height above sea level, three numbers a corner. */
  faces: Float64Array[];
}

const API = 'https://api.3dbag.nl/collections/pand/items';
const PAGE = 100;
/** More buildings than this and the download outweighs the world: such an area keeps its guessed roofs. */
export const MOST_ROOFS = 2500;

// Between the Dutch national grid ("RD", EPSG:28992) and longitude and latitude,
// by the series of Schreutelkamp and Strang van Hees: within a quarter of a metre.
const LAT0 = 52.1551744;
const LON0 = 5.38720621;
const X0 = 155000;
const Y0 = 463000;
const TO_X: [number, number, number][] = [
  [0, 1, 190094.945],
  [1, 1, -11832.228],
  [2, 1, -114.221],
  [0, 3, -32.391],
  [1, 0, -0.705],
  [3, 1, -2.34],
  [1, 3, -0.608],
  [0, 2, -0.008],
  [2, 3, 0.148],
];
const TO_Y: [number, number, number][] = [
  [1, 0, 309056.544],
  [0, 2, 3638.893],
  [2, 0, 73.077],
  [1, 2, -157.984],
  [3, 0, 59.788],
  [0, 1, 0.433],
  [2, 2, -6.439],
  [1, 1, -0.032],
  [0, 4, 0.092],
  [1, 4, -0.054],
];
const TO_LAT: [number, number, number][] = [
  [0, 1, 3235.65389],
  [2, 0, -32.58297],
  [0, 2, -0.2475],
  [2, 1, -0.84978],
  [0, 3, -0.0655],
  [2, 2, -0.01709],
  [1, 0, -0.00738],
  [4, 0, 0.0053],
  [2, 3, -0.00039],
  [4, 1, 0.00033],
  [1, 1, -0.00012],
];
const TO_LON: [number, number, number][] = [
  [1, 0, 5260.52916],
  [1, 1, 105.94684],
  [1, 2, 2.45656],
  [3, 0, -0.81885],
  [1, 3, 0.05594],
  [3, 1, -0.05607],
  [0, 1, 0.01199],
  [3, 2, -0.00256],
  [1, 4, 0.00128],
  [0, 2, 0.00022],
  [2, 0, -0.00022],
  [5, 0, 0.00026],
];
const series = (terms: [number, number, number][], a: number, b: number) => terms.reduce((sum, [p, q, k]) => sum + k * a ** p * b ** q, 0);

export function toDutchGrid(lon: number, lat: number): { x: number; y: number } {
  const dLat = 0.36 * (lat - LAT0);
  const dLon = 0.36 * (lon - LON0);
  return { x: X0 + series(TO_X, dLat, dLon), y: Y0 + series(TO_Y, dLat, dLon) };
}

export function fromDutchGrid(x: number, y: number): { lon: number; lat: number } {
  const dx = (x - X0) * 1e-5;
  const dy = (y - Y0) * 1e-5;
  return { lat: LAT0 + series(TO_LAT, dx, dy) / 3600, lon: LON0 + series(TO_LON, dx, dy) / 3600 };
}

/** Whether measured roofs can be had for an area: it lies in the European Netherlands. */
export function hasRoofModels(bbox: Bbox): boolean {
  if (bbox.south < 50.7 || bbox.north > 53.6 || bbox.west < 3.2 || bbox.east > 7.25) return false;
  const a = toDutchGrid(bbox.west, bbox.south);
  const b = toDutchGrid(bbox.east, bbox.north);
  return a.x > 0 && b.x < 290000 && a.y > 300000 && b.y < 625000;
}

interface CityObject {
  type: string;
  attributes?: Record<string, unknown>;
  children?: string[];
  geometry?: { type: string; lod: string; boundaries: unknown; semantics?: { surfaces: { type: string }[]; values: unknown } }[];
}
interface CityFeature {
  CityObjects: Record<string, CityObject>;
  vertices: [number, number, number][];
}
interface Page {
  features?: CityFeature[];
  metadata?: { transform?: { scale: [number, number, number]; translate: [number, number, number] } };
  numberMatched?: number;
}

/** The roofs in one answer of the service. */
export function parseRoofs(page: Page): RoofModel[] {
  const t = page.metadata?.transform;
  if (!t) return [];
  const out: RoofModel[] = [];
  for (const feature of page.features ?? []) {
    const corners = feature.vertices;
    for (const object of Object.values(feature.CityObjects)) {
      if (object.type !== 'Building') continue;
      const ground = Number(object.attributes?.b3_h_maaiveld);
      if (!Number.isFinite(ground)) continue;
      const faces: Float64Array[] = [];
      for (const childId of object.children ?? []) {
        // The most detailed model there is: every roof face at its own slope.
        const solid = feature.CityObjects[childId]?.geometry?.find((g) => g.lod === '2.2' && g.type === 'Solid');
        const kinds = solid?.semantics?.surfaces;
        if (!solid || !kinds) continue;
        const shells = solid.boundaries as number[][][][];
        const values = solid.semantics!.values as number[][];
        shells.forEach((shell, s) => {
          shell.forEach((surface, k) => {
            if (kinds[values[s]?.[k]]?.type !== 'RoofSurface') return;
            const ring = surface[0];
            const face = new Float64Array(ring.length * 3);
            ring.forEach((index, n) => {
              const v = corners[index];
              const at = fromDutchGrid(v[0] * t.scale[0] + t.translate[0], v[1] * t.scale[1] + t.translate[1]);
              face[n * 3] = at.lon;
              face[n * 3 + 1] = at.lat;
              face[n * 3 + 2] = v[2] * t.scale[2] + t.translate[2];
            });
            if (ring.length >= 3) faces.push(face);
          });
        });
      }
      if (faces.length > 0) out.push({ groundM: ground, faces });
    }
  }
  return out;
}

/** Every measured roof in an area, or null where there are none to be had or too many to carry. */
export async function fetchRoofs(bbox: Bbox, signal?: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<RoofModel[] | null> {
  if (!hasRoofModels(bbox)) return null;
  const a = toDutchGrid(bbox.west, bbox.south);
  const b = toDutchGrid(bbox.east, bbox.north);
  const box = [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)].map((v) => v.toFixed(0)).join(',');
  const page = async (offset: number): Promise<Page> => {
    const response = await fetchImpl(`${API}?bbox=${box}&limit=${PAGE}&offset=${offset}`, { signal });
    if (!response.ok) throw new Error(`3DBAG ${response.status}`);
    return (await response.json()) as Page;
  };
  const first = await page(1);
  const total = first.numberMatched ?? 0;
  if (total > MOST_ROOFS) return null;
  const roofs = parseRoofs(first);
  // The rest six pages at a time: the service is a university's.
  const offsets: number[] = [];
  for (let offset = 1 + PAGE; offset <= total; offset += PAGE) offsets.push(offset);
  for (let k = 0; k < offsets.length; k += 6) {
    const pages = await Promise.all(offsets.slice(k, k + 6).map(page));
    for (const p of pages) roofs.push(...parseRoofs(p));
  }
  return roofs;
}

/**
 * Lay the roofs over the grid: for every cell under one, how high the roof is
 * above the ground of its building, in metres. Zero where no roof was measured.
 */
export function rasterRoofs(roofs: RoofModel[], grid: Grid): Float32Array {
  const { bbox, w, h } = grid;
  const kx = w / (bbox.east - bbox.west);
  const kz = h / (bbox.north - bbox.south);
  const field = new Float32Array(w * h);
  for (const roof of roofs) {
    for (const face of roof.faces) {
      const n = face.length / 3;
      const xs = new Float64Array(n);
      const zs = new Float64Array(n);
      let x0 = Infinity;
      let x1 = -Infinity;
      let z0 = Infinity;
      let z1 = -Infinity;
      let cx = 0;
      let cz = 0;
      let cy = 0;
      for (let k = 0; k < n; k++) {
        xs[k] = (face[k * 3] - bbox.west) * kx;
        zs[k] = (bbox.north - face[k * 3 + 1]) * kz;
        x0 = Math.min(x0, xs[k]);
        x1 = Math.max(x1, xs[k]);
        z0 = Math.min(z0, zs[k]);
        z1 = Math.max(z1, zs[k]);
        cx += xs[k] / n;
        cz += zs[k] / n;
        cy += face[k * 3 + 2] / n;
      }
      if (x1 < 0 || z1 < 0 || x0 >= w || z0 >= h) continue;
      // The plane through the face, by Newell's sums: steady however many corners there are.
      let nx = 0;
      let ny = 0;
      let nz = 0;
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n;
        const ay = face[k * 3 + 2];
        const by = face[j * 3 + 2];
        nx += (ay - by) * (zs[k] + zs[j]);
        ny += (zs[k] - zs[j]) * (xs[k] + xs[j]);
        nz += (xs[k] - xs[j]) * (ay + by);
      }
      // Upright, or nearly: a wall by another name.
      if (Math.abs(ny) < 1e-6 || Math.abs(ny) < 0.2 * Math.hypot(nx, nz)) continue;
      for (let z = Math.max(0, Math.floor(z0)); z <= Math.min(h - 1, Math.floor(z1)); z++) {
        for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(w - 1, Math.floor(x1)); x++) {
          const px = x + 0.5;
          const pz = z + 0.5;
          let inside = false;
          for (let k = 0, j = n - 1; k < n; j = k++) {
            if (zs[k] > pz !== zs[j] > pz && px < ((xs[j] - xs[k]) * (pz - zs[k])) / (zs[j] - zs[k]) + xs[k]) inside = !inside;
          }
          if (!inside) continue;
          const height = cy - (nx * (px - cx) + nz * (pz - cz)) / ny - roof.groundM;
          // Where two faces lie over a cell, the upper is the one seen.
          if (height > field[z * w + x]) field[z * w + x] = Math.max(0.5, height);
        }
      }
    }
  }
  return field;
}
