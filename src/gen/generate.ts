// The whole pipeline from map data to a zipped world folder. Runs in a web
// worker in the app and directly under Node in tests and tooling.
import { encode as encodePng } from 'fast-png';
import { strToU8, zipSync, type Zippable } from 'fflate';
import { type Bbox, expandBbox, gridSize, type Scale } from '../lib/geo';
import { assemble } from './assemble';
import { assignBiomes } from './biome';
import { decorateFacades } from './facade';
import { growBanks, layGardens } from './garden';
import { furnishInteriors } from './interior';
import { BLOCKS, WATER } from './blocks';
import { placeBuildings, placeDoors, tallestBuilding } from './buildings';
import { VERSION_NAME } from './chunk';
import { type OsmElement, parseOsm, S } from './features';
import type { GeoGrid, Landcover } from './landcover';
import { buildLevelDat } from './level';
import { lookAt } from './look';
import type { Num } from './nbt';
import { parseOverture, parsePlaces } from './overture';
import { NO_WATER, WorldModel } from './model';
import { furnishStreets } from './street';
import { buildBridges, layRails, levelPiers, parkCarts, placeStreetFurniture, raiseBarriers } from './structures';
import { applyCanopy, applyHeights, applyLandcover, despike, fillDefaultSurface, fitVertical, levelRoads, paintSurface, shapeWater, smooth } from './terrain';
import { parseTiles, type RawTile } from './tiles';
import { plantTrees, scatterDecor } from './vegetation';

export interface GenerateOptions {
  bbox: Bbox;
  scale: Scale;
  name: string;
  gameMode: 'creative' | 'survival';
  /**
   * Blocks of surrounding land to build beyond the area on every side. All
   * inputs but the OpenStreetMap elements must then cover the area grown by
   * that much (see geo.expandBbox).
   */
  ring?: number;
}

export interface GenerateInputs {
  /** Elevation in metres per grid cell, row by row from the north-west corner. */
  elevation: Float32Array;
  /** The elevation comes from laser surveys of a metre or two and needs little smoothing. */
  fineElevation?: boolean;
  /** OpenStreetMap elements, the detailed source; null when they could not be loaded. */
  osm: OsmElement[] | null;
  /** Map tiles, used when there are no OpenStreetMap elements. */
  tiles?: RawTile[] | null;
  /** Overture Maps building tiles: buildings nobody mapped by hand, and heights nobody tagged. */
  overture?: RawTile[] | null;
  /** Land cover from satellite images: trees, sealed ground, fields where the map says nothing. */
  landcover?: Landcover | null;
  /** Overture's places tiles: shops and the like, used where the map has none nearby. */
  places?: RawTile[] | null;
  /** Tree heights measured from above, in metres: where each tree stands and how tall it is. */
  canopy?: GeoGrid | null;
}

/** Where the buildings, roads and land cover came from. */
export type MapSource = 'osm' | 'tiles' | 'none';

export interface WorldStats {
  /** Size of the chosen area; the world is larger by `ring` blocks on every side. */
  widthBlocks: number;
  heightBlocks: number;
  ring: number;
  /** What the world covers, surroundings included. */
  area: Bbox;
  chunks: number;
  buildings: number;
  trees: number;
  /** Street names, house numbers and shop names that can be read in the world. */
  signs: number;
  cars: number;
  shops: number;
  roadKm: number;
  minElevation: number;
  maxElevation: number;
  /** Metres of real height per block; larger than the scale when heights had to be squeezed. */
  verticalMetersPerBlock: number;
  hasMapData: boolean;
  mapSource: MapSource;
  spawn: { x: number; y: number; z: number };
}

export interface GenerateResult {
  zip: Uint8Array;
  fileName: string;
  folderName: string;
  preview: { width: number; height: number; rgba: Uint8ClampedArray };
  stats: WorldStats;
  /** A few known blocks in world coordinates, for checking the world in the real game. */
  probes: { x: number; y: number; z: number; block?: string; entity?: string }[];
}

export type ProgressFn = (stage: string, fraction: number) => void;

/** A folder name every operating system accepts. */
export function safeFolderName(name: string): string {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 _.-]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^\.+|[. ]+$/g, '')
    .slice(0, 48);
  return cleaned || 'Real World';
}

export function generateWorld(opts: GenerateOptions, inputs: GenerateInputs, progress: ProgressFn = () => {}): GenerateResult {
  const { scale } = opts;
  const ring = opts.ring ?? 0;
  // Everything below works on the area with its surroundings; `opts.bbox` is only the part the map was asked about in full.
  const bbox = ring > 0 ? expandBbox(opts.bbox, ring * scale) : opts.bbox;
  const { w, h } = gridSize(bbox, scale);
  if (inputs.elevation.length !== w * h) throw new Error('Elevation grid does not match the selected area');
  const latitude = (bbox.south + bbox.north) / 2;

  progress('Shaping the terrain', 0);
  const m = new WorldModel(w, h, scale);
  m.elev.set(inputs.elevation);
  despike(m.elev, w, h, scale);
  // Coarse data is stretched over many cells and steps where its own cells meet: blur that away. Fine data keeps its banks and cuttings.
  if (inputs.fineElevation) smooth(m.elev, w, h, 1, 1);
  else smooth(m.elev, w, h, scale === 1 ? 3 : scale === 2 ? 2 : 1, 2);

  // How houses and yards look here; mountain villages go by the height of the land.
  let heightSum = 0;
  for (let i = 0; i < m.n; i += 97) heightSum += m.elev[i];
  m.look = lookAt(latitude, (bbox.west + bbox.east) / 2, heightSum / Math.ceil(m.n / 97));

  const grid = { bbox, w, h, scale };
  const mapSource: MapSource = inputs.osm ? 'osm' : inputs.tiles ? 'tiles' : 'none';
  const features = inputs.osm ? parseOsm(inputs.osm, grid) : inputs.tiles ? parseTiles(inputs.tiles, grid) : parseOsm([], grid);
  if (ring > 0) {
    m.core = {
      x0: Math.round(((opts.bbox.west - bbox.west) / (bbox.east - bbox.west)) * w),
      x1: Math.round(((opts.bbox.east - bbox.west) / (bbox.east - bbox.west)) * w),
      z0: Math.round(((bbox.north - opts.bbox.north) / (bbox.north - bbox.south)) * h),
      z1: Math.round(((bbox.north - opts.bbox.south) / (bbox.north - bbox.south)) * h),
    };
    if (inputs.osm && inputs.tiles) {
      // The detailed map was asked about the area only. Round it, roads, water and land use come from the map tiles.
      const around = parseTiles(inputs.tiles, grid);
      const beyond = (pts: Float32Array) => pts[0] < m.core.x0 || pts[0] >= m.core.x1 || pts[1] < m.core.z0 || pts[1] >= m.core.z1;
      features.areas = [...around.areas, ...features.areas].sort((a, b) => a.prio - b.prio || b.size - a.size);
      features.lines = [...around.lines.filter((l) => beyond(l.pts)), ...features.lines].sort((a, b) => a.width - b.width);
      features.waterLines.push(...around.waterLines.filter((l) => beyond(l.pts)));
      features.bridges.push(...around.bridges.filter((l) => beyond(l.pts)));
    }
  }
  // Overture's buildings stand in for the coarse ones of the map tiles, and beside OpenStreetMap's they fill gaps.
  let known = scale <= 2 && inputs.overture ? parseOverture(inputs.overture, grid) : [];
  if (!inputs.osm && known.length > 0) {
    features.buildings = known;
    known = [];
  }
  paintSurface(m, features, known.length > 0 ? [...features.buildings, ...known] : features.buildings);
  if (inputs.landcover) applyLandcover(m, inputs.landcover, grid, latitude);
  if (inputs.canopy && scale <= 2) applyCanopy(m, inputs.canopy, grid);
  const fit = fitVertical(m, scale <= 2 ? Math.max(tallestBuilding(features.buildings, scale), tallestBuilding(known, scale)) : 0);
  applyHeights(m, fit);
  levelRoads(m, features.lines, fit);
  shapeWater(m, fit);
  levelPiers(m);
  fillDefaultSurface(m, latitude);
  assignBiomes(m, latitude);

  progress('Raising buildings', 0.1);
  const buildings = scale <= 2 ? placeBuildings(m, features.buildings, known) : 0;
  buildBridges(m, features.bridges, features.bridgeAreas);
  placeDoors(m, features.entrances);

  progress('Planting trees', 0.16);
  scatterDecor(m);
  raiseBarriers(m, features.barriers);
  placeStreetFurniture(m, features.lines, features.lamps ?? [], features.benches ?? []);
  const street = furnishStreets(m, features, inputs.places ? parsePlaces(inputs.places, grid) : []);
  furnishInteriors(m);
  layGardens(m);
  growBanks(m);
  decorateFacades(m);
  layRails(m, features.lines);
  parkCarts(
    m,
    (features.props ?? []).filter((p) => p.kind === 'station'),
  );
  const trees = plantTrees(m, features, latitude);

  const assembled = assemble(m, (done, total) => progress('Placing blocks', 0.2 + 0.7 * (done / total)));

  progress('Packing the world', 0.92);
  const spawn = pickSpawn(m, assembled.topY);
  const folderName = safeFolderName(opts.name);
  const preview = renderPreview(m, assembled.topY, assembled.topId);

  const world: Zippable = {
    'level.dat': buildLevelDat({
      name: opts.name.trim() || folderName,
      gameType: opts.gameMode === 'creative' ? 1 : 0,
      spawn,
      spawnAngle: spawn.angle,
      lastPlayedMs: Date.now(),
    }),
    'icon.png': renderIcon(preview),
    'README.txt': strToU8(readme(opts, w, h)),
    region: Object.fromEntries(assembled.regions.map((r) => [r.name, r.data])),
    ...(assembled.entityRegions.length > 0 ? { entities: Object.fromEntries(assembled.entityRegions.map((r) => [r.name, r.data])) } : {}),
  };
  // Chunks are already compressed, but region files pad each one to 4 KiB;
  // a fast deflate pass squeezes that padding back out of the download.
  const zip = zipSync({ [folderName]: world }, { level: 1 });

  const probes: GenerateResult['probes'] = [];
  for (const [fx, fz] of [
    [0.5, 0.5],
    [0.1, 0.1],
    [0.9, 0.15],
    [0.2, 0.85],
    [0.8, 0.8],
    [0.35, 0.6],
    [0.65, 0.4],
  ]) {
    const x = Math.min(w - 1, Math.floor(w * fx));
    const z = Math.min(h - 1, Math.floor(h * fz));
    const i = z * w + x;
    probes.push({ x: m.originX + x, y: assembled.topY[i], z: m.originZ + z, block: BLOCKS[assembled.topId[i]].name });
    probes.push({ x: m.originX + x, y: -64, z: m.originZ + z, block: 'minecraft:bedrock' });
  }
  // One roof stair and one roof slab, with the state that matters, when the world has pitched roofs.
  for (const [suffix, key] of [
    ['_stairs', 'facing'],
    ['_slab', 'type'],
  ]) {
    const i = assembled.topId.findIndex((id, cell) => m.bld[cell] !== 0 && BLOCKS[id].name.endsWith(suffix));
    if (i < 0) continue;
    const block = BLOCKS[assembled.topId[i]];
    probes.push({ x: m.originX + (i % w), y: assembled.topY[i], z: m.originZ + ((i / w) | 0), block: `${block.name}[${key}=${block.props?.[key]}]` });
  }
  // One entity of each kind, to check that the game takes them.
  const kinds = new Set<string>();
  for (const list of m.entities.values()) {
    for (const e of list) {
      const id = e.id as string;
      if (kinds.has(id)) continue;
      kinds.add(id);
      const [x, y, z] = (e.Pos as Num[]).map((v) => v.value);
      probes.push({ x: Math.floor(x), y: Math.floor(y), z: Math.floor(z), entity: id });
    }
  }
  progress('Done', 1);

  return {
    zip,
    fileName: `${folderName.replace(/ /g, '_')}.zip`,
    folderName,
    preview,
    stats: {
      widthBlocks: m.core.x1 - m.core.x0,
      heightBlocks: m.core.z1 - m.core.z0,
      ring,
      area: bbox,
      chunks: assembled.chunkCount,
      buildings,
      trees,
      signs: street.signs,
      cars: street.cars,
      shops: street.shops,
      roadKm: features.roadMeters / 1000,
      minElevation: fit.minElevation,
      maxElevation: fit.maxElevation,
      verticalMetersPerBlock: fit.metersPerBlock,
      hasMapData: mapSource !== 'none',
      mapSource,
      spawn,
    },
    probes,
  };
}

/**
 * Where the player starts: on a street or square near the middle of the map,
 * under open sky, looking at the tallest building around. In world coordinates.
 */
function pickSpawn(m: WorldModel, topY: Int16Array): { x: number; y: number; z: number; angle: number } {
  const cx = m.w >> 1;
  const cz = m.h >> 1;
  let best = cz * m.w + cx;
  let bestScore = Infinity;
  const reach = Math.min(96, Math.max(m.w, m.h));
  for (let dz = -reach; dz <= reach; dz++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const x = cx + dx;
      const z = cz + dz;
      if (!m.inGrid(x, z)) continue;
      const i = z * m.w + x;
      const cls = m.surf[i];
      if (cls === S.BUILDING || m.waterTop[i] !== NO_WATER) continue;
      // Not in a tree top or under one, and rather on paving than in somebody's garden.
      const covered = topY[i] - m.ground[i] > 2 ? 2500 : 0;
      const soft = cls === S.PAVING || cls === S.YARD ? 0 : cls === S.ROAD ? 150 : 700;
      const score = dx * dx + dz * dz + covered + soft;
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
  }
  const x = best % m.w;
  const z = (best / m.w) | 0;
  // Face the landmark: the tallest building within a couple of hundred blocks, nearer ones first among equals.
  let angle = 0;
  let pull = 0;
  for (let dz = -200; dz <= 200; dz += 2) {
    for (let dx = -200; dx <= 200; dx += 2) {
      if (!m.inGrid(x + dx, z + dz)) continue;
      const tag = m.bld[(z + dz) * m.w + x + dx];
      if (tag === 0) continue;
      const height = m.bTop[tag - 1] - m.bBase[tag - 1];
      const distance = Math.hypot(dx, dz);
      if (distance < 12) continue;
      const score = height * height - distance * 0.5;
      if (score > pull) {
        pull = score;
        // The game counts the way a player looks from south (0) through west (90).
        angle = (Math.atan2(-dx, dz) * 180) / Math.PI;
      }
    }
  }
  return { x: m.originX + x, y: topY[best] + 1, z: m.originZ + z, angle };
}

/** Top-down picture of the finished world, at most 1024 pixels on its long side. */
function renderPreview(m: WorldModel, topY: Int16Array, topId: Uint16Array) {
  const step = Math.max(1, Math.ceil(Math.max(m.w, m.h) / 1024));
  const width = Math.floor(m.w / step);
  const height = Math.floor(m.h / step);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const x = px * step;
      const z = py * step;
      const i = z * m.w + x;
      const id = topId[i];
      const color = BLOCKS[id].color;
      let r = (color >> 16) & 0xff;
      let g = (color >> 8) & 0xff;
      let b = color & 0xff;
      let shade = 1;
      if (id === WATER) {
        // Deeper water reads darker.
        shade = 1 - Math.min(0.35, (topY[i] - m.ground[i]) * 0.035);
      } else if (x >= step && z >= step) {
        // Light from the north-west.
        const rise = (topY[i] - topY[i - (m.w + 1) * step]) / step;
        shade = 1 + Math.max(-0.32, Math.min(0.28, rise * 0.09));
      }
      r *= shade;
      g *= shade;
      b *= shade;
      const o = (py * width + px) * 4;
      rgba[o] = r;
      rgba[o + 1] = g;
      rgba[o + 2] = b;
      rgba[o + 3] = 255;
    }
  }
  return { width, height, rgba };
}

/** The 64x64 picture Minecraft shows next to the world in its list. */
function renderIcon(preview: { width: number; height: number; rgba: Uint8ClampedArray }): Uint8Array {
  const size = 64;
  const side = Math.min(preview.width, preview.height);
  const offX = (preview.width - side) >> 1;
  const offY = (preview.height - side) >> 1;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sx = offX + Math.floor(((x + 0.5) * side) / size);
      const sy = offY + Math.floor(((y + 0.5) * side) / size);
      const s = (sy * preview.width + sx) * 4;
      const o = (y * size + x) * 4;
      data[o] = preview.rgba[s];
      data[o + 1] = preview.rgba[s + 1];
      data[o + 2] = preview.rgba[s + 2];
      data[o + 3] = 255;
    }
  }
  return encodePng({ width: size, height: size, data, channels: 4, depth: 8 });
}

function readme(opts: GenerateOptions, w: number, h: number): string {
  const b = opts.bbox;
  return [
    `${opts.name}`,
    `A piece of the real world as a Minecraft: Java Edition world.`,
    ``,
    `Area: ${b.south.toFixed(5)}, ${b.west.toFixed(5)} to ${b.north.toFixed(5)}, ${b.east.toFixed(5)}`,
    `Size: ${w} x ${h} blocks, 1 block = ${opts.scale} m`,
    `Made for Minecraft Java Edition ${VERSION_NAME} or newer.`,
    ``,
    `How to install`,
    `1. Move this whole folder (the one containing level.dat) into your Minecraft "saves" folder:`,
    `   Windows: %APPDATA%\\.minecraft\\saves`,
    `   macOS:   ~/Library/Application Support/minecraft/saves`,
    `   Linux:   ~/.minecraft/saves`,
    `2. Start Minecraft: Java Edition, choose Singleplayer and open the world.`,
    ``,
    `Map data (c) OpenStreetMap contributors, available under the Open Database License`,
    `(https://www.openstreetmap.org/copyright). Map tiles: OpenFreeMap, (c) OpenMapTiles.`,
    `Buildings also from Overture Maps Foundation (https://overturemaps.org), which includes`,
    `footprints by Microsoft, Google and Esri Community Maps contributors.`,
    `Tree heights: Meta and World Resources Institute, High Resolution Canopy Height Maps, CC BY 4.0.`,
    `Land cover: (c) ESA WorldCover project 2021, contains modified Copernicus Sentinel data (2021)`,
    `processed by the ESA WorldCover consortium, CC BY 4.0.`,
    `Elevation data: Mapterhorn (https://mapterhorn.com/attribution) where it has laser surveys, else`,
    `Mapzen terrain tiles, see https://github.com/tilezen/joerd/blob/master/docs/attribution.md`,
    ``,
  ].join('\r\n');
}
