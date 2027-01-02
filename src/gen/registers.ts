// Every tree of a city, one by one: the registers that parks departments keep
// of the trees they look after, with what each tree is and often how tall.
// Six cities publish theirs in a way a web page may ask by area:
//
//   Berlin     Baumbestand Berlin, dl-de/zero-2-0
//   Hamburg    Straßenbaumkataster, Freie und Hansestadt Hamburg, BUKEA, dl-de/by-2-0
//   Vienna     Baumkataster, Stadt Wien, data.wien.gv.at, CC BY 4.0
//   Paris      Les arbres, Ville de Paris, ODbL
//   Amsterdam  Bomen, Gemeente Amsterdam
//   New York   Forestry Tree Points, NYC Parks, NYC Open Data
//
// Elsewhere trees stand where the map and the canopy survey put them, and
// their kind is the map's, where it says, or what grows in the region.
import type { Bbox } from '../lib/geo';
import type { Features, Grid } from './features';
import { fromDutchGrid } from './roofs3d';
import { treeOfGenus } from './trees';

/** One tree of a register. */
export interface RegisterTree {
  lon: number;
  lat: number;
  /** Its botanical name, genus first: "Tilia cordata". */
  name: string;
  heightM?: number;
}

type Json = Record<string, unknown>;
interface GeoFeature {
  properties?: Json | null;
  geometry?: { type: string; coordinates: unknown } | null;
}

interface Register {
  city: string;
  /** Whose data it is, as it is to be named. */
  credit: string;
  bounds: Bbox;
  /** The addresses to ask for an area; the answers are read as one. */
  urls: (b: Bbox) => string[];
  /** The trees in one answer. */
  read: (answer: unknown) => RegisterTree[];
  /** Times to ask again when the service fails: some fail every other time. */
  retries?: number;
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const number = (value: unknown) => {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? parseFloat(value.replace(',', '.')) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
/** The middle of a range given in words: "6-10 m", "c. 9 tot 12 m." */
const middle = (value: unknown) => {
  const found = text(value).match(/\d+(?:[.,]\d+)?/g);
  if (!found) return undefined;
  const numbers = found.map((n) => parseFloat(n.replace(',', '.')));
  return numbers.length >= 2 ? (numbers[0] + numbers[1]) / 2 : numbers[0];
};
/** The first point of a geometry, whatever it is wrapped in. */
function point(geometry: GeoFeature['geometry']): [number, number] | null {
  let at: unknown = geometry?.coordinates;
  while (Array.isArray(at) && Array.isArray(at[0])) at = at[0];
  return Array.isArray(at) && typeof at[0] === 'number' && typeof at[1] === 'number' ? [at[0], at[1]] : null;
}
/** Trees from a list of map features; `pick` reads name and height from the attributes of one. */
const fromFeatures = (pick: (p: Json) => { name: string; heightM?: number }) => (answer: unknown) => {
  const out: RegisterTree[] = [];
  for (const feature of ((answer as { features?: GeoFeature[] })?.features ?? []) as GeoFeature[]) {
    const at = point(feature.geometry);
    if (!at) continue;
    out.push({ lon: at[0], lat: at[1], ...pick(feature.properties ?? {}) });
  }
  return out;
};
const box = (b: Bbox) => `${b.west.toFixed(6)},${b.south.toFixed(6)},${b.east.toFixed(6)},${b.north.toFixed(6)}`;
const CRS84 = 'urn:ogc:def:crs:OGC:1.3:CRS84';

export const REGISTERS: Register[] = [
  {
    city: 'Berlin',
    credit: 'Baumbestand Berlin',
    bounds: { west: 13.08, south: 52.33, east: 13.77, north: 52.68 },
    urls: (b) =>
      ['strassenbaeume', 'anlagenbaeume'].map(
        (layer) =>
          `https://gdi.berlin.de/services/wfs/baumbestand?service=WFS&version=2.0.0&request=GetFeature&typeNames=baumbestand:${layer}&srsName=EPSG:4326&outputFormat=application/json&bbox=${box(b)},${CRS84}`,
      ),
    read: fromFeatures((p) => ({ name: text(p.art_bot) || text(p.gattung), heightM: number(p.baumhoehe) })),
  },
  {
    city: 'Hamburg',
    credit: 'Freie und Hansestadt Hamburg, BUKEA',
    bounds: { west: 9.72, south: 53.39, east: 10.33, north: 53.75 },
    urls: (b) => [
      `https://geodienste.hamburg.de/HH_WFS_Strassenbaumkataster?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=de.hh.up:strassenbaumkataster&SRSNAME=EPSG:4326&OUTPUTFORMAT=application/geo%2Bjson&BBOX=${box(b)},${CRS84}`,
    ],
    read: fromFeatures((p) => ({ name: text(p.art_latein) || text(p.gattung_latein) })),
  },
  {
    city: 'Vienna',
    credit: 'Stadt Wien, data.wien.gv.at',
    bounds: { west: 16.18, south: 48.11, east: 16.58, north: 48.33 },
    urls: (b) => [
      `https://data.wien.gv.at/daten/geo?service=WFS&request=GetFeature&version=1.1.0&typeName=ogdwien:BAUMKATOGD&srsName=EPSG:4326&outputFormat=json&bbox=${box(b)},EPSG:4326`,
    ],
    // "Celtis australis (Südlicher Zürgelbaum)", "6-10 m"
    read: fromFeatures((p) => ({ name: text(p.GATTUNG_ART).replace(/\s*\(.*$/, ''), heightM: middle(p.BAUMHOEHE_TXT) })),
    retries: 4,
  },
  {
    city: 'Paris',
    credit: 'Ville de Paris',
    bounds: { west: 2.22, south: 48.81, east: 2.47, north: 48.91 },
    urls: (b) => [
      `https://opendata.paris.fr/api/explore/v2.1/catalog/datasets/les-arbres/exports/geojson?where=${encodeURIComponent(`in_bbox(geo_point_2d,${b.south.toFixed(6)},${b.west.toFixed(6)},${b.north.toFixed(6)},${b.east.toFixed(6)})`)}&select=genre,espece,hauteurenm,geo_point_2d&limit=-1`,
    ],
    read: fromFeatures((p) => ({ name: `${text(p.genre)} ${text(p.espece)}`.trim(), heightM: number(p.hauteurenm) })),
  },
  {
    city: 'Amsterdam',
    credit: 'Gemeente Amsterdam',
    bounds: { west: 4.72, south: 52.27, east: 5.08, north: 52.44 },
    urls: (b) => [
      `https://api.data.amsterdam.nl/v1/wfs/bomen/?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=stamgegevens&OUTPUTFORMAT=geojson&BBOX=${box(b)},urn:ogc:def:crs:OGC::CRS84`,
    ],
    // "c. 9 tot 12 m."; places in the Dutch national grid.
    read: (answer) =>
      fromFeatures((p) => ({ name: text(p.soortnaam), heightM: middle(p.boomhoogteklasse_actueel) }))(answer).map((tree) =>
        tree.lon > 1000 ? { ...tree, ...fromDutchGrid(tree.lon, tree.lat) } : tree,
      ),
  },
  {
    city: 'New York',
    credit: 'NYC Parks, NYC Open Data',
    bounds: { west: -74.27, south: 40.49, east: -73.69, north: 40.92 },
    urls: (b) => [
      `https://data.cityofnewyork.us/resource/hn5i-inap.json?$where=${encodeURIComponent(`within_box(location,${b.north.toFixed(6)},${b.west.toFixed(6)},${b.south.toFixed(6)},${b.east.toFixed(6)})`)}&$select=genusspecies,location&$limit=50000`,
    ],
    // "Quercus phellos - willow oak"
    read: (answer) => {
      const out: RegisterTree[] = [];
      for (const row of Array.isArray(answer) ? (answer as Json[]) : []) {
        const at = point(row.location as GeoFeature['geometry']);
        if (at) out.push({ lon: at[0], lat: at[1], name: text(row.genusspecies).replace(/\s+-\s.*$/, '') });
      }
      return out;
    },
  },
];

/** The register that covers an area, if any does: the area must lie in the city. */
export function registerFor(bbox: Bbox): Register | null {
  return REGISTERS.find((r) => bbox.west >= r.bounds.west && bbox.east <= r.bounds.east && bbox.south >= r.bounds.south && bbox.north <= r.bounds.north) ?? null;
}

/** The trees a city has on its books for an area; null outside the cities that publish them. */
export async function fetchRegisterTrees(bbox: Bbox, signal?: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<{ trees: RegisterTree[]; credit: string } | null> {
  const register = registerFor(bbox);
  if (!register) return null;
  const ask = async (url: string): Promise<RegisterTree[]> => {
    for (let attempt = 0; ; attempt++) {
      const response = await fetchImpl(url, { signal });
      if (response.ok) return register.read(await response.json());
      if (attempt >= (register.retries ?? 0)) throw new Error(`${register.city} tree register ${response.status}`);
    }
  };
  const trees: RegisterTree[] = [];
  for (const list of await Promise.all(register.urls(bbox).map(ask))) {
    for (const tree of list) {
      // Services differ on whether east or north comes first; in a city's own area there is no mistaking them.
      const swapped = !(tree.lon >= register.bounds.west && tree.lon <= register.bounds.east) && tree.lat >= register.bounds.west && tree.lat <= register.bounds.east;
      const lon = swapped ? tree.lat : tree.lon;
      const lat = swapped ? tree.lon : tree.lat;
      if (lon >= bbox.west && lon <= bbox.east && lat >= bbox.south && lat <= bbox.north) trees.push({ ...tree, lon, lat });
    }
  }
  return { trees, credit: register.credit };
}

/**
 * Put the register's trees among the mapped ones. A mapped tree within three
 * metres is the same tree, and learns its kind and height from the register
 * where the map did not say; the rest are new. Returns how many trees now
 * have their kind or their place from the register.
 */
export function mergeRegisterTrees(features: Features, trees: RegisterTree[], grid: Grid): number {
  const { bbox, w, h, scale } = grid;
  const kx = w / (bbox.east - bbox.west);
  const kz = h / (bbox.north - bbox.south);
  const reach = 3 / scale;
  // Mapped trees by cell of that size, to find a neighbour without looking at them all.
  const cell = Math.max(1, Math.ceil(reach));
  const key = (x: number, z: number) => Math.floor(z / cell) * 65536 + Math.floor(x / cell);
  const near = new Map<number, number[]>();
  const note = (index: number) => {
    const k = key(features.trees[index].x, features.trees[index].z);
    (near.get(k) ?? near.set(k, []).get(k)!).push(index);
  };
  features.trees.forEach((_, index) => note(index));
  let used = 0;
  for (const tree of trees) {
    const x = (tree.lon - bbox.west) * kx;
    const z = (bbox.north - tree.lat) * kz;
    if (x < 0 || z < 0 || x >= w || z >= h) continue;
    const kind = treeOfGenus(tree.name, undefined);
    // Tall as a tree may be, and no taller: registers have their slips.
    const heightM = tree.heightM !== undefined && tree.heightM >= 2 && tree.heightM <= 60 ? tree.heightM : undefined;
    let same = -1;
    for (let dz = -1; dz <= 1 && same < 0; dz++) {
      for (let dx = -1; dx <= 1 && same < 0; dx++) {
        for (const index of near.get(key(x + dx * cell, z + dz * cell)) ?? []) {
          if (Math.hypot(features.trees[index].x - x, features.trees[index].z - z) <= reach) {
            same = index;
            break;
          }
        }
      }
    }
    if (same >= 0) {
      const mapped = features.trees[same];
      if (mapped.kind === undefined && kind >= 0) {
        mapped.kind = kind;
        used++;
      }
      mapped.heightM ??= heightM;
      continue;
    }
    features.trees.push({ x, z, leaf: 0, kind: kind < 0 ? undefined : kind, heightM });
    note(features.trees.length - 1);
    used++;
  }
  return used;
}
