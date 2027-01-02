// Generate a world from the command line, the same way the web app does.
//   npm run generate -- <west,south,east,north> [scale=1] [outDir=out] [name]
// Writes <outDir>/<name>.zip, the unpacked world folder and a preview PNG.
import sharp from 'sharp';
import { type DecodeImage, fetchPhotos, type StreetPhoto } from '../src/gen/photos';
import { fetchRegisterTrees } from '../src/gen/registers';
import { fetchRoofs, type RoofModel } from '../src/gen/roofs3d';
import { fetchSwissHeights, type MeasuredHeight } from '../src/gen/swiss';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { encode } from 'fast-png';
import { strFromU8, strToU8, unzipSync } from 'fflate';
import { readCanopy } from '../src/gen/canopy';
import { fetchElevationBest } from '../src/gen/elevation';
import { generateWorld } from '../src/gen/generate';
import { type Landcover, packLandcover, readLandcover, unpackLandcover } from '../src/gen/landcover';
import { fetchOsm } from '../src/gen/osm';
import { fetchOverture, wantsPlaces } from '../src/gen/overture';
import type { OsmElement } from '../src/gen/features';
import { fetchTiles, type RawTile } from '../src/gen/tiles';
import { expandBbox, gridSize, ringBlocks, type Scale } from '../src/lib/geo';

const [bboxArg, scaleArg = '1', outDir = 'out', name = 'Test World'] = process.argv.slice(2);
if (!bboxArg) {
  console.error('usage: generate <west,south,east,north> [scale] [outDir] [name]');
  process.exit(1);
}
const [west, south, east, north] = bboxArg.split(',').map(Number);
const bbox = { west, south, east, north };
const scale = Number(scaleArg) as Scale;
// RING=0 leaves out the surrounding land.
const ring = process.env.RING === undefined ? ringBlocks(bbox, scale) : Number(process.env.RING);
const area = expandBbox(bbox, ring * scale);
const { w, h } = gridSize(area, scale);
console.log(`Grid ${w} x ${h} blocks at 1:${scale}, ${ring} of them surrounding land on each side`);

let t = Date.now();
const lap = (label: string) => {
  console.log(`${label}: ${Date.now() - t} ms`);
  t = Date.now();
};

// GAME_MODE=survival makes a survival world (default: creative).
// MAP_SOURCE=osm (default: OpenStreetMap, map tiles if that fails) | tiles | none
// OVERTURE=0 leaves out the buildings of Overture Maps, LANDCOVER=0 the satellite land cover.
// INPUT_CACHE=<dir> keeps the downloaded data there and reuses it on the next run.
const source = process.env.MAP_SOURCE ?? 'osm';
const cacheDir = process.env.INPUT_CACHE;
const cached = async <T>(file: string, load: () => Promise<T>, pack: (value: T) => Uint8Array, unpack: (bytes: Uint8Array) => T): Promise<T> => {
  if (!cacheDir) return load();
  const path = join(cacheDir, `${bboxArg}-${scale}-r${ring}-${file}`);
  if (existsSync(path)) return unpack(readFileSync(path));
  const value = await load();
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(path, pack(value));
  return value;
};
const json = <T>() => [(value: T) => strToU8(JSON.stringify(value)), (bytes: Uint8Array) => JSON.parse(strFromU8(bytes)) as T] as const;
const tilePack = [
  (value: RawTile[]) => strToU8(JSON.stringify(value.map((t) => ({ ...t, data: Buffer.from(t.data).toString('base64') })))),
  (bytes: Uint8Array) => (JSON.parse(strFromU8(bytes)) as (Omit<RawTile, 'data'> & { data: string })[]).map((t) => ({ ...t, data: new Uint8Array(Buffer.from(t.data, 'base64')) })),
] as const;
const [elevation, osmLoaded, tilesLoaded, overture, landcover, canopy] = await Promise.all([
  cached(
    'elevation2.bin',
    () => fetchElevationBest(area, w, h, scale),
    (value) => new Uint8Array([value.fine ? 1 : 0, 0, 0, 0, ...new Uint8Array(value.heights.buffer)]),
    (bytes) => ({ fine: bytes[0] === 1, heights: new Float32Array(bytes.buffer.slice(bytes.byteOffset + 4, bytes.byteOffset + bytes.byteLength)) }),
  ),
  source === 'osm'
    ? cached<OsmElement[] | null>('osm.json', () => fetchOsm(bbox, scale), ...json<OsmElement[] | null>()).catch((err) => {
        console.warn(`OSM failed: ${err.message}`);
        return null;
      })
    : null,
  source === 'none' ? null : cached<RawTile[]>('tiles.json', () => fetchTiles(area, scale), ...tilePack),
  source === 'none' || scale > 2 || process.env.OVERTURE === '0'
    ? null
    : cached<RawTile[]>('overture.json', () => fetchOverture(area), ...tilePack).catch((err) => {
        console.warn(`Overture failed: ${err.message}`);
        return null;
      }),
  process.env.LANDCOVER === '0'
    ? null
    : cached<Landcover | null>(
        'landcover2.bin',
        () => readLandcover(area),
        (value) => (value ? packLandcover(value) : new Uint8Array(0)),
        (bytes) => (bytes.length ? unpackLandcover(bytes) : null),
      ).catch((err) => {
        console.warn(`Land cover failed: ${err.message}`);
        return null;
      }),
  process.env.LANDCOVER === '0' || scale > 2
    ? null
    : cached<Landcover | null>(
        'canopy.bin',
        () => readCanopy(area),
        (value) => (value ? packLandcover(value) : new Uint8Array(0)),
        (bytes) => (bytes.length ? unpackLandcover(bytes) : null),
      ).catch((err) => {
        console.warn(`Tree heights failed: ${err.message}`);
        return null;
      }),
]);
const osm = osmLoaded;
let shops = 0;
for (const el of osm ?? []) {
  if (el.tags?.shop || el.tags?.amenity === 'restaurant' || el.tags?.amenity === 'cafe') shops++;
}
const places =
  scale === 1 && process.env.OVERTURE !== '0' && wantsPlaces(shops, (w * h * scale * scale) / 1e6)
    ? await cached<RawTile[]>('places.json', () => fetchOverture(bbox, undefined, undefined, 'places'), ...tilePack).catch((err) => {
        console.warn(`Overture places failed: ${err.message}`);
        return null;
      })
    : null;
// ROOFS=0 leaves out the measured roofs (the Netherlands).
const roofs =
  scale <= 2 && process.env.ROOFS !== '0'
    ? await cached<RoofModel[] | null>(
        'roofs.json',
        () => fetchRoofs(bbox),
        (value) => strToU8(JSON.stringify(value && value.map((r) => ({ groundM: r.groundM, faces: r.faces.map((f) => Array.from(f)) })))),
        (bytes) =>
          (JSON.parse(strFromU8(bytes)) as { groundM: number; faces: number[][] }[] | null)?.map((r) => ({
            groundM: r.groundM,
            faces: r.faces.map((f) => Float64Array.from(f)),
          })) ?? null,
      ).catch((err) => {
        console.warn(`Measured roofs failed: ${err.message}`);
        return null;
      })
    : null;
if (roofs) console.log(`measured roofs: ${roofs.length}`);
const heights =
  scale <= 2 && process.env.ROOFS !== '0'
    ? await cached<MeasuredHeight[] | null>('heights.json', () => fetchSwissHeights(bbox), ...json<MeasuredHeight[] | null>()).catch((err) => {
        console.warn(`Measured heights failed: ${err.message}`);
        return null;
      })
    : null;
if (heights) console.log(`measured heights: ${heights.length}`);
// PHOTOS=0 leaves out the street photographs.
const decodePhoto: DecodeImage = async (bytes) => {
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, rgba: new Uint8Array(data) };
};
const photos =
  scale <= 2 && process.env.PHOTOS !== '0'
    ? await cached<StreetPhoto[] | null>(
        'photos.json',
        () => fetchPhotos(bbox, decodePhoto),
        (value) => strToU8(JSON.stringify(value && value.map((p) => ({ ...p, rgba: Buffer.from(p.rgba).toString('base64') })))),
        (bytes) =>
          (JSON.parse(strFromU8(bytes)) as (Omit<StreetPhoto, 'rgba'> & { rgba: string })[] | null)?.map((p) => ({ ...p, rgba: new Uint8Array(Buffer.from(p.rgba, 'base64')) })) ??
          null,
      ).catch((err) => {
        console.warn(`Street photographs failed: ${err.message}`);
        return null;
      })
    : null;
if (photos) console.log(`street photographs: ${photos.length}`);
// TREES=0 leaves out the city's register of trees.
type Listed = Awaited<ReturnType<typeof fetchRegisterTrees>>;
const registerTrees =
  scale <= 2 && process.env.TREES !== '0'
    ? await cached<Listed>('register.json', () => fetchRegisterTrees(bbox), ...json<Listed>()).catch((err) => {
        console.warn(`Tree register failed: ${err.message}`);
        return null;
      })
    : null;
if (registerTrees) console.log(`trees in the register: ${registerTrees.trees.length}`);
// Round the area, roads and water come from the tiles even when the detailed map answered.
const tiles = osm && ring === 0 ? null : tilesLoaded;
console.log(`elevation: ${elevation.fine ? 'laser surveys (Mapterhorn)' : 'world-wide tiles'}`);
lap(`fetched data (${osm ? `${osm.length} OSM elements` : tiles ? `${tiles.length} map tiles` : 'no map data'}${overture ? `, ${overture.length} Overture tiles` : ''})`);

const gameMode = process.env.GAME_MODE === 'survival' ? 'survival' : 'creative';
// EDITION=bedrock writes a .mcworld for Bedrock Edition instead of a Java world.
const edition = process.env.EDITION === 'bedrock' ? 'bedrock' : 'java';
const result = generateWorld(
  { bbox, scale, name, gameMode, ring, edition },
  { elevation: elevation.heights, fineElevation: elevation.fine, osm, tiles, overture, landcover, canopy, roofs, heights, photos, registerTrees, places },
);
lap('generated');
console.log(result.stats, `zip ${(result.zip.length / 1e6).toFixed(1)} MB`);

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, result.fileName), result.zip);
rmSync(join(outDir, result.folderName), { recursive: true, force: true });
// A Bedrock world's files lie at the top of its archive; unpacked, they get the folder a Java world brings along.
const under = edition === 'bedrock' ? join(outDir, result.folderName) : outDir;
for (const [path, data] of Object.entries(unzipSync(result.zip))) {
  if (path.endsWith('/')) continue;
  mkdirSync(dirname(join(under, path)), { recursive: true });
  writeFileSync(join(under, path), data);
}
const p = result.preview;
writeFileSync(join(outDir, 'preview.png'), encode({ width: p.width, height: p.height, data: new Uint8Array(p.rgba.buffer), channels: 4, depth: 8 }));
writeFileSync(join(outDir, 'probes.json'), JSON.stringify({ folder: result.folderName, spawn: result.stats.spawn, probes: result.probes }, null, 1));
console.log(`wrote ${join(outDir, result.folderName)}`);
