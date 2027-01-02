import { assemble } from '../src/gen/assemble';
import { zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import handler from '../api/landcover';
import { S } from '../src/gen/features';
import { generateWorld } from '../src/gen/generate';
import { assignBiomes, BIOMES } from '../src/gen/biome';
import { BLOCKS } from '../src/gen/blocks';
import { readCanopy } from '../src/gen/canopy';
import { CHUNK_VOLUME, writeChunkNbt } from '../src/gen/chunk';
import { COVER, type FetchRange, type Landcover, landcoverQuery, packLandcover, readLandcover, unpackLandcover } from '../src/gen/landcover';
import { type Look, lookAt } from '../src/gen/look';
import { NbtWriter, type NbtValue, readNbt } from '../src/gen/nbt';
import { pickTree, stampTree, TREE, treeOfGenus, treeReach, treeZone } from '../src/gen/trees';
import { WorldModel } from '../src/gen/model';
import { applyLandcover } from '../src/gen/terrain';
import { bboxAround, gridSize } from '../src/lib/geo';

/**
 * A land cover file as ESA publishes them, as far as the reader looks: a
 * tiled, deflate-packed TIFF of 36,000 cells a side, here with only its first
 * tile filled: trees in the west, sealed ground in the east.
 */
function fakeFile(): Uint8Array {
  const TILE = 1024;
  const tiles = 36 * 36;
  const cells = new Uint8Array(TILE * TILE);
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) cells[y * TILE + x] = x < 30 ? COVER.TREES : COVER.BUILT;
  const packed = zlibSync(cells);
  const file = new Uint8Array(40000 + packed.length);
  const view = new DataView(file.buffer);
  file.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
  const entries: [number, number, number, number][] = [
    [256, 3, 1, 36000],
    [257, 3, 1, 36000],
    [258, 3, 1, 8],
    [259, 3, 1, 8],
    [317, 3, 1, 1],
    [322, 3, 1, TILE],
    [323, 3, 1, TILE],
    [324, 4, tiles, 1000],
    [325, 4, tiles, 1000 + tiles * 4],
  ];
  view.setUint16(8, entries.length, true);
  entries.forEach(([tag, type, count, value], i) => {
    const at = 10 + i * 12;
    view.setUint16(at, tag, true);
    view.setUint16(at + 2, type, true);
    view.setUint32(at + 4, count, true);
    if (type === 3) view.setUint16(at + 8, value, true);
    else view.setUint32(at + 8, value, true);
  });
  view.setUint32(1000, 40000, true);
  view.setUint32(1000 + tiles * 4, packed.length, true);
  file.set(packed, 40000);
  return file;
}

describe('land cover', () => {
  // The north-west corner of the file that covers 0..3° N, 0..3° E.
  const bbox = { west: 0.001, east: 0.004, south: 2.996, north: 2.999 };

  it('reads the wanted window out of the right file, a few byte ranges at a time', async () => {
    const file = fakeFile();
    const asked: string[] = [];
    const fetchRange: FetchRange = async (url, from, to) => {
      asked.push(`${url.split('/').pop()} ${from}-${to}`);
      return url.endsWith('N00E000_Map.tif') ? file.slice(from, to + 1) : null;
    };
    const cover = (await readLandcover(bbox, fetchRange))!;
    // 0.003° at 12,000 cells a degree.
    expect([cover.width, cover.height]).toEqual([36, 36]);
    expect(cover.west).toBeCloseTo(0.001, 9);
    expect(cover.north).toBeCloseTo(2.999, 9);
    // Cell 12 of the file is the first: trees up to cell 29, sealed from 30 on.
    expect(cover.data[0]).toBe(COVER.TREES);
    expect(cover.data[17]).toBe(COVER.TREES);
    expect(cover.data[18]).toBe(COVER.BUILT);
    expect(asked).toEqual(['ESA_WorldCover_10m_2021_v200_N00E000_Map.tif 0-32767', `ESA_WorldCover_10m_2021_v200_N00E000_Map.tif 40000-${file.length - 1}`]);
    // Open sea has no file, and so no land cover.
    expect(await readLandcover({ west: -30.002, east: -30.001, south: 40.001, north: 40.002 }, fetchRange)).toBeNull();
    await expect(readLandcover({ west: 0, east: 1, south: 0, north: 1 }, fetchRange)).rejects.toThrow(/too large/);
  });

  it('travels from the relay to the page unchanged', () => {
    const cover: Landcover = { width: 3, height: 2, west: 9.5, north: 51.25, step: 1 / 12000, data: new Uint8Array([10, 20, 30, 40, 50, 60]) };
    expect(unpackLandcover(packLandcover(cover))).toEqual(cover);
    expect(() => unpackLandcover(new Uint8Array(10))).toThrow();
    // Areas are asked for on a coarse grid, so that the answer for one serves its neighbours too.
    expect(landcoverQuery({ west: 9.94567, south: 51.53031, east: 9.95433, north: 51.53569 })).toBe('bbox=9.945,51.530,9.955,51.540');
  });

  it('turns away what is not a small area', async () => {
    for (const query of ['', 'bbox=1,2,3', 'bbox=0,0,1,1', 'bbox=2,2,1,1', 'bbox=a,b,c,d', 'bbox=0,89.9,0.1,90.1']) {
      expect((await handler(new Request(`http://localhost/api/landcover?${query}`))).status).toBe(400);
    }
    expect((await handler(new Request('http://localhost/api/landcover?bbox=0,0,0.1,0.1', { method: 'POST' }))).status).toBe(405);
  });

  const area = bboxAround({ lng: 10, lat: 50 }, 200, 200);
  const { w, h } = gridSize(area, 1);
  /** Land cover over the test area: trees in the western half, crops in the north-east, sealed ground in the south-east. */
  const cover = (): Landcover => {
    const step = 1 / 12000;
    const width = Math.ceil((area.east - area.west) / step) + 2;
    const height = Math.ceil((area.north - area.south) / step) + 2;
    const data = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * width + x] = x < width / 2 ? COVER.TREES : y < height / 2 ? COVER.CROPS : COVER.BUILT;
    return { width, height, west: area.west - step, north: area.north + step, step, data };
  };

  it('fills in what the map leaves open, and only that', () => {
    const m = new WorldModel(w, h, 1);
    // A mapped lawn across the middle.
    for (let z = 90; z < 110; z++) for (let x = 0; x < w; x++) m.surf[z * w + x] = S.GRASS;
    applyLandcover(m, cover(), { bbox: area, w, h, scale: 1 }, 50);
    expect(m.surf[20 * w + 20]).toBe(S.FOREST);
    expect(m.surf[20 * w + 180]).toBe(S.FARMLAND);
    expect(m.surf[180 * w + 180]).toBe(S.YARD);
    // The lawn stays a lawn, but its western half is known to stand under trees.
    expect(m.surf[100 * w + 20]).toBe(S.GRASS);
    expect(m.canopy![100 * w + 20]).toBe(1);
    expect(m.canopy![100 * w + 180]).toBe(0);
  });

  it('plants trees where the satellite sees crowns, on mapped ground too', () => {
    const elevation = new Float32Array(w * h).fill(100);
    const at = (x: number, z: number) => ({ lon: area.west + (x / w) * (area.east - area.west), lat: area.north - (z / h) * (area.north - area.south) });
    const park = { type: 'way' as const, id: 1, tags: { leisure: 'park' }, geometry: [at(0, 0), at(w, 0), at(w, h), at(0, h), at(0, 0)] };
    const world = generateWorld({ bbox: area, scale: 1, name: 'Park', gameMode: 'creative' }, { elevation, osm: [park], landcover: cover() });
    const bare = generateWorld({ bbox: area, scale: 1, name: 'Park', gameMode: 'creative' }, { elevation, osm: [park], landcover: null });
    // About one tree to 80 square metres over the western half; without the data, a sprinkling everywhere.
    expect(world.stats.trees).toBeGreaterThan(180);
    expect(bare.stats.trees).toBeLessThan(world.stats.trees * 0.7);
    const leaves = world.preview;
    const green = (x: number) => {
      let dark = 0;
      for (let z = 0; z < leaves.height; z++) if (leaves.rgba[(z * leaves.width + x) * 4 + 1] < 130) dark++;
      return dark;
    };
    expect(green(40)).toBeGreaterThan(green(160) + 20);
  });
});

describe('tree heights', () => {
  /**
   * A canopy height file as Meta publishes them, as far as the reader looks: a
   * full-size image, a one-bit mask, then a half-size copy (the one that is
   * read) whose first tile has a tree 20 m tall every eight cells.
   */
  function fakeFile(): Uint8Array {
    const TILE = 512;
    const cells = new Uint8Array(TILE * TILE);
    for (let y = 0; y < TILE; y++)
      for (let x = 0; x < TILE; x++) cells[y * TILE + x] = x % 8 === 4 && y % 8 === 4 ? 20 : x % 8 >= 3 && x % 8 <= 5 && y % 8 >= 3 && y % 8 <= 5 ? 12 : 0;
    const packed = zlibSync(cells);
    const file = new Uint8Array(140000 + packed.length);
    const view = new DataView(file.buffer);
    file.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
    const directory = (at: number, entries: [number, number, number, number][], next: number) => {
      view.setUint16(at, entries.length, true);
      entries.forEach(([tag, type, count, value], i) => {
        const e = at + 2 + i * 12;
        view.setUint16(e, tag, true);
        view.setUint16(e + 2, type, true);
        view.setUint32(e + 4, count, true);
        if (type === 3) view.setUint16(e + 8, value, true);
        else view.setUint32(e + 8, value, true);
      });
      view.setUint32(at + 2 + entries.length * 12, next, true);
    };
    const image = (side: number, bits: number, offsets: number, counts: number): [number, number, number, number][] => [
      [256, 3, 1, side],
      [257, 3, 1, side],
      [258, 3, 1, bits],
      [259, 3, 1, 8],
      [322, 3, 1, TILE],
      [323, 3, 1, TILE],
      [324, 4, (side / TILE) ** 2, offsets],
      [325, 4, (side / TILE) ** 2, counts],
    ];
    directory(8, image(32768, 8, 1000, 20000), 200);
    directory(200, image(32768, 1, 1000, 20000), 400);
    directory(400, image(16384, 8, 40000, 50000), 0);
    view.setUint32(40000, 140000, true);
    view.setUint32(50000, packed.length, true);
    file.set(packed, 140000);
    return file;
  }
  // The north-west corner of the zoom-10 tile one east and one south of where the equator meets the prime meridian.
  const n = 2 ** 10;
  const west = (513 / n) * 360 - 180;
  const north = (Math.atan(Math.sinh(Math.PI * (1 - (2 * 513) / n))) * 180) / Math.PI;
  const bbox = { west: west + 0.0001, east: west + 0.0011, south: north - 0.0011, north: north - 0.0001 };

  it('reads the half-size copy of the right tile, past the mask that sits before it', async () => {
    const file = fakeFile();
    const asked: string[] = [];
    const canopy = (await readCanopy(bbox, async (url, from, to) => {
      asked.push(`${url.split('/').pop()} ${from}`);
      return file.slice(from, to + 1);
    }))!;
    expect(asked[0]).toBe('3000000003.tif 0');
    expect(asked[1]).toBe('3000000003.tif 140000');
    // About 110 m on a grid of 2 m.
    expect(canopy.width).toBeGreaterThan(50);
    expect(canopy.width).toBeLessThan(62);
    expect(Math.max(...canopy.data)).toBe(20);
    expect([...canopy.data].filter((v) => v === 0).length).toBeGreaterThan(canopy.data.length / 2);
    await expect(readCanopy({ west: 0, east: 1, south: 0, north: 1 })).rejects.toThrow(/too large/);
  });

  it('plants a tree at every peak, as tall as measured', () => {
    const area = bboxAround({ lng: 10, lat: 50 }, 120, 120);
    const size = gridSize(area, 1);
    const elevation = new Float32Array(size.w * size.h).fill(100);
    // Four trees on a meadow: 8, 14, 20 and 26 m.
    const step = 2 / (111320 * Math.cos((50 * Math.PI) / 180));
    const stepLat = 2 / 110574;
    const width = 60;
    const data = new Uint8Array(width * width);
    [8, 14, 20, 26].forEach((tall, k) => {
      const cx = 12 + k * 12;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) data[(30 + dy) * width + cx + dx] = tall - 2 * Math.max(Math.abs(dx), Math.abs(dy));
    });
    const canopy = { width, height: width, west: area.west, north: area.north, step, stepLat, data };
    const world = generateWorld({ bbox: area, scale: 1, name: 'Trees', gameMode: 'creative' }, { elevation, osm: [], canopy });
    expect(world.stats.trees).toBe(4);
    // The tallest reaches well above the smallest in the finished world.
    const p = world.preview;
    const greens = [];
    for (let x = 0; x < p.width; x++) if (p.rgba[(60 * p.width + x) * 4 + 1] > p.rgba[(60 * p.width + x) * 4] + 20) greens.push(x);
    expect(greens.length).toBeGreaterThan(8);
  });

  it('keeps its count of the ground right below sea level under a tree of half a metre more', () => {
    // A height with a fraction once set the search for the surface off by half a block, which rounds the wrong way below zero.
    const m = new WorldModel(32, 32, 1);
    m.ground.fill(-20);
    m.surf.fill(S.GRASS);
    m.addTree({ x: 8, z: 8, y: -20, kind: TREE.OAK, seed: 1, height: 12.5 }, 6);
    const built = assemble(m, () => {});
    expect(built.topY[2 * 32 + 2]).toBe(-20);
    expect(built.topY[8 * 32 + 8]).toBeGreaterThan(-12);
    expect(built.topY[20 * 32 + 20]).toBe(-20);
  });

  it('draws tall trees with their crowns above head height', () => {
    for (const kind of [TREE.OAK, TREE.ROUND, TREE.PINE, TREE.PALM, TREE.ACACIA, TREE.JUNGLE]) {
      const blocks: [number, number, number, string][] = [];
      stampTree({ x: 0, y: 64, z: 0, kind, seed: 5, height: 16 }, false, (x, y, z, id) => blocks.push([x, y, z, BLOCKS[id].name]));
      const leaves = blocks.filter((b) => b[3].endsWith('_leaves'));
      expect(Math.max(...leaves.map((b) => b[1]))).toBeGreaterThanOrEqual(78);
      // Nothing but trunk in the two blocks a player walks through.
      expect(leaves.filter((b) => b[1] <= 66).length).toBe(0);
      expect(Math.max(...blocks.map((b) => Math.max(Math.abs(b[0]), Math.abs(b[2]))))).toBeLessThanOrEqual(treeReach(kind, 16));
    }
    expect(treeOfGenus('Quercus', undefined)).toBe(TREE.OAK);
    expect(treeOfGenus(undefined, 'Pinus sylvestris')).toBe(TREE.PINE);
    expect(treeOfGenus('Unknownia', undefined)).toBe(-1);
    expect(treeZone('nordic', 60, false)).toBe('boreal');
    expect(pickTree('boreal', 2, 7)).toBe(TREE.BIRCH);
  });
});

describe('biomes', () => {
  it('follows climate, height and what the ground is', () => {
    const m = new WorldModel(4, 1, 1);
    m.surf.set([S.GRASS, S.FOREST, S.WATER, S.SEA]);
    m.elev.fill(200);
    const names = (look: Look, latitude: number) => {
      m.look = look;
      assignBiomes(m, latitude);
      return [...m.biome].map((b) => BIOMES[b].replace('minecraft:', ''));
    };
    expect(names(lookAt(51, 10, 200), 51)).toEqual(['plains', 'forest', 'river', 'ocean']);
    expect(names(lookAt(26.9, 75.8, 200), 26.9)).toEqual(['savanna', 'sparse_jungle', 'river', 'lukewarm_ocean']);
    expect(names(lookAt(30, 31, 200), 30)).toEqual(['desert', 'savanna', 'river', 'lukewarm_ocean']);
    expect(names(lookAt(68, 25, 200), 68)).toEqual(['snowy_plains', 'snowy_taiga', 'river', 'cold_ocean']);
    // High in the Alps: meadows, then snow.
    m.elev.fill(2400);
    expect(names(lookAt(46, 7.7, 2400), 46)[0]).toBe('meadow');
    m.elev.fill(3400);
    expect(names(lookAt(46, 7.7, 3400), 46)[0]).toBe('snowy_slopes');
  });

  it('writes each chunk the biomes of its sixteen cells', () => {
    const blocks = new Uint16Array(CHUNK_VOLUME);
    const cells = new Uint8Array(16).fill(0);
    cells[5] = 3;
    cells[6] = 9;
    const nbt = readNbt(writeChunkNbt(new NbtWriter(), 0, 0, blocks, { names: BIOMES, cells })).value;
    const biomes = (nbt.sections as Record<string, NbtValue>[])[3].biomes as Record<string, NbtValue>;
    expect(biomes.palette).toEqual(['minecraft:plains', 'minecraft:taiga', 'minecraft:meadow']);
    // Three biomes take two bits a cell: 64 cells in two longs. Cell 5 of each layer holds palette entry 1.
    const data = biomes.data as BigInt64Array;
    expect(data.length).toBe(2);
    expect(Number((BigInt.asUintN(64, data[0]) >> 10n) & 3n)).toBe(1);
    expect(Number((BigInt.asUintN(64, data[0]) >> 12n) & 3n)).toBe(2);
    // Without biomes given, the whole chunk is plains, as before.
    const plain = readNbt(writeChunkNbt(new NbtWriter(), 0, 0, blocks)).value;
    expect(((plain.sections as Record<string, NbtValue>[])[0].biomes as Record<string, NbtValue>).palette).toEqual(['minecraft:plains']);
  });
});
