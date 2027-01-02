// Street furniture that cameras have seen but nobody has mapped: the objects
// Mapillary (https://www.mapillary.com) detects in its street photographs and
// places on the map: benches, street lamps, hydrants, bins, post boxes.
//
// Mapillary hands these out only to holders of an access token, which is free
// but personal. So this source is used only when the person building a world
// gives their own; the token goes to Mapillary and nowhere else.
//
// The address, the layer and the names of things are as Mapillary documents
// them (https://www.mapillary.com/developer/api-documentation). They have not
// been tried against the live service: there was no token to try them with.
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import type { Bbox } from '../lib/geo';
import type { Features, Grid, PropKind } from './features';

/** What a detection stands for in a world. */
export type DetectionKind = PropKind | 'lamp' | 'bench' | 'crossing';

export interface Detection {
  lon: number;
  lat: number;
  kind: DetectionKind;
}

const TILES = 'https://tiles.mapillary.com/maps/vtp/mly_map_feature_point/2';
const TILE_ZOOM = 14;

/** Mapillary's name for a thing, by how it begins, and what is built for it. */
const KIND_OF: [string, DetectionKind][] = [
  ['object--fire-hydrant', 'hydrant'],
  ['object--trash-can', 'bin'],
  ['object--bench', 'bench'],
  ['object--street-light', 'lamp'],
  ['object--bike-rack', 'bike_rack'],
  ['object--mailbox', 'post_box'],
  ['object--traffic-light--general', 'signal'],
  ['object--support--utility-pole', 'pole'],
  ['marking--discrete--crosswalk-zebra', 'crossing'],
];

export function detectionKind(value: string): DetectionKind | null {
  return KIND_OF.find(([prefix]) => value.startsWith(prefix))?.[1] ?? null;
}

/** The detections in one map tile. Any layer will do: the tiles hold one, and its name has changed before. */
export function parseDetections(bytes: Uint8Array, x: number, y: number, bbox: Bbox): Detection[] {
  const n = 2 ** TILE_ZOOM;
  const found: Detection[] = [];
  const tile = new VectorTile(new PbfReader(bytes));
  for (const layer of Object.values(tile.layers)) {
    for (let k = 0; k < layer.length; k++) {
      const feature = layer.feature(k);
      const value = feature.properties.value;
      if (feature.type !== 1 || typeof value !== 'string') continue;
      const kind = detectionKind(value);
      const point = feature.loadGeometry()[0]?.[0];
      if (!kind || !point) continue;
      const lon = ((x + point.x / layer.extent) / n) * 360 - 180;
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + point.y / layer.extent)) / n))) * 180) / Math.PI;
      if (lon < bbox.west || lon > bbox.east || lat < bbox.south || lat > bbox.north) continue;
      found.push({ lon, lat, kind });
    }
  }
  return found;
}

/** Everything Mapillary has detected in an area. Throws when the token is refused, so that the page can say so. */
export async function fetchDetections(bbox: Bbox, token: string, signal?: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<Detection[]> {
  const n = 2 ** TILE_ZOOM;
  const tileX = (lon: number) => Math.floor(((lon + 180) / 360) * n);
  const tileY = (lat: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
  const jobs: Promise<Detection[]>[] = [];
  for (let y = tileY(bbox.north); y <= tileY(bbox.south); y++) {
    for (let x = tileX(bbox.west); x <= tileX(bbox.east); x++) {
      jobs.push(
        (async () => {
          const response = await fetchImpl(`${TILES}/${TILE_ZOOM}/${x}/${y}?access_token=${encodeURIComponent(token)}`, { signal });
          if (response.status === 401 || response.status === 403) throw new Error('Mapillary refused the access token');
          if (!response.ok) return [];
          const bytes = new Uint8Array(await response.arrayBuffer());
          return bytes.length > 0 ? parseDetections(bytes, x, y, bbox) : [];
        })(),
      );
    }
  }
  return (await Promise.all(jobs)).flat();
}

/** How near two things of a kind may stand before they are taken for one, in metres. */
const SAME_M = 10;

/**
 * Add what was detected to what was mapped. A detection near a mapped thing
 * of its kind is that thing seen again, and several detections of one thing
 * (it is seen from every photograph that passes) are one. Returns how many
 * were added.
 */
export function mergeDetections(features: Features, detections: Detection[], grid: Grid): number {
  const { bbox, w, h, scale } = grid;
  const kx = w / (bbox.east - bbox.west);
  const kz = h / (bbox.north - bbox.south);
  const reach = SAME_M / scale;
  const known = new Map<DetectionKind, { x: number; z: number }[]>();
  const of = (kind: DetectionKind) => known.get(kind) ?? known.set(kind, []).get(kind)!;
  for (const prop of features.props ?? []) of(prop.kind).push(prop);
  for (const lamp of features.lamps ?? []) of('lamp').push(lamp);
  for (const bench of features.benches ?? []) of('bench').push(bench);
  for (const crossing of features.crossings ?? []) of('crossing').push(crossing);
  let added = 0;
  for (const found of detections) {
    const x = (found.lon - bbox.west) * kx;
    const z = (bbox.north - found.lat) * kz;
    if (x < 0 || z < 0 || x >= w || z >= h) continue;
    const same = of(found.kind);
    if (same.some((other) => Math.hypot(other.x - x, other.z - z) < reach)) continue;
    same.push({ x, z });
    if (found.kind === 'lamp') (features.lamps ??= []).push({ x, z });
    else if (found.kind === 'bench') (features.benches ??= []).push({ x, z });
    else if (found.kind === 'crossing') (features.crossings ??= []).push({ x, z });
    else (features.props ??= []).push({ kind: found.kind, x, z });
    added++;
  }
  return added;
}
