// Buildings from Overture Maps: OpenStreetMap's buildings joined with
// footprints traced from aerial imagery (Microsoft, Google, Esri) and with
// heights from several sources. It fills two gaps: places where few buildings
// are mapped by hand, and buildings whose height nobody has tagged. The data
// is one large archive of map tiles on a CDN, read a few byte ranges at a time.
import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { PMTiles } from 'pmtiles';
import type { Bbox } from '../lib/geo';
import { type BuildingFeature, type BuildingKind, type Grid, kindOfBuilding, parseLength, type PoiFeature, ROOF_SHAPES } from './features';
import { roofBlock, wallBlock } from './palette';
import type { RawTile } from './tiles';

const CATALOG_URL = 'https://stac.overturemaps.org/catalog.json';
/**
 * Where the archive has been served from. Overture has moved it before (the
 * second address answered until the end of 2026 and now says "gone"), so each
 * is tried in turn.
 */
const ARCHIVE_URLS = [
  (release: string, theme: string) => `https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/${release}/${theme}.pmtiles`,
  (release: string, theme: string) => `https://tiles.overturemaps.org/${release}/${theme}.pmtiles`,
];
/** Used when the list of releases cannot be read. Old releases are taken down after a while, so the list is asked first. */
const KNOWN_RELEASE = '2026-12-16.0';
const MAX_TILES = 16;

let release: Promise<string> | null = null;

/** The newest release, e.g. "2026-12-16.0". */
export function latestRelease(signal?: AbortSignal): Promise<string> {
  release ??= (async () => {
    try {
      const catalog = (await (await fetch(CATALOG_URL, { signal })).json()) as { latest?: unknown; links?: { rel?: string; href?: string }[] };
      if (typeof catalog.latest === 'string' && /^\d{4}-\d{2}-\d{2}\.\d+$/.test(catalog.latest)) return catalog.latest;
      const names = (catalog.links ?? []).flatMap((link) => (link.rel === 'child' ? (/\/(\d{4}-\d{2}-\d{2}\.\d+)\//.exec(link.href ?? '')?.[1] ?? []) : []));
      return names.sort().pop() ?? KNOWN_RELEASE;
    } catch {
      release = null;
      return KNOWN_RELEASE;
    }
  })();
  return release;
}

/** The tiles of the buildings archive that cover the area, unpacked. */
export async function fetchOverture(
  bbox: Bbox,
  onProgress: (fraction: number) => void = () => {},
  signal?: AbortSignal,
  theme: 'buildings' | 'places' = 'buildings',
): Promise<RawTile[]> {
  const version = await latestRelease(signal);
  let archive: PMTiles | null = null;
  let header: Awaited<ReturnType<PMTiles['getHeader']>> | null = null;
  let failure: unknown;
  for (const address of ARCHIVE_URLS) {
    try {
      const candidate = new PMTiles(address(version, theme));
      header = await candidate.getHeader();
      archive = candidate;
      break;
    } catch (err) {
      if (signal?.aborted) throw err;
      failure = err;
    }
  }
  if (!archive || !header) throw failure instanceof Error ? failure : new Error('Overture buildings are not reachable');
  const zoom = header.maxZoom;
  const range = (z: number) => {
    const n = 2 ** z;
    const tx = (lon: number) => Math.floor(((lon + 180) / 360) * n);
    const ty = (lat: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
    return { x0: tx(bbox.west), x1: tx(bbox.east), y0: ty(bbox.north), y1: ty(bbox.south) };
  };
  const r = range(zoom);
  // Buildings are only complete in the deepest tiles; an area too large for those gets none.
  if ((r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1) > MAX_TILES) return [];
  const jobs: { x: number; y: number }[] = [];
  for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) jobs.push({ x, y });
  const total = jobs.length;
  const size = 2 ** zoom;
  const tiles: RawTile[] = [];
  const worker = async () => {
    for (let job = jobs.pop(); job; job = jobs.pop()) {
      const tile = await archive!.getZxy(zoom, ((job.x % size) + size) % size, job.y, signal);
      if (tile?.data) tiles.push({ z: zoom, x: job.x, y: job.y, data: new Uint8Array(tile.data) });
      onProgress((total - jobs.length) / total);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, total) }, worker));
  return tiles.sort((a, b) => a.y - b.y || a.x - b.x);
}

type Props = Record<string, string | number | boolean | undefined>;

const SUBTYPES: Record<string, BuildingKind> = {
  religious: 'religious',
  agricultural: 'barn',
  industrial: 'industrial',
  commercial: 'commercial',
  education: 'civic',
  medical: 'civic',
  civic: 'civic',
  entertainment: 'civic',
  transportation: 'station',
  outbuilding: 'small',
};

const number = (value: unknown): number => (typeof value === 'number' && value > 0 && value < 2000 ? value : typeof value === 'string' ? parseLength(value) : 0);
const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/** A whole number out of an id like "84773711-ab70-4622-8c2f-ab06ee31c91d", to seed a building's looks. */
function serial(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

function featureOf(p: Props, id: string, rings: Float32Array[], part: boolean): BuildingFeature {
  const cls = text(p.class);
  let kind: BuildingKind = cls ? kindOfBuilding(cls, {}) : 'auto';
  if (kind === 'generic' || kind === 'auto') kind = SUBTYPES[text(p.subtype) ?? ''] ?? (part || !cls ? 'auto' : kind);
  const direction = typeof p.roof_direction === 'number' ? p.roof_direction : undefined;
  return {
    id: serial(id),
    rings,
    kind,
    heightM: number(p.height),
    levels: number(p.num_floors),
    minHeightM: number(p.min_height) || number(p.min_floor) * 3,
    roofShape: ROOF_SHAPES[text(p.roof_shape) ?? ''],
    roofHeightM: number(p.roof_height),
    roofAcross: p.roof_orientation === 'across',
    roofDirection: direction,
    wall: wallBlock(text(p.facade_color), text(p.facade_material)),
    roof: roofBlock(text(p.roof_color), text(p.roof_material)),
    part,
    traced: p['@geometry_source'] !== undefined && p['@geometry_source'] !== 'OpenStreetMap',
  };
}

/**
 * Decode building tiles into building features in grid space. A building near
 * a tile edge is in both tiles; one cut by the edge is in pieces, which are
 * handed on together.
 */
export function parseOverture(tiles: RawTile[], grid: Grid): BuildingFeature[] {
  const { bbox, w, h } = grid;
  const kx = w / (bbox.east - bbox.west);
  const kz = h / (bbox.north - bbox.south);
  interface Found {
    whole: BuildingFeature | null;
    pieces: BuildingFeature[];
  }
  const found = new Map<string, Found>();

  for (const tile of tiles) {
    const n = 2 ** tile.z;
    const vt = new VectorTile(new PbfReader(tile.data));
    for (const layerName of ['building', 'building_part']) {
      const layer = vt.layers[layerName];
      if (!layer) continue;
      for (let i = 0; i < layer.length; i++) {
        const feature: VectorTileFeature = layer.feature(i);
        if (feature.type !== 3) continue;
        const p = feature.properties as Props;
        if (p.is_underground === true) continue;
        const extent = feature.extent;
        // Tiles carry a margin of 1/64 of their width; a shape reaching its rim was cut there.
        const lo = -extent / 64 + 1;
        const hi = extent + extent / 64 - 1;
        let cut = false;
        let x0 = Infinity;
        let z0 = Infinity;
        let x1 = -Infinity;
        let z1 = -Infinity;
        const rings: Float32Array[] = [];
        for (const ring of feature.loadGeometry()) {
          if (ring.length < 4) continue;
          const out = new Float32Array(ring.length * 2);
          for (let k = 0; k < ring.length; k++) {
            const { x, y } = ring[k];
            if (x <= lo || y <= lo || x >= hi || y >= hi) cut = true;
            const lon = ((tile.x + x / extent) / n) * 360 - 180;
            const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (tile.y + y / extent)) / n))) * 180) / Math.PI;
            const gx = (lon - bbox.west) * kx;
            const gz = (bbox.north - lat) * kz;
            out[k * 2] = gx;
            out[k * 2 + 1] = gz;
            if (gx < x0) x0 = gx;
            if (gx > x1) x1 = gx;
            if (gz < z0) z0 = gz;
            if (gz > z1) z1 = gz;
          }
          rings.push(out);
        }
        if (rings.length === 0 || x1 < 0 || z1 < 0 || x0 > w || z0 > h) continue;
        const id = `${layerName}:${text(p.id) ?? `${tile.x}/${tile.y}/${i}`}`;
        let entry = found.get(id);
        if (!entry) found.set(id, (entry = { whole: null, pieces: [] }));
        if (entry.whole) continue;
        const building = featureOf(p, id, rings, layerName === 'building_part');
        if (cut) entry.pieces.push(building);
        else entry.whole = building;
      }
    }
  }

  const buildings: BuildingFeature[] = [];
  for (const entry of found.values()) {
    if (entry.whole) {
      buildings.push(entry.whole);
    } else if (entry.pieces.length > 0) {
      const [first, ...rest] = entry.pieces;
      buildings.push({ ...first, pieces: rest.map((piece) => piece.rings) });
    }
  }
  return buildings;
}

/**
 * Whether a map with so few shops on so much ground is likely missing most of
 * them, so that Overture's places (a large download in a city) are worth
 * asking for. A dozen to the square kilometre is what a quiet suburb has.
 */
export function wantsPlaces(shops: number, squareKm: number): boolean {
  return shops < 12 * squareKm;
}

/**
 * Shops, restaurants and other places with a name, from Overture's places:
 * business listings of Meta, Microsoft and others. Only those it is fairly
 * sure of and that are not known to be closed.
 */
export function parsePlaces(tiles: RawTile[], grid: Grid): PoiFeature[] {
  const { bbox, w, h } = grid;
  const kx = w / (bbox.east - bbox.west);
  const kz = h / (bbox.north - bbox.south);
  const found = new Map<string, PoiFeature>();
  for (const tile of tiles) {
    const n = 2 ** tile.z;
    const layer = new VectorTile(new PbfReader(tile.data)).layers.place;
    if (!layer) continue;
    for (let i = 0; i < layer.length; i++) {
      const feature = layer.feature(i);
      if (feature.type !== 1) continue;
      const p = feature.properties as Props;
      const name = text(p['@name']);
      const use = text(p.basic_category);
      if (!name || !use || !(typeof p.confidence === 'number' && p.confidence >= 0.8) || p.operating_status === 'permanently_closed' || p.operating_status === 'temporarily_closed')
        continue;
      const point = feature.loadGeometry()[0]?.[0];
      if (!point) continue;
      const lon = ((tile.x + point.x / feature.extent) / n) * 360 - 180;
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (tile.y + point.y / feature.extent)) / n))) * 180) / Math.PI;
      const x = (lon - bbox.west) * kx;
      const z = (bbox.north - lat) * kz;
      if (x < 0 || z < 0 || x >= w || z >= h) continue;
      found.set(text(p.id) ?? `${tile.x}/${tile.y}/${i}`, { x, z, use, name });
    }
  }
  return [...found.values()];
}
