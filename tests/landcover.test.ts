import { zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import handler from '../api/landcover';
import { S } from '../src/gen/features';
import { generateWorld } from '../src/gen/generate';
import { COVER, type FetchRange, type Landcover, landcoverQuery, packLandcover, readLandcover, unpackLandcover } from '../src/gen/landcover';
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
    // About one tree to 45 square metres over the western half; without the data, a sprinkling everywhere.
    expect(world.stats.trees).toBeGreaterThan(300);
    expect(bare.stats.trees).toBeLessThan(world.stats.trees / 2);
    const leaves = world.preview;
    const green = (x: number) => {
      let dark = 0;
      for (let z = 0; z < leaves.height; z++) if (leaves.rgba[(z * leaves.width + x) * 4 + 1] < 130) dark++;
      return dark;
    };
    expect(green(40)).toBeGreaterThan(green(160) + 20);
  });
});
