import { PbfWriter } from 'pbf';
import { describe, expect, it } from 'vitest';
import * as B from '../src/gen/blocks';
import type { BuildingFeature } from '../src/gen/features';
import { facadeColours, fetchPhotos, findPhotos, ownerGrid, type PhotoRef, pickPhotos, sightings, type StreetPhoto, wallSeen } from '../src/gen/photos';

// A hundred metres square, a metre a cell.
const grid = { bbox: { west: 0, south: 0, east: 0.0009, north: 0.0009 }, w: 100, h: 100, scale: 1 };
const lon = (x: number) => (x / 100) * 0.0009;
const lat = (z: number) => 0.0009 - (z / 100) * 0.0009;
const box = (x0: number, z0: number, x1: number, z1: number) => Float32Array.from([x0, z0, x1, z0, x1, z1, x0, z1, x0, z0]);
const house = (id: number, ring: Float32Array, more: Partial<BuildingFeature> = {}): BuildingFeature => ({ id, rings: [ring], kind: 'house', heightM: 0, ...more });

/** A picture of one colour below the skyline and sky above, as an all-round camera's small copy. */
function photo(x: number, z: number, heading: number, wall: [number, number, number], id = 'a'): StreetPhoto {
  const width = 100;
  const height = 60;
  const rgba = new Uint8Array(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    // Windows every few pixels, so that a wall is not mistaken for an even sky.
    const glass = p % 7 === 0;
    rgba.set(glass ? [60, 70, 90, 255] : [...wall, 255], p * 4);
  }
  return { id, lon: lon(x), lat: lat(z), heading, pano: true, taken: '2026', width, height, rgba };
}

describe('street photographs', () => {
  it('sorts what a wall reads as into a few kinds, and says nothing of grey', () => {
    expect(wallSeen(150, 110, 95)).toBe(B.BRICKS);
    expect(wallSeen(120, 108, 100)).toBe(B.BRICKS);
    expect(wallSeen(90, 78, 70)).toBe(B.BROWN_TERRACOTTA);
    expect(wallSeen(205, 195, 170)).toBe(B.SMOOTH_SANDSTONE);
    expect(wallSeen(200, 170, 120)).toBe(B.YELLOW_TERRACOTTA);
    expect(wallSeen(215, 215, 212)).toBe(B.CALCITE);
    expect(wallSeen(130, 131, 128)).toBeUndefined();
    expect(wallSeen(50, 45, 40)).toBeUndefined();
  });

  it('finds which building each part of a picture shows, and where its wall is in it', () => {
    const buildings = [house(1, box(40, 20, 60, 30)), house(2, box(70, 20, 90, 30))];
    const owner = ownerGrid(buildings, grid);
    // Ten metres south of the first house, looking north at it.
    const spots = sightings({ ...photo(50, 40, 0, [0, 0, 0]) }, owner, grid);
    expect(spots.length).toBeGreaterThan(100);
    expect(new Set(spots.map((s) => s.building))).toEqual(new Set([0]));
    // Its wall rises above the horizon in the picture, and no higher than a low house is tall.
    expect(Math.max(...spots.map((s) => s.row))).toBeLessThan(30);
    expect(Math.min(...spots.map((s) => s.row))).toBeGreaterThan(2);
    // Looking away from it, nothing; standing inside it, nothing.
    expect(sightings({ ...photo(50, 40, 180, [0, 0, 0]) }, owner, grid)).toHaveLength(0);
    expect(sightings({ ...photo(50, 25, 0, [0, 0, 0]) }, owner, grid)).toHaveLength(0);
  });

  it('gives a wall to buildings two photographs agree on, and leaves mapped ones alone', () => {
    const make = () => [house(1, box(40, 20, 60, 30)), house(2, box(70, 20, 90, 30), { wall: B.STONE }), house(3, box(10, 20, 30, 30))];
    const brick: [number, number, number] = [150, 105, 90];
    const seen = make();
    expect(
      facadeColours(
        seen,
        [photo(48, 40, 0, brick, 'a'), photo(52, 42, 0, brick, 'b'), photo(78, 40, 0, brick, 'c'), photo(82, 42, 0, brick, 'd'), photo(20, 40, 0, brick, 'e')],
        grid,
      ),
    ).toBe(1);
    expect(seen[0].wall).toBe(B.BRICKS);
    // Mapped as stone: stays stone. Seen once only: not enough.
    expect(seen[1].wall).toBe(B.STONE);
    expect(seen[2].wall).toBeUndefined();
    // Leaves all over the wall: nothing is said.
    const hidden = make();
    expect(facadeColours(hidden, [photo(48, 40, 0, [70, 110, 60], 'a'), photo(52, 42, 0, [70, 110, 60], 'b')], grid)).toBe(0);
    expect(hidden[0].wall).toBeUndefined();
  });

  it('keeps the newest photograph of every patch and each way along the street', () => {
    const at = (id: string, x: number, heading: number, taken: string): PhotoRef => ({ id, lon: lon(x), lat: lat(50), heading, pano: true, taken });
    const picked = pickPhotos([at('old', 10, 0, '2020'), at('new', 11, 10, '2025'), at('back', 10, 180, '2021'), at('far', 80, 0, '2019')]);
    expect(picked.map((p) => p.id).sort()).toEqual(['back', 'far', 'new']);
    // Fifty patches along a street, five wanted: five, spread out.
    expect(
      pickPhotos(
        Array.from({ length: 50 }, (_, k) => at(`p${String(k).padStart(2, '0')}`, k * 40, 0, '2024')),
        5,
      ),
    ).toHaveLength(5);
    expect(pickPhotos([])).toEqual([]);
  });

  it('reads where photographs are from the map tiles of the collection and fetches small copies', async () => {
    // One tile with a layer "pictures" holding two points, one of them in the area.
    const zigzag = (n: number) => (n << 1) ^ (n >> 31);
    const tile = new PbfWriter();
    const keys = ['id', 'heading', 'type', 'ts'];
    const values: (string | number)[] = ['pic-1', 90, 'equirectangular', '2025-01-01', 'pic-2'];
    const n = 2 ** 15;
    const bbox = { west: 4.88, south: 52.37, east: 4.89, north: 52.38 };
    const tx = Math.floor(((4.885 + 180) / 360) * n);
    const ty = Math.floor(((1 - Math.asinh(Math.tan((52.375 * Math.PI) / 180)) / Math.PI) / 2) * n);
    const px = (((4.885 + 180) / 360) * n - tx) * 4096;
    const py = (((1 - Math.asinh(Math.tan((52.375 * Math.PI) / 180)) / Math.PI) / 2) * n - ty) * 4096;
    tile.writeMessage(
      3,
      (_: unknown, layer: PbfWriter) => {
        layer.writeVarintField(15, 2);
        layer.writeStringField(1, 'pictures');
        for (const [idValue, x, y] of [
          [0, Math.round(px), Math.round(py)],
          [4, 5000, 5000],
        ]) {
          layer.writeMessage(
            2,
            (__: unknown, feature: PbfWriter) => {
              feature.writePackedVarint(2, [0, idValue, 1, 1, 2, 2, 3, 3]);
              feature.writeVarintField(3, 1);
              feature.writePackedVarint(4, [9, zigzag(x), zigzag(y)]);
            },
            null,
          );
        }
        for (const key of keys) layer.writeStringField(3, key);
        for (const value of values) {
          layer.writeMessage(
            4,
            (__: unknown, v: PbfWriter) => {
              if (typeof value === 'string') v.writeStringField(1, value);
              else v.writeVarintField(5, value);
            },
            null,
          );
        }
        layer.writeVarintField(5, 4096);
      },
      null,
    );
    const bytes = tile.finish();
    const asked: string[] = [];
    const answer = (async (url: string) => {
      asked.push(url);
      if (url.endsWith('.mvt')) return url.includes(`/${tx}/${ty}.mvt`) ? { ok: true, arrayBuffer: async () => bytes.slice().buffer } : { ok: false };
      return { ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
    }) as unknown as typeof fetch;
    const refs = await findPhotos(bbox, undefined, answer);
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ id: 'pic-1', heading: 90, pano: true, taken: '2025-01-01' });
    expect(refs[0].lon).toBeCloseTo(4.885, 4);
    expect(refs[0].lat).toBeCloseTo(52.375, 4);
    const photos = await fetchPhotos(bbox, async () => ({ width: 2, height: 1, rgba: new Uint8Array(8) }), undefined, answer);
    expect(photos).toHaveLength(1);
    expect(photos![0]).toMatchObject({ id: 'pic-1', width: 2, height: 1 });
    expect(asked.some((url) => url.endsWith('/pictures/pic-1/thumb.jpg'))).toBe(true);
    // No tile, no photographs, no fuss.
    expect(await fetchPhotos({ west: 10, south: 10, east: 10.001, north: 10.001 }, async () => ({ width: 1, height: 1, rgba: new Uint8Array(4) }), undefined, answer)).toBeNull();
  });
});
