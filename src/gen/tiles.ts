// Map features from OpenFreeMap vector tiles (OpenMapTiles schema). Less
// detailed than raw OpenStreetMap data (no single trees, no building types),
// but served from a CDN that is always there, so it is the dependable source.
import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import type { Bbox } from '../lib/geo';
import { type AreaFeature, type Features, type Grid, LEAF, type LineFeature, S, WATER_FLOWING } from './features';
import { hash2 } from './raster';

const TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
const MAX_TILES = 49;

export interface RawTile {
  z: number;
  x: number;
  y: number;
  data: Uint8Array;
}

function tileRange(bbox: Bbox, zoom: number) {
  const n = 2 ** zoom;
  const tx = (lon: number) => Math.floor(((lon + 180) / 360) * n);
  const ty = (lat: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
  return { x0: tx(bbox.west), x1: tx(bbox.east), y0: ty(bbox.north), y1: ty(bbox.south) };
}

export function pickTileZoom(bbox: Bbox, scale: number): number {
  let zoom = scale <= 2 ? 14 : scale <= 5 ? 13 : 12;
  for (; zoom > 0; zoom--) {
    const r = tileRange(bbox, zoom);
    if ((r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1) <= MAX_TILES) break;
  }
  return zoom;
}

export async function fetchTiles(bbox: Bbox, scale: number, onProgress: (fraction: number) => void = () => {}, signal?: AbortSignal): Promise<RawTile[]> {
  const meta = (await (await fetch(TILEJSON_URL, { signal })).json()) as { tiles?: string[] };
  const template = meta.tiles?.[0];
  if (!template) throw new Error('Map tile server gave no tile address');
  const zoom = pickTileZoom(bbox, scale);
  const r = tileRange(bbox, zoom);
  const jobs: { x: number; y: number }[] = [];
  for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) jobs.push({ x, y });
  const total = jobs.length;
  const tiles: RawTile[] = [];
  const size = 2 ** zoom;
  const worker = async () => {
    for (let job = jobs.pop(); job; job = jobs.pop()) {
      const url = template
        .replace('{z}', String(zoom))
        .replace('{x}', String(((job.x % size) + size) % size))
        .replace('{y}', String(job.y));
      let res = await fetch(url, { signal });
      if (!res.ok && res.status !== 404) res = await fetch(url, { signal });
      // Open ocean has no tile at all.
      if (res.ok) tiles.push({ z: zoom, x: job.x, y: job.y, data: new Uint8Array(await res.arrayBuffer()) });
      else if (res.status !== 404) throw new Error(`Map tile server answered ${res.status}`);
      onProgress((total - jobs.length) / total);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, total) }, worker));
  // Same order every time, whichever download finished first.
  return tiles.sort((a, b) => a.y - b.y || a.x - b.x);
}

const ROAD_WIDTH_M: Record<string, number> = {
  motorway: 11,
  trunk: 10,
  primary: 9,
  secondary: 8,
  tertiary: 7,
  minor: 5,
  service: 3,
  busway: 4,
  bus_guideway: 4,
  raceway: 8,
  track: 3,
};
const PATH_WIDTH_M: Record<string, number> = { pedestrian: 5, footway: 2, cycleway: 2, steps: 2, platform: 3, path: 1.5, bridleway: 2 };
const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);

function landcover(cls: string, subclass: string): number | null {
  switch (cls) {
    case 'wood':
      return S.FOREST;
    case 'grass':
      if (subclass === 'park' || subclass === 'garden') return S.PARK;
      if (subclass === 'meadow' || subclass === 'grassland') return S.MEADOW;
      if (subclass === 'scrub' || subclass === 'heath') return S.SCRUB;
      if (subclass === 'allotments') return S.ORCHARD;
      return S.GRASS;
    case 'farmland':
      return subclass === 'orchard' || subclass === 'vineyard' || subclass === 'plant_nursery' ? S.ORCHARD : S.FARMLAND;
    case 'ice':
      return S.SNOW;
    case 'rock':
      return subclass === 'scree' || subclass === 'shingle' ? S.GRAVEL : S.ROCK;
    case 'sand':
      return S.SAND;
    case 'wetland':
      return S.WETLAND;
  }
  return null;
}

function landuse(cls: string, scale: number): number | null {
  switch (cls) {
    case 'residential':
    case 'commercial':
    case 'retail':
      return scale >= 5 ? S.URBAN : null;
    case 'industrial':
    case 'railway':
    case 'garages':
      return scale >= 5 ? S.URBAN : S.GRAVEL;
    case 'quarry':
      return S.ROCK;
    case 'cemetery':
      return S.GRASS;
    case 'pitch':
      return S.PITCH;
    case 'playground':
      return S.SAND;
  }
  return null;
}

/** Decode tiles into the same feature lists the OpenStreetMap parser produces. */
export function parseTiles(tiles: RawTile[], grid: Grid): Features {
  const { bbox, w, h, scale } = grid;
  const kx = w / (bbox.east - bbox.west);
  const kz = h / (bbox.north - bbox.south);
  const f: Features = { areas: [], lines: [], waterLines: [], bridges: [], barriers: [], buildings: [], trees: [], treeRows: [], coast: [], roadMeters: 0 };
  const widthBlocks = (meters: number) => Math.max(1, Math.round(meters / scale));
  let serial = 0;

  for (const tile of tiles) {
    const n = 2 ** tile.z;
    const vt = new VectorTile(new PbfReader(tile.data));

    /** Geometry of a feature in grid space, or null when it misses the area entirely. */
    const project = (feature: VectorTileFeature): { rings: Float32Array[]; size: number } | null => {
      const extent = feature.extent;
      let x0 = Infinity;
      let z0 = Infinity;
      let x1 = -Infinity;
      let z1 = -Infinity;
      const rings: Float32Array[] = [];
      for (const ring of feature.loadGeometry()) {
        if (ring.length < 2) continue;
        const out = new Float32Array(ring.length * 2);
        for (let i = 0; i < ring.length; i++) {
          const lon = ((tile.x + ring[i].x / extent) / n) * 360 - 180;
          const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (tile.y + ring[i].y / extent)) / n))) * 180) / Math.PI;
          const gx = (lon - bbox.west) * kx;
          const gz = (bbox.north - lat) * kz;
          out[i * 2] = gx;
          out[i * 2 + 1] = gz;
          if (gx < x0) x0 = gx;
          if (gx > x1) x1 = gx;
          if (gz < z0) z0 = gz;
          if (gz > z1) z1 = gz;
        }
        rings.push(out);
      }
      if (rings.length === 0 || x1 < 0 || z1 < 0 || x0 > w || z0 > h) return null;
      return { rings, size: (x1 - x0) * (z1 - z0) };
    };

    const each = (layerName: string, visit: (feature: VectorTileFeature, props: Record<string, string | number | boolean>) => void) => {
      const layer = vt.layers[layerName];
      if (!layer) return;
      for (let i = 0; i < layer.length; i++) {
        const feature = layer.feature(i);
        visit(feature, feature.properties as Record<string, string | number | boolean>);
      }
    };
    /** Without a variant given, one is derived from the feature so that neighbouring fields differ. */
    const area = (feature: VectorTileFeature, cls: number, prio: number, variant?: number) => {
      const g = project(feature);
      if (!g) return;
      const id = feature.id ?? serial++;
      f.areas.push({ cls, variant: variant ?? hash2(id & 0xffff, (id / 65536) & 0xffff, 7) & 0xff, prio, size: g.size, rings: g.rings } satisfies AreaFeature);
    };

    each('landuse', (feature, p) => {
      if (feature.type !== 3) return;
      const cls = landuse(String(p.class), scale);
      if (cls !== null) area(feature, cls, cls === S.PITCH || cls === S.SAND ? 25 : 10);
    });
    each('landcover', (feature, p) => {
      if (feature.type !== 3) return;
      const cls = landcover(String(p.class), String(p.subclass ?? ''));
      if (cls === null) return;
      if (cls === S.FOREST) area(feature, cls, 20, LEAF.ANY);
      else area(feature, cls, cls === S.SAND ? 25 : cls === S.PARK ? 15 : 20);
    });
    each('water', (feature, p) => {
      if (feature.type !== 3 || p.brunnel === 'tunnel') return;
      // Tidal rivers are drawn both as river and as sea; the sea is painted last so the two never patchwork.
      if (p.class === 'ocean') area(feature, S.SEA, 41, 0);
      else area(feature, S.WATER, 40, p.class === 'river' ? WATER_FLOWING : 0);
    });
    each('aeroway', (feature, p) => {
      if (feature.type === 3) {
        area(feature, S.ROAD, 30, 0);
      } else if (feature.type === 2 && (p.class === 'runway' || p.class === 'taxiway')) {
        const g = project(feature);
        if (g) for (const pts of g.rings) f.lines.push({ cls: S.ROAD, width: widthBlocks(p.class === 'runway' ? 45 : 18), pts, bridge: false, variant: 0 });
      }
    });

    each('waterway', (feature, p) => {
      if (feature.type !== 2 || p.brunnel === 'tunnel') return;
      const cls = String(p.class);
      if (scale >= 5 && (cls === 'ditch' || cls === 'drain')) return;
      if (scale >= 10 && cls === 'stream') return;
      const meters = cls === 'river' ? 10 : cls === 'canal' ? 7 : cls === 'stream' ? 2 : 1;
      const g = project(feature);
      if (g) for (const pts of g.rings) f.waterLines.push({ cls: S.WATER, width: widthBlocks(meters), pts, bridge: false, variant: WATER_FLOWING });
    });

    each('transportation', (feature, p) => {
      const cls = String(p.class);
      const subclass = String(p.subclass ?? '');
      if (p.brunnel === 'tunnel' || Number(p.layer ?? 0) < 0) return;
      if (feature.type === 3) {
        if (cls === 'pier') area(feature, S.PIER, 45, 0);
        else if (cls === 'path' || cls === 'minor' || cls === 'service') area(feature, cls === 'path' ? S.PAVING : S.ROAD, 30, 0);
        return;
      }
      if (feature.type !== 2) return;
      let surface: number;
      let meters: number;
      if (cls === 'pier') {
        surface = S.PIER;
        meters = 3;
      } else if (cls === 'rail' || (cls === 'transit' && subclass !== 'tram')) {
        if (scale >= 5 && (cls !== 'rail' || p.service)) return;
        surface = S.RAIL;
        meters = 3.5;
      } else if (cls === 'path') {
        if (scale >= 5) return;
        meters = PATH_WIDTH_M[subclass] ?? 2;
        const trail = subclass === 'path' || subclass === 'bridleway';
        surface = trail || p.surface === 'unpaved' ? S.PATH : S.PAVING;
      } else if (cls === 'track') {
        if (scale >= 5) return;
        surface = S.TRACK;
        meters = 3;
      } else if (ROAD_WIDTH_M[cls] !== undefined) {
        if (scale >= 10 && !MAJOR.has(cls)) return;
        if (scale >= 5 && cls === 'service') return;
        surface = S.ROAD;
        meters = p.ramp ? 6 : ROAD_WIDTH_M[cls];
      } else {
        return;
      }
      const g = project(feature);
      if (!g) return;
      const bridge = p.brunnel === 'bridge';
      for (const pts of g.rings) {
        const line: LineFeature = { cls: surface, width: widthBlocks(meters), pts, bridge, variant: 0 };
        if (surface === S.ROAD) {
          // The tiles do not say where pavements are: wherever houses line a street that is not a through road.
          if (cls === 'minor' || cls === 'tertiary' || cls === 'secondary' || cls === 'primary') line.sidewalk = 1;
          line.marked = line.width >= 7 && !p.ramp;
        }
        (bridge ? f.bridges : f.lines).push(line);
        if (surface === S.ROAD) f.roadMeters += lengthInside(pts, tile, bbox, kx, kz, w, h) * scale;
      }
    });

    if (scale <= 2) {
      each('building', (feature, p) => {
        if (feature.type !== 3 || p.hide_3d) return;
        const g = project(feature);
        if (!g) return;
        // 5 m is what the tiles say when nobody recorded a height; 0 leaves the guess to the builder.
        const stated = Number(p.render_height ?? 5);
        const height = stated === 5 ? 0 : stated - Number(p.render_min_height ?? 0);
        f.buildings.push({ id: feature.id ?? -1 - serial++, rings: g.rings, kind: 'auto', heightM: Math.max(0, height), merge: true });
      });
    }
  }

  f.areas.sort((a, b) => a.prio - b.prio || b.size - a.size);
  f.lines.sort((a, b) => a.width - b.width);
  return f;
}

/**
 * Length of a line inside both the area and its own tile, in cells. Tiles
 * overlap their neighbours by a margin; counting only what lies within the
 * tile proper keeps road length from being counted twice.
 */
function lengthInside(pts: Float32Array, tile: RawTile, bbox: Bbox, kx: number, kz: number, w: number, h: number): number {
  const n = 2 ** tile.z;
  const lonW = (tile.x / n) * 360 - 180;
  const lonE = ((tile.x + 1) / n) * 360 - 180;
  const lat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  const x0 = Math.max(0, (lonW - bbox.west) * kx);
  const x1 = Math.min(w, (lonE - bbox.west) * kx);
  const z0 = Math.max(0, (bbox.north - lat(tile.y)) * kz);
  const z1 = Math.min(h, (bbox.north - lat(tile.y + 1)) * kz);
  let total = 0;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    // Clip the segment to the box (Liang-Barsky) and add what is left of it.
    const dx = pts[i + 2] - pts[i];
    const dz = pts[i + 3] - pts[i + 1];
    let t0 = 0;
    let t1 = 1;
    const edges = [-dx, pts[i] - x0, dx, x1 - pts[i], -dz, pts[i + 1] - z0, dz, z1 - pts[i + 1]];
    for (let e = 0; e < 8 && t0 < t1; e += 2) {
      const p = edges[e];
      const q = edges[e + 1];
      if (p === 0) {
        if (q < 0) t1 = t0;
      } else if (p < 0) {
        t0 = Math.max(t0, q / p);
      } else {
        t1 = Math.min(t1, q / p);
      }
    }
    if (t1 > t0) total += Math.hypot(dx, dz) * (t1 - t0);
  }
  return total;
}
