// What colour the houses of a street are, from photographs taken in it.
//
// Panoramax (https://panoramax.fr) is an open collection of street-level
// photographs, each with where it was taken and which way the camera looked,
// free to use under CC BY-SA 4.0 or the French open licence. From a small
// copy of each picture, the strip of wall above the shop fronts is picked out
// for every building the camera saw, and the building is given the wall
// material nearest to that colour.
//
// It is a rough reading: cameras sit a few metres off where they say, light
// and shade shift colours, and a wall of many colours becomes one. It tells a
// street of red brick from one of pale render, which is what it is for.
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { type Bbox, metersPerDegree } from '../lib/geo';
import type { BuildingFeature, Grid } from './features';
import * as B from './blocks';
import { fillPolygon } from './raster';

/** A photograph to be had: where it was taken and which way its middle looks. */
export interface PhotoRef {
  id: string;
  lon: number;
  lat: number;
  /** Compass bearing of the middle of the picture, in degrees. */
  heading: number;
  /** Taken all round; its small copy is then the quarter straight ahead. */
  pano: boolean;
  /** When it was taken, as the collection writes it: newer is better. */
  taken: string;
}

/** A photograph in hand, small. */
export interface StreetPhoto extends PhotoRef {
  width: number;
  height: number;
  /** Four bytes a pixel. */
  rgba: Uint8Array | Uint8ClampedArray;
}

export type DecodeImage = (bytes: Uint8Array) => Promise<{ width: number; height: number; rgba: Uint8Array | Uint8ClampedArray }>;

const API = 'https://api.panoramax.xyz/api';
const TILE_ZOOM = 15;
/** Photographs to fetch at most: each is some 20 kB. */
export const MOST_PHOTOS = 240;

/** Every photograph taken in an area, from the collection's map tiles. */
export async function findPhotos(bbox: Bbox, signal?: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<PhotoRef[]> {
  const n = 2 ** TILE_ZOOM;
  const tileX = (lon: number) => Math.floor(((lon + 180) / 360) * n);
  const tileY = (lat: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
  const jobs: Promise<PhotoRef[]>[] = [];
  for (let y = tileY(bbox.north); y <= tileY(bbox.south); y++) {
    for (let x = tileX(bbox.west); x <= tileX(bbox.east); x++) {
      jobs.push(
        (async () => {
          const response = await fetchImpl(`${API}/map/${TILE_ZOOM}/${x}/${y}.mvt`, { signal });
          // No photographs there: the collection answers with nothing, or not at all.
          if (!response.ok) return [];
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (bytes.length === 0) return [];
          const layer = new VectorTile(new PbfReader(bytes)).layers.pictures;
          const found: PhotoRef[] = [];
          for (let k = 0; k < (layer?.length ?? 0); k++) {
            const feature = layer.feature(k);
            const point = feature.loadGeometry()[0]?.[0];
            const props = feature.properties as Record<string, string | number>;
            if (!point || typeof props.id !== 'string') continue;
            const lon = ((x + point.x / layer.extent) / n) * 360 - 180;
            const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + point.y / layer.extent)) / n))) * 180) / Math.PI;
            if (lon < bbox.west || lon > bbox.east || lat < bbox.south || lat > bbox.north) continue;
            const heading = Number(props.heading);
            if (!Number.isFinite(heading)) continue;
            found.push({ id: props.id, lon, lat, heading, pano: props.type === 'equirectangular', taken: String(props.ts ?? '') });
          }
          return found;
        })(),
      );
    }
  }
  return (await Promise.all(jobs)).flat();
}

/** A few photographs spread over the area: the newest of every patch of twenty-five metres, thinned out evenly where that is still too many. */
export function pickPhotos(refs: PhotoRef[], most = MOST_PHOTOS): PhotoRef[] {
  if (refs.length === 0) return [];
  const m = metersPerDegree(refs[0].lat);
  const best = new Map<string, PhotoRef>();
  for (const ref of refs) {
    // Looking up the street and down it are two patches: they see different walls.
    const key = `${Math.floor((ref.lon * m.lon) / 25)},${Math.floor((ref.lat * m.lat) / 25)},${Math.floor((((ref.heading % 360) + 360) % 360) / 180)}`;
    const held = best.get(key);
    if (!held || ref.taken > held.taken) best.set(key, ref);
  }
  const chosen = [...best.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  if (chosen.length <= most) return chosen;
  const step = chosen.length / most;
  return Array.from({ length: most }, (_, k) => chosen[Math.floor(k * step)]);
}

/** Photographs of an area, fetched and made small; null where there are none. `decode` turns a JPEG file into pixels. */
export async function fetchPhotos(bbox: Bbox, decode: DecodeImage, signal?: AbortSignal, fetchImpl: typeof fetch = fetch, most = MOST_PHOTOS): Promise<StreetPhoto[] | null> {
  const refs = pickPhotos(await findPhotos(bbox, signal, fetchImpl), most);
  if (refs.length === 0) return null;
  const photos: StreetPhoto[] = [];
  for (let k = 0; k < refs.length; k += 8) {
    const batch = await Promise.all(
      refs.slice(k, k + 8).map(async (ref): Promise<StreetPhoto | null> => {
        try {
          const response = await fetchImpl(`${API}/pictures/${ref.id}/thumb.jpg`, { signal });
          if (!response.ok) return null;
          return { ...ref, ...(await decode(new Uint8Array(await response.arrayBuffer()))) };
        } catch {
          // One picture that will not load or open is no loss.
          return null;
        }
      }),
    );
    for (const photo of batch) if (photo) photos.push(photo);
    if (signal?.aborted) break;
  }
  return photos.length > 0 ? photos : null;
}

/** How far a camera sees a wall well enough, in metres, and how high above the street it is carried. */
const REACH_M = 24;
const CAMERA_M = 2.2;

/**
 * Where in a photograph the walls of which buildings are: for lines of sight
 * fanned across the picture, the first building each meets, and the pixels of
 * its wall above the shop fronts and the parked vans and below the eaves.
 * `owner` says which building stands on each cell of the grid, or -1.
 */
export function sightings(
  photo: PhotoRef & { width: number; height: number },
  owner: Int32Array,
  grid: Grid,
  tallM: (building: number) => number = () => 0,
): { col: number; row: number; building: number }[] {
  const { bbox, w, h, scale } = grid;
  const px = ((photo.lon - bbox.west) * w) / (bbox.east - bbox.west);
  const pz = ((bbox.north - photo.lat) * h) / (bbox.north - bbox.south);
  const spots: { col: number; row: number; building: number }[] = [];
  if (px < 0 || pz < 0 || px >= w || pz >= h || owner[Math.floor(pz) * w + Math.floor(px)] >= 0) return spots;
  // The small copy of an all-round picture is the quarter ahead, even in angle; an ordinary one is taken as a wide lens.
  const across = photo.pano ? 90 : 70;
  const up = photo.pano ? 54 : (across * photo.height) / photo.width;
  for (let column = 0; column < 40; column++) {
    const offset = (column / 39 - 0.5) * across * 0.94;
    const bearing = ((photo.heading + offset) * Math.PI) / 180;
    const dx = Math.sin(bearing);
    const dz = -Math.cos(bearing);
    // Walk out along the line of sight to the first wall.
    let hit = -1;
    let far = 0;
    for (let step = 1; step * 0.5 * scale <= REACH_M; step++) {
      const x = Math.floor(px + dx * step * 0.5);
      const z = Math.floor(pz + dz * step * 0.5);
      if (x < 0 || z < 0 || x >= w || z >= h) break;
      if (owner[z * w + x] >= 0) {
        hit = owner[z * w + x];
        far = step * 0.5 * scale;
        break;
      }
    }
    if (hit < 0 || far < 3) continue;
    const u = photo.pano ? offset / across + 0.5 : 0.5 + Math.tan((offset * Math.PI) / 180) / (2 * Math.tan((across * Math.PI) / 360));
    const col = Math.min(photo.width - 1, Math.max(0, Math.floor(u * photo.width)));
    // Up to a little under the top where the height is known; else no higher than a low house is.
    const known = tallM(hit);
    const highest = known > 0 ? Math.min(8, known - 1.5) : 6;
    for (let wallM = 3.5; wallM <= highest; wallM += 0.5) {
      const rise = (Math.atan((wallM - CAMERA_M) / far) * 180) / Math.PI;
      const v = photo.pano ? 0.5 - rise / up : 0.5 - Math.tan((rise * Math.PI) / 180) / (2 * Math.tan((up * Math.PI) / 360));
      if (v < 0.02 || v > 0.98) continue;
      spots.push({ col, row: Math.floor(v * photo.height), building: hit });
    }
  }
  return spots;
}

/** Which building stands on each cell of the grid, by its place in the list; -1 for none. */
export function ownerGrid(buildings: BuildingFeature[], grid: Grid): Int32Array {
  const owner = new Int32Array(grid.w * grid.h).fill(-1);
  buildings.forEach((f, b) => {
    if (f.part) return;
    fillPolygon(f.rings, grid.w, grid.h, (x0, x1, z) => owner.fill(b, z * grid.w + x0, z * grid.w + x1 + 1));
  });
  return owner;
}

/**
 * Give buildings without a mapped colour the wall nearest to what the
 * photographs show of them. Returns how many were given one.
 */
export function facadeColours(buildings: BuildingFeature[], photos: StreetPhoto[], grid: Grid): number {
  const owner = ownerGrid(buildings, grid);
  const samples: number[][] = buildings.map(() => []);
  const looked: number[] = new Array(buildings.length).fill(0);
  const seenBy: number[] = new Array(buildings.length).fill(0);

  for (const photo of photos) {
    const seen = new Set<number>();
    const taken: number[] = [];
    const from: number[] = [];
    for (const spot of sightings(photo, owner, grid, (b) => buildings[b].heightM || (buildings[b].levels ?? 0) * 3)) {
      const o = (spot.row * photo.width + spot.col) * 4;
      taken.push((photo.rgba[o] << 16) | (photo.rgba[o + 1] << 8) | photo.rgba[o + 2]);
      from.push(spot.building);
      seen.add(spot.building);
    }
    if (taken.length === 0) continue;
    // A dull day and a bright one are brought to the same light before their colours are compared:
    // by the picture as a whole, which the camera set its exposure by, so that a white street stays white.
    const gain = Math.min(1.6, Math.max(0.75, 118 / Math.max(1, exposure(photo))));
    taken.forEach((rgb, k) => {
      const r = Math.min(255, ((rgb >> 16) & 255) * gain);
      const g = Math.min(255, ((rgb >> 8) & 255) * gain);
      const b = Math.min(255, (rgb & 255) * gain);
      looked[from[k]]++;
      // Not wall: the dark of windows and deep shade, and whatever leans to green or blue, which is
      // leaves, sky, glass that mirrors the sky, and shade. Walls are warm or grey.
      const lum = 0.3 * r + 0.59 * g + 0.11 * b;
      if (lum < 50 || lum > 245 || g > r + 3 || b > r + 5) return;
      if (samples[from[k]].length < 600) samples[from[k]].push((r << 16) | (g << 8) | b);
    });
    for (const b of seen) seenBy[b]++;
  }

  let given = 0;
  buildings.forEach((f, b) => {
    const list = samples[b];
    // One glimpse in one picture is as likely the neighbour's wall, and a wall seen mostly through leaves was hardly seen.
    if (f.wall !== undefined || f.part || list.length < 24 || seenBy[b] < 2 || list.length < looked[b] * 0.3) return;
    const middle = (shift: number) => list.map((rgb) => (rgb >> shift) & 255).sort((x, y) => x - y)[list.length >> 1];
    const wall = wallSeen(middle(16), middle(8), middle(0));
    if (wall === undefined) return;
    // An even white is the sky over a low roof; a white wall has windows in it.
    const lights = list.map((rgb) => 0.3 * ((rgb >> 16) & 255) + 0.59 * ((rgb >> 8) & 255) + 0.11 * (rgb & 255)).sort((x, y) => x - y);
    if (wall === B.CALCITE && lights[Math.floor(lights.length * 0.75)] - lights[Math.floor(lights.length * 0.25)] < 10) return;
    f.wall = wall;
    given++;
  });
  return given;
}

/**
 * What a wall of the colour seen is built of. A small photograph does not give
 * a colour to be matched shade for shade: brick in the shade of its own street
 * is a warm grey. What it does tell is which of a few kinds of wall this is,
 * by how warm and how light it reads. Undefined where it tells nothing.
 */
export function wallSeen(r: number, g: number, b: number): number | undefined {
  const lum = 0.3 * r + 0.59 * g + 0.11 * b;
  const warm = r - b;
  // Too dark to tell painted black from brick in deep shade.
  if (lum < 70) return undefined;
  // Grey is what glass, shade and concrete all read as: only a light grey says something, and it says white.
  if (warm < 10) return lum >= 175 ? B.CALCITE : undefined;
  // From yellow (0) to red (1): sandstone and ochre lean one way, brick the other.
  const red = (r - g) / warm;
  if (lum >= 170) return red >= 0.6 ? undefined : warm >= 60 ? B.YELLOW_TERRACOTTA : B.SMOOTH_SANDSTONE;
  if (warm < 14) return undefined;
  if (red < 0.5) return warm >= 40 ? B.YELLOW_TERRACOTTA : lum >= 130 ? B.SMOOTH_SANDSTONE : undefined;
  if (warm >= 34) return lum >= 95 ? B.BRICKS : B.GRANITE;
  return lum >= 95 ? B.BRICKS : B.BROWN_TERRACOTTA;
}

/** How bright a photograph is on the whole: the middle brightness of a few hundred of its pixels. */
function exposure(photo: StreetPhoto): number {
  const lights: number[] = [];
  const step = Math.max(1, Math.floor((photo.width * photo.height) / 400));
  for (let p = 0; p < photo.width * photo.height; p += step) lights.push(0.3 * photo.rgba[p * 4] + 0.59 * photo.rgba[p * 4 + 1] + 0.11 * photo.rgba[p * 4 + 2]);
  lights.sort((a, b) => a - b);
  return lights[lights.length >> 1] ?? 118;
}
