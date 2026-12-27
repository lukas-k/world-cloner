// Generate a world from the command line, the same way the web app does.
//   npm run generate -- <west,south,east,north> [scale=1] [outDir=out] [name]
// Writes <outDir>/<name>.zip, the unpacked world folder and a preview PNG.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { encode } from 'fast-png';
import { unzipSync } from 'fflate';
import { fetchElevation } from '../src/gen/elevation';
import { generateWorld } from '../src/gen/generate';
import { fetchOsm } from '../src/gen/osm';
import { fetchTiles } from '../src/gen/tiles';
import { gridSize, type Scale } from '../src/lib/geo';

const [bboxArg, scaleArg = '1', outDir = 'out', name = 'Test World'] = process.argv.slice(2);
if (!bboxArg) {
  console.error('usage: generate <west,south,east,north> [scale] [outDir] [name]');
  process.exit(1);
}
const [west, south, east, north] = bboxArg.split(',').map(Number);
const bbox = { west, south, east, north };
const scale = Number(scaleArg) as Scale;
const { w, h } = gridSize(bbox, scale);
console.log(`Grid ${w} x ${h} blocks at 1:${scale}`);

let t = Date.now();
const lap = (label: string) => {
  console.log(`${label}: ${Date.now() - t} ms`);
  t = Date.now();
};

// GAME_MODE=survival makes a survival world (default: creative).
// MAP_SOURCE=osm (default: OpenStreetMap, map tiles if that fails) | tiles | none
const source = process.env.MAP_SOURCE ?? 'osm';
const [elevation, osmLoaded, tilesLoaded] = await Promise.all([
  fetchElevation(bbox, w, h, scale),
  source === 'osm'
    ? fetchOsm(bbox, scale).catch((err) => {
        console.warn(`OSM failed: ${err.message}`);
        return null;
      })
    : null,
  source === 'none' ? null : fetchTiles(bbox, scale),
]);
const osm = osmLoaded;
const tiles = osm ? null : tilesLoaded;
lap(`fetched data (${osm ? `${osm.length} OSM elements` : tiles ? `${tiles.length} map tiles` : 'no map data'})`);

const gameMode = process.env.GAME_MODE === 'survival' ? 'survival' : 'creative';
const result = generateWorld({ bbox, scale, name, gameMode }, { elevation, osm, tiles });
lap('generated');
console.log(result.stats, `zip ${(result.zip.length / 1e6).toFixed(1)} MB`);

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, result.fileName), result.zip);
rmSync(join(outDir, result.folderName), { recursive: true, force: true });
for (const [path, data] of Object.entries(unzipSync(result.zip))) {
  if (path.endsWith('/')) continue;
  mkdirSync(dirname(join(outDir, path)), { recursive: true });
  writeFileSync(join(outDir, path), data);
}
const p = result.preview;
writeFileSync(join(outDir, 'preview.png'), encode({ width: p.width, height: p.height, data: new Uint8Array(p.rgba.buffer), channels: 4, depth: 8 }));
writeFileSync(join(outDir, 'probes.json'), JSON.stringify({ folder: result.folderName, spawn: result.stats.spawn, probes: result.probes }, null, 1));
console.log(`wrote ${join(outDir, result.folderName)}`);
