// Turns raw OpenStreetMap elements into drawable features in grid space.
import type { Bbox } from '../lib/geo';
import { lookAt } from './look';
import { treeOfGenus } from './trees';
import { roofBlock, wallBlock } from './palette';
import { hash2 } from './raster';

/** What covers the ground in one column. */
export const S = {
  DEFAULT: 0,
  GRASS: 1,
  MEADOW: 2,
  PARK: 3,
  FOREST: 4,
  SCRUB: 5,
  FARMLAND: 6,
  ORCHARD: 7,
  SAND: 8,
  ROCK: 9,
  GRAVEL: 10,
  SNOW: 11,
  WETLAND: 12,
  WATER: 13,
  SEA: 14,
  URBAN: 15,
  ROAD: 16,
  PAVING: 17,
  PATH: 18,
  TRACK: 19,
  RAIL: 20,
  PITCH: 21,
  PIER: 22,
  BUILDING: 23,
  /** Sealed ground in a town that is neither road nor building: yards, forecourts, squares. */
  YARD: 24,
  /** Bare earth, sand or stones with little growing on it. */
  BARE: 25,
} as const;

export const LEAF = { ANY: 0, NEEDLE: 1, BROAD: 2, MIXED: 3 } as const;
/** Variant bit on WATER cells: the water is a river or stream, not a lake. */
export const WATER_FLOWING = 1;

export interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  tags?: Record<string, string>;
  lat?: number;
  lon?: number;
  geometry?: ({ lat: number; lon: number } | null)[];
  members?: { type: string; role: string; geometry?: ({ lat: number; lon: number } | null)[] }[];
}

export interface AreaFeature {
  cls: number;
  variant: number;
  prio: number;
  size: number;
  rings: Float32Array[];
  /** A car park: bays are painted on it. */
  parking?: boolean;
  /** What is played on a pitch (soccer, tennis, basketball), or 'playground', or 'graves' for a cemetery. */
  sport?: string;
}

export interface LineFeature {
  cls: number;
  /** Width in blocks. */
  width: number;
  pts: Float32Array;
  bridge: boolean;
  /** For roads and paths a PAVED value; for water, WATER_FLOWING. */
  variant: number;
  /** Pavements beside a road: 2 where mapped, 1 wherever houses stand along it, 0 or absent for none. */
  sidewalk?: number;
  /** Wide enough, and of a kind, to have a line painted down its middle. */
  marked?: boolean;
  /** How a bridge is built, where mapped. */
  structure?: BridgeStructure;
  /** The name of the street, where it has one. */
  name?: string;
}

export type BridgeStructure = 'arch' | 'truss' | 'suspension' | 'cable-stayed';

/** What a road or path is surfaced with. MARKING is added on cells that carry white paint. */
export const PAVED = { ASPHALT: 0, CONCRETE: 1, SETT: 2, COBBLE: 3, GRAVEL: 4, SIDEWALK: 5, CYCLE: 6, MARKING: 64 } as const;

/** 'auto' means the source does not say; the kind is then guessed from size and height. */
export type BuildingKind =
  'house' | 'apartments' | 'commercial' | 'industrial' | 'civic' | 'religious' | 'monument' | 'station' | 'barn' | 'greenhouse' | 'small' | 'roof' | 'generic' | 'auto';

/** Roof forms, as OpenStreetMap's roof:shape names them. */
export const ROOF = {
  FLAT: 0,
  GABLED: 1,
  HIPPED: 2,
  PYRAMIDAL: 3,
  DOME: 4,
  ONION: 5,
  SKILLION: 6,
  ROUND: 7,
  MANSARD: 8,
  GAMBREL: 9,
  HALF_HIPPED: 10,
} as const;

export interface BuildingFeature {
  id: number;
  rings: Float32Array[];
  kind: BuildingKind;
  /** Height in metres from the ground to the very top, roof included; 0 when the source does not say. */
  heightM: number;
  /** Storeys below the roof; 0 when the source does not say. */
  levels?: number;
  /** Where the body starts above the ground: a part resting on others or bridging a gap. */
  minHeightM?: number;
  /** A ROOF value; undefined when the source does not say. */
  roofShape?: number;
  /** Height of the roof alone, in metres; 0 or undefined when unknown. */
  roofHeightM?: number;
  /** The name on the building, its house number, and what it is used as (a shop, a school), where mapped. */
  name?: string;
  houseNumber?: string;
  use?: string;
  /** The ridge runs across the short side instead of along the long one. */
  roofAcross?: boolean;
  /** Compass bearing the roof faces (the way a skillion roof drains). */
  roofDirection?: number;
  /** Block ids for the walls and the roof, where the source gives a colour or a material. */
  wall?: number;
  roof?: number;
  /**
   * One piece of a building mapped in three dimensions (a tower, a nave, a
   * setback). Parts replace the outline of the building they stand in.
   */
  part?: boolean;
  /** Further pieces of the same building, where the source delivers it cut up (at the edges of map tiles). */
  pieces?: Float32Array[][];
  /** Traced from aerial imagery rather than mapped by hand: only used where nothing is mapped. */
  traced?: boolean;
  /**
   * Set when a feature is not one building but every building of one height in
   * a map tile. Touching cells of equal height are then joined into buildings.
   */
  merge?: boolean;
}

/** Something that fences ground off: a hedge, a wall, a fence, a town wall. */
export interface BarrierFeature {
  kind: 'hedge' | 'stone' | 'brick' | 'fence' | 'bars' | 'town';
  heightM: number;
  pts: Float32Array;
}

export type PropKind =
  | 'hydrant'
  | 'bin'
  | 'bollard'
  | 'post_box'
  | 'bike_rack'
  | 'fountain'
  | 'flagpole'
  | 'bus_stop'
  | 'signal'
  | 'pole'
  | 'pylon'
  | 'station'
  | 'memorial'
  | 'picnic'
  | 'board'
  | 'swing'
  | 'slide';

export interface PropFeature {
  kind: PropKind;
  x: number;
  z: number;
  name?: string;
}

export interface PoiFeature {
  x: number;
  z: number;
  /** What it is, in the map's own word: bakery, restaurant, bank. */
  use: string;
  name?: string;
}

const PROP_OF: [string, string, PropKind][] = [
  ['emergency', 'fire_hydrant', 'hydrant'],
  ['amenity', 'waste_basket', 'bin'],
  ['barrier', 'bollard', 'bollard'],
  ['amenity', 'post_box', 'post_box'],
  ['amenity', 'bicycle_parking', 'bike_rack'],
  ['amenity', 'fountain', 'fountain'],
  ['man_made', 'flagpole', 'flagpole'],
  ['highway', 'bus_stop', 'bus_stop'],
  ['highway', 'traffic_signals', 'signal'],
  ['power', 'pole', 'pole'],
  ['power', 'tower', 'pylon'],
  ['railway', 'station', 'station'],
  ['railway', 'halt', 'station'],
  ['railway', 'tram_stop', 'bus_stop'],
  ['historic', 'memorial', 'memorial'],
  ['historic', 'monument', 'memorial'],
  ['leisure', 'picnic_table', 'picnic'],
  ['tourism', 'information', 'board'],
  ['playground', 'swing', 'swing'],
  ['playground', 'slide', 'slide'],
];
/** Amenities that are a place with a front to the street, like a shop. */
const FRONTED = new Set([
  'restaurant',
  'cafe',
  'bar',
  'pub',
  'fast_food',
  'bank',
  'pharmacy',
  'post_office',
  'ice_cream',
  'biergarten',
  'cinema',
  'theatre',
  'library',
  'fuel',
  'doctors',
  'dentist',
]);

export interface Features {
  areas: AreaFeature[];
  lines: LineFeature[];
  waterLines: LineFeature[];
  bridges: LineFeature[];
  barriers: BarrierFeature[];
  buildings: BuildingFeature[];
  /** Mapped single trees: leaf type, and where mapped their kind (a trees.TREE value) and height in metres. */
  trees: { x: number; z: number; leaf: number; kind?: number; heightM?: number }[];
  treeRows: Float32Array[];
  /** Outlines of whole bridges, where mapped: what lies inside is deck even between the carriageways. */
  bridgeAreas?: { rings: Float32Array[]; structure?: BridgeStructure }[];
  /** Places where people cross a road on painted stripes. */
  crossings?: { x: number; z: number }[];
  lamps?: { x: number; z: number }[];
  /** Mapped doors of buildings. */
  entrances?: { x: number; z: number }[];
  /** Things that stand in the street or the park, one to a spot. */
  props?: PropFeature[];
  /** Shops, restaurants and other places with a name and a front. */
  pois?: PoiFeature[];
  /** House numbers that are mapped on their own rather than on a building. */
  addresses?: { x: number; z: number; number: string }[];
  /** Overhead power lines, support to support. */
  wires?: { pts: Float32Array; high: boolean }[];
  /** Railway platforms, as outlines or as lines along the edge. */
  platforms?: { rings: Float32Array[]; closed: boolean; name?: string }[];
  /** `facing` is the compass bearing people on the bench look, when mapped. */
  benches?: { x: number; z: number; facing?: number }[];
  coast: Float32Array[];
  roadMeters: number;
}

export interface Grid {
  bbox: Bbox;
  w: number;
  h: number;
  scale: number;
}

/** Carriageway widths in metres where neither a width nor a number of lanes is mapped. */
const ROAD_WIDTH_M: Record<string, number> = {
  motorway: 11,
  trunk: 10,
  primary: 9,
  secondary: 8,
  tertiary: 7,
  unclassified: 5,
  residential: 5,
  living_street: 4,
  road: 5,
  motorway_link: 6,
  trunk_link: 6,
  primary_link: 6,
  secondary_link: 5,
  tertiary_link: 5,
  service: 3,
  busway: 4,
  raceway: 8,
  pedestrian: 5,
  footway: 2,
  cycleway: 2,
  steps: 2,
  path: 1.5,
  bridleway: 2,
  track: 3,
};
/** Streets that as a rule have pavements where houses line them. */
const WALKED = new Set(['primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'road']);
const SETT = new Set(['sett', 'paving_stones', 'paved', 'bricks', 'brick']);
const COBBLE = new Set(['cobblestone', 'unhewn_cobblestone', 'pebblestone']);
const GRAVEL = new Set(['gravel', 'fine_gravel', 'compacted']);
const FOOT_ROADS = new Set(['pedestrian', 'footway', 'cycleway', 'steps']);
const TRAIL_ROADS = new Set(['path', 'bridleway']);
const UNPAVED = new Set(['unpaved', 'ground', 'dirt', 'earth', 'grass', 'gravel', 'fine_gravel', 'compacted', 'sand', 'mud', 'woodchips']);

const HOUSE = new Set(['house', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'cabin', 'farm', 'residential', 'static_caravan', 'houseboat']);
const APARTMENTS = new Set(['apartments', 'dormitory', 'hotel']);
const COMMERCIAL = new Set(['commercial', 'office', 'retail', 'supermarket']);
const INDUSTRIAL = new Set(['industrial', 'warehouse', 'manufacture', 'hangar']);
const BARN = new Set(['barn', 'farm_auxiliary', 'stable', 'cowshed', 'sty', 'slurry_tank', 'silo']);
const RELIGIOUS = new Set(['church', 'cathedral', 'chapel', 'mosque', 'temple', 'synagogue', 'shrine', 'monastery', 'basilica', 'religious', 'convent', 'presbytery']);
const MONUMENT = new Set([
  'castle',
  'fort',
  'fortress',
  'city_gate',
  'gatehouse',
  'tower',
  'bell_tower',
  'ruins',
  'palace',
  'triumphal_arch',
  'monument',
  'lighthouse',
  'windmill',
  'water_tower',
]);
const STATION = new Set(['train_station', 'transportation']);
const CIVIC = new Set([
  'school',
  'university',
  'college',
  'hospital',
  'public',
  'civic',
  'government',
  'kindergarten',
  'stadium',
  'museum',
  'theatre',
  'library',
  'townhall',
  'fire_station',
]);
const SMALL = new Set(['garage', 'garages', 'shed', 'hut', 'kiosk', 'carport', 'service', 'toilets', 'bunker', 'transformer_tower']);
const STONE_HISTORIC = new Set(['castle', 'fort', 'city_gate', 'tower', 'monument', 'ruins', 'church', 'monastery', 'citywalls', 'palace', 'cathedral']);
const STONE_TOWERS = new Set(['bell_tower', 'defensive', 'watchtower', 'minaret', 'observation', 'lighthouse']);

/** OpenStreetMap's and Overture's names for roof forms. */
export const ROOF_SHAPES: Record<string, number> = {
  flat: ROOF.FLAT,
  gabled: ROOF.GABLED,
  saltbox: ROOF.GABLED,
  double_saltbox: ROOF.GABLED,
  crosspitched: ROOF.GABLED,
  quadruple_saltbox: ROOF.HIPPED,
  hipped: ROOF.HIPPED,
  side_hipped: ROOF.HIPPED,
  pyramidal: ROOF.PYRAMIDAL,
  cone: ROOF.PYRAMIDAL,
  conical: ROOF.PYRAMIDAL,
  dome: ROOF.DOME,
  onion: ROOF.ONION,
  skillion: ROOF.SKILLION,
  lean_to: ROOF.SKILLION,
  round: ROOF.ROUND,
  mansard: ROOF.MANSARD,
  gambrel: ROOF.GAMBREL,
  'half-hipped': ROOF.HALF_HIPPED,
  half_hipped: ROOF.HALF_HIPPED,
  'side_half-hipped': ROOF.HALF_HIPPED,
};

const COMPASS: Record<string, number> = {
  N: 0,
  NNE: 22.5,
  NE: 45,
  ENE: 67.5,
  E: 90,
  ESE: 112.5,
  SE: 135,
  SSE: 157.5,
  S: 180,
  SSW: 202.5,
  SW: 225,
  WSW: 247.5,
  W: 270,
  WNW: 292.5,
  NW: 315,
  NNW: 337.5,
};

/** A length tag in metres: "12", "12.5 m", "40 ft" and 12'6" all occur. */
export function parseLength(value: string | undefined): number {
  if (!value) return 0;
  const feet = /^\s*(\d+(?:\.\d+)?)\s*(?:'|ft|feet)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in)?)?\s*$/.exec(value);
  if (feet) return parseFloat(feet[1]) * 0.3048 + (feet[2] ? parseFloat(feet[2]) * 0.0254 : 0);
  const n = parseFloat(value.replace(',', '.'));
  return n > 0 && n < 1000 ? n : 0;
}

function leafOf(tags: Record<string, string>): number {
  const t = tags.leaf_type;
  if (t === 'needleleaved') return LEAF.NEEDLE;
  if (t === 'broadleaved') return LEAF.BROAD;
  if (t === 'mixed') return LEAF.MIXED;
  return LEAF.ANY;
}

function classifyArea(tags: Record<string, string>, id: number, scale: number): { cls: number; variant: number; prio: number } | null {
  const v = hash2(id & 0xffff, id >>> 16, 7) & 0xff;
  const natural = tags.natural;
  if (natural) {
    if (natural === 'water') {
      const flowing = tags.water === 'river' || tags.water === 'stream' || tags.water === 'canal';
      return { cls: S.WATER, variant: flowing ? WATER_FLOWING : 0, prio: 40 };
    }
    if (natural === 'wood') return { cls: S.FOREST, variant: leafOf(tags), prio: 20 };
    if (natural === 'scrub' || natural === 'heath') return { cls: S.SCRUB, variant: v, prio: 20 };
    if (natural === 'grassland' || natural === 'fell' || natural === 'tundra') return { cls: S.MEADOW, variant: v, prio: 20 };
    if (natural === 'wetland') return { cls: S.WETLAND, variant: v, prio: 20 };
    if (natural === 'beach' || natural === 'sand' || natural === 'dune') return { cls: S.SAND, variant: v, prio: 25 };
    if (natural === 'bare_rock') return { cls: S.ROCK, variant: v, prio: 20 };
    if (natural === 'scree' || natural === 'shingle') return { cls: S.GRAVEL, variant: v, prio: 20 };
    if (natural === 'glacier') return { cls: S.SNOW, variant: v, prio: 20 };
  }
  const landuse = tags.landuse;
  if (landuse) {
    switch (landuse) {
      case 'forest':
        return { cls: S.FOREST, variant: leafOf(tags), prio: 20 };
      case 'farmland':
      case 'farm':
        return { cls: S.FARMLAND, variant: v, prio: 10 };
      case 'meadow':
        return { cls: S.MEADOW, variant: v, prio: 10 };
      case 'grass':
      case 'village_green':
      case 'recreation_ground':
      case 'cemetery':
      case 'greenfield':
        return { cls: S.GRASS, variant: v, prio: 10 };
      case 'orchard':
      case 'vineyard':
      case 'plant_nursery':
      case 'allotments':
        return { cls: S.ORCHARD, variant: v, prio: 10 };
      case 'quarry':
        return { cls: S.ROCK, variant: v, prio: 10 };
      case 'industrial':
      case 'railway':
      case 'construction':
      case 'brownfield':
      case 'landfill':
      case 'farmyard':
        return scale >= 5 ? { cls: S.URBAN, variant: v, prio: 10 } : { cls: S.GRAVEL, variant: v, prio: 10 };
      case 'residential':
      case 'commercial':
      case 'retail':
        return scale >= 5 ? { cls: S.URBAN, variant: v, prio: 10 } : null;
      case 'basin':
      case 'reservoir':
        return { cls: S.WATER, variant: 0, prio: 40 };
    }
  }
  const leisure = tags.leisure;
  if (leisure) {
    if (leisure === 'park' || leisure === 'garden' || leisure === 'dog_park' || leisure === 'common') return { cls: S.PARK, variant: v, prio: 15 };
    if (leisure === 'golf_course') return { cls: S.GRASS, variant: v, prio: 15 };
    if (leisure === 'pitch') return { cls: S.PITCH, variant: v, prio: 25 };
    if (leisure === 'playground') return { cls: S.SAND, variant: v, prio: 25 };
    if (leisure === 'swimming_pool') return { cls: S.WATER, variant: 0, prio: 40 };
  }
  if (tags.amenity === 'grave_yard') return { cls: S.GRASS, variant: v, prio: 10 };
  if (tags.waterway === 'riverbank' || tags.waterway === 'dock') return { cls: S.WATER, variant: WATER_FLOWING, prio: 40 };
  if (tags.amenity === 'parking' && tags.parking !== 'underground' && tags.parking !== 'multi-storey') return { cls: S.ROAD, variant: 0, prio: 30 };
  if (tags.aeroway === 'apron') return { cls: S.ROAD, variant: 0, prio: 30 };
  if (tags.highway && (tags.area === 'yes' || tags.highway === 'pedestrian') && ROAD_WIDTH_M[tags.highway] !== undefined) {
    return { cls: FOOT_ROADS.has(tags.highway) ? S.PAVING : S.ROAD, variant: 0, prio: 30 };
  }
  if (tags.man_made === 'pier') return { cls: S.PIER, variant: 0, prio: 45 };
  return null;
}

export function kindOfBuilding(value: string, tags: Record<string, string>): BuildingKind {
  if (RELIGIOUS.has(value) || tags.amenity === 'place_of_worship') return 'religious';
  if (MONUMENT.has(value) || STONE_HISTORIC.has(tags.historic ?? '') || STONE_TOWERS.has(tags['tower:type'] ?? '')) return 'monument';
  if (STATION.has(value) || (tags.railway === 'station' && value !== 'roof')) return 'station';
  if (HOUSE.has(value)) return 'house';
  if (APARTMENTS.has(value)) return 'apartments';
  if (COMMERCIAL.has(value)) return 'commercial';
  if (INDUSTRIAL.has(value)) return 'industrial';
  if (BARN.has(value)) return 'barn';
  if (CIVIC.has(value)) return 'civic';
  if (SMALL.has(value)) return 'small';
  if (value === 'greenhouse') return 'greenhouse';
  if (value === 'roof') return 'roof';
  return 'generic';
}

/** What the tags say about a building's size and roof; everything untagged stays open. */
function buildingShape(tags: Record<string, string>): Omit<BuildingFeature, 'id' | 'rings' | 'kind' | 'part' | 'merge'> {
  const levels = parseFloat(tags['building:levels'] ?? '');
  const minLevel = parseFloat(tags['building:min_level'] ?? '');
  const roofLevels = parseFloat(tags['roof:levels'] ?? '');
  const direction = tags['roof:direction'];
  const bearing = direction === undefined ? NaN : (COMPASS[direction.toUpperCase()] ?? parseFloat(direction));
  return {
    heightM: parseLength(tags.height ?? tags['building:height']),
    levels: levels > 0 && levels < 200 ? levels : 0,
    minHeightM: parseLength(tags.min_height) || (minLevel > 0 && minLevel < 200 ? minLevel * 3 : 0),
    roofShape: ROOF_SHAPES[tags['roof:shape'] ?? ''],
    roofHeightM: parseLength(tags['roof:height']) || (roofLevels > 0 && roofLevels < 10 ? roofLevels * 3 : 0),
    roofAcross: tags['roof:orientation'] === 'across',
    roofDirection: Number.isFinite(bearing) ? bearing : undefined,
    wall: wallBlock(tags['building:colour'] ?? tags['building:facade:colour'], tags['building:material'] ?? tags['building:facade:material'] ?? tags['building:cladding']),
    roof: roofBlock(tags['roof:colour'], tags['roof:material']),
    name: tags.name,
    houseNumber: tags['addr:housenumber'],
    use: tags.shop ?? (FRONTED.has(tags.amenity ?? '') ? tags.amenity : undefined) ?? (tags.tourism === 'hotel' ? 'hotel' : undefined),
  };
}

function bridgeStructure(tags: Record<string, string>): BridgeStructure | undefined {
  const structure = tags['bridge:structure'] ?? '';
  if (structure === 'arch' || structure === 'truss' || structure === 'suspension' || structure === 'cable-stayed') return structure;
  if (structure === 'simple-suspension') return 'suspension';
  return undefined;
}

function isSkipped(tags: Record<string, string>): boolean {
  if (tags.tunnel && tags.tunnel !== 'no') return true;
  if (tags.covered === 'yes' || tags.indoor === 'yes') return true;
  const layer = parseInt(tags.layer ?? '0', 10);
  if (layer < 0) return true;
  if (tags.location === 'underground') return true;
  return false;
}

export function parseOsm(elements: OsmElement[], grid: Grid): Features {
  const { bbox, w, h, scale } = grid;
  const kx = w / (bbox.east - bbox.west);
  const kz = h / (bbox.north - bbox.south);
  const project = (geom: ({ lat: number; lon: number } | null)[] | undefined): Float32Array | null => {
    if (!geom || geom.length < 2) return null;
    const out = new Float32Array(geom.length * 2);
    let n = 0;
    for (const p of geom) {
      if (!p) continue;
      out[n++] = (p.lon - bbox.west) * kx;
      out[n++] = (bbox.north - p.lat) * kz;
    }
    return n === out.length ? out : out.slice(0, n);
  };
  const ringSize = (rings: Float32Array[]) => {
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    for (const r of rings) {
      for (let i = 0; i < r.length; i += 2) {
        if (r[i] < x0) x0 = r[i];
        if (r[i] > x1) x1 = r[i];
        if (r[i + 1] < z0) z0 = r[i + 1];
        if (r[i + 1] > z1) z1 = r[i + 1];
      }
    }
    return (x1 - x0) * (z1 - z0);
  };

  const f: Features = {
    areas: [],
    lines: [],
    waterLines: [],
    bridges: [],
    barriers: [],
    buildings: [],
    trees: [],
    treeRows: [],
    bridgeAreas: [],
    crossings: [],
    lamps: [],
    benches: [],
    entrances: [],
    props: [],
    pois: [],
    addresses: [],
    wires: [],
    platforms: [],
    coast: [],
    roadMeters: 0,
  };
  const widthBlocks = (meters: number) => Math.max(1, Math.round(meters / scale));
  const redCycleways = ['north sea', 'central europe', 'nordic'].includes(lookAt((bbox.south + bbox.north) / 2, (bbox.west + bbox.east) / 2, 0).name);

  for (const el of elements) {
    const tags = el.tags;
    if (!tags) continue;

    if (el.type === 'node') {
      if (el.lon === undefined || el.lat === undefined) continue;
      const x = (el.lon - bbox.west) * kx;
      const z = (bbox.north - el.lat) * kz;
      const prop = PROP_OF.find(([key, value]) => tags[key] === value);
      if (prop) f.props!.push({ kind: prop[2], x, z, name: tags.name });
      if (tags.natural === 'tree') {
        const kind = treeOfGenus(tags.genus, tags.species);
        f.trees.push({ x, z, leaf: leafOf(tags), kind: kind < 0 ? undefined : kind, heightM: parseLength(tags.height) || undefined });
      } else if (tags.highway === 'street_lamp') {
        f.lamps!.push({ x, z });
      } else if (tags.highway === 'crossing') {
        const kind = tags.crossing ?? '';
        const paint = tags['crossing:markings'] ?? '';
        if ((paint !== '' && paint !== 'no') || kind === 'zebra' || kind === 'marked' || kind === 'uncontrolled' || kind === 'traffic_signals') f.crossings!.push({ x, z });
      } else if (tags.shop || FRONTED.has(tags.amenity ?? '')) {
        f.pois!.push({ x, z, use: tags.shop ?? tags.amenity, name: tags.name });
      } else if (tags['addr:housenumber'] && !tags.entrance) {
        f.addresses!.push({ x, z, number: tags['addr:housenumber'] });
      } else if (tags.entrance && tags.entrance !== 'no' && tags.entrance !== 'emergency' && tags.entrance !== 'exit') {
        f.entrances!.push({ x, z });
      } else if (tags.amenity === 'bench') {
        const facing = tags.direction === undefined ? NaN : (COMPASS[tags.direction.toUpperCase()] ?? parseFloat(tags.direction));
        f.benches!.push({ x, z, facing: Number.isFinite(facing) ? facing : undefined });
      }
      continue;
    }

    let rings: Float32Array[] = [];
    let closed = false;
    if (el.type === 'way') {
      const pts = project(el.geometry);
      if (!pts || pts.length < 4) continue;
      rings = [pts];
      closed = pts.length >= 8 && pts[0] === pts[pts.length - 2] && pts[1] === pts[pts.length - 1];
    } else {
      if (tags.type !== 'multipolygon') continue;
      for (const m of el.members ?? []) {
        if (m.type !== 'way') continue;
        const pts = project(m.geometry);
        if (pts && pts.length >= 4) rings.push(pts);
      }
      if (rings.length === 0) continue;
      closed = true;
    }

    // --- Lines -----------------------------------------------------------
    if (el.type === 'way') {
      const pts = rings[0];
      if (tags.natural === 'coastline') {
        f.coast.push(pts);
        continue;
      }
      if (tags.natural === 'tree_row') {
        f.treeRows.push(pts);
        continue;
      }
      const highway = tags.highway;
      if (highway && ROAD_WIDTH_M[highway] !== undefined && !(closed && tags.area === 'yes')) {
        if (isSkipped(tags)) continue;
        let meters = ROAD_WIDTH_M[highway];
        const tagged = parseFloat(tags.width ?? '');
        const lanes = parseFloat(tags.lanes ?? '');
        if (tagged > 0 && tagged < 60) meters = tagged;
        else if (lanes > 0 && lanes < 12) meters = Math.max(3, lanes * 3.3);
        let cls: number = S.ROAD;
        const surface = tags.surface ?? '';
        if (highway === 'track') cls = S.TRACK;
        else if (TRAIL_ROADS.has(highway)) cls = S.PATH;
        else if (FOOT_ROADS.has(highway)) cls = UNPAVED.has(surface) ? S.PATH : S.PAVING;
        const paved =
          surface === 'concrete' || surface.startsWith('concrete:')
            ? PAVED.CONCRETE
            : SETT.has(surface)
              ? PAVED.SETT
              : COBBLE.has(surface)
                ? PAVED.COBBLE
                : GRAVEL.has(surface) || UNPAVED.has(surface)
                  ? PAVED.GRAVEL
                  : PAVED.ASPHALT;
        const line: LineFeature = { cls, width: widthBlocks(meters), pts, bridge: !!tags.bridge && tags.bridge !== 'no', variant: cls === S.ROAD || cls === S.PAVING ? paved : 0 };
        // Cycle paths are red where that is the custom.
        if (highway === 'cycleway' && paved === PAVED.ASPHALT && cls === S.PAVING && redCycleways) line.variant = PAVED.CYCLE;
        if (cls === S.ROAD) {
          const sidewalk = tags.sidewalk ?? tags['sidewalk:both'] ?? '';
          if (sidewalk === 'both' || sidewalk === 'left' || sidewalk === 'right' || sidewalk === 'yes') line.sidewalk = 2;
          else if (sidewalk === '' && WALKED.has(highway)) line.sidewalk = 1;
          line.marked = line.width >= 7 && paved === PAVED.ASPHALT && highway !== 'pedestrian' && highway !== 'living_street';
        }
        if (tags.name) line.name = tags.name;
        if (line.bridge) line.structure = bridgeStructure(tags);
        (line.bridge ? f.bridges : f.lines).push(line);
        // Streets people walk down count as roads; footpaths, cycle paths and steps do not.
        if (cls === S.ROAD || highway === 'pedestrian') f.roadMeters += clippedLength(pts, w, h) * scale;
        continue;
      }
      const railway = tags.railway;
      if (railway === 'rail' || railway === 'light_rail' || railway === 'narrow_gauge' || railway === 'subway') {
        if (isSkipped(tags) || (tags.service === 'siding' && scale >= 5)) continue;
        const line: LineFeature = { cls: S.RAIL, width: widthBlocks(3.5), pts, bridge: !!tags.bridge && tags.bridge !== 'no', variant: 0 };
        if (line.bridge) line.structure = bridgeStructure(tags);
        (line.bridge ? f.bridges : f.lines).push(line);
        continue;
      }
      if (tags.aeroway === 'runway' || tags.aeroway === 'taxiway') {
        const tagged = parseFloat(tags.width ?? '');
        const meters = tagged > 0 && tagged < 100 ? tagged : tags.aeroway === 'runway' ? 45 : 18;
        f.lines.push({ cls: S.ROAD, width: widthBlocks(meters), pts, bridge: false, variant: 0 });
        continue;
      }
      const waterway = tags.waterway;
      if (waterway === 'river' || waterway === 'canal' || waterway === 'stream' || waterway === 'ditch' || waterway === 'drain') {
        if (isSkipped(tags)) continue;
        if (scale >= 5 && (waterway === 'ditch' || waterway === 'drain')) continue;
        const tagged = parseFloat(tags.width ?? '');
        const base = waterway === 'river' ? 10 : waterway === 'canal' ? 7 : waterway === 'stream' ? 2 : 1;
        const meters = tagged > 0 && tagged < 500 ? tagged : base;
        f.waterLines.push({ cls: S.WATER, width: widthBlocks(meters), pts, bridge: false, variant: WATER_FLOWING });
        continue;
      }
      if (tags.power === 'line' || tags.power === 'minor_line') {
        f.wires!.push({ pts, high: tags.power === 'line' });
        continue;
      }
      if ((tags.railway === 'platform' || tags.public_transport === 'platform') && !tags.building && !isSkipped(tags)) {
        f.platforms!.push({ rings: [pts], closed, name: tags.name ?? tags.ref });
        continue;
      }
      const barrier = tags.barrier;
      if (barrier && !tags.building && !isSkipped(tags)) {
        const material = tags.material ?? tags['wall:material'] ?? '';
        const fence = tags.fence_type ?? '';
        let kind: BarrierFeature['kind'] | null = null;
        if (barrier === 'hedge') kind = 'hedge';
        else if (barrier === 'city_wall') kind = 'town';
        else if (barrier === 'wall' || barrier === 'retaining_wall') kind = material === 'brick' || tags.wall === 'brick' ? 'brick' : 'stone';
        else if (barrier === 'guard_rail') kind = 'bars';
        else if (barrier === 'fence')
          kind = /wood|split_rail|pole|paling|roundpole|slatted/.test(fence) ? 'fence' : /metal|railing|bars|chain|wire|net|electric|panel/.test(fence) ? 'bars' : 'fence';
        if (kind) {
          f.barriers.push({ kind, heightM: parseLength(tags.height), pts });
          // A closed fence around a park, say, is still also the park.
          if (!closed) continue;
        }
      }
      if (tags.man_made === 'pier' && !closed) {
        f.lines.push({ cls: S.PIER, width: widthBlocks(3), pts, bridge: false, variant: 0 });
        continue;
      }
    }

    if (!closed) continue;

    // --- Areas -----------------------------------------------------------
    if (tags.man_made === 'bridge') {
      f.bridgeAreas!.push({ rings, structure: bridgeStructure(tags) });
      continue;
    }
    const part = tags['building:part'];
    if (part && part !== 'no') {
      if (tags.location === 'underground') continue;
      f.buildings.push({ id: el.id, rings, kind: part === 'yes' ? 'auto' : kindOfBuilding(part, tags), ...buildingShape(tags), part: true });
      continue;
    }
    if (tags.building && tags.building !== 'no') {
      if (isSkipped(tags)) continue;
      f.buildings.push({ id: el.id, rings, kind: kindOfBuilding(tags.building, tags), ...buildingShape(tags) });
      continue;
    }
    const c = classifyArea(tags, el.id, scale);
    if (c) {
      const sport =
        tags.leisure === 'pitch'
          ? (tags.sport ?? 'pitch')
          : tags.leisure === 'playground'
            ? 'playground'
            : tags.landuse === 'cemetery' || tags.amenity === 'grave_yard'
              ? 'graves'
              : undefined;
      f.areas.push({ ...c, rings, size: ringSize(rings), parking: tags.amenity === 'parking' || undefined, sport });
    }
  }

  // Low priority first, big before small, so detail ends up on top.
  f.areas.sort((a, b) => a.prio - b.prio || b.size - a.size);
  // Narrow ways first so a main road is not cut by the footpath crossing it.
  f.lines.sort((a, b) => a.width - b.width);
  return f;
}

/** Length of the part of a polyline that lies inside the grid, in cells. */
function clippedLength(pts: Float32Array, w: number, h: number): number {
  let total = 0;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const mx = (pts[i] + pts[i + 2]) / 2;
    const mz = (pts[i + 1] + pts[i + 3]) / 2;
    if (mx >= 0 && mz >= 0 && mx < w && mz < h) total += Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]);
  }
  return total;
}
