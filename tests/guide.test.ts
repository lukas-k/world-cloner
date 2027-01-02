import { gunzipSync, strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { type OsmElement } from '../src/gen/features';
import { generateWorld } from '../src/gen/generate';
import { findLandmarks, mapColour, mapRgb } from '../src/gen/guide';
import { type NbtValue, readNbt } from '../src/gen/nbt';
import { gridSize } from '../src/lib/geo';

type Compound = { [key: string]: NbtValue };
const grid = { bbox: { west: 0, south: 0, east: 0.002, north: 0.002 }, w: 200, h: 200, scale: 1 };
const lon = (x: number) => (x / 200) * 0.002;
const lat = (z: number) => 0.002 - (z / 200) * 0.002;
const box = (id: number, tags: Record<string, string>, x: number, z: number, size = 12): OsmElement => ({
  type: 'way',
  id,
  tags,
  geometry: [
    [x, z],
    [x + size, z],
    [x + size, z + size],
    [x, z + size],
    [x, z],
  ].map(([px, pz]) => ({ lon: lon(px), lat: lat(pz) })),
});
const node = (id: number, tags: Record<string, string>, x: number, z: number): OsmElement => ({ type: 'node', id, tags, lon: lon(x), lat: lat(z) });
const everywhere = { x0: 0, z0: 0, x1: 200, z1: 200 };

const town: OsmElement[] = [
  box(1, { building: 'cathedral', name: 'St. Mary', wikipedia: 'en:St. Mary' }, 20, 20, 30),
  box(2, { building: 'yes', amenity: 'townhall', name: 'Town Hall' }, 150, 30),
  box(3, { building: 'house', name: 'Villa Anna' }, 100, 150),
  box(4, { leisure: 'park', name: 'Mill Green' }, 40, 140, 40),
  node(5, { historic: 'memorial', name: 'Jane Doe', wikidata: 'Q1' }, 120, 120),
  node(6, { tourism: 'museum', name: 'Clock Museum' }, 170, 170),
  box(7, { building: 'church', amenity: 'place_of_worship', name: 'St. Mary' }, 24, 24),
  box(8, { building: 'church', amenity: 'place_of_worship' }, 100, 20),
];

describe('places to see', () => {
  it('takes what a visitor would be sent to, the most notable first, under the names the map has', () => {
    const places = findLandmarks(town, grid, everywhere);
    // The cathedral with an article first; no house, no plaque, nothing without a name, nothing twice.
    expect(places.map((p) => p.name)).toEqual(['St. Mary', 'Clock Museum', 'Town Hall', 'Mill Green']);
    expect(places[0].kind).toBe('worship');
    expect(places[0].x).toBeCloseTo(35, 3);
    expect(places[0].z).toBeCloseTo(35, 3);
    expect(places[3].kind).toBe('park');
    // Having been there means having stood in it or close by.
    expect(places[0].rx).toBeGreaterThanOrEqual(15);
    expect(places[1].rx).toBe(8);
  });

  it('leaves out what lies in the land round the area', () => {
    const places = findLandmarks(town, grid, { x0: 0, z0: 0, x1: 100, z1: 100 });
    expect(places.map((p) => p.name)).toEqual(['St. Mary']);
  });
});

describe('maps', () => {
  it('matches colours to the ones a map can show', () => {
    // Grass green, water blue and a roof red each land on a colour close to them.
    for (const rgb of [0x6aaa40, 0x3a5fc8, 0x9c4a3a, 0x7d7d7d, 0xf0f0f0, 0x101010]) {
      const shown = mapRgb(mapColour(rgb));
      const far = Math.abs((shown >> 16) - (rgb >> 16)) + Math.abs(((shown >> 8) & 255) - ((rgb >> 8) & 255)) + Math.abs((shown & 255) - (rgb & 255));
      expect(far).toBeLessThan(90);
      // Never the colour that means nothing is drawn.
      expect(mapColour(rgb)).toBeGreaterThanOrEqual(4);
    }
  });
});

describe('the guide in the world', () => {
  const bbox = grid.bbox;
  const size = gridSize(bbox, 1);
  const kx = size.w / 200;
  const elevation = new Float32Array(size.w * size.h).fill(50);
  const world = generateWorld({ bbox, scale: 1, name: 'Testtown', gameMode: 'creative' }, { elevation, osm: town });
  const files = unzipSync(world.zip);
  const file = (name: string) => files[`Testtown/${name}`];

  it('stands a board of maps, a book and a chest where the player starts', () => {
    expect(world.stats.places).toEqual(['St. Mary', 'Clock Museum', 'Town Hall', 'Mill Green']);
    // The area is 223 blocks across: a board of two by two maps of 128 blocks, and the one to carry.
    const maps = Object.keys(files).filter((name) => /data\/map_\d+\.dat$/.test(name));
    expect(maps).toHaveLength(5);
    const counts = readNbt(gunzipSync(file('data/idcounts.dat'))).value;
    expect((counts.data as Compound).map).toBe(4);
    const map = readNbt(gunzipSync(file('data/map_1.dat'))).value.data as Compound;
    expect(map).toMatchObject({ scale: 0, locked: 1, dimension: 'minecraft:overworld' });
    const colours = map.colors as Uint8Array;
    expect(colours).toHaveLength(16384);
    // Drawn, not blank: the south-east corner of the north-west map is well inside the world.
    expect(colours[127 * 128 + 127]).toBeGreaterThanOrEqual(4);
    // The four maps of the board meet in the middle of the area.
    const second = readNbt(gunzipSync(file('data/map_2.dat'))).value.data as Compound;
    expect((second.xCenter as number) - (map.xCenter as number)).toBe(128);
    expect(second.zCenter).toBe(map.zCenter);
    const probe = world.probes.find((p) => p.block === 'minecraft:lectern[has_book=true]')!;
    expect(Math.hypot(probe.x - world.stats.spawn.x, probe.z - world.stats.spawn.z)).toBeLessThan(8);
  });

  it('writes the goals once for every way the game has read them, and says which is for which', () => {
    const meta = JSON.parse(strFromU8(file('datapacks/worldcloner/pack.mcmeta')));
    expect(meta.pack.pack_format).toBe(48);
    const dirs = meta.overlays.entries.map((e: { directory: string }) => e.directory);
    expect(dirs).toEqual(['v48', 'v71', 'v107', 'v121']);
    // Nothing outside those folders: a game newer than all of them finds an empty pack.
    const inPack = Object.keys(files).filter((name) => name.includes('/datapacks/worldcloner/') && !name.endsWith('/'));
    expect(inPack.every((name) => name.endsWith('pack.mcmeta') || dirs.some((d: string) => name.includes(`/worldcloner/${d}/data/worldcloner/advancement/`)))).toBe(true);
    const goal = (dir: string, name: string) => JSON.parse(strFromU8(file(`datapacks/worldcloner/${dir}/data/worldcloner/advancement/${name}.json`)));
    expect(goal('v48', 'place_1').display.title).toBe('St. Mary');
    expect(goal('v48', 'place_1').criteria.there.conditions.player[0].predicate.location.position.x.min).toBeLessThan(world.stats.spawn.x);
    expect(goal('v48', 'root').display.background).toMatch(/\.png$/);
    expect(goal('v71', 'root').display.background).not.toMatch(/\.png$/);
    expect(goal('v107', 'place_1').criteria.there.conditions.player[0].predicate['minecraft:location']).toBeDefined();
    expect(goal('v121', 'place_1').criteria.there.conditions.player.type).toBe('minecraft:entity_properties');
    expect(Object.keys(goal('v121', 'all').criteria)).toHaveLength(4);
    // The cathedral is 30 blocks of the map across; the box a player must enter is at least that.
    const x = goal('v121', 'place_1').criteria.there.conditions.player.predicate['minecraft:location'].position.x;
    expect(x.max - x.min).toBeGreaterThan(30 * kx);
  });

  it('leaves the goals out where the map names nothing to see', () => {
    const bare = generateWorld({ bbox, scale: 1, name: 'Bare', gameMode: 'creative' }, { elevation, osm: [] });
    const names = Object.keys(unzipSync(bare.zip));
    expect(names.some((name) => name.includes('datapacks'))).toBe(false);
    expect(names.some((name) => name.endsWith('data/map_0.dat'))).toBe(true);
    expect(bare.stats.places).toEqual([]);
  });
});
